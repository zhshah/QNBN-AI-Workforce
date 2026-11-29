// Aviation (Al Thuraya Airways): its live map, the value chain on Azure Maps (server/edition-map.js reads it).
// Hamad International Airport (HIA) is the hub. Arrivals stream in over the sea to runway 34R, departures climb out of
// 34L to Europe, Asia and the west, and a shamal holds two flights east of Doha and sends two to Bahrain. On the ground:
// the fleet on its stands and in the MRO hangars, the flights at their gates, the engineering stores, the cargo
// terminal and its cold rooms, the fuel farm and catering, with bag tugs, hi-loaders, bowsers, ULD dollies and tows on
// the airside roads; outside the fence, cargo trucks to Hamad Port, the free zone, the logistics parks and the
// Industrial Area, and the cool chain to the pharma and fresh-produce customers. Sites carry the edition's own records
// (flights, fleet, stock, accounts), so its live alarms light up where they happen.
// HIA's runways, piers, stands and buildings follow OpenStreetMap (© OpenStreetMap contributors, ODbL); the rest is
// approximate. Land points are on server/network-geo.js's coastline (onLand) and sea points off it.

const views = [
  { id: "qatar", label: "Qatar & the approaches", center: [51.62, 25.42], zoom: 8.2, pitch: 30, bearing: 0 },
  { id: "approaches", label: "Approach & departure paths", center: [51.75, 25.3], zoom: 10.2, pitch: 45, bearing: -22 },
  { id: "hia", label: "HIA airside", center: [51.609, 25.273], zoom: 14.2, pitch: 55, bearing: -22 },
  { id: "stands", label: "Piers & stands", center: [51.6118, 25.2662], zoom: 15.6, pitch: 60, bearing: -22 },
  { id: "cargo-mro", label: "Cargo terminal & MRO", center: [51.6065, 25.2815], zoom: 15.3, pitch: 58, bearing: 20 },
  { id: "cargo-roads", label: "Cargo roads to Hamad Port", center: [51.545, 25.15], zoom: 10.6, pitch: 40, bearing: 0 },
];

const kinds = {
  hub: { label: "HIA terminal, tower & OCC", color: "#22d3ee", beam: true },
  gate: { label: "Departures at the gate", color: "#4ade80", beam: false },
  aircraft: { label: "Fleet on stand or in hangar", color: "#a78bfa", beam: false },
  mro: { label: "MRO hangars", color: "#f472b6", beam: true },
  stores: { label: "Engineering stores", color: "#fde047", beam: false },
  cargo: { label: "Cargo terminal & cool chain", color: "#fb923c", beam: true },
  ground: { label: "Ground ops, fuel & catering", color: "#a3e635", beam: false },
  depot: { label: "Depots & crew base", color: "#f1f5f9", beam: false },
  logistics: { label: "Ports & logistics parks", color: "#60a5fa", beam: true },
  customer: { label: "Customers & travel agencies", color: "#e879f9", beam: false },
};

