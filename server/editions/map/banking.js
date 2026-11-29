// Banking (Al Thuraya Private Bank): its live map, the value chain on Azure Maps (server/edition-map.js reads it).
// The ATMs and cash recyclers across Qatar (the atms tab: at malls, branches, the airport and on their own), the 14
// branches, the Cash Centre on Salwa Road, the two data centres and the bank's clients (the accounts tab). Gulf
// SecureCash's armoured vans drive the cash runs R-01 to R-10 out of the Cash Centre; Nexa ATM Services' engineers leave
// their depots on Salwa Road and in Lusail when an ATM goes down or a card sticks. Clients are demonstration data;
// places, roads and authorities are Qatar's.

// Camera presets: the whole network first, then where the cash and the faults are.
const views = [
  { id: "qatar", label: "All of Qatar", center: [51.2, 25.44], zoom: 8.5, pitch: 30, bearing: 0 },
  { id: "doha", label: "Doha ATM network", center: [51.48, 25.3], zoom: 11.2, pitch: 45, bearing: -12 },
  { id: "cash-centre", label: "Cash Centre, Salwa Road", center: [51.4657, 25.2443], zoom: 15.6, pitch: 60, bearing: 30 },
  { id: "hia", label: "Hamad International Airport", center: [51.611, 25.259], zoom: 15.2, pitch: 55, bearing: -25 },
  { id: "west-bay", label: "West Bay to Souq Waqif", center: [51.53, 25.304], zoom: 13.4, pitch: 50, bearing: 15 },
  { id: "industrial-area", label: "Industrial Area salary week", center: [51.433, 25.199], zoom: 13.4, pitch: 50, bearing: -20 },
];

// The legend: places by kind. Light pillars only at the Cash Centre, the data centres and the head office.
const kinds = {
  atm: { label: "ATM (cash out)", color: "#22d3ee", beam: false },
  recycler: { label: "Cash recycler", color: "#4ade80", beam: false },
  branch: { label: "Branch", color: "#a78bfa", beam: false },
  cashcentre: { label: "Cash Centre and vault", color: "#fde047", beam: true },
  datacentre: { label: "Data centre", color: "#60a5fa", beam: true },
  hq: { label: "Head office and SOC", color: "#f472b6", beam: true },
  depot: { label: "Nexa engineer depot", color: "#ffffff", beam: false },
  store: { label: "Spares store and card bureau", color: "#bef264", beam: false },
  client: { label: "Corporate and SME client", color: "#2dd4bf", beam: false },
  regulator: { label: "Regulator (QCB, RTGS)", color: "#f5d0fe", beam: false },
};

