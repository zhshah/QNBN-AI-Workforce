// Energy & Power (Al Thuraya Power): its live map, the value chain on Azure Maps (server/edition-map.js reads it).
// Generation (the Ras Abu Fontas, Umm Al Houl and Mesaieed CCGTs, the Al Kharsaah PV plant) through the 400, 220 and
// 132 kV grid to the primary substations and the critical customers, with the control centres, the crew depots, the live
// cable faults and the crews on the move. Plant outlines, substation sites and the 400/220 kV corridors follow
// OpenStreetMap (© OpenStreetMap contributors, ODbL), simplified.

const land = (id, name, kind, lat, lon, more = {}) => ({ id, name, kind, lat, lon, where: "land", ...more });
const sub = (id, name, kind, lat, lon, detail) => land(id, name, kind, lat, lon, { tab: "substations", detail });
const gen = (id, name, kind, lat, lon, detail) => land(id, name, kind, lat, lon, { tab: "generation", detail });
const account = (id, name, lat, lon, detail) => land(id, name, "customer", lat, lon, { tab: "accounts", detail });
const fault = (id, name, lat, lon, detail) => land(id, name, "fault", lat, lon, { tab: "outages", detail });

const views = [
  { id: "qatar", label: "Qatar grid", center: [51.21, 25.36], zoom: 8.2, pitch: 35, bearing: 0 },
  { id: "doha", label: "Doha substations", center: [51.485, 25.315], zoom: 11.3, pitch: 50, bearing: -20 },
  { id: "wakrah", label: "Al Wakrah & Umm Al Houl", center: [51.598, 25.152], zoom: 12.6, pitch: 55, bearing: 15 },
  { id: "raf", label: "Ras Abu Fontas plant", center: [51.6148, 25.2045], zoom: 14.8, pitch: 60, bearing: 30 },
  { id: "kharsaah", label: "Al Kharsaah solar", center: [51.0148, 25.2389], zoom: 13.8, pitch: 55, bearing: -20 },
  { id: "lusail", label: "Lusail North fault", center: [51.492, 25.436], zoom: 13.6, pitch: 55, bearing: -15 },
];

const kinds = {
  plant: { label: "Gas power plant block", color: "#ff4fd8", beam: true },
  turbine: { label: "Gas or steam turbine", color: "#ffa6f0", beam: false },
  solar: { label: "Solar PV block", color: "#c8ff2e", beam: false },
  ss400: { label: "400 kV substation", color: "#a66bff", beam: true },
  ss220: { label: "220/132 kV substation", color: "#5c8dff", beam: false },
  ss132: { label: "132/11 kV primary substation", color: "#2ee6ff", beam: false },
  control: { label: "Control centre", color: "#ffffff", beam: true },
  depot: { label: "Crew depot and stores", color: "#3dff8f", beam: false },
  customer: { label: "Critical customer", color: "#fff59d", beam: false },
  fault: { label: "Cable fault, crew working", color: "#ff5c8a", beam: false },
};

