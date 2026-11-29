// Oil & Gas (Al Thuraya Petroleum & LNG): its live map, the value chain on Azure Maps (server/edition-map.js reads it).
// The North Field's 14 platforms and the oil fields east of Qatar at sea, the trunklines to Ras Laffan's six LNG trains,
// tanks and berths, the onshore Dukhan field and its lines across the peninsula to Mesaieed, Halul Island's terminal,
// the LNG carriers and tankers on the lanes, supply vessels and crew helicopters offshore and road tankers to Doha.
// Sites that are the edition's records (assets, cargoes, a critical spare, a buyer) light up while an alarm is active.
// Sites give lat and lon; paths, rings and view centres are [lon, lat]. Halul Island is not in the coastline data: "sea".

const views = [
  { id: "qatar", label: "Qatar · the whole chain", center: [51.7, 25.74], zoom: 7.9, pitch: 35, bearing: 0 },
  { id: "north-field", label: "North Field platforms", center: [51.99, 26.27], zoom: 9.7, pitch: 50, bearing: -20 },
  { id: "ras-laffan", label: "Ras Laffan LNG and berths", center: [51.56, 25.915], zoom: 13.2, pitch: 55, bearing: 20 },
  { id: "halul", label: "Halul and the oil fields", center: [52.45, 25.56], zoom: 9.6, pitch: 45, bearing: 15 },
  { id: "dukhan-mesaieed", label: "Dukhan to Mesaieed", center: [51.2, 25.19], zoom: 9.1, pitch: 40, bearing: 0 },
  { id: "mesaieed", label: "Mesaieed refinery and NGL", center: [51.575, 24.966], zoom: 12.6, pitch: 50, bearing: -15 },
];

// The legend. Red and amber stay free for live alarms; the big site kinds get light pillars.
const kinds = {
  platform: { label: "Offshore platform", color: "#f472b6", beam: true },
  lng: { label: "LNG train", color: "#38bdf8", beam: true },
  processing: { label: "Refinery, GTL, NGL, helium", color: "#c084fc", beam: true },
  storage: { label: "Tanks and storage", color: "#818cf8", beam: false },
  terminal: { label: "Berth and export terminal", color: "#2dd4bf", beam: false },
  carrier: { label: "Carrier at berth or anchor", color: "#f8fafc", beam: false },
  pipeline: { label: "Pipeline, landfall, pumps", color: "#93c5fd", beam: false },
  utility: { label: "Utilities, power and OT", color: "#4ade80", beam: false },
  wells: { label: "Onshore wells and gathering", color: "#a3e635", beam: false },
  base: { label: "Base, depot and heliport", color: "#f0abfc", beam: false },
};

