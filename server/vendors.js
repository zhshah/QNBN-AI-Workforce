// Vendors and partners: the outside companies the agents dispatch and buy from, managed in Dynamics 365 (accounts of
// relationship type Vendor, Partner or Supplier, with their contacts, contract, rates, compliance and performance, and a
// work order for every job). Fictional companies, like the contractors in the records; the telecom ones are the crews
// already in QNBN's field jobs (Gulf FiberWorks, Al Waab Civil Contracting, Gulf MEP Services) and their competitors,
// the hotel's are its existing partners. This is the built-in definition: scripts/qnbn-d365.js loads it into Dynamics
// 365, and server/vendor-directory.js reads Dynamics 365 back (what people change there wins) and falls back to this.
import { CLIENT_REACH, DAY, dohaDay, round } from "./qnbn-data.js";

export const EDITIONS = ["telecom", "hospitality"];
export const editionOf = (id) => (id === "telecom" ? "telecom" : "hospitality");

export const VENDOR_STATUSES = ["Preferred", "Approved", "Onboarding", "On hold", "Suspended"];
/** Dynamics 365's relationship type (customertypecode) for each kind of outside company. */
export const RELATIONSHIP_CODE = { Partner: 5, Supplier: 10, Vendor: 11 };
export const RELATIONSHIPS = Object.keys(RELATIONSHIP_CODE);

export const VENDOR_CATEGORIES = {
  telecom: ["Fibre splicing & restoration", "Civil works & ducting", "Critical facilities (power & cooling)", "Cable locating & surveys", "Traffic management", "Drone & aerial inspection", "Security escorts", "Fibre equipment & materials", "Logistics & spares", "Testing & certification"],
  hospitality: ["Luxury transport", "Medical", "Group travel", "Coach transport", "Leisure & charters", "Florist & décor", "Photography", "Linen & laundry", "HVAC & cooling", "Lifts & escalators", "Pest control"],
};
// Where the vendors work (QNBN's operations regions; the hotel's partners work across Doha).
export const REGIONS = {
  telecom: ["Doha", "Lusail & the north-east", "Al Rayyan & the west", "Al Wakrah & the south", "Al Khor & Ras Laffan"],
  hospitality: ["Doha", "Lusail", "The Pearl", "West Bay", "Hamad International Airport"],
};
const ALL = (edition) => [...REGIONS[edition]];

// A contact: [id suffix, name, job title, department, escalation level (1 operations, 2 management, 3 executive),
// the designer contact they are (their voice and persona) or null, primary?]
const person = (n, name, title, department, level, directory = null, primary = false) => ({ n, name, title, department, level, directory, primary });

/**
 * Days are counted from today, so contracts, renewals and certificates stay current: `contract: [start, end]` and
 * `licence`/`insurance` are offsets in days (null: not received). `stats` stand in for a vendor's record of jobs where
 * the records hold none (the crews in QNBN's field jobs are measured from those jobs instead).
 */