// The ATM fleet (the atms tab, Nexa CX-80 cash-out ATMs and RX-60 recyclers), where each machine stands.
const atm = (id, name, kind, lat, lon, detail) => ({ id, name, kind, lat, lon, where: "land", tab: "atms", detail });
const atmSites = [
  // Hamad International Airport, landside: a 2-hour engineer service level, airport security opens the service areas.
  atm("ATM-HIA-01", "ATM 1, Hamad International Airport", "atm", 25.2604, 51.6118, "Departures check-in hall (landside) · Nexa CX-80 · about 540 withdrawals a day, busiest 04:00-09:00"),
  atm("ATM-HIA-02", "ATM 2, Hamad International Airport", "atm", 25.2588, 51.6108, "Arrivals hall, baggage reclaim exit (landside) · Nexa CX-80 · about 610 withdrawals a day"),
  atm("ATM-HIA-03", "ATM 3, Hamad International Airport", "atm", 25.2579, 51.61, "Meet-and-greet hall (landside) · Nexa CX-80 · airport security opens its service area"),
  atm("ATM-HIA-04", "ATM 4, Hamad International Airport", "atm", 25.2576, 51.6106, "Meet-and-greet hall (landside) · Nexa CX-80 · cash loaded with airport security present"),
  // West Bay, Msheireb, Souq Waqif and Al Sadd.
  atm("ATM-WB-01", "ATM 1, West Bay branch", "atm", 25.3247, 51.5309, "West Bay branch lobby, Diplomatic Street · Nexa CX-80 · about 430 withdrawals a day"),
  atm("ATM-WB-02", "Recycler 2, West Bay branch", "recycler", 25.3243, 51.5308, "West Bay branch lobby · Nexa RX-60 recycler · about QAR 340,000 deposited a day"),
  atm("ATM-WB-03", "Recycler 3, West Bay branch", "recycler", 25.3241, 51.5301, "Private Banking entrance · Nexa RX-60 recycler · private clients withdraw up to QAR 20,000 a day"),
  atm("ATM-WB-05", "ATM 5, West Bay branch", "atm", 25.325, 51.53, "West Bay branch drive-through · Nexa CX-80 · cash run R-02"),
  atm("ATM-MSH-01", "Recycler 1, Msheireb branch", "recycler", 25.2856, 51.5252, "Msheireb branch, Sikkat Wadi Msheireb · Nexa RX-60 recycler · deposits from Souq Waqif's traders"),
  atm("ATM-MSH-03", "ATM 3, Msheireb Metro station", "atm", 25.2868, 51.5268, "Msheireb Metro station, concourse level · Nexa CX-80 · about 720 withdrawals a day, peaks after 17:00"),
  atm("ATM-SQW-01", "ATM 1, Souq Waqif", "atm", 25.2882, 51.5345, "Souq Waqif, east gate · Nexa CX-80 · cash run R-02 (Crew 5)"),
  atm("ATM-SAD-01", "ATM 1, Al Sadd branch", "atm", 25.2839, 51.501, "Al Sadd branch, Suhaim Bin Hamad Street · Nexa CX-80 · about 480 withdrawals a day · run R-06"),
  atm("ATM-SAD-02", "Recycler 2, Al Sadd branch", "recycler", 25.2845, 51.5001, "Al Sadd branch lobby · Nexa RX-60 recycler · about QAR 150,000 deposited a day · run R-06"),
  atm("ATM-SLW-01", "ATM 1, Salwa Road branch", "atm", 25.245, 51.4678, "Salwa Road branch drive-through, next to the Cash Centre · Nexa CX-80 · the test ATM for new cassette loads"),
  // The Industrial Area: salary week doubles the withdrawals; Crew 3 runs R-01 and the second run R-10.
  atm("ATM-IA-01", "Recycler 1, Industrial Area branch", "recycler", 25.2006, 51.4333, "Industrial Area branch, Street 24 · Nexa RX-60 recycler · about 1,350 withdrawals a day in salary week"),
  atm("ATM-IA-02", "ATM 2, Industrial Area", "atm", 25.208, 51.4405, "Street 17, accommodation compound gate · Nexa CX-80 · about 1,500 withdrawals a day in salary week"),
  atm("ATM-IA-04", "ATM 4, Industrial Area", "atm", 25.186, 51.4175, "Street 43, wholesale market · Nexa CX-80 · about 980 withdrawals a day in salary week · run R-01"),
  atm("ATM-IA-05", "ATM 5, Industrial Area", "atm", 25.179, 51.4085, "Street 52, petrol station forecourt · Nexa CX-80 · runs R-01 and R-10 (Crew 3)"),
  atm("ATM-IA-07", "ATM 7, Industrial Area", "recycler", 25.193, 51.4255, "Street 33 · Nexa RX-60 recycler · salary-week second run R-10 (Crew 3)"),
  atm("ATM-IA-08", "Recycler 8, Industrial Area", "recycler", 25.214, 51.448, "Street 10, supermarket car park · Nexa RX-60 recycler · about QAR 210,000 deposited a day"),
  // Al Rayyan, Education City, Al Gharrafa, Umm Salal and the malls in the west and north of Doha.
  atm("ATM-RYN-01", "Recycler 1, Al Rayyan branch", "recycler", 25.2938, 51.4245, "Al Rayyan branch, Al Rayyan Al Jadeed Street · Nexa RX-60 recycler · run R-07 (Crew 8)"),
  atm("ATM-EDC-01", "ATM 1, Education City", "atm", 25.314, 51.4392, "Education City, student centre · Nexa CX-80 · about 310 withdrawals a day in term time · run R-07"),
  atm("ATM-GHR-01", "Recycler 1, Al Gharrafa branch", "recycler", 25.3363, 51.451, "Al Gharrafa branch, Al Gharrafa Street · Nexa RX-60 recycler · about QAR 110,000 deposited a day"),
  atm("ATM-USL-01", "ATM 1, Umm Salal", "atm", 25.4115, 51.405, "Umm Salal Mohammed, central market · Nexa CX-80 · about 340 withdrawals a day · run R-07"),
  atm("ATM-MOQ-01", "ATM 1, Mall of Qatar", "atm", 25.3252, 51.35, "Mall of Qatar, ground floor, east entrance · Nexa CX-80 · about 650 withdrawals a day, twice that at weekends"),
  atm("ATM-MOQ-02", "Recycler 2, Mall of Qatar", "recycler", 25.3247, 51.3486, "Mall of Qatar, ground floor · Nexa RX-60 recycler · cash run R-03 (Crew 1)"),
  atm("ATM-MOQ-04", "Recycler 4, Mall of Qatar branch", "recycler", 25.3259, 51.3474, "Mall of Qatar branch, first floor · Nexa RX-60 recycler · deposits collected on run R-03"),
  atm("ATM-DFC-01", "ATM 1, Doha Festival City", "atm", 25.3914, 51.4426, "Doha Festival City, Gate 1 entrance · Nexa CX-80 · about 590 withdrawals a day · run R-03"),
  atm("ATM-DFC-03", "Recycler 3, Doha Festival City branch", "recycler", 25.3928, 51.4401, "Doha Festival City branch, ground floor · Nexa RX-60 recycler · about QAR 160,000 deposited a day"),
  // Lusail and The Pearl: Nexa's field team B is based in Lusail.
  atm("ATM-LSL-01", "ATM 1, Place Vendôme", "atm", 25.4257, 51.5073, "Place Vendôme, Lusail, canal level · Nexa CX-80 · about 470 withdrawals a day"),
  atm("ATM-LSL-02", "Recycler 2, Place Vendôme branch", "recycler", 25.4266, 51.506, "Place Vendôme branch, Lusail · Nexa RX-60 recycler · about QAR 120,000 deposited a day"),
  atm("ATM-LSL-04", "ATM 4, Place Vendôme", "atm", 25.4269, 51.5071, "Place Vendôme, Lusail · Nexa CX-80 · card and card-less (app) withdrawals"),
  atm("ATM-LMR-01", "Recycler 1, Lusail Marina branch", "recycler", 25.3892, 51.5245, "Lusail Marina branch, Marina promenade (Private Banking suite) · Nexa RX-60 recycler · run R-05"),
  atm("ATM-PRL-01", "Recycler 1, The Pearl branch", "recycler", 25.3702, 51.5514, "Porto Arabia, The Pearl · Nexa RX-60 recycler · about QAR 190,000 deposited a day · run R-05"),
  atm("ATM-PRL-02", "Recycler 2, The Pearl branch", "recycler", 25.3697, 51.5506, "Porto Arabia, The Pearl · Nexa RX-60 recycler · cash run R-05 (Crew 4)"),
  // Old Airport, Al Wakrah and Al Khor.
  atm("ATM-OAP-01", "ATM 1, Old Airport", "atm", 25.256, 51.5545, "Old Airport Road, Al Matar Al Qadeem · Nexa CX-80 · about 520 withdrawals a day · run R-06"),
  atm("ATM-WKR-01", "Recycler 1, Al Wakrah branch", "recycler", 25.1703, 51.5956, "Al Wakrah branch · Nexa RX-60 recycler · daily cash deposits from Al Wakrah's traders"),
  atm("ATM-WKR-02", "ATM 2, Al Wakrah branch", "atm", 25.1697, 51.5966, "Al Wakrah branch drive-through · Nexa CX-80 · run R-04 (Crew 2), leaves the Cash Centre at 14:00"),
  atm("ATM-AKR-01", "Recycler 1, Al Khor branch", "recycler", 25.6823, 51.5034, "Al Khor branch, Al Khor Coastal Road · Nexa RX-60 recycler · about QAR 90,000 deposited a day"),
  atm("ATM-AKR-02", "ATM 2, Al Khor", "atm", 25.664, 51.464, "Al Shamal Road petrol station, Al Khor · Nexa CX-80 · about 260 withdrawals a day · run R-04"),
  // Single-ATM sites far from Doha: 4 hours for an engineer, a cash run every few days.
  atm("ATM-DKN-01", "ATM 1, Dukhan", "atm", 25.425, 50.795, "Dukhan community centre, a single-ATM site · Nexa CX-80 · run R-08 every 2 days at 07:00"),
  atm("ATM-MSD-01", "ATM 1, Mesaieed", "atm", 24.9935, 51.548, "Mesaieed central souq, a single-ATM site · Nexa CX-80 · about 210 withdrawals a day · run R-09"),
  atm("ATM-RLF-01", "ATM 1, Ras Laffan", "atm", 25.886, 51.528, "Ras Laffan Industrial City, contractors' village · Nexa CX-80 · fibre link with a 4G backup router"),
];