// HIA's facilities: terminal and control, ground operations, the cargo terminal, the MRO base and its stores, depots.
const facilities = [
  { id: "hia-terminal", name: "Hamad International Airport · passenger terminal", kind: "hub", lat: 25.2618, lon: 51.6128, where: "land", detail: "Al Thuraya Airways' hub: 64 aircraft, 140 destinations, about 280 departures a day in four connecting banks" },
  { id: "hia-tower", name: "HIA control tower · arrival rate and flow control", kind: "hub", lat: 25.27479, lon: 51.60912, where: "land", detail: "40 arrivals an hour in good weather, cut to 18-22 in a shamal; low-visibility procedures in fog" },
  { id: "occ", name: "Al Thuraya Operations Control Centre (OCC)", kind: "hub", lat: 25.27637, lon: 51.60789, where: "land", detail: "24/7 OCC and maintenance control: ACARS defects, MEL deferrals, crews, slots and the recovery runbooks" },
  { id: "baggage-hall", name: "HIA baggage hall · transfer sorters S2 and S3", kind: "ground", lat: 25.2601, lon: 51.6146, where: "land", detail: "Make-up areas C (transfer) and D (origin); 99.6% of bags delivered first time, against 99%" },
  { id: "fuel-farm", name: "HIA midfield fuel farm · Jet A-1", kind: "ground", lat: 25.27766, lon: 51.60153, where: "land", detail: "Hydrant fuel to the contact stands; bowsers serve the remote stands and the freighters" },
  { id: "catering", name: "Flight catering centre · Al Thuraya meals", kind: "ground", lat: 25.27576, lon: 51.60549, where: "land", detail: "Hi-loaders to the stands: meals on board 50 minutes before departure at the latest" },
  { id: "cargo-terminal", name: "Al Thuraya Cargo terminal, HIA", kind: "cargo", lat: 25.2778, lon: 51.6098, where: "land", detail: "Two 777 freighters and the bellies: pharma, perishables, e-commerce, AOG parts and live animals" },
  { id: "cold-room-cr1", name: "Cold room CR-1 · Rawdat Pharma Logistics' insulin", kind: "cargo", tab: "accounts", record: "AC-3002", lat: 25.2762, lon: 51.6106, where: "land", detail: "2-8 °C pharma room: AWB 529-26041187 in quarantine after the ramp excursion, loggers live" },
  { id: "cold-room-cr2", name: "Cold room CR-2 · Lowlands Pharma's Europe-Asia transit", kind: "cargo", tab: "accounts", record: "AC-3026", lat: 25.2789, lon: 51.6106, where: "land", detail: "2-8 °C and 15-25 °C transit at HIA: 4 active containers for Hong Kong on TH 8415 tonight" },
  { id: "hangar-1", name: "Al Thuraya MRO hangar 1 · widebody bays", kind: "mro", lat: 25.288, lon: 51.603, where: "land", detail: "A7-TAN in its 6-year C-check, A7-TAA on its weekly check before TH 514 to London" },
  { id: "hangar-2", name: "MRO hangar 2 · narrowbody bay", kind: "mro", lat: 25.2853, lon: 51.6052, where: "land", detail: "A7-TCQ in A-check, four deferred defects to clear before release" },
  { id: "hangar-3", name: "MRO hangar 3 · engine change bay", kind: "mro", lat: 25.2846, lon: 51.603, where: "land", detail: "A7-TBN's engine 2 change; A7-TBE towed in for its APU starter generator exchange" },
  { id: "A7-TAN", name: "A7-TAN · A350-900 in C-check (hangar 1)", kind: "aircraft", tab: "fleet", lat: 25.2886, lon: 51.6046, where: "land", detail: "Corrosion inspection and cabin refresh: 6 defects to clear before release, back 21 Nov 2026" },
  { id: "A7-TAA", name: "A7-TAA · A350-900 on its weekly check (hangar 1)", kind: "aircraft", tab: "fleet", lat: 25.2872, lon: 51.6048, where: "land", detail: "In from Sydney as TH 909 at 05:21; operates TH 514 to London at 01:40" },
  { id: "A7-TCQ", name: "A7-TCQ · A320neo in A-check (hangar 2)", kind: "aircraft", tab: "fleet", lat: 25.2858, lon: 51.6065, where: "land", detail: "A-check in work: four deferred defects to clear before it is released" },
  { id: "A7-TBN", name: "A7-TBN · 787-9 engine 2 change (hangar 3)", kind: "aircraft", tab: "fleet", lat: 25.2843, lon: 51.604, where: "land", detail: "Turbine blade erosion beyond limits found by borescope: lease engine going on, back 08 Nov 2026" },
  { id: "RT-BRK-A350", name: "Main store B04 · A350 main wheel brakes", kind: "stores", tab: "inventory", lat: 25.2826, lon: 51.6004, where: "land", detail: "Bin HIA-MS-B04-02 · 2 on hand, 1 reserved for A7-TAC · AeroPool consignment 2 hours away" },
  { id: "RT-BRK-787", name: "Main store B04 · 787-9 carbon brakes", kind: "stores", tab: "inventory", lat: 25.2826, lon: 51.6014, where: "land", detail: "Bin HIA-MS-B04-05 · 3 on hand, 1 reserved · electric carbon brakes for the 787-9 fleet" },
  { id: "RT-BRK-777F", name: "Main store B05 · 777F brakes", kind: "stores", tab: "inventory", lat: 25.282, lon: 51.6004, where: "land", detail: "Bin HIA-MS-B05-01 · 2 on hand, at minimum for the two 777 freighters" },
  { id: "RT-IDG-A320", name: "Main store E09 · A320neo IDGs", kind: "stores", tab: "inventory", lat: 25.282, lon: 51.6014, where: "land", detail: "Bin HIA-MS-E09-01 · at minimum: one IDG reserved for A7-TCM's predicted disconnect" },
  { id: "RT-IDG-777F", name: "Main store E09 · 777F IDGs", kind: "stores", tab: "inventory", lat: 25.2814, lon: 51.6004, where: "land", detail: "Bin HIA-MS-E09-04 · 1 on hand, at minimum" },
  { id: "RT-ATS-A350", name: "Main store P03 · A350 air turbine starters", kind: "stores", tab: "inventory", lat: 25.2814, lon: 51.6014, where: "land", detail: "Bin HIA-MS-P03-02 · 1 on hand, at minimum; the second unit is back from repair on 19 Nov" },
  { id: "CN-SEALANT", name: "Main store C03 · fuel tank sealant kits", kind: "stores", tab: "inventory", lat: 25.2808, lon: 51.6004, where: "land", detail: "Bin HIA-MS-C03-01 · 18 kits against a minimum of 24, 8 quarantined past their shelf life, 30 on order" },
  { id: "CN-ENG-OIL", name: "Main store C02 · turbine engine oil", kind: "stores", tab: "inventory", lat: 25.2808, lon: 51.6014, where: "land", detail: "Bin HIA-MS-C02-03 · 2,880 quarts on hand; the fleet uses about 340 a day" },
  { id: "pgs-gse", name: "Pearl Ground Services · GSE depot", kind: "depot", depot: true, lat: 25.2738, lon: 51.6045, where: "land", detail: "The ground handler: loaders, tugs, buses and check-in agents on demand, B shift 12:00-20:00" },
  { id: "line-maintenance", name: "Al Thuraya line maintenance · AOG response", kind: "depot", depot: true, lat: 25.2752, lon: 51.615, where: "land", detail: "Licensed engineers on call for AOGs, MEL items, bird strikes and hard-landing inspections" },
  { id: "crew-centre", name: "Al Thuraya crew centre · standby crews", kind: "depot", depot: true, lat: 25.2552, lon: 51.6085, where: "land", detail: "Crew sign-on and airport standby; the crew buses to the stands start here" },
];