const TELECOM = [
  {
    id: "VND-GFW",
    name: "Gulf FiberWorks",
    legal: "Gulf FiberWorks W.L.L.",
    relationship: "Partner",
    category: "Fibre splicing & restoration",
    services: ["Emergency fibre splicing", "Closure re-entry and reseal", "Cable diversion", "OTDR fault location"],
    status: "Preferred",
    since: 2015,
    regions: ALL("telecom"),
    hours: "24×7",
    responseMin: 60,
    callOut: 4500,
    hourly: 950,
    rates: "Call-out QAR 4,500 · splice per joint QAR 650 · excavation per metre QAR 1,200 · nights and Fridays +25%",
    contract: { id: "VFA-22-014", start: -1400, end: 62, cap: 7_500_000 },
    licence: 240,
    insurance: 95,
    hse: true,
    security: true,
    a2a: "gulf-fiberworks",
    crews: ["Gulf FiberWorks splicing crew A", "Gulf FiberWorks splicing crew B"],
    hq: { line1: "Street 41, Industrial Area", area: "Industrial Area", city: "Doha", po: "24561", lat: 25.193, lon: 51.437 },
    about: "QNBN's principal splicing partner: three crews with fusion splicers, OTDRs and spare cable at yards in Doha, Lusail and Al Wakrah, dispatched over A2A by its own dispatch agent.",
    contacts: [person(1, "Arjun Nair", "Splicing Crew Lead", "Field operations", 1, "c_splicing_lead", true), person(2, "Gulf FiberWorks Dispatch", "24×7 dispatch desk", "Dispatch", 1), person(3, "Sana Iqbal", "Key Account Manager", "Commercial", 2), person(4, "Martin D'Souza", "Operations Director", "Management", 3)],
  },
  {
    id: "VND-OSQ",
    name: "OptiSplice Qatar",
    legal: "OptiSplice Qatar W.L.L.",
    relationship: "Vendor",
    category: "Fibre splicing & restoration",
    services: ["Emergency fibre splicing", "Closure re-entry and reseal", "Fibre to the home drops"],
    status: "Approved",
    since: 2019,
    regions: ["Doha", "Al Wakrah & the south", "Al Rayyan & the west"],
    hours: "24×7",
    responseMin: 90,
    callOut: 3800,
    hourly: 820,
    rates: "Call-out QAR 3,800 · splice per joint QAR 560 · nights +30%",
    contract: { id: "VFA-23-031", start: -490, end: 240, cap: 2_500_000 },
    licence: 300,
    insurance: 21,
    hse: true,
    security: false,
    hq: { line1: "Street 12, Al Wakrah Industrial Area", area: "Al Wakrah", city: "Al Wakrah", po: "30871", lat: 25.157, lon: 51.583 },
    about: "Splicing contractor in the south and west of Doha; the second source for emergency splicing when Gulf FiberWorks is stretched.",
    stats: { rating: 4.1, onTime: 86, jobs: 24, avgResponse: 78, spendYtd: 610_000 },
    contacts: [person(1, "Bilal Ahmed", "Field Supervisor", "Field operations", 1, null, true), person(2, "OptiSplice Dispatch", "Dispatch desk", "Dispatch", 1), person(3, "Reema Al-Sayed", "Business Development Manager", "Commercial", 2)],
  },
  {
    id: "VND-AWC",
    name: "Al Waab Civil Contracting",
    legal: "Al Waab Civil Contracting Co. W.L.L.",
    relationship: "Vendor",
    category: "Civil works & ducting",
    services: ["Excavation and reinstatement", "Duct laying", "Chambers and manholes", "Road crossings (HDD)"],
    status: "Approved",
    since: 2014,
    regions: ALL("telecom"),
    hours: "06:00–22:00, call-out at night",
    responseMin: 120,
    callOut: 6500,
    hourly: 1400,
    rates: "Excavation per metre QAR 1,200 · duct per metre QAR 380 · chamber QAR 9,500 · HDD crossing from QAR 42,000",
    contract: { id: "VFA-21-006", start: -1700, end: 120, cap: 12_000_000 },
    licence: 410,
    insurance: 160,
    hse: true,
    security: false,
    crews: ["Al Waab Civil Contracting"],
    hq: { line1: "Al Waab Street, Building 112", area: "Al Waab", city: "Doha", po: "18823", lat: 25.257, lon: 51.452 },
    about: "Civil works contractor for ducts, chambers and road crossings; works under Ashghal dig permits and reinstates to its standards.",
    contacts: [person(1, "Imran Qureshi", "Site Supervisor", "Site operations", 1, "c_civil_contractor", true), person(2, "Al Waab Plant & Dispatch", "Plant and crew dispatch", "Dispatch", 1), person(3, "Hamza Farooq", "Contracts Manager", "Commercial", 2)],
  },
  {
    id: "VND-AKC",
    name: "Al Khor Civil & Ducting",
    legal: "Al Khor Civil & Ducting Contracting W.L.L.",
    relationship: "Vendor",
    category: "Civil works & ducting",
    services: ["Excavation and reinstatement", "Duct laying", "Industrial-area works (Ras Laffan passes)"],
    status: "Approved",
    since: 2018,
    regions: ["Al Khor & Ras Laffan", "Lusail & the north-east"],
    hours: "06:00–20:00",
    responseMin: 150,
    callOut: 5900,
    hourly: 1250,
    rates: "Excavation per metre QAR 1,050 · duct per metre QAR 340 · Ras Laffan site pass included",
    contract: { id: "VFA-24-002", start: -300, end: 430, cap: 4_000_000 },
    licence: 190,
    insurance: 240,
    hse: true,
    security: false,
    hq: { line1: "Al Khor Industrial Area, Street 3", area: "Al Khor", city: "Al Khor", po: "60119", lat: 25.676, lon: 51.497 },
    about: "Civil works in the north: holds Ras Laffan Industrial City passes and HSE inductions for QatarEnergy sites.",
    stats: { rating: 4.0, onTime: 82, jobs: 17, avgResponse: 132, spendYtd: 1_240_000 },
    contacts: [person(1, "Suresh Pillai", "Project Manager", "Projects", 2, null, true), person(2, "Al Khor Site Desk", "Site desk", "Dispatch", 1)],
  },
  {
    id: "VND-DFC",
    name: "Doha Fibre Civil Works",
    legal: "Doha Fibre Civil Works W.L.L.",
    relationship: "Vendor",
    category: "Civil works & ducting",
    services: ["Micro-trenching", "Duct laying"],
    status: "Onboarding",
    statusReason: "Onboarding: insurance certificate and HSE plan not received yet",
    since: 2026,
    regions: ["Doha", "Lusail & the north-east"],
    hours: "07:00–19:00",
    responseMin: 180,
    callOut: 5200,
    hourly: 1100,
    rates: "Micro-trench per metre QAR 640 (proposed)",
    contract: null,
    licence: 520,
    insurance: null,
    hse: false,
    security: false,
    hq: { line1: "C-Ring Road, Building 38", area: "Al Sadd", city: "Doha", po: "22610", lat: 25.274, lon: 51.509 },
    about: "New micro-trenching contractor in onboarding: due diligence with QNBN procurement before its first purchase order.",
    stats: { rating: null, onTime: null, jobs: 0, avgResponse: null, spendYtd: 0 },
    contacts: [person(1, "Rashid Mansoor", "Managing Director", "Management", 3, "c_new_vendor", true)],
  },
  {
    id: "VND-GMS",
    name: "Gulf MEP Services",
    legal: "Gulf MEP Services W.L.L.",
    relationship: "Vendor",
    category: "Critical facilities (power & cooling)",
    services: ["Generators and fuel", "UPS and batteries", "Precision cooling (CRAC)", "Mains changeover"],
    status: "Preferred",
    since: 2015,
    regions: ALL("telecom"),
    hours: "24×7",
    responseMin: 90,
    callOut: 3500,
    hourly: 780,
    rates: "Call-out QAR 3,500 · mobile generator QAR 2,200 a day · CRAC service QAR 1,600",
    contract: { id: "VFA-22-021", start: -1150, end: 310, cap: 3_000_000 },
    licence: 280,
    insurance: 200,
    hse: true,
    security: true,
    crews: ["Gulf MEP Services"],
    hq: { line1: "Salwa Road, Building 221", area: "Salwa Road", city: "Doha", po: "40733", lat: 25.247, lon: 51.481 },
    about: "Runs the power and cooling in QNBN's central offices: generators, UPS, batteries and precision cooling, with mobile generators on call.",
    contacts: [person(1, "Gulf MEP Critical Facilities Desk", "Critical facilities desk", "Dispatch", 1, "c_mep_contractor", true), person(2, "Vinod Menon", "Service Manager", "Service", 2)],
  },
  {
    id: "VND-AGR",
    name: "Arabian Generator Rentals",
    legal: "Arabian Generator Rentals W.L.L.",
    relationship: "Vendor",
    category: "Critical facilities (power & cooling)",
    services: ["Mobile generators (60–500 kVA)", "Fuel delivery", "Load banks"],
    status: "Approved",
    since: 2020,
    regions: ALL("telecom"),
    hours: "24×7",
    responseMin: 150,
    callOut: 2800,
    hourly: 600,
    rates: "250 kVA generator QAR 1,850 a day · fuel at cost + 8%",
    contract: { id: "VFA-24-011", start: -260, end: 470, cap: 900_000 },
    licence: 150,
    insurance: 120,
    hse: true,
    security: false,
    hq: { line1: "Birkat Al Awamer Logistics Park, Unit 7", area: "Birkat Al Awamer", city: "Al Wakrah", po: "55102", lat: 25.105, lon: 51.534 },
    about: "Generator rental fleet: the back-up when Gulf MEP's mobile generators are all deployed.",
    stats: { rating: 4.2, onTime: 88, jobs: 6, avgResponse: 128, spendYtd: 96_000 },
    contacts: [person(1, "Generator Rental Desk", "24×7 rental desk", "Dispatch", 1, null, true), person(2, "Omar Haddad", "Branch Manager", "Management", 2)],
  },
  {
    id: "VND-PCL",
    name: "Peninsula Cable Locating",
    legal: "Peninsula Cable Locating Services W.L.L.",
    relationship: "Vendor",
    category: "Cable locating & surveys",
    services: ["Cable locating", "Ground-penetrating radar surveys", "As-built route surveys"],
    status: "Approved",
    since: 2017,
    regions: ALL("telecom"),
    hours: "07:00–19:00, emergency call-out",
    responseMin: 180,
    callOut: 2400,
    hourly: 650,
    rates: "GPR survey QAR 2,800 a half day · emergency locate QAR 3,400",
    contract: { id: "VFA-23-018", start: -620, end: 110, cap: 600_000 },
    licence: 330,
    insurance: 250,
    hse: true,
    security: false,
    hq: { line1: "Street 33, Industrial Area", area: "Industrial Area", city: "Doha", po: "24890", lat: 25.188, lon: 51.428 },
    about: "Marks QNBN's cables before third-party digging and surveys routes with GPR: the first call when a dig permit is near a cable.",
    stats: { rating: 4.5, onTime: 92, jobs: 41, avgResponse: 150, spendYtd: 318_000 },
    contacts: [person(1, "Kiran Joseph", "Survey Team Lead", "Surveys", 1, null, true), person(2, "Peninsula Locate Desk", "Locate requests", "Dispatch", 1)],
  },
  {
    id: "VND-STM",
    name: "Shamal Traffic Management",
    legal: "Shamal Traffic Management W.L.L.",
    relationship: "Vendor",
    category: "Traffic management",
    services: ["Lane closures", "Temporary signage", "Night works traffic plans"],
    status: "Approved",
    since: 2018,
    regions: ALL("telecom"),
    hours: "24×7",
    responseMin: 120,
    callOut: 2200,
    hourly: 520,
    rates: "Lane closure QAR 3,200 a night · traffic plan QAR 1,500",
    contract: { id: "VFA-22-030", start: -980, end: 200, cap: 450_000 },
    licence: 34,
    insurance: 180,
    hse: true,
    security: false,
    hq: { line1: "Industrial Area Road, Building 9", area: "Industrial Area", city: "Doha", po: "24233", lat: 25.199, lon: 51.448 },
    about: "Sets up lane closures and signage approved by Ashghal and the traffic police for road-side repairs.",
    stats: { rating: 4.3, onTime: 90, jobs: 19, avgResponse: 104, spendYtd: 142_000 },
    contacts: [person(1, "Yasir Khan", "Traffic Management Supervisor", "Operations", 1, null, true)],
  },
  {
    id: "VND-SKY",
    name: "SkyLine Drone Inspections",
    legal: "SkyLine Drone Inspections W.L.L.",
    relationship: "Vendor",
    category: "Drone & aerial inspection",
    services: ["Route corridor flights", "Thermal inspection", "Photogrammetry"],
    status: "Approved",
    since: 2021,
    regions: ALL("telecom"),
    hours: "Daylight, 7 days",
    responseMin: 240,
    callOut: 1900,
    hourly: 700,
    rates: "Corridor flight QAR 1,900 per 5 km · thermal survey QAR 3,600 a site",
    contract: { id: "VFA-24-019", start: -210, end: 520, cap: 300_000 },
    licence: 260,
    insurance: 230,
    hse: true,
    security: true,
    hq: { line1: "Qatar Science & Technology Park, Tech 2", area: "Education City", city: "Al Rayyan", po: "34110", lat: 25.325, lon: 51.437 },
    about: "Licensed drone operator for corridor patrols and thermal surveys, with permission to fly over QNBN's cable routes.",
    stats: { rating: 4.6, onTime: 95, jobs: 12, avgResponse: 210, spendYtd: 88_000 },
    contacts: [person(1, "Nadia Kareem", "Flight Operations Lead", "Flight operations", 1, null, true)],
  },
  {
    id: "VND-AFS",
    name: "Al Fajr Security Escorts",
    legal: "Al Fajr Security Services W.L.L.",
    relationship: "Vendor",
    category: "Security escorts",
    services: ["Security-cleared escorts", "Site access for government buildings", "Night patrols"],
    status: "Approved",
    since: 2016,
    regions: ALL("telecom"),
    hours: "24×7",
    responseMin: 90,
    callOut: 1500,
    hourly: 420,
    rates: "Escort QAR 420 an hour (4-hour minimum) · night patrol QAR 2,900",
    contract: { id: "VFA-23-005", start: -700, end: 330, cap: 520_000 },
    licence: 200,
    insurance: 210,
    hse: true,
    security: true,
    hq: { line1: "Al Muntazah, Building 17", area: "Al Muntazah", city: "Doha", po: "29011", lat: 25.274, lon: 51.523 },
    about: "Security-cleared escorts who accompany QNBN's engineers into ministry, ISF and QAG sites.",
    stats: { rating: 4.4, onTime: 93, jobs: 33, avgResponse: 70, spendYtd: 204_000 },
    contacts: [person(1, "Jaber Al-Kuwari", "Escort Coordinator", "Operations", 1, null, true)],
  },
  {
    id: "VND-LFS",
    name: "Lusail Fibre Supplies",
    legal: "Lusail Fibre Supplies Trading W.L.L.",
    relationship: "Supplier",
    category: "Fibre equipment & materials",
    services: ["Fibre cable (24–288 fibres)", "Splice closures", "ODFs and patch cords", "Ducts and micro-ducts"],
    status: "Approved",
    since: 2017,
    regions: ALL("telecom"),
    hours: "Sunday–Thursday 07:30–17:30, emergency stock 24×7",
    responseMin: 240,
    callOut: 0,
    hourly: 0,
    rates: "Framework price list 2026 · emergency stock release within 4 hours",
    contract: { id: "VSA-24-003", start: -330, end: 400, cap: 5_500_000 },
    licence: 170,
    insurance: 260,
    hse: true,
    security: false,
    hq: { line1: "Lusail Industrial Area, Warehouse 14", area: "Lusail", city: "Lusail", po: "77650", lat: 25.443, lon: 51.471 },
    about: "Supplies cable, closures, ODFs and ducts from a bonded warehouse in Lusail, with emergency stock for major cuts.",
    stats: { rating: 4.3, onTime: 89, jobs: 58, avgResponse: 190, spendYtd: 2_870_000 },
    contacts: [person(1, "Mohammed Rafi", "Sales Coordinator", "Sales", 1, null, true), person(2, "Lusail Warehouse", "Emergency stock release", "Warehouse", 1)],
  },
  {
    id: "VND-NPL",
    name: "NetPulse Test Labs",
    legal: "NetPulse Test Labs W.L.L.",
    relationship: "Vendor",
    category: "Testing & certification",
    services: ["Bidirectional OTDR acceptance", "Insertion loss certification", "Splice audits"],
    status: "Approved",
    since: 2020,
    regions: ALL("telecom"),
    hours: "07:00–21:00",
    responseMin: 240,
    callOut: 1800,
    hourly: 560,
    rates: "OTDR acceptance QAR 380 a fibre · audit QAR 4,200 a route",
    contract: { id: "VFA-24-027", start: -150, end: 580, cap: 400_000 },
    licence: 310,
    insurance: 290,
    hse: true,
    security: false,
    hq: { line1: "Barwa Commercial Avenue, Block 9", area: "Barwa Commercial Avenue", city: "Doha", po: "25930", lat: 25.214, lon: 51.488 },
    about: "Independent test lab for OTDR acceptance and splice audits: certifies new links before handover.",
    stats: { rating: 4.7, onTime: 96, jobs: 27, avgResponse: 180, spendYtd: 156_000 },
    contacts: [person(1, "Elif Demir", "Lab Manager", "Laboratory", 2, null, true)],
  },
  {
    id: "VND-QLX",
    name: "Qatar Logistics Express",
    legal: "Qatar Logistics Express W.L.L.",
    relationship: "Vendor",
    category: "Logistics & spares",
    services: ["Spares delivery", "Bonded warehousing", "Same-day courier"],
    status: "On hold",
    statusReason: "On hold: three late spares deliveries in September, under performance review",
    since: 2019,
    regions: ALL("telecom"),
    hours: "24×7",
    responseMin: 120,
    callOut: 600,
    hourly: 180,
    rates: "Same-day delivery QAR 600 · warehousing QAR 45 a pallet a week",
    contract: { id: "VFA-22-044", start: -880, end: 150, cap: 350_000 },
    licence: 90,
    insurance: 140,
    hse: true,
    security: false,
    hq: { line1: "Logistics Village Qatar, Unit C-21", area: "Birkat Al Awamer", city: "Al Wakrah", po: "55870", lat: 25.098, lon: 51.541 },
    about: "Spares logistics and warehousing; on hold after late deliveries, so the agents do not dispatch it.",
    stats: { rating: 3.1, onTime: 71, jobs: 44, avgResponse: 160, spendYtd: 188_000 },
    contacts: [person(1, "Logistics Control Room", "Control room", "Operations", 1, null, true)],
  },
];