// Ras Laffan: six LNG trains (1-3 north, 4-6 south: each main refrigerant compressor and its gas turbine driver), the tank
// farm, four LNG berths around the inner basin, the product berths on the east quay, utilities, the condensate refinery.
const RAS_LAFFAN = [
  { id: "K-101", name: "Train 1 · main refrigerant compressor K-101", kind: "lng", lat: 25.9217, lon: 51.5278, where: "land", tab: "assets", detail: "Healthy · 2.9 mm/s at the drive end · serviced 8 Mar 2026 under the Rhein LTSA" },
  { id: "GT-102", name: "Train 1 · gas turbine driver GT-102", kind: "lng", lat: 25.9183, lon: 51.5322, where: "land", tab: "assets", detail: "Drives K-101 · exhaust spread 11 °C" },
  { id: "K-201", name: "Train 2 · main refrigerant compressor K-201", kind: "lng", lat: 25.9217, lon: 51.5378, where: "land", tab: "assets", detail: "Healthy · major inspection in the January 2027 turnaround (TA-2026-11)" },
  { id: "UPS-T2", name: "Train 2 · substation UPS", kind: "utility", lat: 25.9183, lon: 51.5422, where: "land", tab: "assets", detail: "Battery string fault · spare modules SP-UPS-BAT below minimum" },
  { id: "K-301", name: "Train 3 · main refrigerant compressor K-301", kind: "lng", lat: 25.9217, lon: 51.5478, where: "land", tab: "assets", detail: "Healthy · 3.4 mm/s at the drive end" },
  { id: "GT-302", name: "Train 3 · gas turbine driver GT-302", kind: "lng", lat: 25.9183, lon: 51.5522, where: "land", tab: "assets", detail: "Inlet filter change-out (480 elements) booked for 14 Nov" },
  { id: "K-401", name: "Train 4 · main refrigerant compressor K-401", kind: "lng", lat: 25.9117, lon: 51.5278, where: "land", tab: "assets", detail: "Tripped on drive-end bearing vibration 11.2 mm/s · Train 4 at 55% · INC-26-0193" },
  { id: "GT-402", name: "Train 4 · gas turbine driver GT-402", kind: "lng", lat: 25.9083, lon: 51.5322, where: "land", tab: "assets", detail: "Drives K-401 · healthy · serviced 18 Feb 2026" },
  { id: "K-501", name: "Train 5 · main refrigerant compressor K-501", kind: "lng", lat: 25.9117, lon: 51.5378, where: "land", tab: "assets", detail: "Healthy · 4.1 mm/s at the drive end" },
  { id: "GT-502", name: "Train 5 · gas turbine driver GT-502", kind: "lng", lat: 25.9083, lon: 51.5422, where: "land", tab: "assets", detail: "Drives K-501 · exhaust spread 17 °C" },
  { id: "P-512A", name: "Train 5 · seawater cooling pump P-512A", kind: "utility", lat: 25.9117, lon: 51.5422, where: "land", tab: "assets", detail: "Duty pump while P-512B waits for its mechanical seal" },
  { id: "P-512B", name: "Train 5 · seawater cooling pump P-512B", kind: "utility", lat: 25.9083, lon: 51.5378, where: "land", tab: "assets", detail: "Seal leak · mechanical seal SP-MS-P512 in the central warehouse" },
  { id: "K-601", name: "Train 6 · main refrigerant compressor K-601", kind: "lng", lat: 25.9117, lon: 51.5478, where: "land", tab: "assets", detail: "Thrust bearing replaced on 28 Oct with the unit from SP-MR-THR" },
  { id: "GT-602", name: "Train 6 · gas turbine driver GT-602", kind: "lng", lat: 25.9083, lon: 51.5522, where: "land", tab: "assets", detail: "Exhaust spread 38 °C (alarm 35 °C): borescope under LTSA-2020-01 at the next window" },
  { id: "DCS-T6", name: "Train 6 · DCS controllers and engineering workstations", kind: "utility", lat: 25.9117, lon: 51.5522, where: "land", tab: "assets", detail: "SOC-26-1187: unknown remote session on EWS-T6-02, workstation isolated · IEC 62443 zone L2" },
  { id: "TK-03", name: "LNG storage tank TK-03 (180,000 m³)", kind: "storage", lat: 25.9175, lon: 51.56, where: "land", tab: "assets", detail: "78% full · feeds berths 1 and 2" },
  { id: "TK-04", name: "LNG storage tank TK-04 (180,000 m³)", kind: "storage", lat: 25.9135, lon: 51.56, where: "land", tab: "assets", detail: "64% full · feeds berths 3 and 4" },
  { id: "B-301", name: "Boil-off gas compressor B-301", kind: "storage", lat: 25.9175, lon: 51.5645, where: "land", tab: "assets", detail: "Tank farm boil-off gas back to the trains · oil analysis due" },
  { id: "B-302", name: "Boil-off gas compressor B-302", kind: "storage", lat: 25.9135, lon: 51.5645, where: "land", tab: "assets", detail: "Tank farm boil-off gas back to the trains · serviced 16 Apr 2026" },
  { id: "LA-1A", name: "Berth 1 · loading arm LA-1A", kind: "terminal", lat: 25.927, lon: 51.549, where: "land", tab: "assets", detail: "11,200 m³/h into Doha Horizon on KP-26-201" },
  { id: "LA-2B", name: "Berth 2 · loading arm LA-2B", kind: "terminal", lat: 25.9225, lon: 51.56, where: "land", tab: "assets", detail: "ERC function test passed 3 Nov · berth free from 06:00 · marine store beside it" },
  { id: "LA-3B", name: "Berth 3 · loading arm LA-3B", kind: "terminal", lat: 25.927, lon: 51.5845, where: "land", tab: "assets", detail: "Degraded: slow to connect on low hydraulic pressure · Lusail Pearl next (GG-26-077)" },
  { id: "LA-4A", name: "Berth 4 · loading arm LA-4A", kind: "terminal", lat: 25.934, lon: 51.5935, where: "land", tab: "assets", detail: "Swivel leak: SZ-26-140 loading at 8,400 m³/h against 11,000 · pump SP-LA-HPU reserved" },
  { id: "K-901", name: "Flare gas recovery compressor K-901 (berths 3-4)", kind: "terminal", lat: 25.919, lon: 51.58, where: "land", tab: "assets", detail: "Commissioning at 40% load under EPC-2025-02 · performance test in January 2027" },
  { id: "KP-26-201", name: "Doha Horizon (Q-Flex) at berth 1 · KP-26-201", kind: "carrier", lat: 25.9285, lon: 51.556, where: "sea", tab: "cargoes", detail: "Loading 216,000 m³ for Kanto Power (Futtsu) · 62% loaded" },
  { id: "SZ-26-140", name: "Al Rayyan Spirit at berth 4 · SZ-26-140", kind: "carrier", lat: 25.9345, lon: 51.586, where: "sea", tab: "cargoes", detail: "Loading 174,000 m³ for Shenzhou Energy (Dapeng) · slowed by loading arm LA-4A" },
  { id: "DL-26-020", name: "Deccan Star (VLGC) at product berth P2 · DL-26-020", kind: "carrier", lat: 25.905, lon: 51.601, where: "sea", tab: "cargoes", detail: "Loading LPG for Deccan LPG (Mangalore): propane and butane 50:50, about 46,000 t · 48%" },
  { id: "KP-26-204", name: "Al Shamal Light (Q-Flex) at the anchorage · KP-26-204", kind: "carrier", lat: 25.985, lon: 51.72, where: "sea", tab: "cargoes", detail: "NOR tendered 5 Nov 14:20 · berth 4 next · laytime ends 7 Nov 02:20" },
  { id: "GTG-3", name: "Power generation gas turbine GTG-3", kind: "utility", lat: 25.899, lon: 51.555, where: "land", tab: "assets", detail: "34 MW of 42 MW for the trains and the berths" },
  { id: "TR-11", name: "Main transformer TR-11 (132/11 kV)", kind: "utility", lat: 25.899, lon: 51.5605, where: "land", tab: "assets", detail: "On-line dissolved gas analysis since 2025" },
  { id: "N-2", name: "Nitrogen generator N-2", kind: "utility", lat: 25.9, lon: 51.548, where: "land", tab: "assets", detail: "Purity 99.2% against 99.9% design · liquid nitrogen backup on standby" },
  { id: "SWI-2", name: "Seawater intake screens SWI-2", kind: "utility", lat: 25.891, lon: 51.5675, where: "sea", tab: "assets", detail: "Cooling water for the trains · jellyfish season from November: screen wash on automatic" },
  { id: "HIST-01", name: "Ras Laffan control room · process historian HIST-01", kind: "utility", lat: 25.903, lon: 51.52, where: "land", tab: "assets", detail: "DCS, fire and gas and vibration 24/7 · 48,200 tags · replication from NFA-07 lagging" },
  { id: "F-201", name: "Condensate refinery · furnace F-201", kind: "processing", lat: 25.883, lon: 51.56, where: "land", tab: "assets", detail: "Field condensate to naphtha, jet and gasoil · tube skin temperature on watch" },
  { id: "E-112", name: "Condensate refinery · preheat exchanger E-112", kind: "processing", lat: 25.88, lon: 51.554, where: "land", tab: "assets", detail: "Duty down 14% since August on fouling · chemical clean with gasket kit SP-HX-GSK" },
  { id: "HRU-2", name: "Helium recovery unit HRU-2", kind: "processing", lat: 25.892, lon: 51.542, where: "land", tab: "assets", detail: "Helium from the LNG trains' end flash gas · 97% of design" },
  { id: "rl-gtl", name: "Ras Laffan GTL plant", kind: "processing", lat: 25.865, lon: 51.53, where: "land", detail: "Gas-to-liquids: North Field gas to diesel, naphtha and base oils" },
  { id: "rl-maintenance-base", name: "Ras Laffan maintenance base", kind: "base", lat: 25.9, lon: 51.513, where: "land", depot: true, detail: "Rotating, electrical and instrument crews · permit-to-work office · engineers on call" },
  { id: "rl-central-warehouse", name: "Ras Laffan central warehouse", kind: "base", lat: 25.896, lon: 51.52, where: "land", tab: "inventory", record: "SP-K401-BRG", detail: "Critical spares · K-401 bearing set at its minimum (2 on hand, 1 reserved)" },
  { id: "rl-supply-base", name: "Ras Laffan offshore supply base", kind: "base", lat: 25.912, lon: 51.593, where: "land", depot: true, detail: "Dhow Bay Offshore Marine's supply vessels: daily sailings to the North Field · wellhead spares" },
  { id: "rl-landfall", name: "North Field landfall and slug catchers", kind: "pipeline", lat: 25.943, lon: 51.511, where: "land", detail: "The trunklines come ashore: pig receivers, slug catchers and inlet facilities for the trains" },
];