// Beyond the fence: the port and logistics parks the cargo trucks run to, and the customers across Qatar.
const places = [
  { id: "hamad-port", name: "Hamad Port · container terminal (sea-air)", kind: "logistics", lat: 25.029, lon: 51.617, where: "land", detail: "Sea-air: containers from Asia trucked to the HIA cargo terminal and flown on to Europe on the 777F" },
  { id: "ras-bufontas", name: "Ras Bufontas free zone · cargo truck depot", kind: "logistics", depot: true, lat: 25.2235, lon: 51.596, where: "land", detail: "Next to HIA: e-commerce fulfilment, AOG parts on consignment and Al Thuraya Cargo's trucks and reefer vans" },
  { id: "birkat-al-awamer", name: "Birkat Al Awamer logistics park", kind: "logistics", lat: 25.1301, lon: 51.4186, where: "land", detail: "Forwarders' and e-commerce warehouses on the Hamad Port Road" },
  { id: "AC-3001", name: "Al Wajba Travel & Tours · Al Sadd, Doha", kind: "customer", tab: "accounts", lat: 25.2845, lon: 51.4985, where: "land", detail: "Largest account: IATA agency selling QAR 21.4 million a month, 3% override to 2027" },
  { id: "AC-3009", name: "Msheireb Business Travel · Msheireb Downtown", kind: "customer", tab: "accounts", lat: 25.2865, lon: 51.5265, where: "land", detail: "Travel management company for 64 corporate clients on NDC direct connect · QAR 4.65 million a month" },
  { id: "AC-3019", name: "Pearl Island Luxury Travel · The Pearl", kind: "customer", tab: "accounts", lat: 25.3705, lon: 51.55, where: "land", detail: "Premium leisure agency, 64% of its sales in business class · QAR 2.61 million a month" },
  { id: "AC-3027", name: "Kerala Gulf Travels · Najma, Doha", kind: "customer", tab: "accounts", lat: 25.2685, lon: 51.547, where: "land", detail: "India-Gulf agency: BSP remittance of QAR 412,600 overdue 6 days, bank guarantee QAR 500,000" },
  { id: "AC-3037", name: "SafarNow Online Travel · Lusail", kind: "customer", tab: "accounts", lat: 25.42, lon: 51.498, where: "land", detail: "Online travel agency, 91% of its bookings through NDC · QAR 3.62 million a month" },
  { id: "AC-3040", name: "Corniche Executive Travel · Al Dafna, West Bay", kind: "customer", tab: "accounts", lat: 25.3225, lon: 51.5265, where: "land", detail: "Corporate and VIP agency, 2% override · QAR 2.34 million a month" },
  { id: "AC-3016", name: "Al Khor Biologics Distribution · vaccine store", kind: "customer", tab: "accounts", lat: 25.676, lon: 51.493, where: "land", detail: "2-8 °C influenza vaccines from Brussels on TH 8411 every week, by reefer van from the HIA cold rooms" },
  { id: "AC-3007", name: "Desert Rose Fresh Produce · Abu Hamour market", kind: "customer", tab: "accounts", lat: 25.246, lon: 51.481, where: "land", detail: "Fruit and vegetables from Nairobi in active containers · QAR 4.4 million a month" },
  { id: "AC-3032", name: "Desert Bloom Flowers Trading · Al Rayyan", kind: "customer", tab: "accounts", lat: 25.288, lon: 51.433, where: "land", detail: "Roses from Nairobi and tulips from Amsterdam: 96 tonnes a month on the cool chain" },
  { id: "AC-3013", name: "Al Bidda Freight & Customs Clearance · Industrial Area", kind: "customer", tab: "accounts", lat: 25.201, lon: 51.433, where: "land", detail: "Forwarder: 1,180 tonnes a month on the Europe and India bellies, 97% on e-AWB" },
  { id: "AC-3017", name: "Wakra Healthcare Logistics · Al Wakrah", kind: "customer", tab: "accounts", lat: 25.165, lon: 51.588, where: "land", detail: "15-25 °C pharma · claim open on AWB 529-26038821 (2-hour logger gap at HIA): QAR 38,400" },
];