// The 14 branches (Sunday to Thursday 07:30-13:00 and 16:00-20:00; mall branches 10:00-22:00 every day).
const branch = (id, name, lat, lon, detail) => ({ id, name, kind: "branch", lat, lon, where: "land", detail });
const branchSites = [
  branch("BR-WB", "West Bay branch (flagship)", 25.3245, 51.5304, "Diplomatic Street · Private Banking, the home finance desk and 4 ATMs"),
  branch("BR-MSH", "Msheireb branch", 25.2859, 51.5256, "Sikkat Wadi Msheireb · Souq Waqif's traders bank here · recycler ATM-MSH-01"),
  branch("BR-SAD", "Al Sadd branch", 25.2842, 51.5005, "Suhaim Bin Hamad Street · safe deposit vault · 2 ATMs on run R-06"),
  branch("BR-SLW", "Salwa Road branch", 25.2453, 51.4673, "Next to the Cash Centre · drive-through ATM-SLW-01"),
  branch("BR-IA", "Industrial Area branch", 25.2003, 51.4328, "Street 24 · salary accounts for the area's workers, busiest in salary week"),
  branch("BR-RYN", "Al Rayyan branch", 25.2935, 51.424, "Al Rayyan Al Jadeed Street · recycler ATM-RYN-01 on run R-07"),
  branch("BR-GHR", "Al Gharrafa branch", 25.336, 51.4505, "Al Gharrafa Street · recycler ATM-GHR-01 on run R-07"),
  branch("BR-MOQ", "Mall of Qatar branch", 25.3255, 51.348, "First floor · mall branch, 10:00-22:00 every day · 3 ATMs on run R-03"),
  branch("BR-DFC", "Doha Festival City branch", 25.3925, 51.4405, "Ground floor · mall branch, 10:00-22:00 every day · 2 ATMs on run R-03"),
  branch("BR-LSL", "Place Vendôme branch, Lusail", 25.4262, 51.5065, "Mall branch, 10:00-22:00 every day · 3 ATMs · Nexa's field team B is minutes away"),
  branch("BR-LMR", "Lusail Marina branch", 25.3895, 51.524, "Marina promenade · Private Banking suite · recycler ATM-LMR-01 on run R-05"),
  branch("BR-PRL", "The Pearl branch", 25.37, 51.551, "Porto Arabia · 2 recyclers on run R-05"),
  branch("BR-WKR", "Al Wakrah branch", 25.17, 51.596, "A recycler and a drive-through ATM · run R-04 (Crew 2)"),
  branch("BR-AKR", "Al Khor branch", 25.682, 51.503, "Al Khor Coastal Road · recycler ATM-AKR-01 on run R-04"),
];