const sites = [
  // The 400 kV backbone and the 220 kV bulk supply points.
  sub("SS-RAF", "Ras Abu Fontas 400 kV", "ss400", 25.2045, 51.6112, "400/220 kV · 4 × 500 MVA · the Ras Abu Fontas power and water plant's grid connection"),
  sub("SS-UAH", "Umm Al Houl 400 kV", "ss400", 25.115, 51.6048, "400 kV · 9 × 330 MVA generator step-up · Block 2 at half output since GT21 tripped"),
  sub("SS-KHR", "Al Kharsaah 400 kV", "ss400", 25.2257, 51.0145, "400/33 kV · 4 × 250 MVA · exports the 800 MW PV plant · output down after the dust storm"),
  sub("SS-RLF", "Ras Laffan 400 kV", "ss400", 25.9027, 51.5341, "400/220 kV · 3 × 500 MVA · the northern end of the 400 kV backbone to Doha"),
  sub("SS-WBC", "West Bay Central", "ss220", 25.3208, 51.5215, "220/132/11 kV · 3 × 63 MVA · the West Bay towers, Corniche Gate Mall and district cooling"),
  sub("SS-MSI", "Mesaieed Industrial", "ss220", 24.9944, 51.5696, "220/132 kV · 3 × 125 MVA · the rolling mills, extrusions and air separation at Mesaieed"),
  sub("SS-ABH", "Abu Hamour 220 kV", "ss220", 25.2429, 51.4953, "220/132 kV · 3 × 315 MVA · Doha's southern bulk supply point"),
  // Primary substations, 132/11 kV.
  sub("SS-AWS", "Al Wakrah South", "ss132", 25.1599, 51.5903, "132/11 kV · T2 tripped on Buchholz: F11 and F13 off, Al Wakrah Bay Hospital on generators"),
  sub("SS-AWN", "Al Wakrah North", "ss132", 25.1874, 51.5893, "132/11 kV · 2 × 40 MVA · taking Al Wakrah South's transferred load"),
  sub("SS-LSN", "Lusail North", "ss132", 25.4318, 51.4918, "132/11 kV · feeder F12 faulted: Lusail Data Park back-fed from F14"),
  sub("SS-LSM", "Lusail Marina", "ss132", 25.406, 51.52, "132/11 kV · 2 × 40 MVA · RMU SF6 alarm · supplies Lusail Specialist Hospital"),
  sub("SS-MSH", "Msheireb", "ss132", 25.284, 51.5215, "132/11 kV · 3 × 63 MVA · Msheireb Downtown and its district cooling"),
  sub("SS-SAD", "Al Sadd", "ss132", 25.2888, 51.4984, "132/11 kV · 2 × 40 MVA · dissolved-gas watch on transformer T1"),
  sub("SS-MNS", "Al Mansoura", "ss132", 25.2725, 51.53, "132/11 kV · 2 × 40 MVA · Al Mansoura and Najma"),
  sub("SS-HIL", "Al Hilal", "ss132", 25.26, 51.544, "132/11 kV · 2 × 40 MVA · Al Hilal and Nuaija"),
  sub("SS-MNZ", "Al Muntazah", "ss132", 25.27, 51.514, "132/11 kV · 2 × 40 MVA · Al Muntazah"),
  sub("SS-DAF", "Al Dafna", "ss132", 25.327, 51.529, "132/11 kV · 3 × 63 MVA · West Bay towers and hotels, 84% of firm capacity"),
  sub("SS-ONZ", "Onaiza", "ss132", 25.3433, 51.5196, "132/11 kV · 2 × 40 MVA · Onaiza"),
  sub("SS-LGT", "Legtaifiya", "ss132", 25.3567, 51.5084, "132/11 kV · 2 × 40 MVA · Legtaifiya and Katara Hills"),
  sub("SS-PRL", "The Pearl", "ss132", 25.3708, 51.55, "132/11 kV · 3 × 63 MVA · partial discharge on the 11 kV switchboard"),
  sub("SS-KHS", "Al Kheesa", "ss132", 25.4338, 51.4545, "132/11 kV · 2 × 40 MVA · Al Kheesa and its logistics park"),
  sub("SS-UMS", "Umm Salal", "ss132", 25.4534, 51.3981, "132/11 kV · 2 × 40 MVA · Umm Salal and Bayan Data Centres"),
  sub("SS-GHR", "Al Gharrafa", "ss132", 25.336, 51.443, "132/11 kV · feeder F4 faulted: 310 customers still off"),
  sub("SS-RYN", "Al Rayyan", "ss132", 25.293, 51.424, "132/11 kV · 3 × 40 MVA · Al Rayyan and Rayyan Gate Mall, 83% of firm capacity"),
  sub("SS-WAB", "Al Waab", "ss132", 25.2643, 51.4649, "132/11 kV · 2 × 40 MVA · Al Waab, 88% of firm capacity"),
  sub("SS-EDC", "Education City", "ss132", 25.3236, 51.4314, "132/11 kV · 2 × 63 MVA · T1 cooling fans failed, running on natural cooling (ONAN)"),
  sub("SS-MTH", "Muaither", "ss132", 25.2645, 51.41, "132/11 kV · 2 × 40 MVA · Muaither and its community school"),
  sub("SS-IND", "Industrial Area", "ss132", 25.196, 51.442, "132/11 kV · 3 × 63 MVA · near its firm capacity (96%)"),
  sub("SS-WKR", "Al Wukair", "ss132", 25.143, 51.515, "132/11 kV · 2 × 40 MVA · Al Wukair, the e-bus depot and the glass works"),
  sub("SS-MSD", "Mesaieed Town", "ss132", 24.996, 51.547, "132/11 kV · 2 × 40 MVA · Mesaieed town"),
  sub("SS-HPT", "Hamad Port", "ss132", 25.025, 51.59, "132/11 kV · 2 × 63 MVA · T2 out for planned tap-changer maintenance (N-1)"),
  sub("SS-HIA", "Hamad Airport South", "ss132", 25.248, 51.605, "132/11 kV · 3 × 63 MVA · Hamad International Airport and Airport City"),
  sub("SS-THM", "Al Thumama", "ss132", 25.232, 51.546, "132/11 kV · 2 × 40 MVA · Al Thumama"),
  sub("SS-DUH", "Al Duhail", "ss132", 25.3424, 51.4694, "132/11 kV · 2 × 40 MVA · Al Duhail"),
  sub("SS-AKH", "Al Khor", "ss132", 25.6796, 51.4964, "132/11 kV · 2 × 40 MVA · Al Khor town, workforce housing and the hydroponic farms"),
  sub("SS-SMS", "Simaisma", "ss132", 25.5735, 51.4825, "132/11 kV · 2 × 40 MVA · Simaisma and its beach resort"),
  sub("SS-DKN", "Dukhan", "ss132", 25.405, 50.799, "132/11 kV · 2 × 40 MVA · Dukhan and the Gharbiya compound"),
  sub("SS-SHM", "Madinat Al Shamal", "ss132", 26.115, 51.212, "132/11 kV · 2 × 20 MVA · Madinat Al Shamal and the far north"),
  // Ras Abu Fontas power and water plant: two 940 MW combined-cycle blocks.
  gen("RAF-B1", "Ras Abu Fontas Block 1", "plant", 25.209, 51.616, "940 MW combined cycle (GT11, GT12, ST10) · power and desalinated water"),
  gen("RAF-GT12", "Ras Abu Fontas GT12", "turbine", 25.2105, 51.6145, "Gas turbine · 315 MW · Block 1"),
  gen("RAF-ST10", "Ras Abu Fontas ST10", "turbine", 25.2075, 51.618, "Steam turbine · 310 MW · Block 1"),
  gen("RAF-B2", "Ras Abu Fontas Block 2", "plant", 25.1995, 51.6165, "940 MW combined cycle (GT21, GT22, ST20) · power and desalinated water"),
  gen("RAF-GT21", "Ras Abu Fontas GT21", "turbine", 25.201, 51.615, "Gas turbine · 315 MW · Block 2"),
  // Mesaieed: two 1,000 MW combined-cycle blocks.
  gen("MES-B1", "Mesaieed Block 1", "plant", 24.9752, 51.5781, "1,000 MW combined cycle (GT11, GT12, ST10)"),
  gen("MES-GT11", "Mesaieed GT11", "turbine", 24.976, 51.5788, "Gas turbine · 335 MW · Block 1"),
  gen("MES-GT12", "Mesaieed GT12", "turbine", 24.9748, 51.577, "Gas turbine · 335 MW · Block 1"),
  gen("MES-ST10", "Mesaieed ST10", "turbine", 24.9763, 51.5797, "Steam turbine · 330 MW · Block 1"),
  gen("MES-B2", "Mesaieed Block 2", "plant", 24.9735, 51.5801, "1,000 MW combined cycle (GT21, GT22, ST20)"),
  gen("MES-GT21", "Mesaieed GT21", "turbine", 24.974, 51.5812, "Gas turbine · 335 MW · Block 2"),
  gen("MES-BSD", "Mesaieed black-start diesels", "turbine", 24.9727, 51.5795, "8 MW black-start diesels · DG2 failed its monthly start test"),
  // Umm Al Houl power and water plant: three 840 MW blocks (Block 3 in overhaul).
  gen("UAH-B2", "Umm Al Houl Block 2", "plant", 25.115, 51.6125, "840 MW combined cycle · GT21 tripped, the block at half output · power and water"),
  gen("UAH-GT11", "Umm Al Houl GT11", "turbine", 25.1162, 51.608, "Gas turbine · 280 MW · Block 1"),
  gen("UAH-GT12", "Umm Al Houl GT12", "turbine", 25.1138, 51.608, "Gas turbine · 280 MW · Block 1 · inlet filter ΔP high after the dust"),
  gen("UAH-GT22", "Umm Al Houl GT22", "turbine", 25.1162, 51.614, "Gas turbine · 280 MW · Block 2 · carrying the block since GT21 tripped"),
  // Al Kharsaah PV plant: 8 blocks of 100 MW on single-axis trackers.
  gen("KHR-PV-B1", "Al Kharsaah PV block 1", "solar", 25.246, 51.0027, "100 MW on single-axis trackers · 81 MW now"),
  gen("KHR-PV-B2", "Al Kharsaah PV block 2", "solar", 25.246, 51.0107, "100 MW on single-axis trackers · 80 MW now"),
  gen("KHR-PV-B3", "Al Kharsaah PV block 3", "solar", 25.246, 51.0188, "100 MW on single-axis trackers · 64 MW now · robots on an extra dust cycle"),
  gen("KHR-PV-B4", "Al Kharsaah PV block 4", "solar", 25.246, 51.0269, "100 MW on single-axis trackers · 63 MW now"),
  gen("KHR-PV-B5", "Al Kharsaah PV block 5", "solar", 25.2318, 51.0027, "100 MW on single-axis trackers · 2 inverters tripped"),
  gen("KHR-PV-B6", "Al Kharsaah PV block 6", "solar", 25.2318, 51.0107, "100 MW on single-axis trackers · 2 inverters tripped"),
  gen("KHR-PV-B7", "Al Kharsaah PV block 7", "solar", 25.2318, 51.0188, "100 MW on single-axis trackers · 2 inverters tripped"),
  gen("KHR-PV-B8", "Al Kharsaah PV block 8", "solar", 25.2318, 51.0269, "100 MW on single-axis trackers · soiling ratio 0.81"),
  // Control centres.
  land("dcc", "Distribution Control Centre", "control", 25.3195, 51.528, { detail: "Al Thuraya Power's grid control in West Bay: SCADA, switching and restoration, 24/7" }),
  land("ncc", "Kahramaa National Control Centre", "control", 25.256, 51.533, { detail: "National grid dispatch on the E Ring Road: reserve margin, load forecast, switching approvals" }),
  // Field crew depots and stores: dispatched vehicles start from the nearest one.
  land("depot-westbay", "West Bay depot", "depot", 25.33, 51.516, { depot: true, detail: "Cable jointing crews 5 and 6, LV crew 4 · joint kits, relays and EV charger spares" }),
  land("depot-lusail", "Lusail depot", "depot", 25.423, 51.485, { depot: true, detail: "Cable jointing crew 3, transformer crew 2 · joint kits, RMUs, SF6 and smart meters" }),
  land("depot-wakrah", "Al Wakrah depot", "depot", 25.168, 51.578, { depot: true, detail: "Cable jointing crew 1 · RMUs, distribution transformers and the 1,000 kVA mobile generator" }),
  land("depot-mesaieed", "Mesaieed central stores", "depot", 24.987, 51.56, { depot: true, detail: "Strategic spares: 40 MVA transformer, 145 kV bushings, 132 kV breakers and transformer oil" }),
  land("depot-kharsaah", "Al Kharsaah O&M base", "depot", 25.2262, 51.008, { depot: true, detail: "Sahra Solar Services · inverter modules, string fuses and cleaning-robot batteries" }),
  // Critical customers: hospitals, water, sewage, emergency services and data centres.
  account("AC-20042", "Al Wakrah Bay Hospital", 25.154, 51.596, "Critical customer · 9.5 MVA on Al Wakrah South F7 · on its standby generators"),
  account("AC-20061", "Lusail Specialist Hospital", 25.4, 51.515, "Critical customer · 7.5 MVA on Lusail Marina F2 and F9 · standby generators"),
  account("AC-20069", "Al Wakrah Water Pumping Station", 25.195, 51.578, "Critical customer · 6 MVA on Al Wakrah North F6 and F10"),
  account("AC-20074", "Doha South Sewage Pumping Station", 25.185, 51.46, "Critical customer · 4.5 MVA on Industrial Area F7 and F19"),
  account("AC-20087", "Lusail Data Park", 25.448, 51.494, "Data centre · 16 MVA on Lusail North F12 and F14 · on generators until back-fed"),
  account("AC-20098", "Lusail Civil Defence Centre", 25.442, 51.499, "Emergency services · 1.6 MVA on Lusail North F5 · standby generator"),
  account("AC-20105", "Bayan Data Centres", 25.444, 51.412, "Data centre · 9 MVA on Umm Salal F3 and F8"),
  account("AC-20206", "Al Rayyan Dialysis Centre", 25.33, 51.45, "Critical customer · 1.2 MVA on Al Gharrafa F4 · on its standby generator"),
  // Live faults, where the crews are working.
  fault("OUT-26-1181", "Lusail North F12 cable fault", 25.441, 51.493, "Between RMU LN-R07 and LN-R08 · 1,240 customers · cable jointing crew 3 from the Lusail depot"),
  fault("OUT-26-1188", "Al Gharrafa F4 cable fault", 25.333, 51.447, "Between RMU GH-R03 and GH-R04 · 310 still off · cable jointing crew 6 from the West Bay depot"),
  fault("OUT-26-1186", "Umm Salal F10 transformer US-1022", 25.442, 51.401, "1,000 kVA transformer replacement · 180 off · transformer crew 2, mobile generator on site"),
];