// The piers and the stands: each departure at its gate (the flights tab) and the aircraft on its stand (the fleet tab).
const stands = [
  { id: "TH 512", name: "TH 512 → London Heathrow · gate C5", kind: "gate", tab: "flights", lat: 25.2646, lon: 51.6124, where: "land", detail: "A7-TAH · STD 14:25, ETD 14:40 · 278 passengers, load 94% · held for transfer bags" },
  { id: "A7-TAH", name: "A7-TAH · A350-900 on stand C5", kind: "aircraft", tab: "fleet", lat: 25.2648, lon: 51.6135, where: "land", detail: "TH 512 to London Heathrow, held 15 minutes for transfer bags · A-check 16 Nov 2026" },
  { id: "TH 671", name: "TH 671 → Muscat · gate C7", kind: "gate", tab: "flights", lat: 25.2652, lon: 51.6121, where: "land", detail: "A7-TCP · STD 18:45 · 131 passengers, load 79% · on time" },
  { id: "A7-TCP", name: "A7-TCP · A320neo on stand C7", kind: "aircraft", tab: "fleet", lat: 25.2654, lon: 51.6132, where: "land", detail: "TH 671 to Muscat at 18:45 · A-check 29 Nov 2026" },
  { id: "TH 23", name: "TH 23 → Manchester · gate C9", kind: "gate", tab: "flights", lat: 25.2659, lon: 51.6118, where: "land", detail: "A7-TAD · STD 14:05 · 261 passengers · carries the AOG brake and a licensed engineer for A7-TAK" },
  { id: "A7-TAD", name: "A7-TAD · A350-900 on stand C9", kind: "aircraft", tab: "fleet", lat: 25.2661, lon: 51.6129, where: "land", detail: "TH 23 to Manchester with A7-TAK's AOG brake in the hold · A-check 27 Nov 2026" },
  { id: "TH 519", name: "TH 519 → Munich · gate C11", kind: "gate", tab: "flights", lat: 25.2665, lon: 51.6115, where: "land", detail: "A7-TBH · STD 13:15, ETD 14:55 on a flow-control slot · 224 passengers, 12 onward connections at Munich" },
  { id: "TH 655", name: "TH 655 → Dubai · gate A3", kind: "gate", tab: "flights", lat: 25.2609, lon: 51.6104, where: "land", detail: "A7-TCK · STD 14:50, ETD 15:05 · 148 passengers, load 89% · held for transfer bags" },
  { id: "A7-TCK", name: "A7-TCK · A320neo on stand A3", kind: "aircraft", tab: "fleet", lat: 25.2618, lon: 51.6104, where: "land", detail: "TH 655 to Dubai, held for transfer bags · A-check 01 Dec 2026" },
  { id: "TH 245", name: "TH 245 → Hyderabad · gate A5", kind: "gate", tab: "flights", lat: 25.2606, lon: 51.6096, where: "land", detail: "A7-TCH · STD 16:20 · 153 passengers, load 92% · MEL dispatch with engine 2 bleed valve deferred" },
  { id: "A7-TCH", name: "A7-TCH · A320neo on stand A5", kind: "aircraft", tab: "fleet", lat: 25.2615, lon: 51.6096, where: "land", detail: "MEL 36-11-01 (category C) open until 09 Nov; the valve is fitted after TH 246 returns at 02:00" },
  { id: "TH 231", name: "TH 231 → Mumbai · gate A7", kind: "gate", tab: "flights", lat: 25.2603, lon: 51.6088, where: "land", detail: "A7-TCS · STD 17:05 · 159 passengers, 48 of them connecting, load 96% · on time" },
  { id: "A7-TCS", name: "A7-TCS · A320neo on stand A7", kind: "aircraft", tab: "fleet", lat: 25.2612, lon: 51.6088, where: "land", detail: "In from Thiruvananthapuram at 11:36; TH 231 to Mumbai at 17:05 · A-check 08 Dec 2026" },
  { id: "A7-TCN", name: "A7-TCN · A320neo on stand A9", kind: "aircraft", tab: "fleet", lat: 25.2609, lon: 51.6078, where: "land", detail: "In 45 minutes late from Kuwait as TH 663; TH 657 cancelled, it covers the recovery wave" },
  { id: "TH 691", name: "TH 691 → Jeddah · gate B3", kind: "gate", tab: "flights", lat: 25.2628, lon: 51.6158, where: "land", detail: "A7-TCB after its Bahrain turn · STD 20:05 · 154 passengers, 38 of them Umrah pilgrims" },
  { id: "TH 371", name: "TH 371 → Colombo · gate B7", kind: "gate", tab: "flights", lat: 25.2632, lon: 51.6171, where: "land", detail: "A7-TBK · STD 20:30 · 226 passengers, load 89% · on time under the MEL" },
  { id: "A7-TBK", name: "A7-TBK · 787-9 on stand B7", kind: "aircraft", tab: "fleet", lat: 25.2642, lon: 51.6174, where: "land", detail: "Cabin pressure controller channel B inoperative (MEL C until 11 Nov), exchange unit due from AeroPool" },
  { id: "TH 745", name: "TH 745 → Johannesburg · gate B6", kind: "gate", tab: "flights", lat: 25.2626, lon: 51.6183, where: "land", detail: "A7-TBJ · STD 21:05 · 208 passengers, 64 of them connecting · on time" },
  { id: "A7-TBJ", name: "A7-TBJ · 787-9 on stand B6", kind: "aircraft", tab: "fleet", lat: 25.2617, lon: 51.6181, where: "land", detail: "TH 745 to Johannesburg at 21:05 · A-check 20 Nov 2026" },
  { id: "TH 302", name: "TH 302 → Kathmandu · gate D2", kind: "gate", tab: "flights", lat: 25.2679, lon: 51.6077, where: "land", detail: "A7-TBL in place of A7-TBE (APU inoperative) · STD 18:20 · 239 passengers, load 94%" },
  { id: "A7-TBL", name: "A7-TBL · 787-9 on stand 220", kind: "aircraft", tab: "fleet", lat: 25.2669, lon: 51.6073, where: "land", detail: "Swapped onto TH 302 to Kathmandu: no ground power or air start needed there · A-check 04 Dec 2026" },
  { id: "TH 385", name: "TH 385 → Dhaka · gate D4", kind: "gate", tab: "flights", lat: 25.2683, lon: 51.6061, where: "land", detail: "A7-TBD · STD 19:40 · check-in open · 249 passengers, 4 seats left, 18 wheelchair requests" },
  { id: "A7-TBD", name: "A7-TBD · 787-9 on stand 222", kind: "aircraft", tab: "fleet", lat: 25.2673, lon: 51.6057, where: "land", detail: "In from Bangkok as TH 117; TH 385 to Dhaka at 19:40 · C-check Jan 2027" },
  { id: "TH 733", name: "TH 733 → Nairobi · gate D7", kind: "gate", tab: "flights", lat: 25.2698, lon: 51.6044, where: "land", detail: "A7-TBG · STD 15:30, ETD 16:45 (sandstorm) · 218 passengers · airport standby crew replaces the inbound crew" },
  { id: "A7-TBG", name: "A7-TBG · 787-9 on stand 312", kind: "aircraft", tab: "fleet", lat: 25.2708, lon: 51.6038, where: "land", detail: "TH 733 to Nairobi re-timed to 16:45; brake 7 is changed at the A-check on 13 Nov" },
  { id: "TH 908", name: "TH 908 → Sydney · gate E1", kind: "gate", tab: "flights", lat: 25.2697, lon: 51.6127, where: "land", detail: "A7-TAF · STD 20:15 · 269 passengers · first officer sick, the home standby is on the way" },
  { id: "A7-TAF", name: "A7-TAF · A350-900 on stand 120", kind: "aircraft", tab: "fleet", lat: 25.2692, lon: 51.6139, where: "land", detail: "TH 908 to Sydney at 20:15 with three pilots and in-flight rest · A-check 28 Nov 2026" },
  { id: "TH 811", name: "TH 811 → Manila · gate E3", kind: "gate", tab: "flights", lat: 25.2708, lon: 51.6134, where: "land", detail: "A7-TAL · STD 19:55 · 287 passengers, load 97% · 37 checked in at the desk after API rejections" },
  { id: "A7-TAL", name: "A7-TAL · A350-900 on stand 122", kind: "aircraft", tab: "fleet", lat: 25.2704, lon: 51.6145, where: "land", detail: "TH 811 to Manila at 19:55 · A-check 30 Nov 2026" },
  { id: "TH 125", name: "TH 125 → Kuala Lumpur · gate E5", kind: "gate", tab: "flights", lat: 25.2716, lon: 51.6143, where: "land", detail: "A7-TAM · STD 20:50 · 258 passengers, load 87% · on time" },
  { id: "A7-TAM", name: "A7-TAM · A350-900 on stand 124", kind: "aircraft", tab: "fleet", lat: 25.2711, lon: 51.6159, where: "land", detail: "AI watch: brake 2 at the wear-pin limit in about 38 cycles, change planned at the A-check" },
  { id: "TH 141", name: "TH 141 → Tokyo Haneda · gate E7", kind: "gate", tab: "flights", lat: 25.2726, lon: 51.6143, where: "land", detail: "A7-TAP · STD 22:10 · 249 passengers · augmented crew: 3 pilots, class 1 rest" },
  { id: "A7-TAP", name: "A7-TAP · A350-900 on stand 126", kind: "aircraft", tab: "fleet", lat: 25.2734, lon: 51.6153, where: "land", detail: "TH 141 to Tokyo Haneda at 22:10 · A-check 05 Dec 2026" },
  { id: "TH 653", name: "TH 653 → Bahrain · stand 207", kind: "gate", tab: "flights", lat: 25.265, lon: 51.6085, where: "land", detail: "A7-TCB · STD 16:10 · 96 passengers and the standby crew for TH 341 · mobile ground power on the stand" },
  { id: "A7-TCB", name: "A7-TCB · A320neo on stand 207", kind: "aircraft", tab: "fleet", lat: 25.2643, lon: 51.6093, where: "land", detail: "TH 653 to Bahrain at 16:10, then TH 691 to Jeddah · A-check 24 Nov 2026" },
  { id: "A7-TAC", name: "A7-TAC · A350-900 on stand G7", kind: "aircraft", tab: "fleet", lat: 25.2689, lon: 51.617, where: "land", detail: "Brake 3 near its wear limit: an A350 brake assembly is reserved for its change in the HIA hangar" },
  { id: "A7-TFA", name: "A7-TFA · 777F on cargo stand F4", kind: "aircraft", tab: "fleet", lat: 25.2786, lon: 51.6117, where: "land", detail: "TH 8415 to Hong Kong at 23:40 · main deck cargo door seal deferred (MEL category C)" },
  { id: "A7-TCM", name: "A7-TCM · A320neo on remote stand 505", kind: "aircraft", tab: "fleet", lat: 25.2746, lon: 51.5997, where: "land", detail: "AI watch: IDG 1 oil temperature trending up, 34% risk of a disconnect within 14 days; IDG reserved" },
];