// The bank's own places: the Cash Centre, its store and the card bureau (inventory tab), the data centres, the head
// office with the Security & Operations Centre, and Nexa ATM Services' two engineer depots (dispatches start there).
const bankSites = [
  { id: "CASH-CENTRE", name: "Cash Centre, Salwa Road", kind: "cashcentre", lat: 25.244, lon: 51.4655, where: "land", detail: "Vault and cassette loading under dual control · Gulf SecureCash's armoured crews load here for runs R-01 to R-10" },
  { id: "CC-STORE", name: "Cash Centre store (ATM spares)", kind: "store", lat: 25.2436, lon: 51.4662, where: "land", tab: "inventory", record: "SP-CX80-PICK", detail: "Nexa CX-80 and RX-60 modules, card readers, 4G routers and ATM UPSs · issued at the vault gate with a signed note" },
  { id: "NEXA-SLW", name: "Nexa ATM Services depot, Salwa Road", kind: "depot", lat: 25.2431, lon: 51.4641, where: "land", depot: true, detail: "On-call ATM engineers, spares collected at the Cash Centre's vault gate · about 35 minutes to HIA" },
  { id: "NEXA-LUS", name: "Nexa ATM Services field team B, Lusail", kind: "depot", lat: 25.435, lon: 51.488, where: "land", depot: true, detail: "Engineers for Lusail, The Pearl, Al Khor and Ras Laffan · about 45 minutes to HIA" },
  { id: "DC-PRIMARY", name: "Primary data centre, Doha South", kind: "datacentre", lat: 25.2165, lon: 51.458, where: "land", detail: "Core banking, card authorisation and the payments hub (SWIFT, Fawran, QCB RTGS, WPS) · hardware security modules" },
  { id: "DC-DR", name: "Disaster recovery data centre, Lusail North", kind: "datacentre", lat: 25.458, lon: 51.475, where: "land", detail: "Replicated from the primary data centre · cooling, UPS strings and generator readiness watched" },
  { id: "HQ", name: "Al Thuraya Private Bank head office, West Bay", kind: "hq", lat: 25.3208, lon: 51.5282, where: "land", detail: "Security & Operations Centre: fraud engine, AML monitoring, ATM and payments alarms · 24/7 contact centre" },
  { id: "CARD-BUREAU", name: "Card bureau, Msheireb", kind: "store", lat: 25.2846, lon: 51.5232, where: "land", tab: "inventory", record: "CS-CARD-BLANK", detail: "Card blanks, PIN mailers and carriers · replacement cards reach customers by courier within 3 business days" },
  { id: "QCB", name: "Qatar Central Bank", kind: "regulator", lat: 25.2882, lon: 51.547, where: "land", detail: "The regulator, and the QCB RTGS the payments hub settles through" },
];