const HOTEL = [
  {
    id: "VND-PLL",
    name: "Pearl Luxury Limousines",
    legal: "Pearl Luxury Limousines W.L.L.",
    relationship: "Partner",
    category: "Luxury transport",
    services: ["Airport transfers", "Chauffeur by the hour", "Event fleet"],
    status: "Preferred",
    since: 2016,
    regions: ALL("hospitality"),
    hours: "24×7",
    responseMin: 20,
    callOut: 450,
    hourly: 280,
    rates: "Airport transfer QAR 450 · chauffeur QAR 280 an hour · S-Class fleet",
    contract: { id: "HPA-23-004", start: -600, end: 140, cap: 1_200_000 },
    licence: 260,
    insurance: 29,
    hse: true,
    security: false,
    hq: { line1: "Al Mirqab Street, Building 5", area: "Al Mirqab", city: "Doha", po: "8821", lat: 25.283, lon: 51.522 },
    about: "The hotel's limousine partner for airport transfers and VIP arrivals.",
    stats: { rating: 4.8, onTime: 97, jobs: 412, avgResponse: 14, spendYtd: 640_000 },
    contacts: [person(1, "Pearl Limousines Reservations", "Reservations dispatcher", "Dispatch", 1, "transport_vendor", true), person(2, "Tariq Hassan", "Chauffeur", "Fleet", 1, "chauffeur")],
  },
  {
    id: "VND-RLC",
    name: "Royal Line Chauffeurs",
    legal: "Royal Line Chauffeurs W.L.L.",
    relationship: "Vendor",
    category: "Luxury transport",
    services: ["Airport transfers", "Group vans"],
    status: "Approved",
    since: 2021,
    regions: ["Doha", "West Bay", "Hamad International Airport"],
    hours: "24×7",
    responseMin: 30,
    callOut: 380,
    hourly: 240,
    rates: "Airport transfer QAR 380 · van QAR 520",
    contract: { id: "HVA-24-010", start: -200, end: 520, cap: 300_000 },
    licence: 180,
    insurance: 160,
    hse: true,
    security: false,
    hq: { line1: "Airport Road, Building 61", area: "Old Airport", city: "Doha", po: "7710", lat: 25.255, lon: 51.565 },
    about: "Second limousine company, for overflow and group transfers.",
    stats: { rating: 4.2, onTime: 90, jobs: 96, avgResponse: 22, spendYtd: 118_000 },
    contacts: [person(1, "Royal Line Dispatch", "Dispatch desk", "Dispatch", 1, null, true)],
  },
  {
    id: "VND-DMP",
    name: "Doha Medical Partners",
    legal: "Doha Medical Partners Clinic W.L.L.",
    relationship: "Partner",
    category: "Medical",
    services: ["On-call physician", "Room visits", "Pharmacy delivery"],
    status: "Preferred",
    since: 2017,
    regions: ALL("hospitality"),
    hours: "24×7",
    responseMin: 30,
    callOut: 1200,
    hourly: 600,
    rates: "Room visit QAR 1,200 · night visit QAR 1,600",
    contract: { id: "HPA-22-002", start: -900, end: 330, cap: 250_000 },
    licence: 300,
    insurance: 300,
    hse: true,
    security: false,
    hq: { line1: "Al Sadd Street, Medical Tower", area: "Al Sadd", city: "Doha", po: "6521", lat: 25.284, lon: 51.502 },
    about: "On-call doctors for guests, day and night.",
    stats: { rating: 4.9, onTime: 98, jobs: 58, avgResponse: 24, spendYtd: 71_000 },
    contacts: [person(1, "Dr. Lina Farouk", "On-call physician", "Clinic", 1, "oncall_doctor", true)],
  },
  {
    id: "VND-GCT",
    name: "Gulf Corporate Travel",
    legal: "Gulf Corporate Travel & Tourism W.L.L.",
    relationship: "Partner",
    category: "Group travel",
    services: ["Group bookings", "Airline rebooking", "Visa support"],
    status: "Approved",
    since: 2018,
    regions: ALL("hospitality"),
    hours: "Sunday–Thursday 08:00–20:00",
    responseMin: 60,
    callOut: 0,
    hourly: 0,
    rates: "Commission 8% on group bookings",
    contract: { id: "HPA-23-012", start: -480, end: 250, cap: 0 },
    licence: 210,
    insurance: 190,
    hse: true,
    security: false,
    hq: { line1: "West Bay, Tornado Tower, Floor 21", area: "West Bay", city: "Doha", po: "3110", lat: 25.322, lon: 51.531 },
    about: "Corporate travel partner for groups and airline rebooking.",
    stats: { rating: 4.4, onTime: 91, jobs: 37, avgResponse: 48, spendYtd: 0 },
    contacts: [person(1, "Priya Nair", "Group desk", "Groups", 1, "travel_partner", true)],
  },
  {
    id: "VND-DCL",
    name: "Doha Coach Lines",
    legal: "Doha Coach Lines W.L.L.",
    relationship: "Vendor",
    category: "Coach transport",
    services: ["Coaches and minibuses", "Event shuttles"],
    status: "Approved",
    since: 2019,
    regions: ALL("hospitality"),
    hours: "24×7",
    responseMin: 60,
    callOut: 900,
    hourly: 350,
    rates: "49-seat coach QAR 350 an hour (3-hour minimum)",
    contract: { id: "HVA-23-007", start: -520, end: 210, cap: 400_000 },
    licence: 140,
    insurance: 115,
    hse: true,
    security: false,
    hq: { line1: "Industrial Area, Street 18", area: "Industrial Area", city: "Doha", po: "40221", lat: 25.191, lon: 51.441 },
    about: "Coaches and minibuses for groups and events.",
    stats: { rating: 4.3, onTime: 89, jobs: 74, avgResponse: 52, spendYtd: 166_000 },
    contacts: [person(1, "Omar Siddiqui", "Coach & minibus dispatch", "Dispatch", 1, "coach_partner", true)],
  },
  {
    id: "VND-ABD",
    name: "Al Bahr Private Dhows",
    legal: "Al Bahr Private Dhows W.L.L.",
    relationship: "Vendor",
    category: "Leisure & charters",
    services: ["Private dhow charters", "Sunset cruises"],
    status: "Approved",
    since: 2020,
    regions: ["Doha", "West Bay", "The Pearl"],
    hours: "09:00–23:00",
    responseMin: 120,
    callOut: 0,
    hourly: 950,
    rates: "Private dhow QAR 950 an hour (2-hour minimum)",
    contract: { id: "HVA-24-015", start: -180, end: 550, cap: 150_000 },
    licence: 230,
    insurance: 200,
    hse: true,
    security: false,
    hq: { line1: "Doha Corniche, Dhow Harbour", area: "Corniche", city: "Doha", po: "2390", lat: 25.296, lon: 51.539 },
    about: "Private dhow charters from the Corniche for guests and occasions.",
    stats: { rating: 4.6, onTime: 94, jobs: 29, avgResponse: 95, spendYtd: 47_000 },
    contacts: [person(1, "Faisal Rahimi", "Charter desk", "Charters", 1, "dhow_partner", true)],
  },
  {
    id: "VND-PPD",
    name: "Petal & Palm Doha",
    legal: "Petal & Palm Flowers W.L.L.",
    relationship: "Vendor",
    category: "Florist & décor",
    services: ["Room flowers", "Event décor", "Occasion set-ups"],
    status: "Preferred",
    since: 2018,
    regions: ALL("hospitality"),
    hours: "08:00–22:00",
    responseMin: 90,
    callOut: 0,
    hourly: 0,
    rates: "Arrangements from QAR 350 · suite décor from QAR 1,800",
    contract: { id: "HVA-23-021", start: -400, end: 330, cap: 220_000 },
    licence: 260,
    insurance: 250,
    hse: true,
    security: false,
    hq: { line1: "Lusail Marina, Boulevard 3", area: "Lusail", city: "Lusail", po: "9921", lat: 25.411, lon: 51.509 },
    about: "Florist for rooms, suites and occasions.",
    stats: { rating: 4.7, onTime: 95, jobs: 133, avgResponse: 70, spendYtd: 98_000 },
    contacts: [person(1, "Maya Rizk", "Floral designer", "Studio", 1, "florist", true)],
  },
  {
    id: "VND-BOF",
    name: "Bloom & Oud Florists",
    legal: "Bloom & Oud Florists W.L.L.",
    relationship: "Vendor",
    category: "Florist & décor",
    services: ["Room flowers", "Oud and gift hampers"],
    status: "Approved",
    since: 2022,
    regions: ["Doha", "West Bay", "The Pearl"],
    hours: "09:00–21:00",
    responseMin: 120,
    callOut: 0,
    hourly: 0,
    rates: "Arrangements from QAR 290",
    contract: { id: "HVA-25-003", start: -120, end: 610, cap: 60_000 },
    licence: 300,
    insurance: 280,
    hse: true,
    security: false,
    hq: { line1: "The Pearl, Porto Arabia, Tower 5", area: "The Pearl", city: "Doha", po: "5512", lat: 25.37, lon: 51.551 },
    about: "Second florist with gift hampers and oud.",
    stats: { rating: 4.3, onTime: 88, jobs: 31, avgResponse: 96, spendYtd: 14_000 },
    contacts: [person(1, "Huda Saleh", "Shop manager", "Shop", 1, null, true)],
  },
  {
    id: "VND-LLS",
    name: "Lens & Light Studio",
    legal: "Lens & Light Studio W.L.L.",
    relationship: "Vendor",
    category: "Photography",
    services: ["Event photography", "Portraits"],
    status: "Approved",
    since: 2020,
    regions: ALL("hospitality"),
    hours: "By booking",
    responseMin: 180,
    callOut: 0,
    hourly: 650,
    rates: "QAR 650 an hour · album from QAR 1,200",
    contract: { id: "HVA-24-022", start: -160, end: 570, cap: 80_000 },
    licence: 240,
    insurance: 230,
    hse: true,
    security: false,
    hq: { line1: "Katara Cultural Village, Building 15", area: "Katara", city: "Doha", po: "1145", lat: 25.358, lon: 51.526 },
    about: "Photographers for occasions and events.",
    stats: { rating: 4.5, onTime: 93, jobs: 22, avgResponse: 150, spendYtd: 19_000 },
    contacts: [person(1, "Daniel Reyes", "Photographer", "Studio", 1, "photographer", true)],
  },
  {
    id: "VND-DLS",
    name: "Doha Linen Services",
    legal: "Doha Linen Services W.L.L.",
    relationship: "Supplier",
    category: "Linen & laundry",
    services: ["Linen supply", "Laundry", "Uniforms"],
    status: "Approved",
    since: 2015,
    regions: ALL("hospitality"),
    hours: "24×7",
    responseMin: 240,
    callOut: 0,
    hourly: 0,
    rates: "Per kilo QAR 7.5 · express +40%",
    contract: { id: "HSA-22-001", start: -1000, end: 90, cap: 900_000 },
    licence: 120,
    insurance: 100,
    hse: true,
    security: false,
    a2a: "doha-linen",
    hq: { line1: "Industrial Area, Street 52", area: "Industrial Area", city: "Doha", po: "40912", lat: 25.182, lon: 51.433 },
    about: "Linen and laundry supplier, connected to the hotel's agents over A2A.",
    stats: { rating: 4.0, onTime: 84, jobs: 260, avgResponse: 200, spendYtd: 512_000 },
    contacts: [person(1, "Linen Supply Desk", "Supply desk", "Operations", 1, null, true)],
  },
  {
    id: "VND-ACS",
    name: "Arctic Cooling Services",
    legal: "Arctic Cooling Services W.L.L.",
    relationship: "Vendor",
    category: "HVAC & cooling",
    services: ["Fan coil and chiller repairs", "Preventive maintenance", "Emergency cooling"],
    status: "Preferred",
    since: 2017,
    regions: ALL("hospitality"),
    hours: "24×7",
    responseMin: 45,
    callOut: 650,
    hourly: 320,
    rates: "Call-out QAR 650 · technician QAR 320 an hour · spare parts at list",
    contract: { id: "HVA-22-009", start: -950, end: 75, cap: 480_000 },
    licence: 200,
    insurance: 170,
    hse: true,
    security: false,
    hq: { line1: "Salwa Road, Building 88", area: "Salwa Road", city: "Doha", po: "4420", lat: 25.245, lon: 51.476 },
    about: "Air-conditioning contractor for guest rooms and the chillers, on call day and night.",
    stats: { rating: 4.6, onTime: 93, jobs: 188, avgResponse: 38, spendYtd: 302_000 },
    contacts: [person(1, "Ravi Kumar", "Service Supervisor", "Service", 1, null, true), person(2, "Arctic Dispatch", "24×7 dispatch", "Dispatch", 1)],
  },
  {
    id: "VND-SEQ",
    name: "Skyline Elevators Qatar",
    legal: "Skyline Elevators Qatar W.L.L.",
    relationship: "Vendor",
    category: "Lifts & escalators",
    services: ["Lift breakdowns", "Entrapment release", "Monthly servicing"],
    status: "Approved",
    since: 2016,
    regions: ALL("hospitality"),
    hours: "24×7",
    responseMin: 30,
    callOut: 900,
    hourly: 380,
    rates: "Breakdown call-out QAR 900 · entrapment response within 30 minutes",
    contract: { id: "HVA-21-003", start: -1300, end: 200, cap: 260_000 },
    licence: 160,
    insurance: 140,
    hse: true,
    security: false,
    hq: { line1: "Al Hilal, Building 30", area: "Al Hilal", city: "Doha", po: "4011", lat: 25.257, lon: 51.548 },
    about: "Lift maintenance contractor with a 30-minute entrapment response.",
    stats: { rating: 4.4, onTime: 91, jobs: 46, avgResponse: 27, spendYtd: 112_000 },
    contacts: [person(1, "Lift Emergency Line", "Emergency line", "Dispatch", 1, null, true)],
  },
  {
    id: "VND-NPC",
    name: "Nakheel Pest Control",
    legal: "Nakheel Pest Control Services W.L.L.",
    relationship: "Vendor",
    category: "Pest control",
    services: ["Room treatments", "Kitchen inspections"],
    status: "Approved",
    since: 2019,
    regions: ALL("hospitality"),
    hours: "07:00–23:00",
    responseMin: 120,
    callOut: 300,
    hourly: 180,
    rates: "Room treatment QAR 300 · kitchen inspection QAR 900",
    contract: { id: "HVA-24-005", start: -280, end: 450, cap: 70_000 },
    licence: 12,
    insurance: 220,
    hse: true,
    security: false,
    hq: { line1: "Al Khulaifat, Building 4", area: "Al Khulaifat", city: "Doha", po: "3620", lat: 25.266, lon: 51.555 },
    about: "Discreet pest control for rooms and kitchens.",
    stats: { rating: 4.2, onTime: 90, jobs: 24, avgResponse: 96, spendYtd: 21_000 },
    contacts: [person(1, "Nakheel Service Desk", "Service desk", "Operations", 1, null, true)],
  },
];