// At sea: the North Field's 14 platforms (North Field A, B and C, the riser hub and the living quarters) with PL-07,
// the oil fields east and north-east of Qatar, and Halul Island's tanks, moorings and base.
const OFFSHORE = [
  { id: "NFA-03-WH", name: "NFA-03 wellhead platform", kind: "platform", lat: 26.095, lon: 51.76, where: "sea", tab: "assets", detail: "6 producing wells · 44 on board · helicopter 07:00" },
  { id: "nfa-05", name: "NFA-05 wellhead platform", kind: "platform", lat: 26.128, lon: 51.732, where: "sea", detail: "22 on board · helicopter 07:00 · normal" },
  { id: "NFA-07-WH", name: "NFA-07 wellhead platform", kind: "platform", lat: 26.15, lon: 51.8, where: "sea", tab: "assets", detail: "ESD-2 reset pending · gas detector GD-0714 to calibrate · 31 on board, helicopters 07:00 and 14:30" },
  { id: "nfa-09", name: "NFA-09 wellhead platform", kind: "platform", lat: 26.185, lon: 51.765, where: "sea", detail: "26 on board · helicopter 08:15 · normal" },
  { id: "nfa-12", name: "NFA-12 wellhead platform", kind: "platform", lat: 26.205, lon: 51.835, where: "sea", detail: "18 on board · normal" },
  { id: "nfp-01", name: "NFP-01 riser hub", kind: "platform", lat: 26.138, lon: 51.818, where: "sea", detail: "North Field A's risers into PL-07 · 58 on board · corrosion inhibitor check under way" },
  { id: "nfq-01", name: "NFQ-01 living quarters", kind: "platform", lat: 26.146, lon: 51.832, where: "sea", detail: "186 on board · helideck for the crew flights from Doha · chiller CH-2 noisy" },
  { id: "nfb-04", name: "NFB-04 wellhead platform", kind: "platform", lat: 26.3, lon: 51.905, where: "sea", detail: "35 on board · helicopter 08:15 · normal" },
  { id: "nfb-08", name: "NFB-08 wellhead platform", kind: "platform", lat: 26.345, lon: 51.962, where: "sea", detail: "41 on board · sacrificial anode retrofit under SIMOPS" },
  { id: "NFB-11-WH", name: "NFB-11 wellhead platform", kind: "platform", lat: 26.392, lon: 52.012, where: "sea", tab: "assets", detail: "5 producing wells · actuator of ESD valve SDV-1104 to replace: the last SP-ESD-ACT is reserved" },
  { id: "nfb-14", name: "NFB-14 wellhead platform", kind: "platform", lat: 26.44, lon: 52.065, where: "sea", detail: "29 on board · normal" },
  { id: "NFC-02-WH", name: "NFC-02 wellhead platform", kind: "platform", lat: 26.232, lon: 52.118, where: "sea", tab: "assets", detail: "4 producing, WH-2 on test · sour well: H2S up to 40 ppm in the process stream" },
  { id: "nfc-06", name: "NFC-06 wellhead platform", kind: "platform", lat: 26.282, lon: 52.198, where: "sea", detail: "33 on board · drilling, SIMOPS matrix signed" },
  { id: "nfc-10", name: "NFC-10 wellhead platform", kind: "platform", lat: 26.33, lon: 52.268, where: "sea", detail: "24 on board · normal" },
  { id: "PL-07", name: "PL-07 trunkline (32-inch, NFA-07 to Ras Laffan)", kind: "pipeline", lat: 26.06, lon: 51.7, where: "sea", tab: "assets", detail: "At risk: ER probe CP-0716 reads 0.42 mm/yr metal loss against 0.10 design · last in-line inspection Sep 2025" },
  { id: "al-shaheen", name: "Al Shaheen oil field", kind: "platform", lat: 26.56, lon: 51.905, where: "sea", detail: "Offshore oil north of the North Field · crude to tankers offloading at the field" },
  { id: "idd-el-shargi", name: "Idd El Shargi oil field", kind: "platform", lat: 25.5, lon: 52.3, where: "sea", detail: "Offshore oil east of Qatar · crude to Halul Island's tanks" },
  { id: "bul-hanine", name: "Bul Hanine oil field", kind: "platform", lat: 25.45, lon: 52.6, where: "sea", detail: "Offshore oil · crude to Halul Island, associated gas to Mesaieed's NGL plant" },
  { id: "halul-tanks", name: "Halul Island crude tank farm", kind: "storage", lat: 25.672, lon: 52.408, where: "sea", detail: "Crude from Idd El Shargi and Bul Hanine, stored for export" },
  { id: "halul-moorings", name: "Halul Island export moorings", kind: "terminal", lat: 25.656, lon: 52.44, where: "sea", detail: "Single-point moorings: VLCC and Suezmax crude loading" },
  { id: "halul-base", name: "Halul Island base and heliport", kind: "base", lat: 25.678, lon: 52.399, where: "sea", depot: true, detail: "Offshore base: crew flights from Doha, field boats to Idd El Shargi and Bul Hanine" },
];