// The 400 kV north line, also flown by the line patrol helicopter.
const NORTH_400 = [[51.5334, 25.8999], [51.5124, 25.8641], [51.5113, 25.8606], [51.51, 25.8146], [51.4764, 25.7585], [51.4705, 25.7548], [51.4635, 25.7534], [51.4606, 25.7544], [51.4628, 25.7519], [51.4367, 25.694], [51.3977, 25.6501], [51.3895, 25.6485], [51.3432, 25.605], [51.3372, 25.5222], [51.3369, 25.5063], [51.3349, 25.4894], [51.3323, 25.4535], [51.3274, 25.4308], [51.3251, 25.414], [51.3274, 25.4122], [51.338, 25.4154]];

const power = (id, name, kV, path) => ({ id, name, kind: `${kV} kV power line`, where: "land", path, flow: true });
const road = (id, name, way) => ({ id, name, kind: "road", where: "land", ...(Array.isArray(way[0]) ? { path: way } : { via: way }) });

const routes = [
  // 400 kV: generation in the south, the west and the north into Doha (flow runs from the plants to the load).
  power("tl-400-north", "400 kV Ras Laffan → Um Birka → Doha North", 400, NORTH_400),
  power("tl-400-west", "400 kV western ring: Abu Nakhla → Doha North", 400, [[51.3628, 25.1337], [51.3608, 25.1357], [51.3635, 25.1462], [51.3502, 25.1585], [51.3491, 25.1583], [51.3411, 25.1651], [51.3387, 25.1656], [51.3341, 25.171], [51.3345, 25.1737], [51.3269, 25.1913], [51.3278, 25.1929], [51.3263, 25.1926], [51.2857, 25.2868], [51.3122, 25.327], [51.3121, 25.3328], [51.3083, 25.3352], [51.3147, 25.3355], [51.3137, 25.3827], [51.3253, 25.4014], [51.3255, 25.4088], [51.3386, 25.4135]]),
  power("tl-400-lusail", "400 kV cable: Doha North → Lusail", 400, [[51.338, 25.4154], [51.3653, 25.4246], [51.3794, 25.4297], [51.4016, 25.4459], [51.4049, 25.447], [51.4143, 25.4485], [51.4396, 25.4555], [51.4453, 25.4565], [51.4683, 25.4557], [51.4685, 25.4262], [51.4909, 25.4322]]),
  power("tl-400-kharsaah", "400 kV Al Kharsaah PV export → Abu Nakhla", 400, [[51.0154, 25.2248], [51.0155, 25.1755], [51.0976, 25.1598], [51.1006, 25.1616], [51.1103, 25.1574], [51.1603, 25.1483], [51.1794, 25.1656], [51.2024, 25.1657], [51.2255, 25.178], [51.2857, 25.1869], [51.2871, 25.185], [51.2997, 25.18], [51.3064, 25.1641], [51.3605, 25.1335], [51.3612, 25.1334], [51.3625, 25.1354]]),
  power("tl-400-south", "400 kV Mesaieed → Logistics Zone → Abu Nakhla", 400, [[51.5747, 24.977], [51.5724, 24.9777], [51.5674, 24.9946], [51.5401, 25.0257], [51.5304, 25.0293], [51.5184, 25.0306], [51.5006, 25.0268], [51.4847, 25.045], [51.4623, 25.0599], [51.4152, 25.1043], [51.4021, 25.1119], [51.4003, 25.1148], [51.398, 25.1162], [51.3958, 25.1153], [51.3882, 25.1198], [51.386, 25.12], [51.3649, 25.132]]),
  power("tl-400-gcc", "400 kV GCC interconnector → Salwa (Saudi Arabia)", 400, [[51.4615, 25.0656], [51.4606, 25.0629], [51.4176, 25.033], [51.3996, 25.0013], [51.1614, 24.801], [51.067, 24.6396], [50.9444, 24.5812]]),
  power("tl-400-coast", "400 kV Umm Al Houl → Ras Abu Fontas", 400, [[51.6048, 25.115], [51.59, 25.125], [51.5734, 25.1404], [51.5756, 25.1484], [51.5792, 25.1781], [51.5727, 25.2041], [51.5747, 25.2064], [51.5903, 25.206], [51.5916, 25.2044], [51.6057, 25.1989], [51.6112, 25.2045]]),
  // 220 kV: the bulk supply points and the west.
  power("tl-220-raf-abh", "220 kV cable: Ras Abu Fontas → Doha South → Abu Hamour", 220, [[51.6112, 25.2045], [51.6059, 25.1996], [51.5934, 25.2043], [51.5919, 25.2051], [51.5903, 25.2075], [51.5744, 25.2076], [51.5308, 25.1912], [51.5268, 25.1915], [51.5239, 25.1905], [51.51, 25.217], [51.4953, 25.2429]]),
  power("tl-220-abh-wbc", "220 kV cable: Abu Hamour → West Bay Central", 220, [[51.4953, 25.2429], [51.5, 25.262], [51.505, 25.285], [51.512, 25.3], [51.515, 25.312], [51.5215, 25.3208]]),
  power("tl-220-west", "220 kV west line: Ras Laffan → Dukhan", 220, [[51.5327, 25.9021], [51.5203, 25.881], [51.4238, 25.9271], [51.3695, 25.902], [51.3549, 25.9363], [51.3404, 25.9379], [51.2816, 25.9177], [51.2316, 25.9115], [51.2803, 25.8506], [51.1713, 25.7283], [51.1023, 25.6416], [51.0713, 25.6393], [51.0704, 25.6053], [51.0663, 25.5962], [50.9938, 25.5027], [50.9704, 25.4858], [50.8682, 25.4507], [50.8362, 25.4435], [50.8282, 25.4028], [50.8125, 25.3938], [50.7986, 25.4046]]),
  // 132 kV: overhead lines out of town, cables between Doha's primary substations.
  power("tl-132-msd-wak", "132 kV Mesaieed Industrial → Al Wakrah", 132, [[51.5696, 24.9944], [51.5418, 25.0248], [51.5539, 25.0624], [51.5756, 25.1399], [51.5903, 25.1599], [51.5893, 25.1874]]),
  power("tl-132-north", "132 kV Lusail North → Simaisma → Al Khor", 132, [[51.4918, 25.4318], [51.478, 25.46], [51.462, 25.49], [51.458, 25.52], [51.468, 25.55], [51.4825, 25.5735], [51.484, 25.62], [51.4964, 25.6796]]),
  power("tl-132-shamal", "132 kV spur to Madinat Al Shamal", 132, [[51.2316, 25.9115], [51.23, 25.96], [51.22, 26.03], [51.215, 26.08], [51.212, 26.115]]),
  power("cb-132-west", "132 kV cables: Abu Hamour → Al Rayyan → Lusail", 132, [[51.4953, 25.2429], [51.4649, 25.2643], [51.41, 25.2645], [51.424, 25.293], [51.4314, 25.3236], [51.443, 25.336], [51.4694, 25.3424], [51.4545, 25.4338], [51.4918, 25.4318], [51.5, 25.418], [51.508, 25.407], [51.52, 25.406]]),
  power("cb-132-bay", "132 kV cables: West Bay Central → The Pearl", 132, [[51.5215, 25.3208], [51.529, 25.327], [51.517, 25.334], [51.5196, 25.3433], [51.5084, 25.3567], [51.528, 25.364], [51.544, 25.3645], [51.55, 25.3708]]),
  power("cb-132-east", "132 kV cables: Ras Abu Fontas → Airport → Al Sadd", 132, [[51.6112, 25.2045], [51.596, 25.209], [51.594, 25.23], [51.598, 25.245], [51.605, 25.248], [51.546, 25.232], [51.544, 25.26], [51.53, 25.2725], [51.5215, 25.284], [51.514, 25.27], [51.4984, 25.2888]]),
  power("cb-132-south", "132 kV cables: Mesaieed Town → Hamad Port → Industrial Area", 132, [[51.547, 24.996], [51.59, 25.025], [51.545, 25.09], [51.515, 25.143], [51.5239, 25.1905], [51.48, 25.193], [51.442, 25.196]]),
  // The crews' roads: from the depots to the faults and the stations.
  road("rd-lusail-f12", "Lusail depot → F12 fault → Lusail Data Park", [[51.485, 25.423], [51.488, 25.429], [51.4918, 25.4318], [51.4925, 25.437], [51.493, 25.441], [51.494, 25.448]]),
  road("rd-lusail-khor", "Al Shamal Road: Lusail → Al Khor", [[51.498, 25.415], [51.485, 25.44], [51.468, 25.47], [51.455, 25.5], [51.458, 25.53], [51.47, 25.56], [51.478, 25.6], [51.488, 25.64], [51.4955, 25.68]]),
  road("rd-lusail-ums", "Lusail → Umm Salal → Umm Salal Ali", ["LS-UMS-01", "UMS-UMA-01"]),
  road("rd-wb-gharrafa", "West Bay → Education City → Al Gharrafa", ["-RY-WB-01", "RY-GHR-01"]),
  road("rd-wb-rayyan", "West Bay depot → Al Rayyan Road → Al Rayyan", [[51.516, 25.33], [51.512, 25.32], [51.51, 25.305], [51.505, 25.292], [51.49, 25.281], [51.465, 25.283], [51.445, 25.287], [51.4305, 25.2905], [51.42, 25.29]]),
  road("rd-doha-wakrah", "Msheireb → Airport → Al Wakrah South", [[51.5262, 25.2858], [51.545, 25.28], [51.57, 25.275], [51.59, 25.27], [51.6, 25.255], [51.594, 25.24], [51.594, 25.22], [51.6, 25.2], [51.6005, 25.1705], [51.5903, 25.1599]]),
  road("rd-msd-wakrah", "Mesaieed central stores → Al Wakrah South", [[51.56, 24.987], [51.55, 24.99], [51.56, 25.03], [51.58, 25.1], [51.585, 25.14], [51.5903, 25.1599]]),
  road("rd-rayyan-dukhan", "Dukhan Road: Al Rayyan → Al Shahaniya → Dukhan", ["RY-SH-01", "SH-DK-01"]),
  road("rd-kharsaah", "Al Shahaniya → Al Kharsaah PV plant", [[51.22, 25.37], [51.17, 25.34], [51.11, 25.3], [51.06, 25.265], [51.045, 25.235], [51.032, 25.2235], [51.015, 25.2235], [51.008, 25.2255]]),
  // At Al Kharsaah and in the air.
  { id: "pv-lanes", name: "Al Kharsaah block 3: robot cleaning rows", kind: "robot lane", where: "land", path: [[51.016, 25.24], [51.016, 25.252], [51.0175, 25.252], [51.0175, 25.24], [51.019, 25.24], [51.019, 25.252], [51.0205, 25.252], [51.0205, 25.24], [51.022, 25.24], [51.022, 25.252]] },
  { id: "air-pv-drone", name: "Thermography drone survey, blocks 5 to 8", kind: "drone flight path", where: "air", path: [[50.9995, 25.229], [51.03, 25.229], [51.03, 25.233], [50.9995, 25.233], [50.9995, 25.237], [51.03, 25.237]] },
  { id: "air-line-patrol", name: "Helicopter line patrol, 400 kV north", kind: "helicopter flight path", where: "air", path: NORTH_400 },
];