const RAW = { telecom: TELECOM, hospitality: HOTEL };
const DIGITS = { telecom: 30000, hospitality: 31000 };
const SLUG = (id) => String(id).replace(/^VND-/, "");

/** A date `days` from `now`, as YYYY-MM-DD (Doha); null stays null. */
const inDays = (days, now) => (days == null ? null : dohaDay(now + days * DAY));

/** The edition's vendors as the app holds them: dates from today, contacts with their keys and how to reach them. */
export function builtInVendors(edition, now = Date.now()) {
  const rows = RAW[editionOf(edition)] ?? [];
  return rows.map((v, i) => {
    const contract = v.contract ? { id: v.contract.id, start: inDays(v.contract.start, now), end: inDays(v.contract.end, now), cap: v.contract.cap } : null;
    return {
      id: v.id,
      edition: editionOf(edition),
      accountNumber: `VN-${DIGITS[editionOf(edition)] + i + 1}`,
      name: v.name,
      legalName: v.legal,
      relationship: v.relationship,
      category: v.category,
      services: v.services,
      status: v.status,
      statusReason: v.statusReason ?? null,
      since: v.since,
      regions: v.regions,
      hours: v.hours,
      responseMin: v.responseMin,
      callOut: v.callOut,
      hourly: v.hourly,
      rates: v.rates,
      contract,
      licenceExpiry: inDays(v.licence, now),
      insuranceExpiry: inDays(v.insurance, now),
      hse: v.hse,
      security: v.security,
      a2a: v.a2a ?? null,
      crews: v.crews ?? [],
      hq: v.hq,
      address: [v.hq.line1, v.hq.area !== v.hq.city ? v.hq.area : null, v.hq.po ? `PO Box ${v.hq.po}` : null, v.hq.city, "Qatar"].filter(Boolean).join(", "),
      about: v.about,
      stats: v.stats ?? null,
      contacts: v.contacts.map((c) => ({ id: `VC-${SLUG(v.id)}-${c.n}`, name: c.name, title: c.title, department: c.department, level: c.level, directory: c.directory, primary: c.primary, email: CLIENT_REACH.email || null, phone: CLIENT_REACH.phone || null })),
    };
  });
}