const sites = [...facilities, ...stands, ...places];

// Shared stretches of road ([lon, lat]): out of the cargo terminal, through the tunnel under runway 16R/34L, then south
// on Khor Al Edaid to the G-Ring by the free zone.
const CARGO_GATE = [[51.609, 25.2775], [51.6057, 25.279], [51.6044, 25.2806], [51.6018, 25.2799], [51.5996, 25.2788], [51.5921, 25.2761], [51.5892, 25.2751], [51.5857, 25.2747], [51.5806, 25.2742]];
const KHOR_AL_EDAID = [[51.5771, 25.2724], [51.5792, 25.2683], [51.5828, 25.2613], [51.5862, 25.2531], [51.5887, 25.2461], [51.5915, 25.2396], [51.5926, 25.2305], [51.5919, 25.2276], [51.586, 25.2212]];
// The final approach to runway 34R, 20 km out over the sea to the runway exit.
const FINAL_34R = [[51.7013, 25.0884], [51.6826, 25.1302], [51.664, 25.1719], [51.6491, 25.2054], [51.638, 25.2304], [51.6268, 25.2555], [51.6222, 25.266], [51.6176, 25.2764], [51.615, 25.28]];
// The take-off roll on runway 34L and the climb-out over the bay.
const TAKEOFF_34L = [[51.6054, 25.2553], [51.5994, 25.269], [51.5933, 25.283], [51.5898, 25.2909]];