// Clients (the accounts tab) where their business is: payroll, trade, fraud and AML alarms light up there.
const client = (id, name, lat, lon, detail) => ({ id, name, kind: "client", lat, lon, where: "land", tab: "accounts", detail });
const clientSites = [
  client("CL-10021", "Al Bidda Trading Group", 25.301, 51.514, "Corporate · trade finance and working capital (QAR 1.1 billion) · USD supplier payments every business day"),
  client("CL-10034", "Lusail Crest Contracting WLL", 25.43, 51.495, "Corporate · a contractor paying 3,400 workers through WPS, QAR 9.8 million a month · guarantees"),
  client("CL-10063", "Al Kharaitiyat Security Services WLL", 25.378, 51.423, "Corporate · WPS payroll for 2,100 guards, paid on the 28th · protected payroll window"),
  client("CL-10071", "Mesaieed Steel Fabrication WLL", 24.98, 51.54, "Corporate · working capital and LCs for steel plate imports (QAR 140 million)"),
  client("CL-10076", "Al Ruwais Freight & Shipping WLL", 25.032, 51.615, "Corporate · guarantees to Hamad Port and customs · USD and EUR payments to shipping lines every day"),
  client("CL-10083", "Dukhan Marine Services WLL", 25.432, 50.788, "Corporate · Murabaha finance for 6 offshore supply vessels (QAR 260 million)"),
  client("CL-10109", "Najma Automotive Group", 25.2565, 51.485, "Corporate · floor-plan finance for 1,400 vehicles · 3 showrooms on Salwa Road"),
  client("CL-10117", "Al Khor Aggregates & Readymix WLL", 25.648, 51.452, "Corporate · equipment finance and performance guarantees (QAR 75 million)"),
  client("CL-10124", "Pearl Coast Real Estate Development WLL", 25.3845, 51.5285, "Corporate · development finance for a 260-apartment tower in Lusail Marina · off-plan escrow account"),
  client("CL-10131", "Al Rayyan Food Industries WLL", 25.275, 51.395, "Corporate · trade finance for wheat and edible oil imports (QAR 120 million)"),
  client("CL-10138", "Umm Salal Poultry Farms WLL", 25.445, 51.37, "Corporate · poultry farms in Umm Salal · client since 2020"),
  client("SM-30388", "Old Airport Auto Parts Trading WLL", 25.254, 51.559, "SME · auto parts shop on Old Airport Road · 3 POS terminals, settled next business day"),
  client("SM-30437", "Al Wakrah Fishing Supplies WLL", 25.1655, 51.605, "SME · fishing supplies by the harbour · daily cash deposits at recycler ATM-WKR-01"),
  client("SM-30449", "Souq Waqif Spice House WLL", 25.2874, 51.5322, "SME · spice trader in Souq Waqif · cash deposits most days at the Msheireb branch"),
];

const sites = [...atmSites, ...branchSites, ...bankSites, ...clientSites];

// Routes: Gulf SecureCash's cash runs out of the Cash Centre (as the ATMs' records name them), Nexa's engineers on their
// way to faults, the card courier and the data links. Paths are [lon, lat] along Doha's roads and the highways north,
// west and south.
const CASH_CENTRE = [51.4655, 25.244];
const NEXA_SALWA = [51.4641, 25.2431];
const NEXA_LUSAIL = [51.488, 25.435];
// Salwa Road from the Cash Centre to the Ramada junction, and the Corniche from Msheireb round Doha Bay to West Bay.
const SALWA_ROAD = [[51.4755, 25.25], [51.485, 25.2565], [51.4935, 25.263], [51.503, 25.27]];
const CORNICHE = [[51.528, 25.292], [51.5225, 25.2955], [51.519, 25.2985], [51.5175, 25.303], [51.518, 25.3075], [51.52, 25.312], [51.524, 25.315]];
// Al Rayyan Road and the Lusail Expressway north past Katara and the Legtaifiya lagoon to Lusail.
const NORTH = [[51.519, 25.335], [51.519, 25.35], [51.512, 25.362], [51.505, 25.364], [51.5, 25.372], [51.506, 25.385], [51.505, 25.4], [51.498, 25.415]];
// Al Shamal Road from Lusail to Al Khor.
const SHAMAL = [[51.478, 25.45], [51.465, 25.48], [51.46, 25.52], [51.465, 25.56], [51.47, 25.6], [51.47, 25.64], [51.464, 25.664]];
const rev = (path) => [...path].reverse();