// On land: Mesaieed (refinery, NGL, crude terminal), the Dukhan field (gathering stations, well pads, the pump station
// at the head of the lines to Mesaieed) and Doha (the crew heliport, the vendor's service centre, sales gas, fuel).
const ONSHORE = [
  { id: "msd-refinery", name: "Mesaieed refinery", kind: "processing", lat: 24.98, lon: 51.555, where: "land", detail: "Crude and condensate to gasoline, diesel, jet and LPG · fuels to Doha by road tanker" },
  { id: "msd-ngl", name: "Mesaieed NGL plant", kind: "processing", lat: 24.998, lon: 51.54, where: "land", detail: "Propane, butane and condensate from Dukhan's gas and the offshore associated gas" },
  { id: "msd-tank-farm", name: "Mesaieed crude terminal and tank farm", kind: "storage", lat: 24.96, lon: 51.56, where: "land", detail: "Dukhan crude in from the cross-country line · out to tankers at the moorings" },
  { id: "msd-base", name: "Mesaieed store and maintenance base", kind: "base", lat: 24.988, lon: 51.52, where: "land", depot: true, detail: "Control valve trims, E-112 gasket kits and F-201 furnace tubes · Mesaieed crews" },
  { id: "msd-moorings", name: "Mesaieed crude export moorings", kind: "terminal", lat: 24.935, lon: 51.64, where: "sea", detail: "Single-point moorings for Dukhan crude and fuel oil tankers" },
  { id: "dk-base", name: "Dukhan field operations base", kind: "base", lat: 25.415, lon: 50.8, where: "land", depot: true, detail: "Well services, gathering and pipeline crews for the onshore field" },
  { id: "dk-khatiyah", name: "Khatiyah gathering station", kind: "wells", lat: 25.45, lon: 50.815, where: "land", detail: "North Dukhan: separation, crude to the pump station, gas to the NGL lines" },
  { id: "dk-fahahil", name: "Fahahil gathering station", kind: "wells", lat: 25.33, lon: 50.815, where: "land", detail: "Central Dukhan: separation and water treatment, crude to the pump station" },
  { id: "dk-jaleha", name: "Jaleha gathering station", kind: "wells", lat: 25.2, lon: 50.82, where: "land", detail: "South Dukhan: separation, gas compression for the NGL lines" },
  { id: "dk-pad-114", name: "Dukhan well pad DK-114", kind: "wells", lat: 25.39, lon: 50.835, where: "land", detail: "4 oil producers on gas lift" },
  { id: "dk-pad-262", name: "Dukhan well pad DK-262", kind: "wells", lat: 25.26, lon: 50.81, where: "land", detail: "3 oil producers and a water injector" },
  { id: "dk-pump-station", name: "Dukhan crude and NGL pump station", kind: "pipeline", lat: 25.24, lon: 50.88, where: "land", detail: "Head of the cross-country lines to Mesaieed: crude and NGL across the peninsula" },
  { id: "doha-heliport", name: "Doha heliport · offshore crew flights", kind: "base", lat: 25.261, lon: 51.565, where: "land", detail: "Gulf Rotary Aviation's 3 medium twins: 07:00 and 14:30, 08:15 on weekdays (SVC-2024-07)" },
  { id: "rhein-doha", name: "Rhein Turbomachinery service centre, Doha", kind: "base", lat: 25.205, lon: 51.44, where: "land", depot: true, detail: "Field engineer team A, 4 h to Ras Laffan · consignment store with the hot-gas-path blade set" },
  { id: "ras-abu-fontas", name: "Ras Abu Fontas power and water", kind: "utility", lat: 25.205, lon: 51.612, where: "land", tab: "accounts", record: "BY-1008", detail: "Doha Power Holdings: domestic sales gas from Ras Laffan under GSA-2015-01" },
  { id: "doha-fuel-depot", name: "Doha fuel depot, Industrial Area", kind: "storage", lat: 25.193, lon: 51.426, where: "land", detail: "Diesel, gasoline and LPG by road tanker from Mesaieed" },
];