const move = (id, label, kind, route, minutes, offset, more = {}) => ({ id, label, kind, route, minutes, offset, back: true, ...more });

const movers = [
  // Field crews from the depots to the faults and the alarms.
  move("m-jc3", "Jointing crew 3 · F12", "service-van", "rd-lusail-f12", 6, 0.15),
  move("m-jc6", "Jointing crew 6 · Gharrafa F4", "service-van", "rd-wb-gharrafa", 14, 0.4),
  move("m-ev", "EV charger tech · CCS2 cable", "service-van", "rd-wb-gharrafa", 14, 0.85),
  move("m-lv4", "LV crew 4 · RY-0417", "service-van", "rd-wb-rayyan", 12, 0.7),
  move("m-jc5", "Jointing crew 5 · Muaither F9", "service-van", "rd-wb-rayyan", 12, 0.25),
  move("m-tc2", "Transformer crew 2 · US-1022", "truck", "rd-lusail-ums", 10, 0.35),
  move("m-meter", "Meter tech · RF modules", "service-van", "rd-lusail-ums", 10, 0.8),
  move("m-protection", "Protection engineer · Al Khor", "service-van", "rd-lusail-khor", 22, 0.3),
  move("m-simaisma", "Technician · Simaisma", "service-van", "rd-lusail-khor", 22, 0.75),
  move("m-lc7", "Line crew 7 · Dukhan", "truck", "rd-rayyan-dukhan", 45, 0.2),
  // Al Wakrah South's transformer T2: the spare bushing, the vendor's team and fuel for the hospital's generators.
  move("m-hiab", "HIAB crane · 145 kV bushing", "truck", "rd-msd-wakrah", 16, 0.3, { record: "SP-BSH-145", tab: "inventory" }),
  move("m-bowser", "Diesel bowser · hospital", "tanker-truck", "rd-msd-wakrah", 16, 0.75),
  move("m-nordstrand", "Nordstrand team 1 · oil plant", "truck", "rd-doha-wakrah", 18, 0.45),
  move("m-sub1", "Substation crew 1 · T2", "service-van", "rd-doha-wakrah", 18, 0.9),
  move("m-jc1", "Jointing crew 1 · Al Wakrah", "service-van", "rd-doha-wakrah", 18, 0.15),
  // Al Kharsaah after the dust storm: inverter technicians, dry-brush crews, robots and the thermography drone.
  move("m-sahra", "Sahra inverter technicians", "service-van", "rd-kharsaah", 24, 0.55),
  move("m-brush", "Dry-brush crew · blocks 5-8", "service-van", "rd-kharsaah", 24, 0.1),
  move("m-robot-14", "Robot B3-R14", "robot", "pv-lanes", 20, 0),
  move("m-robot-15", "Robot B3-R15", "robot", "pv-lanes", 20, 0.33),
  move("m-robot-16", "Robot B3-R16", "robot", "pv-lanes", 20, 0.66),
  move("m-drone", "Drone · IR survey B5-B8", "drone", "air-pv-drone", 10, 0),
  // The 400 kV north line patrol.
  move("m-heli", "Line patrol · 400 kV north", "helicopter", "air-line-patrol", 30, 0.35),
];