const routes = [
  { id: "R-01", name: "Cash runs R-01 and R-10: Industrial Area (Crew 3)", kind: "cash run", where: "land", path: [CASH_CENTRE, [51.456, 25.238], [51.446, 25.231], [51.447, 25.22], [51.448, 25.214], [51.444, 25.211], [51.4405, 25.208], [51.437, 25.204], [51.4333, 25.2006], [51.4255, 25.193], [51.4175, 25.186], [51.4085, 25.179], [51.402, 25.185], [51.411, 25.196], [51.422, 25.208], [51.433, 25.22], [51.446, 25.231], [51.456, 25.238], CASH_CENTRE] },
  { id: "R-02", name: "Cash run R-02: Msheireb, Souq Waqif and West Bay (Crew 5)", kind: "cash run", where: "land", path: [CASH_CENTRE, ...SALWA_ROAD, [51.508, 25.278], [51.513, 25.284], [51.52, 25.2858], [51.5256, 25.2859], [51.5268, 25.2868], [51.53, 25.2875], [51.5345, 25.2882], [51.532, 25.2905], ...CORNICHE, [51.53, 25.318], [51.531, 25.3215], [51.5304, 25.3245], [51.523, 25.319], [51.512, 25.31], [51.506, 25.3], [51.503, 25.29], [51.501, 25.28], ...rev(SALWA_ROAD), CASH_CENTRE] },
  { id: "R-03", name: "Cash run R-03: Mall of Qatar and Doha Festival City (Crew 1)", kind: "cash run", where: "land", path: [CASH_CENTRE, [51.456, 25.25], [51.447, 25.26], [51.438, 25.27], [51.425, 25.285], [51.4, 25.3], [51.378, 25.312], [51.356, 25.323], [51.35, 25.3252], [51.348, 25.3255], [51.355, 25.335], [51.375, 25.35], [51.4, 25.365], [51.42, 25.378], [51.435, 25.387], [51.4426, 25.3914], [51.4405, 25.3925], [51.445, 25.37], [51.45, 25.35], [51.452, 25.33], [51.455, 25.31], [51.46, 25.29], [51.465, 25.27], [51.468, 25.255], CASH_CENTRE] },
  { id: "R-04", name: "Cash run R-04: Al Wakrah, then Al Khor (Crew 2)", kind: "cash run", where: "land", path: [CASH_CENTRE, [51.48, 25.24], [51.4955, 25.2365], [51.52, 25.225], [51.545, 25.21], [51.57, 25.195], [51.588, 25.18], [51.5966, 25.1697], [51.598, 25.185], [51.59, 25.21], [51.58, 25.24], [51.565, 25.265], [51.553, 25.28], [51.542, 25.287], [51.533, 25.289], ...CORNICHE, [51.526, 25.32], ...NORTH, ...SHAMAL, [51.485, 25.675], [51.503, 25.682]] },
  { id: "R-05", name: "Cash run R-05: The Pearl, Lusail Marina and Place Vendôme (Crew 4)", kind: "cash run", where: "land", path: [CASH_CENTRE, ...SALWA_ROAD, [51.501, 25.28], [51.503, 25.29], [51.506, 25.3], [51.512, 25.31], [51.517, 25.322], [51.519, 25.335], [51.519, 25.35], [51.512, 25.362], [51.5195, 25.366], [51.5245, 25.3725], [51.528, 25.374], [51.533, 25.374], [51.54, 25.374], [51.547, 25.374], [51.55, 25.3725], [51.5514, 25.3702], [51.547, 25.374], [51.54, 25.374], [51.533, 25.374], [51.528, 25.374], [51.5245, 25.3725], [51.5195, 25.366], [51.512, 25.362], [51.505, 25.364], [51.5, 25.372], [51.506, 25.385], [51.515, 25.388], [51.5245, 25.3892], [51.515, 25.4], [51.509, 25.41], [51.505, 25.42], [51.5065, 25.4262]] },
  { id: "R-06", name: "Cash run R-06: Al Sadd, Old Airport and Salwa Road (Crew 6)", kind: "cash run", where: "land", path: [CASH_CENTRE, ...SALWA_ROAD, [51.504, 25.278], [51.5005, 25.2842], [51.51, 25.2835], [51.52, 25.278], [51.533, 25.27], [51.545, 25.263], [51.5545, 25.256], [51.54, 25.248], [51.52, 25.242], [51.4955, 25.2365], [51.48, 25.24], [51.4673, 25.2453], CASH_CENTRE] },
  { id: "R-07", name: "Cash run R-07: Al Rayyan, Education City, Al Gharrafa, Umm Salal (Crew 8)", kind: "cash run", where: "land", path: [CASH_CENTRE, [51.456, 25.25], [51.447, 25.26], [51.432, 25.275], [51.424, 25.2935], [51.433, 25.304], [51.4392, 25.314], [51.445, 25.325], [51.4505, 25.336], [51.44, 25.355], [51.423, 25.378], [51.41, 25.4], [51.405, 25.4115], [51.415, 25.37], [51.42, 25.34], [51.425, 25.31], [51.4305, 25.2905], [51.445, 25.27], [51.46, 25.255], CASH_CENTRE] },
  { id: "R-08", name: "Cash run R-08: Dukhan, every 2 days at 07:00", kind: "cash run", where: "land", path: [CASH_CENTRE, [51.456, 25.25], [51.447, 25.26], [51.433, 25.275], [51.4305, 25.2905], [51.35, 25.32], [51.28, 25.35], [51.22, 25.37], [51.05, 25.4], [50.9, 25.41], [50.81, 25.42], [50.795, 25.425]] },
  { id: "R-09", name: "Cash run R-09: Mesaieed (Crew 10)", kind: "cash run", where: "land", path: [CASH_CENTRE, [51.466, 25.23], [51.47, 25.21], [51.487, 25.188], [51.515, 25.143], [51.535, 25.1], [51.55, 25.05], [51.552, 25.02], [51.548, 24.9935]] },
  { id: "CIT-HIA", name: "Emergency cash run: Cash Centre to Hamad International Airport (Crew 7)", kind: "cash run", where: "land", flow: true, path: [CASH_CENTRE, [51.48, 25.24], [51.4955, 25.2365], [51.515, 25.238], [51.532, 25.238], [51.55, 25.245], [51.57, 25.252], [51.59, 25.256], [51.605, 25.259], [51.6106, 25.2576]] },
  { id: "NEXA-HIA", name: "Nexa engineer: Salwa Road depot to Hamad International Airport", kind: "engineer route", where: "land", path: [NEXA_SALWA, [51.4668, 25.2447], ...SALWA_ROAD, [51.52, 25.269], [51.538, 25.265], [51.55, 25.261], [51.565, 25.258], [51.585, 25.259], [51.6, 25.26], [51.61, 25.2579]] },
  { id: "NEXA-RLF", name: "Nexa field team B: Lusail to Al Khor and Ras Laffan", kind: "engineer route", where: "land", path: [NEXA_LUSAIL, ...SHAMAL, [51.48, 25.7], [51.505, 25.75], [51.52, 25.8], [51.53, 25.85], [51.528, 25.886]] },
  { id: "NEXA-LSL", name: "Nexa field team B: Lusail to Place Vendôme", kind: "engineer route", where: "land", path: [NEXA_LUSAIL, [51.495, 25.432], [51.501, 25.429], [51.5071, 25.4269]] },
  { id: "NEXA-WKR", name: "Nexa engineer: Salwa Road depot to Al Wakrah", kind: "engineer route", where: "land", path: [NEXA_SALWA, [51.462, 25.23], [51.47, 25.21], [51.49, 25.19], [51.53, 25.175], [51.56, 25.17], [51.585, 25.17], [51.5956, 25.1703]] },
  { id: "NEXA-MOQ", name: "Nexa engineer: Salwa Road depot to Mall of Qatar", kind: "engineer route", where: "land", path: [NEXA_SALWA, [51.456, 25.238], [51.442, 25.242], [51.425, 25.252], [51.405, 25.268], [51.385, 25.29], [51.365, 25.31], [51.354, 25.323], [51.3474, 25.3259]] },
  { id: "CARD-COURIER", name: "Card courier: card bureau to the branches and customers", kind: "courier route", where: "land", path: [[51.5232, 25.2846], [51.518, 25.2858], [51.51, 25.285], [51.5005, 25.2842], [51.49, 25.29], [51.475, 25.3], [51.465, 25.31], [51.458, 25.32], [51.4505, 25.336], [51.465, 25.35], [51.48, 25.357], [51.5, 25.35], [51.515, 25.338], [51.522, 25.328], [51.5304, 25.3245], [51.53, 25.318], ...rev(CORNICHE), [51.527, 25.288], [51.5232, 25.2846]] },
  { id: "LINK-DR", name: "Replication: primary to disaster recovery data centre", kind: "data link", where: "land", flow: true, path: [[51.458, 25.2165], [51.4955, 25.2365], [51.5, 25.26], [51.501, 25.28], [51.506, 25.3], [51.512, 25.31], [51.517, 25.322], ...NORTH, [51.486, 25.44], [51.475, 25.458]] },
  { id: "LINK-RTGS", name: "Payments hub to the QCB RTGS", kind: "data link", where: "land", flow: true, path: [[51.458, 25.2165], [51.4955, 25.2365], [51.52, 25.242], [51.535, 25.255], [51.542, 25.27], [51.546, 25.282], [51.547, 25.2882]] },
].map((r) => ({ ...r, path: r.path.map(([lon, lat]) => [lon, lat]) })); // every route gets its own points (shared stretches above)