const sites = [...RAS_LAFFAN, ...OFFSHORE, ...ONSHORE];

// Pipelines run in the direction the product flows (the pulses follow the path). Sea routes stay in the sea between
// their first and last two points; land routes stay on land; road traffic reuses QNBN's road segments.
const routes = [
  // Subsea: the North Field's trunklines to the Ras Laffan landfall, the infield lines, the eastern oil fields to Halul.
  { id: "pl07-trunkline", name: "PL-07 trunkline · NFA-07 to Ras Laffan (32-inch)", kind: "subsea pipeline", where: "sea", flow: true,
    path: [[51.8, 26.15], [51.75, 26.105], [51.7, 26.06], [51.65, 26.027], [51.6, 25.995], [51.545, 25.965], [51.515, 25.951], [51.511, 25.943]] },
  { id: "nfb-trunkline", name: "North Field B trunkline to Ras Laffan", kind: "subsea pipeline", where: "sea", flow: true,
    path: [[52.065, 26.44], [52.012, 26.392], [51.962, 26.345], [51.905, 26.3], [51.8, 26.26], [51.72, 26.22], [51.68, 26.13], [51.62, 26.06], [51.57, 26.01], [51.53, 25.975], [51.507, 25.953], [51.505, 25.945]] },
  { id: "nfc-trunkline", name: "North Field C trunkline to Ras Laffan", kind: "subsea pipeline", where: "sea", flow: true,
    path: [[52.268, 26.33], [52.198, 26.282], [52.118, 26.232], [52.02, 26.175], [51.92, 26.12], [51.8, 26.065], [51.7, 26.02], [51.62, 25.985], [51.56, 25.958], [51.523, 25.949], [51.517, 25.942]] },
  { id: "nfa-infield", name: "North Field A infield lines to the NFP-01 riser hub", kind: "infield flowline", where: "sea", flow: true,
    path: [[51.835, 26.205], [51.765, 26.185], [51.732, 26.128], [51.76, 26.095], [51.818, 26.138]] },
  { id: "idd-el-shargi-crude", name: "Idd El Shargi to Halul crude line", kind: "subsea pipeline", where: "sea", flow: true,
    path: [[52.3, 25.5], [52.335, 25.56], [52.37, 25.615], [52.4, 25.66], [52.406, 25.669]] },
  { id: "bul-hanine-crude", name: "Bul Hanine to Halul crude line", kind: "subsea pipeline", where: "sea", flow: true,
    path: [[52.6, 25.45], [52.54, 25.53], [52.48, 25.6], [52.43, 25.65], [52.411, 25.668]] },
  { id: "offshore-gas-mesaieed", name: "Associated gas line · Halul to Mesaieed NGL", kind: "subsea pipeline", where: "sea", flow: true,
    path: [[52.402, 25.665], [52.3, 25.6], [52.05, 25.42], [51.85, 25.25], [51.72, 25.1], [51.66, 24.99], [51.62, 24.962], [51.585, 24.958], [51.545, 24.995]] },
  // On land: Dukhan's gathering lines, the cross-country lines to Mesaieed, sales gas from Ras Laffan to Doha.
  { id: "dukhan-gathering", name: "Dukhan field gathering lines", kind: "pipeline", where: "land", flow: true,
    path: [[50.815, 25.45], [50.835, 25.39], [50.815, 25.33], [50.81, 25.26], [50.82, 25.2], [50.85, 25.215], [50.88, 25.24]] },
  { id: "dukhan-mesaieed", name: "Dukhan to Mesaieed crude and NGL lines", kind: "pipeline", where: "land", flow: true,
    path: [[50.88, 25.24], [50.95, 25.2], [51.05, 25.15], [51.15, 25.1], [51.25, 25.06], [51.35, 25.03], [51.45, 25.01], [51.5, 25.0], [51.535, 24.99], [51.556, 24.965]] },
  { id: "sales-gas", name: "Sales gas line · Ras Laffan to Doha's power plants", kind: "pipeline", where: "land", flow: true,
    path: [[51.553, 25.897], [51.53, 25.86], [51.515, 25.8], [51.5, 25.72], [51.485, 25.64], [51.46, 25.54], [51.45, 25.44], [51.455, 25.34], [51.48, 25.26], [51.54, 25.225], [51.59, 25.21], [51.612, 25.205]] },
  // Shipping: LNG carriers out of and into Ras Laffan, crude from Halul, Mesaieed and Al Shaheen, the harbour run.
  { id: "lng-export-lane", name: "LNG export lane · Ras Laffan to Hormuz", kind: "shipping lane", where: "sea",
    path: [[51.572, 25.93], [51.574, 25.946], [51.62, 25.985], [51.72, 26.012], [51.9, 26.02], [52.15, 26.035], [52.45, 26.07], [52.8, 26.15], [53.15, 26.26]] },
  { id: "lng-arrivals-lane", name: "LNG arrivals lane · Hormuz to Ras Laffan", kind: "shipping lane", where: "sea",
    path: [[53.15, 26.18], [52.8, 26.075], [52.45, 25.995], [52.15, 25.965], [51.9, 25.965], [51.76, 25.975], [51.7, 25.985], [51.63, 25.968], [51.585, 25.95], [51.566, 25.93]] },
  { id: "rl-harbour", name: "Ras Laffan harbour · pilot and tugs", kind: "harbour route", where: "sea",
    path: [[51.72, 25.985], [51.66, 25.972], [51.61, 25.958], [51.585, 25.948], [51.57, 25.932]] },
  { id: "halul-crude-lane", name: "Crude export lane · Halul Island", kind: "shipping lane", where: "sea",
    path: [[52.44, 25.656], [52.52, 25.69], [52.7, 25.77], [52.95, 25.86], [53.15, 25.94]] },
  { id: "mesaieed-lane", name: "Tanker lane · Mesaieed", kind: "shipping lane", where: "sea",
    path: [[51.592, 24.945], [51.64, 24.935], [51.8, 24.975], [52.1, 25.095], [52.5, 25.25], [52.9, 25.4], [53.15, 25.48]] },
  { id: "al-shaheen-lane", name: "Crude offloading lane · Al Shaheen", kind: "shipping lane", where: "sea",
    path: [[51.905, 26.56], [52.0, 26.6], [52.3, 26.66], [52.7, 26.68], [53.15, 26.66]] },
  // Offshore logistics: supply runs from Ras Laffan (out through the outer harbour's east entrance), the standby vessel.
  { id: "osv-north-field-a", name: "Supply run · Ras Laffan to North Field A", kind: "supply route", where: "sea",
    path: [[51.593, 25.912], [51.603, 25.913], [51.62, 25.915], [51.645, 25.918], [51.672, 25.928], [51.71, 26.0], [51.752, 26.088], [51.727, 26.121], [51.758, 26.178], [51.794, 26.144], [51.813, 26.133], [51.829, 26.199]] },
  { id: "osv-north-fields-bc", name: "Supply run · Ras Laffan to North Fields B and C", kind: "supply route", where: "sea",
    path: [[51.593, 25.912], [51.603, 25.913], [51.62, 25.915], [51.645, 25.918], [51.672, 25.928], [51.8, 26.02], [51.88, 26.12], [51.9, 26.292], [51.955, 26.338], [52.005, 26.384], [52.058, 26.432], [52.26, 26.322], [52.192, 26.275], [52.112, 26.225]] },
  { id: "standby-watch", name: "Standby vessel watch · NFA-07, NFP-01, NFQ-01", kind: "standby circuit", where: "sea",
    path: [[51.79, 26.162], [51.845, 26.158], [51.85, 26.128], [51.8, 26.128], [51.79, 26.162]] },
  { id: "halul-field-boat", name: "Field boat · Halul to Idd El Shargi and Bul Hanine", kind: "supply route", where: "sea",
    path: [[52.396, 25.676], [52.385, 25.645], [52.31, 25.507], [52.45, 25.47], [52.592, 25.455]] },
  // Crew helicopters from Doha heliport, the infield shuttle.
  { id: "heli-north-field", name: "Crew flights · Doha heliport to NFQ-01", kind: "flight path", where: "air",
    path: [[51.565, 25.261], [51.585, 25.42], [51.64, 25.7], [51.72, 25.96], [51.8, 26.1], [51.832, 26.146]] },
  { id: "heli-infield", name: "Infield shuttle · North Field platforms", kind: "flight path", where: "air",
    path: [[51.832, 26.146], [51.76, 26.095], [51.905, 26.3], [52.012, 26.392], [52.268, 26.33], [52.198, 26.282], [52.118, 26.232], [51.832, 26.146]] },
  { id: "heli-halul", name: "Crew flights · Doha heliport to Halul Island", kind: "flight path", where: "air",
    path: [[51.565, 25.261], [51.9, 25.42], [52.2, 25.58], [52.399, 25.678]] },
  // Roads: fuels to Doha, jet fuel to the airport, engineers and the vendor to Ras Laffan, crews to Dukhan, plant roads.
  { id: "road-mesaieed-doha", name: "Road tankers · Mesaieed to Doha", kind: "road", where: "land", via: ["-WK-MSD-01", "WK-IA-01"] },
  { id: "road-ras-laffan-hia", name: "Jet fuel tankers · Ras Laffan to HIA", kind: "road", where: "land", via: ["-KH-RL-01", "-LUS-KH-01", "LUS-WB-02", "WB-MS-01", "MS-HIA-01"] },
  { id: "road-al-khor-rl", name: "Al Khor to Ras Laffan · on-call engineers", kind: "road", where: "land", via: ["KH-RL-01"] },
  { id: "road-doha-rl", name: "Doha to Ras Laffan · vendor field service", kind: "road", where: "land", via: ["IA-RY-01", "-LUS-RY-01", "LUS-KH-01", "KH-RL-01"] },
  { id: "road-dukhan", name: "Dukhan Road · Doha to Dukhan", kind: "road", where: "land", via: ["RY-SH-01", "SH-DK-01"] },
  { id: "dukhan-field-road", name: "Dukhan field road", kind: "road", where: "land",
    path: [[50.806, 25.415], [50.822, 25.448], [50.842, 25.392], [50.822, 25.332], [50.817, 25.262], [50.827, 25.202], [50.857, 25.222], [50.886, 25.243]] },
  { id: "rl-plant-road", name: "Ras Laffan plant road · warehouse, trains, berths", kind: "road", where: "land",
    path: [[51.52, 25.896], [51.524, 25.903], [51.526, 25.9095], [51.535, 25.9145], [51.545, 25.915], [51.556, 25.9155], [51.57, 25.915], [51.585, 25.9125], [51.592, 25.9118]] },
];