/**
 * A vendor's record of work from QNBN's field jobs (its crews'): jobs and completion over the 90 days, response (travel
 * to site) against the contract, the estimated spend at its rates, and a rating from punctuality and completion. Vendors
 * without crews in the jobs keep their stand-in figures. Spend to date scales the 90 days to the year so far.
 */
export function performanceOf(v, jobs = [], now = Date.now()) {
  const mine = v.crews?.length ? jobs.filter((j) => v.crews.includes(j.crew) && j.dispatchedAt <= now && j.dispatchedAt > now - 90 * DAY) : [];
  if (!mine.length) {
    const s = v.stats ?? {};
    return { source: "record", jobs: s.jobs ?? 0, completed: s.jobs ?? 0, onTimePct: s.onTime ?? null, avgResponseMin: s.avgResponse ?? null, rating: s.rating ?? null, spendYtd: s.spendYtd ?? 0, spend90: null, lastJobAt: s.jobs ? now - (2 + (v.id.length % 9)) * DAY : null, openJobs: 0 };
  }
  const repairs = mine.filter((j) => j.kind === "repair");
  const onTime = repairs.length ? repairs.filter((j) => j.travelMin <= v.responseMin).length / repairs.length : 1;
  const completed = mine.filter((j) => j.status === "done").length;
  const cost = (j) => (v.callOut ?? 0) + ((v.hourly ?? 0) * (j.workMin ?? 0)) / 60;
  const spend90 = mine.reduce((s, j) => s + cost(j), 0);
  const yearStart = Date.parse(`${dohaDay(now).slice(0, 4)}-01-01T00:00:00+03:00`);
  const ytdDays = Math.max(1, (now - yearStart) / DAY);
  const rating = Math.max(1, Math.min(5, round(3.2 + 1.6 * onTime + (completed / mine.length - 0.95), 1)));
  return {
    source: "jobs",
    jobs: mine.length,
    completed,
    onTimePct: round(onTime * 100, 1),
    avgResponseMin: Math.round((repairs.length ? repairs : mine).reduce((s, j) => s + j.travelMin, 0) / (repairs.length || mine.length)),
    rating,
    spendYtd: Math.round((spend90 * Math.min(ytdDays, 365)) / 90 / 1000) * 1000,
    spend90: Math.round(spend90),
    lastJobAt: Math.max(...mine.map((j) => j.dispatchedAt)),
    openJobs: mine.filter((j) => j.status !== "done").length,
  };
}