// What moves: Gulf SecureCash's armoured vans on today's runs (three guards, cash under dual control), Nexa's engineers
// with the spare for their work order, and the couriers with replacement cards. Minutes are one pass, about road time.
const movers = [
  { id: "VAN-GSC-1", label: "GSC Crew 1 · R-03", kind: "cash-van", route: "R-03", minutes: 45, offset: 0.18 },
  { id: "VAN-GSC-2", label: "GSC Crew 2 · R-04", kind: "cash-van", route: "R-04", minutes: 80, offset: 0.06, back: true },
  { id: "VAN-GSC-3", label: "GSC Crew 3 · R-01 / R-10", kind: "cash-van", route: "R-01", minutes: 24, offset: 0.42 },
  { id: "VAN-GSC-4", label: "GSC Crew 4 · R-05", kind: "cash-van", route: "R-05", minutes: 42, offset: 0.62, back: true },
  { id: "VAN-GSC-5", label: "GSC Crew 5 · R-02", kind: "cash-van", route: "R-02", minutes: 32, offset: 0.33 },
  { id: "VAN-GSC-6", label: "GSC Crew 6 · R-06", kind: "cash-van", route: "R-06", minutes: 28, offset: 0.71 },
  { id: "VAN-GSC-7", label: "GSC Crew 7 · emergency run", kind: "cash-van", route: "CIT-HIA", minutes: 28, offset: 0.25, back: true },
  { id: "VAN-GSC-8", label: "GSC Crew 8 · R-07", kind: "cash-van", route: "R-07", minutes: 42, offset: 0.12 },
  { id: "VAN-GSC-9", label: "GSC Crew 9 · R-08 Dukhan", kind: "cash-van", route: "R-08", minutes: 65, offset: 0.48, back: true },
  { id: "VAN-GSC-10", label: "GSC Crew 10 · R-09", kind: "cash-van", route: "R-09", minutes: 35, offset: 0.83, back: true },
  { id: "VAN-NEXA-HIA", label: "Nexa · M. Dizon · WO-26-3318", kind: "service-van", route: "NEXA-HIA", minutes: 35, offset: 0.3, back: true },
  { id: "VAN-NEXA-RLF", label: "Nexa team B · WO-26-3331", kind: "service-van", route: "NEXA-RLF", minutes: 45, offset: 0.55, back: true },
  { id: "VAN-NEXA-LSL", label: "Nexa team B · WO-26-3302", kind: "service-van", route: "NEXA-LSL", minutes: 6, offset: 0.1, back: true },
  { id: "VAN-NEXA-WKR", label: "Nexa · WO-26-3291", kind: "service-van", route: "NEXA-WKR", minutes: 22, offset: 0.66, back: true },
  { id: "VAN-NEXA-MOQ", label: "Nexa · WO-26-3324", kind: "service-van", route: "NEXA-MOQ", minutes: 20, offset: 0.38, back: true },
  // The preventive service at Dukhan (WO-26-3329) rides with run R-08, just behind the cash van.
  { id: "VAN-NEXA-DKN", label: "Nexa · WO-26-3329 (with R-08)", kind: "service-van", route: "R-08", minutes: 65, offset: 0.46, back: true },
  { id: "VAN-COURIER-1", label: "Card courier 1", kind: "delivery-van", route: "CARD-COURIER", minutes: 40, offset: 0 },
  { id: "VAN-COURIER-2", label: "Card courier 2", kind: "delivery-van", route: "CARD-COURIER", minutes: 40, offset: 0.5 },
];