// What moves: the carriers of the cargo programme (inbound in arrival order, outbound by sailing date), tankers off
// Halul, Mesaieed and Al Shaheen, the chartered supply vessels and helicopters, road tankers, engineers and crews.
const SUPPLY = { tab: "contracts", record: "SVC-2025-04" };
const HELI = { tab: "contracts", record: "SVC-2024-07" };
const movers = [
  { id: "mv-je-26-047", label: "Abu Samra Light · JE-26-047", kind: "lng-carrier", route: "lng-arrivals-lane", minutes: 50, offset: 0.86, tab: "cargoes", record: "JE-26-047" },
  { id: "mv-gg-26-079", label: "Umm Salal Voyager · GG-26-079", kind: "lng-carrier", route: "lng-arrivals-lane", minutes: 50, offset: 0.74, tab: "cargoes", record: "GG-26-079" },
  { id: "mv-he-26-114", label: "Al Wakrah Dawn · HE-26-114", kind: "lng-carrier", route: "lng-arrivals-lane", minutes: 50, offset: 0.62, tab: "cargoes", record: "HE-26-114" },
  { id: "mv-he-26-121", label: "Al Ghariya Moon · HE-26-121", kind: "lng-carrier", route: "lng-arrivals-lane", minutes: 50, offset: 0.48, tab: "cargoes", record: "HE-26-121" },
  { id: "mv-yd-26-040", label: "Simaisma Wave · YD-26-040", kind: "lng-carrier", route: "lng-arrivals-lane", minutes: 50, offset: 0.34, tab: "cargoes", record: "YD-26-040" },
  { id: "mv-ke-26-052", label: "Fuwairit Dawn · KE-26-052", kind: "lng-carrier", route: "lng-arrivals-lane", minutes: 50, offset: 0.2, tab: "cargoes", record: "KE-26-052" },
  { id: "mv-he-26-117", label: "Al Thuraya Star · HE-26-117", kind: "lng-carrier", route: "lng-arrivals-lane", minutes: 50, offset: 0.06, tab: "cargoes", record: "HE-26-117" },
  { id: "mv-on-26-044", label: "Ulsan Pioneer · ON-26-044", kind: "tanker", route: "lng-export-lane", minutes: 50, offset: 0.4, tab: "cargoes", record: "ON-26-044" },
  { id: "mv-kp-26-198", label: "Al Khor Glory · KP-26-198", kind: "lng-carrier", route: "lng-export-lane", minutes: 50, offset: 0.72, tab: "cargoes", record: "KP-26-198" },
  { id: "mv-yd-26-037", label: "Al Karaana Pearl · YD-26-037", kind: "lng-carrier", route: "lng-export-lane", minutes: 50, offset: 0.88, tab: "cargoes", record: "YD-26-037" },
  { id: "mv-halul-vlcc", label: "VLCC · Halul crude", kind: "tanker", route: "halul-crude-lane", minutes: 70, offset: 0.2 },
  { id: "mv-halul-suezmax", label: "Suezmax · Halul crude", kind: "tanker", route: "halul-crude-lane", minutes: 70, offset: 0.65 },
  { id: "mv-msd-crude", label: "Suezmax · Dukhan crude", kind: "tanker", route: "mesaieed-lane", minutes: 70, offset: 0.3 },
  { id: "mv-msd-products", label: "LR1 · Mesaieed gasoil", kind: "tanker", route: "mesaieed-lane", minutes: 70, offset: 0.75 },
  { id: "mv-shaheen-shuttle", label: "Shuttle tanker · Al Shaheen", kind: "tanker", route: "al-shaheen-lane", minutes: 60, offset: 0.5 },
  { id: "mv-tug-laffan-4", label: "Tug Laffan 4 · pilot run", kind: "tug", route: "rl-harbour", minutes: 12, offset: 0.3, back: true, tab: "contracts", record: "MSA-2023-04" },
  { id: "mv-osv-falcon", label: "Dhow Bay Falcon · PSV", kind: "supply-vessel", route: "osv-north-field-a", minutes: 45, offset: 0.1, back: true, ...SUPPLY },
  { id: "mv-osv-hamour", label: "Dhow Bay Hamour · PSV", kind: "supply-vessel", route: "osv-north-field-a", minutes: 45, offset: 0.6, back: true, ...SUPPLY },
  { id: "mv-osv-oryx", label: "Dhow Bay Oryx · PSV", kind: "supply-vessel", route: "osv-north-fields-bc", minutes: 60, offset: 0.25, back: true, ...SUPPLY },
  { id: "mv-osv-kingfish", label: "Dhow Bay Kingfish · PSV", kind: "supply-vessel", route: "osv-north-fields-bc", minutes: 60, offset: 0.75, back: true, ...SUPPLY },
  { id: "mv-osv-guardian", label: "Dhow Bay Guardian · standby", kind: "standby-vessel", route: "standby-watch", minutes: 14, offset: 0, ...SUPPLY },
  { id: "mv-halul-boat", label: "Halul field boat", kind: "supply-vessel", route: "halul-field-boat", minutes: 35, offset: 0.4, back: true },
  { id: "mv-heli-701", label: "GR 701 · 07:00 crew change", kind: "helicopter", route: "heli-north-field", minutes: 16, offset: 0.05, back: true, ...HELI },
  { id: "mv-heli-703", label: "GR 703 · 14:30 crew change", kind: "helicopter", route: "heli-north-field", minutes: 16, offset: 0.55, back: true, ...HELI },
  { id: "mv-heli-702", label: "GR 702 · infield shuttle", kind: "helicopter", route: "heli-infield", minutes: 20, offset: 0.3, ...HELI },
  { id: "mv-heli-halul", label: "Halul crew flight", kind: "helicopter", route: "heli-halul", minutes: 18, offset: 0.2, back: true },
  { id: "mv-mt-2214", label: "MT-2214 · diesel", kind: "tanker-truck", route: "road-mesaieed-doha", minutes: 16, offset: 0.1, back: true },
  { id: "mv-mt-2231", label: "MT-2231 · gasoline", kind: "tanker-truck", route: "road-mesaieed-doha", minutes: 16, offset: 0.45, back: true },
  { id: "mv-mt-2259", label: "MT-2259 · LPG", kind: "tanker-truck", route: "road-mesaieed-doha", minutes: 16, offset: 0.8, back: true },
  { id: "mv-jt-0912", label: "JT-0912 · Jet A-1 to HIA", kind: "tanker-truck", route: "road-ras-laffan-hia", minutes: 26, offset: 0.2, back: true },
  { id: "mv-jt-0915", label: "JT-0915 · Jet A-1 to HIA", kind: "tanker-truck", route: "road-ras-laffan-hia", minutes: 26, offset: 0.7, back: true },
  { id: "mv-engineer-k401", label: "Rajesh Iyer · on call, K-401", kind: "service-van", route: "road-al-khor-rl", minutes: 9, offset: 0.35 },
  { id: "mv-rhein-team-a", label: "Rhein FE team A · K-401", kind: "service-van", route: "road-doha-rl", minutes: 24, offset: 0.15 },
  { id: "mv-dukhan-bus", label: "Crew bus D-14 · Dukhan", kind: "bus", route: "road-dukhan", minutes: 20, offset: 0.4, back: true },
  { id: "mv-dukhan-wells", label: "Well services W-07", kind: "service-van", route: "dukhan-field-road", minutes: 12, offset: 0.2, back: true },
  { id: "mv-hotshot-k401", label: "Hot-shot · K-401 bearing set", kind: "truck", route: "rl-plant-road", minutes: 6, offset: 0, back: true, tab: "inventory", record: "SP-K401-BRG" },
];