/** What stops a vendor being dispatched today, in plain words (empty: it can be dispatched). */
export function blockersOf(v, { security = false, allDay = false } = {}, now = Date.now()) {
  const today = dohaDay(now);
  const out = [];
  if (v.status === "Suspended") out.push(v.statusReason || "Suspended");
  else if (v.status === "On hold") out.push(v.statusReason || "On hold");
  else if (v.status === "Onboarding") out.push(v.statusReason || "Still in onboarding");
  if (!v.insuranceExpiry) out.push("No insurance certificate on file");
  else if (v.insuranceExpiry < today) out.push(`Insurance expired on ${v.insuranceExpiry}`);
  if (v.licenceExpiry && v.licenceExpiry < today) out.push(`Trade licence expired on ${v.licenceExpiry}`);
  if (v.contract?.end && v.contract.end < today) out.push(`Contract ${v.contract.id} ended on ${v.contract.end}`);
  if (security && !v.security) out.push("No security clearance for government sites");
  if (allDay && !/24/.test(v.hours ?? "")) out.push(`Not available around the clock (${v.hours})`);
  if (!v.contacts?.length) out.push("No contact on file");
  return [...new Set(out)];
}

/** Days until a date (YYYY-MM-DD), from today (negative: past). */
export const daysUntil = (date, now = Date.now()) => (date ? Math.round((Date.parse(`${date}T00:00:00+03:00`) - Date.parse(`${dohaDay(now)}T00:00:00+03:00`)) / DAY) : null);