// Areas: the airport (a 2-hour engineer service level), the Industrial Area in salary week, the Cash Centre's secure
// compound, and the West Bay and Msheireb districts.
const zones = [
  { id: "ZONE-HIA", name: "Hamad International Airport (2-hour SLA)", kind: "airport", color: "#93c5fd", ring: [[51.584, 25.296], [51.628, 25.294], [51.648, 25.236], [51.632, 25.228], [51.6, 25.236], [51.584, 25.262], [51.584, 25.296]] },
  { id: "ZONE-IA", name: "Industrial Area: salary-week hot spot", kind: "district", color: "#67e8f9", ring: [[51.395, 25.183], [51.408, 25.17], [51.43, 25.176], [51.462, 25.205], [51.458, 25.222], [51.44, 25.224], [51.415, 25.205], [51.395, 25.183]] },
  { id: "ZONE-CC", name: "Cash Centre secure compound", kind: "secure compound", color: "#fde047", ring: [[51.4632, 25.2425], [51.4668, 25.2427], [51.4669, 25.2447], [51.4633, 25.2446], [51.4632, 25.2425]] },
  { id: "ZONE-WB", name: "West Bay: flagship branch and head office", kind: "district", color: "#f472b6", ring: [[51.5235, 25.318], [51.5335, 25.3175], [51.5405, 25.3235], [51.537, 25.3315], [51.526, 25.3305], [51.5225, 25.3235], [51.5235, 25.318]] },
  { id: "ZONE-MSH", name: "Msheireb Downtown and Souq Waqif", kind: "district", color: "#a78bfa", ring: [[51.5215, 25.2835], [51.529, 25.283], [51.5355, 25.2865], [51.5345, 25.2895], [51.527, 25.2895], [51.5215, 25.287], [51.5215, 25.2835]] },
];

export default { views, kinds, sites, routes, movers, zones };