// Areas: the gas and oil fields, Halul's terminal, Ras Laffan's industrial city, port and anchorage, Dukhan, Mesaieed.
const zones = [
  { id: "north-field", name: "North Field · blocks A, B and C", kind: "gas field", color: "#f472b6",
    ring: [[51.68, 26.04], [51.95, 26.0], [52.33, 26.14], [52.36, 26.4], [52.12, 26.5], [51.85, 26.42], [51.66, 26.22], [51.68, 26.04]] },
  { id: "al-shaheen-field", name: "Al Shaheen oil field", kind: "oil field", color: "#f472b6",
    ring: [[51.8, 26.5], [52.05, 26.5], [52.08, 26.64], [51.82, 26.66], [51.8, 26.5]] },
  { id: "eastern-oil-fields", name: "Idd El Shargi and Bul Hanine oil fields", kind: "oil field", color: "#f472b6",
    ring: [[52.22, 25.43], [52.68, 25.37], [52.72, 25.52], [52.33, 25.58], [52.22, 25.43]] },
  { id: "halul-terminal", name: "Halul Island terminal", kind: "terminal", color: "#2dd4bf",
    ring: [[52.385, 25.655], [52.425, 25.645], [52.455, 25.66], [52.43, 25.69], [52.39, 25.69], [52.385, 25.655]] },
  { id: "ras-laffan-city", name: "Ras Laffan Industrial City", kind: "industrial city", color: "#38bdf8",
    ring: [[51.49, 25.855], [51.575, 25.855], [51.578, 25.89], [51.598, 25.893], [51.6, 25.94], [51.555, 25.948], [51.49, 25.952], [51.49, 25.855]] },
  { id: "ras-laffan-port", name: "Ras Laffan port and harbour", kind: "port", color: "#2dd4bf",
    ring: [[51.548, 25.92], [51.6, 25.893], [51.66, 25.893], [51.67, 25.935], [51.62, 25.955], [51.555, 25.955], [51.548, 25.92]] },
  { id: "ras-laffan-anchorage", name: "Ras Laffan anchorage", kind: "anchorage", color: "#f8fafc",
    ring: [[51.68, 25.968], [51.77, 25.968], [51.77, 26.003], [51.68, 26.003], [51.68, 25.968]] },
  { id: "dukhan-field", name: "Dukhan field", kind: "oil field", color: "#a3e635",
    ring: [[50.79, 25.08], [50.87, 25.08], [50.9, 25.25], [50.87, 25.47], [50.8, 25.48], [50.78, 25.3], [50.79, 25.08]] },
  { id: "mesaieed-city", name: "Mesaieed Industrial City", kind: "industrial city", color: "#c084fc",
    ring: [[51.49, 24.945], [51.587, 24.94], [51.6, 24.99], [51.565, 25.02], [51.49, 25.02], [51.49, 24.945]] },
];

export default { views, kinds, sites, routes, movers, zones };