const routes = [
  // In the air
  { id: "arr-asia", name: "Arrivals from Asia and Australia · straight in to runway 34R", kind: "flight path", where: "air", flow: true, path: [[53.12, 25.15], [52.7, 25.02], [52.3, 24.95], [51.98, 24.96], [51.83, 24.985], [51.7385, 25.0049], [51.7199, 25.0467], ...FINAL_34R] },
  { id: "arr-europe", name: "Arrivals from Europe and the Gulf · downwind east of Doha, runway 34R", kind: "flight path", where: "air", flow: true, path: [[50.95, 26.95], [51.35, 26.6], [51.68, 26.3], [51.82, 25.95], [51.8, 25.62], [51.72, 25.48], [51.6817, 25.3728], [51.7189, 25.2893], [51.7561, 25.2057], [51.7934, 25.1221], [51.8083, 25.0888], [51.795, 25.064], [51.77, 25.048], [51.742, 25.045], [51.7162, 25.055], ...FINAL_34R] },
  { id: "holding-east", name: "Holding stack east of Doha (sandstorm, arrival rate cut)", kind: "flight path", where: "air", path: [[51.98, 25.545], [52.0025, 25.535], [52.019, 25.5075], [52.025, 25.47], [52.019, 25.4325], [52.0025, 25.405], [51.98, 25.395], [51.9575, 25.405], [51.941, 25.4325], [51.935, 25.47], [51.941, 25.5075], [51.9575, 25.535], [51.98, 25.545]] },
  { id: "div-bahrain", name: "Diversions to Bahrain (HIA below the landing minima)", kind: "flight path", where: "air", path: [[51.935, 25.47], [51.92, 25.7], [51.85, 26], [51.62, 26.28], [51.3, 26.4], [51, 26.38], [50.78, 26.32], [50.64, 26.27]] },
  { id: "dep-europe", name: "Departures to Europe and the Americas · runway 34L, north up the Gulf", kind: "flight path", where: "air", flow: true, path: [...TAKEOFF_34L, [51.58, 25.315], [51.59, 25.345], [51.6, 25.4], [51.64, 25.5], [51.68, 25.7], [51.7, 25.95], [51.62, 26.2], [51.35, 26.45], [51.05, 26.7], [50.75, 26.95]] },
  { id: "dep-asia", name: "Departures to Asia and Australia · runway 34L, right turn east", kind: "flight path", where: "air", flow: true, path: [...TAKEOFF_34L, [51.586, 25.312], [51.605, 25.33], [51.65, 25.34], [51.74, 25.335], [51.9, 25.31], [52.2, 25.26], [52.6, 25.18], [53.1, 25.08]] },
  { id: "dep-west", name: "Departures to Saudi Arabia and Africa · runway 34L, left turn west", kind: "flight path", where: "air", flow: true, path: [...TAKEOFF_34L, [51.578, 25.315], [51.55, 25.335], [51.48, 25.33], [51.3, 25.26], [51.05, 25.12], [50.75, 24.9], [50.45, 24.7]] },
  // Airside at HIA
  { id: "bag-pier-c", name: "Bag tugs · sorter to pier C and back", kind: "road", where: "land", flow: true, path: [[51.6146, 25.2601], [51.6128, 25.2612], [51.6112, 25.263], [51.6107, 25.2646], [51.6102, 25.2662], [51.611, 25.2672], [51.6123, 25.2669], [51.6127, 25.2655], [51.6131, 25.264], [51.6136, 25.2624], [51.6141, 25.261], [51.6146, 25.2601]] },
  { id: "bag-piers-ab", name: "Bag tugs · sorter to piers A and B", kind: "road", where: "land", path: [[51.6082, 25.2606], [51.6092, 25.2609], [51.6102, 25.2612], [51.6118, 25.2612], [51.614, 25.2604], [51.6158, 25.2615], [51.617, 25.262], [51.6186, 25.2624], [51.6195, 25.263]] },
  { id: "catering-run", name: "Catering hi-loaders · catering centre to piers D and E", kind: "road", where: "land", path: [[51.6056, 25.2757], [51.6066, 25.2742], [51.6082, 25.2728], [51.61, 25.2716], [51.6118, 25.2706], [51.6131, 25.2696], [51.615, 25.27], [51.6156, 25.2715], [51.615, 25.2728]] },
  { id: "fuel-run", name: "Fuel bowsers · fuel farm to the remote and cargo stands", kind: "road", where: "land", path: [[51.6011, 25.2716], [51.6004, 25.2731], [51.5997, 25.2746], [51.5991, 25.276], [51.6002, 25.2772], [51.6015, 25.2777], [51.603, 25.2788], [51.606, 25.2797], [51.609, 25.2802], [51.6108, 25.2807]] },
  { id: "cargo-ramp", name: "Cargo ramp · ULD dollies to the freighter and the piers", kind: "road", where: "land", flow: true, path: [[51.6098, 25.2778], [51.6112, 25.2786], [51.6122, 25.2784], [51.6128, 25.2772], [51.6134, 25.2758], [51.614, 25.2744], [51.6158, 25.2733], [51.6166, 25.2715], [51.617, 25.2695], [51.6172, 25.2672], [51.6178, 25.265]] },
  { id: "crew-bus", name: "Crew buses · crew centre to the stands", kind: "road", where: "land", path: [[51.6085, 25.2552], [51.6092, 25.2568], [51.6078, 25.2585], [51.607, 25.2598], [51.6075, 25.2615], [51.6085, 25.263], [51.6092, 25.265], [51.6085, 25.2665], [51.6068, 25.268], [51.6052, 25.2692], [51.604, 25.2702]] },
  { id: "tow-route", name: "Aircraft tows · MRO hangars to the stands", kind: "road", where: "land", path: [[51.604, 25.2843], [51.6075, 25.2848], [51.61, 25.284], [51.6125, 25.282], [51.6135, 25.2795], [51.6145, 25.277], [51.616, 25.2748], [51.6172, 25.2725], [51.6178, 25.27]] },
  // On the roads of Qatar
  { id: "trucks-hamad-port", name: "Cargo trucks · HIA cargo terminal to Hamad Port (sea-air)", kind: "road", where: "land", flow: true, path: [...CARGO_GATE, ...KHOR_AL_EDAID, [51.5826, 25.2195], [51.5867, 25.2116], [51.593, 25.195], [51.59, 25.18], [51.588, 25.165], [51.586, 25.14], [51.583, 25.11], [51.576, 25.085], [51.572, 25.066], [51.5794, 25.0636], [51.5942, 25.0579], [51.6074, 25.0526], [51.6168, 25.0457], [51.62, 25.038], [51.618, 25.03]] },
  { id: "trucks-industrial-area", name: "Cargo trucks · HIA to the Industrial Area", kind: "road", where: "land", flow: true, path: [...CARGO_GATE, ...KHOR_AL_EDAID, [51.5739, 25.2172], [51.5642, 25.2129], [51.5551, 25.2101], [51.535, 25.207], [51.51, 25.204], [51.485, 25.201], [51.46, 25.199], [51.433, 25.201]] },
  { id: "trucks-birkat", name: "Cargo trucks · Hamad Port to Birkat Al Awamer (Hamad Port Road)", kind: "road", where: "land", flow: true, path: [[51.618, 25.03], [51.62, 25.038], [51.6168, 25.0457], [51.6074, 25.0526], [51.5942, 25.0579], [51.5794, 25.0636], [51.5644, 25.0693], [51.549, 25.0749], [51.5291, 25.0859], [51.5209, 25.0921], [51.5073, 25.1031], [51.4975, 25.1123], [51.4896, 25.1208], [51.47, 25.126], [51.445, 25.1285], [51.4186, 25.1301]] },
  { id: "cool-chain-al-khor", name: "Cool chain · HIA to Al Khor (vaccines, 2-8 °C)", kind: "delivery route", where: "land", flow: true, path: [...CARGO_GATE, [51.5719, 25.2794], [51.5683, 25.2824], [51.56, 25.2834], [51.542, 25.279], [51.515, 25.283], [51.5, 25.3], [51.49, 25.325], [51.482, 25.35], [51.472, 25.38], [51.465, 25.41], [51.46, 25.45], [51.458, 25.49], [51.458, 25.53], [51.465, 25.57], [51.472, 25.61], [51.48, 25.645], [51.493, 25.676]] },
  { id: "cool-chain-wakrah", name: "Cool chain · HIA to Al Wakrah (pharma, 15-25 °C)", kind: "delivery route", where: "land", flow: true, path: [...CARGO_GATE, ...KHOR_AL_EDAID, [51.5826, 25.2195], [51.5867, 25.2116], [51.593, 25.195], [51.59, 25.18], [51.588, 25.165]] },
  { id: "perishables-run", name: "Perishables · HIA to Abu Hamour market and Al Rayyan", kind: "delivery route", where: "land", flow: true, path: [...CARGO_GATE, ...KHOR_AL_EDAID, [51.5739, 25.2172], [51.5642, 25.2129], [51.5551, 25.2101], [51.53, 25.215], [51.505, 25.228], [51.488, 25.24], [51.481, 25.246], [51.465, 25.26], [51.448, 25.275], [51.433, 25.288]] },
  // At sea
  { id: "sea-air-lane", name: "Sea-air feeder lane into Hamad Port", kind: "shipping lane", where: "sea", flow: true, path: [[52.7, 25.12], [52.3, 25.06], [51.95, 25.03], [51.78, 25.02], [51.7, 25.018], [51.665, 25.022], [51.652, 25.026]] },
];