const zones = [
  { id: "z-kharsaah", name: "Al Kharsaah PV plant · 800 MW on 10 km²", kind: "solar", color: "#c8ff2e", ring: [[51.0309, 25.2247], [51.0161, 25.2248], [51.0161, 25.2266], [51.013, 25.2266], [51.013, 25.2248], [50.9988, 25.2247], [50.9987, 25.253], [51.0309, 25.2531], [51.0309, 25.2247]] },
  { id: "z-raf", name: "Ras Abu Fontas power and water plant", kind: "plant", color: "#ff4fd8", ring: [[51.6191, 25.2121], [51.6162, 25.2133], [51.6133, 25.2134], [51.6104, 25.2131], [51.6097, 25.1958], [51.6192, 25.1957], [51.6195, 25.1982], [51.6197, 25.2008], [51.6195, 25.2084], [51.6199, 25.2115], [51.6191, 25.2121]] },
  { id: "z-uah", name: "Umm Al Houl power and water plant", kind: "plant", color: "#ff4fd8", ring: [[51.6194, 25.1177], [51.6193, 25.1115], [51.6036, 25.1115], [51.6036, 25.1177], [51.6194, 25.1177]] },
  { id: "z-mesaieed", name: "Mesaieed CCGT power plant", kind: "plant", color: "#ff4fd8", ring: [[51.5802, 24.9777], [51.5816, 24.9762], [51.5826, 24.9737], [51.579, 24.9712], [51.5756, 24.9743], [51.576, 24.9758], [51.5799, 24.9775], [51.5802, 24.9777]] },
];

// Shown on the map: its plant outlines and lines come from OpenStreetMap (ODbL).
const credit = "Grid geography © OpenStreetMap contributors";

export default { views, kinds, sites, routes, movers, zones, credit };