/** Compliance in one line: the soonest certificate or contract to renew, or what is missing. */
export function complianceOf(v, now = Date.now()) {
  const items = [
    ["Insurance", v.insuranceExpiry],
    ["Trade licence", v.licenceExpiry],
    ["Contract", v.contract?.end ?? null],
  ].map(([what, date]) => ({ what, date, days: daysUntil(date, now) }));
  const missing = items.filter((x) => !x.date && x.what !== "Contract");
  const soonest = items.filter((x) => x.date).sort((a, b) => a.days - b.days)[0] ?? null;
  const state = missing.length || (soonest && soonest.days < 0) ? "lapsed" : soonest && soonest.days <= 45 ? "due" : "ok";
  return { state, missing: missing.map((x) => x.what), soonest, items };
}

export const STRATEGIES = {
  best: { label: "Best overall", weights: { rating: 0.35, onTime: 0.3, response: 0.2, cost: 0.15 } },
  fastest: { label: "Fastest response", weights: { rating: 0.15, onTime: 0.3, response: 0.5, cost: 0.05 } },
  cheapest: { label: "Lowest cost", weights: { rating: 0.2, onTime: 0.2, response: 0.1, cost: 0.5 } },
  preferred: { label: "Preferred vendors first", weights: { rating: 0.35, onTime: 0.3, response: 0.2, cost: 0.15 } },
};