const movers = [
  // Arrivals: flights from the flights tab (TH 222 and TH 921 by their aircraft in the fleet tab)
  { id: "mv-th235", label: "TH 235 · A320neo · Delhi", kind: "aircraft", route: "arr-asia", minutes: 16, offset: 0, tab: "flights", record: "TH 235" },
  { id: "mv-th117", label: "TH 117 · 787-9 · Bangkok", kind: "aircraft", route: "arr-asia", minutes: 16, offset: 0.2, tab: "flights", record: "TH 117" },
  { id: "mv-th262", label: "TH 262 · A320neo · Trivandrum", kind: "aircraft", route: "arr-asia", minutes: 16, offset: 0.4, tab: "flights", record: "TH 262" },
  { id: "mv-th909", label: "TH 909 · A350 · Sydney", kind: "aircraft", route: "arr-asia", minutes: 16, offset: 0.6, tab: "flights", record: "TH 909" },
  { id: "mv-th222", label: "TH 222 · A320neo · Kochi", kind: "aircraft", route: "arr-asia", minutes: 16, offset: 0.8, tab: "fleet", record: "A7-TCA" },
  { id: "mv-th559", label: "TH 559 · A350 · Paris CDG", kind: "aircraft", route: "arr-europe", minutes: 18, offset: 0.1, tab: "flights", record: "TH 559" },
  { id: "mv-th663", label: "TH 663 · A320neo · Kuwait", kind: "aircraft", route: "arr-europe", minutes: 18, offset: 0.43, tab: "flights", record: "TH 663" },
  { id: "mv-th8411", label: "TH 8411 · 777F · Brussels", kind: "aircraft", route: "arr-europe", minutes: 18, offset: 0.76, tab: "flights", record: "TH 8411" },
  { id: "mv-th581", label: "TH 581 · 787-9 · holding", kind: "aircraft", route: "holding-east", minutes: 6, offset: 0, tab: "flights", record: "TH 581" },
  { id: "mv-th921", label: "TH 921 · A350 · holding", kind: "aircraft", route: "holding-east", minutes: 6, offset: 0.5, tab: "fleet", record: "A7-TAJ" },
  { id: "mv-th207", label: "TH 207 · 787-9 → Bahrain", kind: "aircraft", route: "div-bahrain", minutes: 24, offset: 0.15, back: true, tab: "flights", record: "TH 207" },
  { id: "mv-th341", label: "TH 341 · A320neo → Bahrain", kind: "aircraft", route: "div-bahrain", minutes: 24, offset: 0.65, back: true, tab: "flights", record: "TH 341" },
  // Departures
  { id: "mv-th510", label: "TH 510 · A350 → London LHR", kind: "aircraft", route: "dep-europe", minutes: 14, offset: 0.05, tab: "flights", record: "TH 510" },
  { id: "mv-th560", label: "TH 560 · A350 → Paris CDG", kind: "aircraft", route: "dep-europe", minutes: 14, offset: 0.3, tab: "flights", record: "TH 560" },
  { id: "mv-th570", label: "TH 570 · 787-9 → Frankfurt", kind: "aircraft", route: "dep-europe", minutes: 14, offset: 0.55, tab: "flights", record: "TH 570" },
  { id: "mv-th401", label: "TH 401 · A350 → New York JFK", kind: "aircraft", route: "dep-europe", minutes: 14, offset: 0.8, tab: "flights", record: "TH 401" },
  { id: "mv-th115", label: "TH 115 · A350 → Singapore", kind: "aircraft", route: "dep-asia", minutes: 15, offset: 0.15, tab: "flights", record: "TH 115" },
  { id: "mv-th221", label: "TH 221 · A320neo → Kochi", kind: "aircraft", route: "dep-asia", minutes: 15, offset: 0.65, tab: "flights", record: "TH 221" },
  { id: "mv-th641", label: "TH 641 · A320neo → Riyadh", kind: "aircraft", route: "dep-west", minutes: 13, offset: 0.35, tab: "flights", record: "TH 641" },
  // Airside at HIA
  { id: "mv-bag-1", label: "Bag tug · transfers to pier C", kind: "baggage-tug", route: "bag-pier-c", minutes: 4, offset: 0 },
  { id: "mv-bag-2", label: "Bag tug · TH 512 transfers", kind: "baggage-tug", route: "bag-pier-c", minutes: 4, offset: 0.5 },
  { id: "mv-bag-3", label: "Bag tug · piers A and B", kind: "baggage-tug", route: "bag-piers-ab", minutes: 5, offset: 0.3, back: true },
  { id: "mv-catering-1", label: "Hi-loader · TH 811 meals", kind: "hi-loader", route: "catering-run", minutes: 6, offset: 0, back: true },
  { id: "mv-catering-2", label: "Hi-loader · TH 141 meals", kind: "hi-loader", route: "catering-run", minutes: 6, offset: 0.55, back: true },
  { id: "mv-fuel-1", label: "Bowser · remote stands", kind: "tanker-truck", route: "fuel-run", minutes: 7, offset: 0.1, back: true },
  { id: "mv-fuel-2", label: "Bowser · 777F on stand F4", kind: "tanker-truck", route: "fuel-run", minutes: 7, offset: 0.6, back: true },
  { id: "mv-uld-1", label: "Cool dolly · pharma ULDs", kind: "uld-dolly", route: "cargo-ramp", minutes: 6, offset: 0.2, back: true },
  { id: "mv-uld-2", label: "ULD train · TH 8415 to HKG", kind: "uld-dolly", route: "cargo-ramp", minutes: 6, offset: 0.7, back: true },
  { id: "mv-crew-bus", label: "Crew bus · TH 733 crew", kind: "bus", route: "crew-bus", minutes: 5, offset: 0.4, back: true },
  { id: "mv-tow", label: "Tow · A7-TBE to hangar 3", kind: "aircraft-tug", route: "tow-route", minutes: 9, offset: 0.3, back: true, tab: "fleet", record: "A7-TBE" },
  // On the roads and at sea
  { id: "mv-truck-1", label: "Truck · sea-air boxes", kind: "truck", route: "trucks-hamad-port", minutes: 30, offset: 0.1, back: true },
  { id: "mv-truck-2", label: "Truck · 777F export ULDs", kind: "truck", route: "trucks-hamad-port", minutes: 30, offset: 0.6, back: true },
  { id: "mv-truck-3", label: "Truck · Al Bidda freight", kind: "truck", route: "trucks-industrial-area", minutes: 25, offset: 0.35, back: true },
  { id: "mv-truck-4", label: "Truck · e-commerce to Birkat", kind: "truck", route: "trucks-birkat", minutes: 22, offset: 0.5, back: true },
  { id: "mv-reefer-1", label: "Reefer · vaccines 2-8 °C", kind: "delivery-van", route: "cool-chain-al-khor", minutes: 45, offset: 0.25, back: true },
  { id: "mv-reefer-2", label: "Reefer · oncology drugs", kind: "delivery-van", route: "cool-chain-wakrah", minutes: 20, offset: 0.4, back: true },
  { id: "mv-reefer-3", label: "Reefer · roses and fruit", kind: "delivery-van", route: "perishables-run", minutes: 30, offset: 0.15, back: true },
  { id: "mv-feeder", label: "Feeder ship · sea-air boxes", kind: "container-ship", route: "sea-air-lane", minutes: 180, offset: 0.3, back: true },
];