/**
 * Vendors for a job, best first: those of the category (or offering a service the words name) in the area, scored on
 * rating, punctuality, response time and cost by the strategy, with what stops any of them being dispatched today.
 * `vendors` carry `performance` (performanceOf). `exclude`: vendor IDs already tried.
 */
export function rankVendors(vendors, { category = "", service = "", area = "", strategy = "best", security = false, allDay = false, exclude = [] } = {}, now = Date.now()) {
  const words = (text) => String(text ?? "").toLowerCase();
  const wanted = words(category);
  const need = words(service);
  const where = words(area).replace(/[^a-z ]/g, " ").split(/\s+/).filter((w) => w.length > 3 && !["area", "near", "site", "with"].includes(w));
  const pool = vendors.filter((v) => (!wanted || words(v.category) === wanted || words(v.category).includes(wanted)) && (!need || words(`${v.category} ${(v.services ?? []).join(" ")}`).includes(need)));
  const W = (STRATEGIES[strategy] ?? STRATEGIES.best).weights;
  const responses = pool.map((v) => v.performance?.avgResponseMin ?? v.responseMin).filter((x) => x != null);
  const costs = pool.map((v) => (v.callOut ?? 0) + (v.hourly ?? 0) * 3).filter((x) => x > 0);
  const scale = (value, list, lowerIsBetter) => {
    if (value == null || !list.length) return 0.5;
    const lo = Math.min(...list);
    const hi = Math.max(...list);
    if (hi === lo) return 1;
    const x = (value - lo) / (hi - lo);
    return lowerIsBetter ? 1 - x : x;
  };
  const ranked = pool.map((v) => {
    const p = v.performance ?? {};
    const rating = p.rating != null ? (p.rating - 1) / 4 : 0.5;
    const onTime = p.onTimePct != null ? p.onTimePct / 100 : 0.5;
    const response = scale(p.avgResponseMin ?? v.responseMin, responses, true);
    const cost = (v.callOut ?? 0) + (v.hourly ?? 0) * 3 > 0 ? scale((v.callOut ?? 0) + (v.hourly ?? 0) * 3, costs, true) : 0.5;
    const covers = where.length === 0 || (v.regions ?? []).some((r) => where.some((w) => r.toLowerCase().includes(w)));
    let score = 100 * (W.rating * rating + W.onTime * onTime + W.response * response + W.cost * cost);
    if (where.length) score += covers ? 4 : -12;
    if (strategy === "preferred" && v.status === "Preferred") score += 10;
    const blockers = [...blockersOf(v, { security, allDay }, now), ...(exclude.includes(v.id) ? ["Already tried in this run"] : [])];
    return {
      id: v.id,
      name: v.name,
      category: v.category,
      status: v.status,
      score: Math.max(0, Math.min(100, Math.round(score))),
      parts: { rating: Math.round(rating * 100), onTime: Math.round(onTime * 100), response: Math.round(response * 100), cost: Math.round(cost * 100) },
      rating: p.rating ?? null,
      onTimePct: p.onTimePct ?? null,
      responseMin: p.avgResponseMin ?? v.responseMin,
      contractResponseMin: v.responseMin,
      callOut: v.callOut,
      hourly: v.hourly,
      covers,
      eligible: blockers.length === 0,
      blockers,
    };
  });
  return ranked.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score || a.name.localeCompare(b.name));
}

/** A vendor's contact as the agents reach them: the designer contact they are, else their record in Dynamics 365. */
export function vendorContactOf(v, contactId = null) {
  const c = (contactId ? v.contacts.find((x) => x.id === contactId) : null) ?? v.contacts.find((x) => x.primary) ?? v.contacts[0] ?? null;
  return c ? { ...c, vendorId: v.id, vendor: v.name } : null;
}