const zones = [
  { id: "hia-airfield", name: "Hamad International Airport · airfield", kind: "airport", color: "#22d3ee", ring: [[51.5864, 25.2926], [51.6124, 25.3002], [51.6302, 25.2538], [51.6043, 25.252], [51.5864, 25.2926]] },
  { id: "rwy-16l-34r", name: "Runway 16L/34R · arrivals", kind: "runway", color: "#f1f5f9", ring: [[51.60862, 25.29596], [51.60918, 25.29616], [51.62706, 25.25556], [51.6265, 25.25536], [51.60862, 25.29596]] },
  { id: "rwy-16r-34l", name: "Runway 16R/34L · departures", kind: "runway", color: "#f1f5f9", ring: [[51.58948, 25.29083], [51.59004, 25.29103], [51.60572, 25.25543], [51.60516, 25.25523], [51.58948, 25.29083]] },
  { id: "cargo-zone", name: "Cargo terminal & cool chain", kind: "cargo", color: "#fb923c", ring: [[51.6086, 25.2752], [51.6123, 25.2752], [51.612, 25.2836], [51.6083, 25.2836], [51.6086, 25.2752]] },
  { id: "mro-zone", name: "MRO & engineering base", kind: "mro", color: "#f472b6", ring: [[51.5998, 25.2805], [51.6078, 25.2805], [51.6078, 25.2898], [51.5998, 25.2898], [51.5998, 25.2805]] },
  { id: "hamad-port-zone", name: "Hamad Port", kind: "port", color: "#60a5fa", ring: [[51.598, 25], [51.656, 25], [51.656, 25.046], [51.598, 25.046], [51.598, 25]] },
  { id: "ras-bufontas-zone", name: "Ras Bufontas free zone", kind: "free zone", color: "#60a5fa", ring: [[51.58, 25.213], [51.6, 25.213], [51.6, 25.233], [51.58, 25.233], [51.58, 25.213]] },
  { id: "holding-area", name: "Sandstorm holding area", kind: "holding", color: "#fbbf24", ring: [[51.92, 25.38], [52.04, 25.38], [52.04, 25.56], [51.92, 25.56], [51.92, 25.38]] },
];

// HIA's runways, piers, stands and buildings are placed from OpenStreetMap: shown on the map with the attribution.
const credit = "HIA runways, piers and stands © OpenStreetMap contributors";

export default { views, kinds, sites, routes, movers, zones, credit };
