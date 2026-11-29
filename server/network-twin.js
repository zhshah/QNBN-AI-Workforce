// The QNBN network twin: a live model of Qatar National Broadband Network's passive fibre (central offices, POPs and
// customer sites; trunk, metro and long-haul cables drawn along the roads; splice closures and manholes; the sensors on
// them; the circuits and clients they carry). Its sensors tick live. A fault can be simulated (a cut, a degrading fibre,
// an excavator next to a trunk, water in a splice closure, a central office on batteries): the twin works out the
// impact (circuits down or moved to their diverse route, clients, SLA clock, QAR at risk), shows the reroute, and raises
// the monitoring alarm that starts the edition's runbook, as the real NMS and fibre monitoring would.
// Places are real; routes, circuits, figures and people are demonstration data.
import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { chatJson } from "./azure.js";
import { config } from "./config.js";
import { hotelClock } from "./clock.js";
import { readJson, writeQueue } from "./store.js";
import { inland, onLand } from "./network-geo.js";

const FILE = path.join(import.meta.dirname, "..", "data", "network-twin.json");
const TICK_MS = 4000;
const MAX_INCIDENTS = 40;

// ---------- the network ----------
// [id, name, kind, lat, lon, detail]
const SITES = [
  ["CO-WB", "West Bay CO", "co", 25.323, 51.526, "Central office · Doha core ring · 4 x 288-fibre trunks · DWDM hub"],
  ["CO-MS", "Msheireb CO", "co", 25.2858, 51.5262, "Central office · Doha core ring · subsea backhaul from the landing station"],
  ["CO-LS", "Lusail CO", "co", 25.415, 51.498, "Central office · north ring · Lusail City, Al Daayen and the stadium"],
  ["CO-RY", "Al Rayyan CO", "co", 25.2905, 51.4305, "Central office · west and long-haul hub · Education City and Al Rayyan"],
  ["CO-WK", "Al Wakrah CO", "co", 25.1705, 51.6005, "Central office · south ring · airport, port and Mesaieed"],
  ["CO-KH", "Al Khor CO", "co", 25.68, 51.4955, "Central office · north long-haul · Al Khor and Ras Laffan"],
  ["POP-HIA", "Hamad International Airport POP", "pop", 25.2731, 51.6081, "Airport campus POP · airline, customs and airport operations circuits"],
  ["POP-HP", "Hamad Port POP", "pop", 25.0155, 51.605, "Port POP · customs inspection and terminal operators"],
  ["POP-MSD", "Mesaieed POP", "pop", 24.99, 51.55, "Industrial city POP · QatarEnergy and petrochemical plants"],
  ["POP-IA", "Industrial Area POP", "pop", 25.2, 51.432, "Industrial Area POP · hyperscale data-centre campus feeder"],
  ["POP-RL", "Ras Laffan POP", "pop", 25.91, 51.55, "Ras Laffan Industrial City POP · LNG trains and North Field operations"],
  ["POP-SH", "Al Shahaniya regen", "pop", 25.37, 51.22, "Long-haul regeneration site · west route to Dukhan and the border"],
  ["POP-DK", "Dukhan POP", "pop", 25.42, 50.79, "Long-haul POP · Dukhan oil field and the west coast"],
  ["POP-AS", "Abu Samra border POP", "pop", 24.755, 50.835, "International terrestrial gateway to Saudi Arabia"],
  ["POP-RW", "Al Ruwais POP", "pop", 26.13, 51.21, "North tip POP · Al Ruwais port and Madinat Al Shamal"],
  ["POP-PRL", "The Pearl POP", "pop", 25.37, 51.55, "Island POP · residential towers, hotels and operator small cells"],
  ["LS-GBI", "Doha landing station (GBI)", "landing", 25.288, 51.567, "Subsea cable landing station · Gulf Bridge International · east and west Gulf segments"],
  ["DC-DS", "Doha South data-centre campus", "dc", 25.212, 51.451, "Hyperscale data-centre campus · cloud regions and carrier-neutral halls"],
  ["SITE-DECC", "DECC · MWC Doha venue", "venue", 25.3226, 51.5305, "Doha Exhibition & Convention Center · MWC Doha halls, broadcast and operator stands"],
  ["SITE-LST", "Lusail Stadium", "venue", 25.4206, 51.49, "Stadium · broadcast compound and operator small cells"],
  // The rest of Qatar: metro POPs in every district, rural POPs in every town, regeneration sites on the long-haul routes,
  // the World Cup stadiums, the national hospital and the science park's data centre.
  ["POP-KAT", "Katara POP", "pop", 25.357, 51.522, "Metro POP · Katara Cultural Village, Al Dafna towers and the north beach hotels"],
  ["POP-QF", "Education City POP", "pop", 25.3155, 51.4395, "Metro POP · Qatar Foundation campus: universities, QNCC and Sidra Medicine"],
  ["DC-QSTP", "QSTP data centre", "dc", 25.3255, 51.4365, "Qatar Science & Technology Park data centre · research and carrier-neutral halls"],
  ["POP-GHR", "Al Gharrafa POP", "pop", 25.3395, 51.4545, "Metro POP · Al Gharrafa and Gharrafat Al Rayyan"],
  ["POP-DUH", "Al Duhail POP", "pop", 25.357, 51.478, "Metro POP · Al Duhail, Al Kharaitiyat and the northern districts"],
  ["POP-MKH", "Madinat Khalifa POP", "pop", 25.3165, 51.4755, "Metro POP · Madinat Khalifa and Al Markhiya"],
  ["POP-SADD", "Al Sadd POP", "pop", 25.2835, 51.4985, "Metro POP · Al Sadd, Bin Mahmoud and Fereej Kulaib"],
  ["SITE-HMC", "Hamad General Hospital", "venue", 25.2935, 51.5025, "Hamad Medical City · emergency, trauma and the national health data hub"],
  ["POP-OAP", "Old Airport POP", "pop", 25.2525, 51.5625, "Metro POP · Old Airport, Al Hilal and Nuaija"],
  ["POP-ABH", "Abu Hamour POP", "pop", 25.2365, 51.4955, "Metro POP · Abu Hamour, Ain Khaled and Al Mamoura"],
  ["POP-UMS", "Umm Salal POP", "pop", 25.4135, 51.4075, "Metro POP · Umm Salal Mohammed and the northern farms"],
  ["POP-UMA", "Umm Salal Ali POP", "pop", 25.4705, 51.3965, "Access POP · Umm Salal Ali and Al Kheesa"],
  ["POP-SIM", "Simaisma POP", "pop", 25.5735, 51.4825, "Access POP · Simaisma and the Al Shamal road"],
  ["POP-WKR", "Al Wukair POP", "pop", 25.143, 51.515, "Metro POP · Al Wukair and Al Mashaf"],
  ["POP-BRW", "Barwa City POP", "pop", 25.188, 51.487, "Access POP · Barwa City and the southern housing projects"],
  ["POP-FWT", "Fuwairit POP", "pop", 26.02, 51.36, "Coastal POP · north coast ring between Ras Laffan and Al Ruwais"],
  ["POP-GWR", "Al Ghuwariyah POP", "pop", 25.835, 51.255, "Rural POP · Al Ghuwariyah and the northern interior"],
  ["POP-ZBR", "Al Zubarah POP", "pop", 25.975, 51.045, "Rural POP · Al Zubarah (UNESCO site) and the west coast route"],
  ["POP-JML", "Al Jemailiya POP", "pop", 25.615, 51.095, "Rural POP · Al Jemailiya and the west coast route"],
  ["POP-ZKR", "Zekreet POP", "pop", 25.475, 50.855, "Rural POP · Zekreet and the Dukhan coast"],
  ["POP-ANK", "Abu Nakhla POP", "pop", 25.185, 51.335, "Long-haul POP · Salwa Road, Abu Nakhla and the farms"],
  ["POP-SR1", "Salwa Road regen (km 45)", "pop", 25.075, 51.17, "Long-haul regeneration site · Salwa Road"],
  ["POP-SR2", "Salwa Road regen (km 80)", "pop", 24.93, 50.98, "Long-haul regeneration site · Salwa Road to the border"],
  ["POP-SLN", "Sealine POP", "pop", 24.905, 51.475, "Access POP · Sealine resort and the southern beaches"],
  ["SITE-ABS", "Al Bayt Stadium", "venue", 25.652, 51.4875, "Stadium · Al Khor: broadcast compound and operator small cells"],
  ["SITE-AJS", "Al Janoub Stadium", "venue", 25.1595, 51.5735, "Stadium · Al Wakrah: broadcast compound and operator small cells"],
  ["SITE-EDS", "Education City Stadium", "venue", 25.311, 51.4245, "Stadium · Education City: broadcast and campus events"],
  ["SITE-KIS", "Khalifa International Stadium", "venue", 25.2636, 51.4481, "Stadium · Aspire Zone: the national team and events"],
  ["SITE-THM", "Al Thumama Stadium", "venue", 25.2354, 51.5322, "Stadium · Al Thumama: broadcast and operator small cells"],
  ["SITE-ABA", "Ahmad Bin Ali Stadium", "venue", 25.3297, 51.3424, "Stadium · Al Rayyan: broadcast and operator small cells"],
];

// [id, name, from, to, fibres, tier, ring, waypoints [lat, lon]...]
const SEGMENTS = [
  ["WB-MS-01", "West Bay → Msheireb (Corniche)", "CO-WB", "CO-MS", 288, "trunk", "Doha core ring", [[25.3195, 51.529], [25.31, 51.533], [25.3, 51.535], [25.292, 51.533], [25.287, 51.528]]],
  ["MS-RY-01", "Msheireb → Al Rayyan (C-Ring)", "CO-MS", "CO-RY", 288, "trunk", "Doha core ring", [[25.283, 51.512], [25.281, 51.49], [25.283, 51.465], [25.287, 51.445]]],
  ["RY-WB-01", "Al Rayyan → West Bay (Al Waab / Education City)", "CO-RY", "CO-WB", 288, "trunk", "Doha core ring", [[25.303, 51.446], [25.312, 51.466], [25.318, 51.49], [25.322, 51.508]]],
  ["LUS-WB-02", "Lusail → West Bay (Lusail Expressway)", "CO-LS", "CO-WB", 288, "trunk", "North ring", [[25.4, 51.505], [25.38, 51.514], [25.36, 51.521], [25.34, 51.524]]],
  ["LUS-RY-01", "Lusail → Al Rayyan via Umm Salal (diverse)", "CO-LS", "CO-RY", 144, "trunk", "North ring", [[25.415, 51.47], [25.41, 51.405], [25.36, 51.41], [25.32, 51.42]]],
  ["LUS-KH-01", "Lusail → Al Khor (Al Shamal Road)", "CO-LS", "CO-KH", 144, "long-haul", "North long-haul", [[25.45, 51.495], [25.52, 51.49], [25.6, 51.495]]],
  ["KH-RL-01", "Al Khor → Ras Laffan", "CO-KH", "POP-RL", 96, "long-haul", "North long-haul", [[25.75, 51.51], [25.83, 51.53]]],
  ["KH-RW-01", "Al Khor → Al Ruwais", "CO-KH", "POP-RW", 48, "long-haul", "North long-haul", [[25.8, 51.42], [25.95, 51.32], [26.05, 51.25]]],
  ["MS-HIA-01", "Msheireb → Airport (D-Ring)", "CO-MS", "POP-HIA", 144, "metro", "South ring", [[25.28, 51.545], [25.275, 51.57], [25.27, 51.59]]],
  ["HIA-WK-01", "Airport → Al Wakrah", "POP-HIA", "CO-WK", 144, "metro", "South ring", [[25.24, 51.6], [25.2, 51.6]]],
  ["WK-HP-01", "Al Wakrah → Hamad Port", "CO-WK", "POP-HP", 96, "metro", "South ring", [[25.12, 51.61], [25.06, 51.615]]],
  ["WK-MSD-01", "Al Wakrah → Mesaieed", "CO-WK", "POP-MSD", 96, "long-haul", "South ring", [[25.1, 51.58], [25.03, 51.56]]],
  ["WK-IA-01", "Al Wakrah → Industrial Area (diverse)", "CO-WK", "POP-IA", 144, "metro", "South ring", [[25.17, 51.55], [25.19, 51.48]]],
  ["IA-RY-01", "Industrial Area → Al Rayyan", "POP-IA", "CO-RY", 144, "metro", "South ring", [[25.24, 51.43], [25.27, 51.43]]],
  ["IA-DC-01", "Industrial Area → Doha South DC campus", "POP-IA", "DC-DS", 288, "access", "Data-centre feeders", [[25.205, 51.44]]],
  ["RY-SH-01", "Al Rayyan → Al Shahaniya", "CO-RY", "POP-SH", 96, "long-haul", "West long-haul", [[25.32, 51.35], [25.35, 51.28]]],
  ["SH-DK-01", "Al Shahaniya → Dukhan", "POP-SH", "POP-DK", 96, "long-haul", "West long-haul", [[25.4, 51.05], [25.41, 50.9]]],
  ["DK-AS-01", "Dukhan → Abu Samra (border)", "POP-DK", "POP-AS", 96, "long-haul", "West long-haul", [[25.2, 50.8], [25.0, 50.82]]],
  ["LS-MS-01", "Landing station → Msheireb", "LS-GBI", "CO-MS", 144, "trunk", "International", [[25.288, 51.55], [25.287, 51.54]]],
  ["WB-PRL-01", "West Bay → The Pearl", "CO-WB", "POP-PRL", 96, "metro", "North ring", [[25.34, 51.53], [25.36, 51.54]]],
  ["WB-DECC-01", "West Bay CO → DECC (feed A)", "CO-WB", "SITE-DECC", 96, "access", "Venue feeders", [[25.3232, 51.528]]],
  ["MS-DECC-01", "Msheireb CO → DECC (feed B, diverse)", "CO-MS", "SITE-DECC", 96, "access", "Venue feeders", [[25.295, 51.538], [25.31, 51.5375], [25.318, 51.534]]],
  ["LUS-STD-01", "Lusail CO → Lusail Stadium", "CO-LS", "SITE-LST", 96, "access", "Venue feeders", [[25.418, 51.494]]],
  // National rings and routes: the north coast ring closes Ras Laffan to Al Ruwais, the west coast route brings the north
  // back to Al Shahaniya, and the Salwa Road route is the border's diverse path. Spurs reach every district and town.
  ["RL-FWT-01", "Ras Laffan → Fuwairit (north coast)", "POP-RL", "POP-FWT", 96, "long-haul", "North coast ring", [[25.95, 51.49], [25.99, 51.42]]],
  ["FWT-RW-01", "Fuwairit → Al Ruwais", "POP-FWT", "POP-RW", 96, "long-haul", "North coast ring", [[26.07, 51.3]]],
  ["RW-ZBR-01", "Al Ruwais → Al Zubarah", "POP-RW", "POP-ZBR", 96, "long-haul", "West coast route", [[26.07, 51.12]]],
  ["ZBR-JML-01", "Al Zubarah → Al Jemailiya", "POP-ZBR", "POP-JML", 96, "long-haul", "West coast route", [[25.86, 51.06], [25.73, 51.07]]],
  ["JML-SH-01", "Al Jemailiya → Al Shahaniya", "POP-JML", "POP-SH", 96, "long-haul", "West coast route", [[25.52, 51.15], [25.44, 51.2]]],
  ["RY-ANK-01", "Al Rayyan → Abu Nakhla (Salwa Road)", "CO-RY", "POP-ANK", 144, "long-haul", "Salwa Road route", [[25.262, 51.41], [25.215, 51.37]]],
  ["ANK-SR1-01", "Abu Nakhla → Salwa Road km 45", "POP-ANK", "POP-SR1", 96, "long-haul", "Salwa Road route", [[25.13, 51.25]]],
  ["SR1-SR2-01", "Salwa Road km 45 → km 80", "POP-SR1", "POP-SR2", 96, "long-haul", "Salwa Road route", [[25.0, 51.07]]],
  ["SR2-AS-01", "Salwa Road km 80 → Abu Samra (border)", "POP-SR2", "POP-AS", 96, "long-haul", "Salwa Road route", [[24.84, 50.9]]],
  ["KH-GWR-01", "Al Khor → Al Ghuwariyah", "CO-KH", "POP-GWR", 48, "metro", "North spurs", [[25.73, 51.42], [25.79, 51.33]]],
  ["KH-SIM-01", "Al Khor → Simaisma", "CO-KH", "POP-SIM", 48, "metro", "North spurs", [[25.63, 51.505]]],
  ["LS-UMS-01", "Lusail → Umm Salal", "CO-LS", "POP-UMS", 96, "metro", "North spurs", [[25.425, 51.45]]],
  ["UMS-UMA-01", "Umm Salal → Umm Salal Ali", "POP-UMS", "POP-UMA", 48, "metro", "North spurs", [[25.44, 51.4]]],
  ["DK-ZKR-01", "Dukhan → Zekreet", "POP-DK", "POP-ZKR", 48, "metro", "West spurs", [[25.45, 50.82]]],
  ["MSD-SLN-01", "Mesaieed → Sealine", "POP-MSD", "POP-SLN", 48, "metro", "South spurs", [[24.95, 51.52]]],
  ["WK-WKR-01", "Al Wakrah → Al Wukair", "CO-WK", "POP-WKR", 96, "metro", "South ring", [[25.16, 51.56]]],
  ["WKR-BRW-01", "Al Wukair → Barwa City", "POP-WKR", "POP-BRW", 48, "metro", "South ring", [[25.165, 51.5]]],
  ["WB-KAT-01", "West Bay → Katara", "CO-WB", "POP-KAT", 144, "metro", "Doha metro", [[25.338, 51.519]]],
  ["RY-QF-01", "Al Rayyan → Education City", "CO-RY", "POP-QF", 144, "metro", "Doha metro", [[25.303, 51.435]]],
  ["QF-QSTP-01", "Education City → QSTP data centre", "POP-QF", "DC-QSTP", 288, "access", "Data-centre feeders", []],
  ["RY-GHR-01", "Al Rayyan → Al Gharrafa", "CO-RY", "POP-GHR", 144, "metro", "Doha metro", [[25.315, 51.443]]],
  ["GHR-DUH-01", "Al Gharrafa → Al Duhail", "POP-GHR", "POP-DUH", 96, "metro", "Doha metro", [[25.35, 51.465]]],
  ["RY-MKH-01", "Al Rayyan → Madinat Khalifa", "CO-RY", "POP-MKH", 96, "metro", "Doha metro", [[25.305, 51.457]]],
  ["MS-SADD-01", "Msheireb → Al Sadd", "CO-MS", "POP-SADD", 144, "metro", "Doha metro", [[25.287, 51.511]]],
  ["MS-HMC-01", "Msheireb → Hamad General Hospital", "CO-MS", "SITE-HMC", 96, "access", "Customer feeders", [[25.29, 51.514]]],
  ["HIA-OAP-01", "Airport → Old Airport", "POP-HIA", "POP-OAP", 96, "metro", "Doha metro", [[25.262, 51.585]]],
  ["IA-ABH-01", "Industrial Area → Abu Hamour", "POP-IA", "POP-ABH", 96, "metro", "Doha metro", [[25.215, 51.465]]],
  ["KH-ABS-01", "Al Khor CO → Al Bayt Stadium", "CO-KH", "SITE-ABS", 96, "access", "Venue feeders", []],
  ["WK-AJS-01", "Al Wakrah CO → Al Janoub Stadium", "CO-WK", "SITE-AJS", 96, "access", "Venue feeders", []],
  ["RY-EDS-01", "Al Rayyan CO → Education City Stadium", "CO-RY", "SITE-EDS", 96, "access", "Venue feeders", []],
  ["RY-KIS-01", "Al Rayyan CO → Khalifa International Stadium", "CO-RY", "SITE-KIS", 96, "access", "Venue feeders", [[25.275, 51.44]]],
  ["MS-THM-01", "Msheireb CO → Al Thumama Stadium", "CO-MS", "SITE-THM", 96, "access", "Venue feeders", [[25.26, 51.53]]],
  ["RY-ABA-01", "Al Rayyan CO → Ahmad Bin Ali Stadium", "CO-RY", "SITE-ABA", 96, "access", "Venue feeders", [[25.305, 51.39]]],
];
// The subsea cables leaving the landing station (drawn only; their faults are GBI's runbook).
const SUBSEA = [
  ["GBI-E", "GBI east segment (to Oman and India)", [[25.288, 51.567], [25.33, 51.7], [25.42, 51.95], [25.55, 52.3]]],
  ["GBI-W", "GBI west segment (to Bahrain and Kuwait)", [[25.288, 51.567], [25.45, 51.62], [25.75, 51.68], [26.1, 51.62], [26.35, 51.45]]],
];

// [id, client, contactKey, type, bandwidth, criticality, monthly QAR, path, protection path]
const CIRCUITS = [
  ["UGN-MOI-P01", "Ministry of Interior (MoI)", "c_moi", "Protected P2P", "10G", "critical", 42000, ["WB-MS-01"], ["RY-WB-01", "MS-RY-01"]],
  ["UGN-MOFA-07", "Ministry of Foreign Affairs (MoFA)", "c_mofa", "Protected P2P", "10G", "critical", 38000, ["WB-MS-01"], ["RY-WB-01", "MS-RY-01"]],
  ["UGN-GN-CORE", "Government Network (GN)", "c_gn", "Dark fibre pair", "2 fibres", "critical", 55000, ["RY-WB-01"], ["MS-RY-01", "WB-MS-01"]],
  ["OOR-5G-LUS", "Ooredoo", "c_ooredoo", "Tower backhaul (14 sites)", "14 x 10G", "high", 96000, ["LUS-WB-02"], ["LUS-RY-01", "RY-WB-01"]],
  ["VFQ-LUS-06", "Vodafone Qatar", "c_vodafone", "Tower backhaul (6 sites)", "6 x 10G", "high", 41000, ["LUS-WB-02"], null],
  ["ASH-ITS-2", "Public Works Authority (Ashghal)", "c_pwa", "ITS ring (traffic signals)", "1G", "critical", 18000, ["LUS-WB-02"], null],
  ["HMC-LUS-HC", "Hamad Medical Corporation (HMC)", "c_hmc", "Protected P2P", "10G", "critical", 24000, ["LUS-WB-02"], ["LUS-RY-01", "RY-WB-01"]],
  ["QE-RL-01", "QatarEnergy", "c_qatarenergy", "Long-haul dark fibre", "4 fibres", "critical", 88000, ["LUS-WB-02", "LUS-KH-01", "KH-RL-01"], null],
  ["QG-NF-01", "Qatargas", "c_qatargas", "Long-haul P2P", "10G", "high", 52000, ["KH-RL-01"], null],
  ["GBI-INT-01", "Gulf Bridge International (GBI)", "c_gbi_noc", "International backhaul", "4 x 100G", "critical", 140000, ["LS-MS-01", "MS-RY-01", "RY-SH-01", "SH-DK-01", "DK-AS-01"], null],
  ["MSFT-DF-01", "Microsoft", "c_microsoft", "Dark fibre pair (cloud region)", "2 fibres", "critical", 120000, ["IA-DC-01", "IA-RY-01", "RY-WB-01"], ["IA-DC-01", "WK-IA-01", "HIA-WK-01", "MS-HIA-01", "WB-MS-01"]],
  ["BEIN-BC-03", "beIN Sports", "c_bein", "Broadcast contribution", "10G", "high", 33000, ["WB-MS-01", "MS-RY-01"], ["RY-WB-01"]],
  ["GAC-PORT-01", "General Authority of Customs (GAC)", "c_gac", "P2P", "1G", "high", 14000, ["WK-HP-01", "HIA-WK-01", "MS-HIA-01"], null],
  ["MWC-DECC-A", "GSMA · MWC Doha", "c_mwc_venue", "Temporary event capacity", "40G + 12 pairs", "high", 64000, ["WB-DECC-01"], ["MS-DECC-01", "WB-MS-01"]],
  ["QIIB-DR-01", "QIIB", "c_qiib", "Protected P2P (DR)", "10G", "high", 26000, ["WB-MS-01"], ["RY-WB-01", "MS-RY-01"]],
  ["QM-MIA-01", "Qatar Museums", "c_qm", "P2P (Museum of Islamic Art)", "10G", "standard", 11000, ["WB-MS-01"], null],
  ["MSH-SMART-02", "Msheireb Properties", "c_msheireb", "Smart-city backbone", "10G", "high", 19000, ["WB-MS-01"], null],
  ["DUKHAN-DC-01", "Dukhan Bank", "c_dukhan", "P2P", "10G", "high", 22000, ["MS-RY-01"], ["WB-MS-01", "RY-WB-01"]],
  ["TOT-PRL-01", "TotalEnergies", "c_totalenergies", "P2P", "1G", "standard", 9000, ["WB-PRL-01"], null],
  ["VFQ-PRL-04", "Vodafone Qatar", "c_vodafone", "Small-cell backhaul (4 sites)", "4 x 1G", "standard", 12000, ["WB-PRL-01"], null],
  ["OOR-LST-BC", "Ooredoo", "c_ooredoo", "Stadium small cells", "8 x 10G", "high", 30000, ["LUS-STD-01"], null],
  ["MSD-PLANT-01", "QatarEnergy", "c_qatarenergy", "Plant link (Mesaieed)", "10G", "critical", 31000, ["WK-MSD-01"], null],
  ["HIA-OPS-01", "Hamad International Airport", null, "Airport operations", "10G", "critical", 36000, ["MS-HIA-01"], ["WK-IA-01", "IA-RY-01", "MS-RY-01"]],
  // Across Qatar: the stadiums, schools, health, energy, cloud and the operators' rural backhaul.
  ["SC-ABS-01", "Supreme Committee for Delivery & Legacy (SC)", "c_sc", "Venue operations (Al Bayt)", "10G", "high", 26000, ["KH-ABS-01", "LUS-KH-01", "LUS-WB-02"], ["KH-ABS-01", "KH-RW-01", "RW-ZBR-01", "ZBR-JML-01", "JML-SH-01", "RY-SH-01", "RY-WB-01"]],
  ["BEIN-ABS-BC", "beIN Sports", "c_bein", "Broadcast contribution (Al Bayt)", "10G", "high", 28000, ["KH-ABS-01", "LUS-KH-01", "LUS-RY-01", "MS-RY-01"], ["KH-ABS-01", "KH-RW-01", "RW-ZBR-01", "ZBR-JML-01", "JML-SH-01", "RY-SH-01", "MS-RY-01"]],
  ["SC-AJS-01", "Supreme Committee for Delivery & Legacy (SC)", "c_sc", "Venue operations (Al Janoub)", "10G", "high", 24000, ["WK-AJS-01", "HIA-WK-01", "MS-HIA-01"], ["WK-AJS-01", "WK-IA-01", "IA-RY-01", "MS-RY-01"]],
  ["SC-EDS-01", "Supreme Committee for Delivery & Legacy (SC)", "c_sc", "Venue operations (Education City)", "10G", "standard", 18000, ["RY-EDS-01"], null],
  ["SC-THM-01", "Supreme Committee for Delivery & Legacy (SC)", "c_sc", "Venue operations (Al Thumama)", "10G", "standard", 18000, ["MS-THM-01"], null],
  ["ALKASS-ABA-01", "Al Kass Sports Channels", "c_alkass", "Outside broadcast (Ahmad Bin Ali)", "10G", "high", 16000, ["RY-ABA-01"], null],
  ["ASP-KIS-01", "Aspire Zone Foundation", null, "Campus P2P (Khalifa International)", "10G", "standard", 15000, ["RY-KIS-01", "RY-WB-01"], ["RY-KIS-01", "MS-RY-01", "WB-MS-01"]],
  ["QF-EDU-01", "Qatar Foundation", null, "Campus dark fibre", "4 fibres", "high", 34000, ["RY-QF-01"], null],
  ["QSTP-DC-01", "Qatar Science & Technology Park", null, "Data-centre interconnect", "100G", "high", 48000, ["QF-QSTP-01", "RY-QF-01", "RY-WB-01"], ["QF-QSTP-01", "RY-QF-01", "MS-RY-01", "WB-MS-01"]],
  ["AKH-KAT-01", "Aspire Katara Hospitality", "c_akh", "Hotels and Katara venues", "10G", "standard", 14000, ["WB-KAT-01"], null],
  ["MOEHE-SCH-N1", "Ministry of Education and Higher Education (MOEHE)", "c_moehe", "Schools network (north)", "10G", "high", 21000, ["LS-UMS-01", "LUS-WB-02"], ["LS-UMS-01", "LUS-RY-01", "RY-WB-01"]],
  ["HMC-HGH-01", "Hamad Medical Corporation (HMC)", "c_hmc", "Protected P2P (Hamad General Hospital)", "10G", "critical", 30000, ["MS-HMC-01", "WB-MS-01"], ["MS-HMC-01", "MS-RY-01", "RY-WB-01"]],
  ["MOPH-NHD-01", "Ministry of Public Health (MoPH)", "c_moph", "National health data hub", "10G", "critical", 27000, ["MS-HMC-01"], null],
  ["QE-DK-01", "QatarEnergy", "c_qatarenergy", "Dukhan field operations", "10G", "critical", 64000, ["RY-SH-01", "SH-DK-01"], ["RY-ANK-01", "ANK-SR1-01", "SR1-SR2-01", "SR2-AS-01", "DK-AS-01"]],
  ["OOR-NW-01", "Ooredoo", "c_ooredoo", "Tower backhaul north-west (9 sites)", "9 x 10G", "high", 52000, ["ZBR-JML-01", "JML-SH-01", "RY-SH-01"], ["RW-ZBR-01", "KH-RW-01", "LUS-KH-01", "LUS-RY-01"]],
  ["VFQ-SW-02", "Vodafone Qatar", "c_vodafone", "Tower backhaul Salwa Road (6 sites)", "6 x 10G", "standard", 26000, ["RY-ANK-01", "ANK-SR1-01"], null],
  ["MME-WKR-01", "Ministry of Municipality (Baladiya)", "c_mme", "Smart city sensors (Al Wukair)", "1G", "standard", 8000, ["WK-WKR-01", "HIA-WK-01", "MS-HIA-01"], ["WK-WKR-01", "WK-IA-01", "IA-RY-01", "MS-RY-01"]],
  ["ISF-DOH-01", "ISF", "c_isf", "Protected P2P", "10G", "critical", 36000, ["WB-MS-01"], ["RY-WB-01", "MS-RY-01"]],
  ["GOOG-DF-01", "Google", "c_google", "Dark fibre pair (cloud region)", "2 fibres", "critical", 110000, ["IA-DC-01", "IA-RY-01", "RY-WB-01"], ["IA-DC-01", "WK-IA-01", "HIA-WK-01", "MS-HIA-01", "WB-MS-01"]],
  ["KAH-SCADA-01", "Kahramaa", null, "Grid SCADA (west)", "1G", "critical", 22000, ["RY-SH-01", "JML-SH-01"], null],
];

// Active dig permits near the routes (Ashghal road works, utilities): the DAS and the AI check new digging against them.
const PERMITS = [
  ["DP-26-4471", "Ashghal · Al Khor Coastal Road upgrade", "LUS-WB-02", 2.3],
  ["DP-26-4520", "Kahramaa · 11 kV cable replacement", "MS-RY-01", 4.6],
  ["DP-26-4588", "Ashghal · Al Waab Street junction", "RY-WB-01", 3.1],
  ["DP-26-4602", "QTerminals · port access road", "WK-HP-01", 6.5],
  ["DP-26-4644", "Ashghal · Lusail Expressway lane works", "LUS-WB-02", 7.2],
  ["DP-26-4710", "Ashghal · Al Shamal Road widening", "LUS-KH-01", 12.5],
  ["DP-26-4733", "QatarEnergy · Dukhan pipeline crossing", "SH-DK-01", 21],
  ["DP-26-4790", "Ashghal · Salwa Road interchange", "RY-ANK-01", 6.5],
  ["DP-26-4812", "Kahramaa · Al Zubarah 132 kV line", "ZBR-JML-01", 18],
];

// Where people live and work, for the 5G sites and fibre-to-the-home coverage: [name, lat, lon, radius km, 5G sites,
// homes, hub that backhauls them, technology]. Every site lands on land (server/network-geo.js); the figures are
// demonstration data.
const CLUSTERS = [
  ["West Bay", 25.322, 51.522, 1.5, 18, 12000, "CO-WB", "5G"],
  ["Al Dafna & Katara", 25.345, 51.518, 1.3, 10, 7000, "POP-KAT", "5G"],
  ["The Pearl", 25.371, 51.552, 0.8, 10, 9000, "POP-PRL", "5G"],
  ["Lusail City", 25.41, 51.505, 2.0, 22, 18000, "CO-LS", "5G"],
  ["Lusail Stadium", 25.4206, 51.49, 0.35, 8, 0, "CO-LS", "5G"],
  ["Msheireb & Souq Waqif", 25.287, 51.527, 1.2, 16, 9000, "CO-MS", "5G"],
  ["Al Sadd & Bin Mahmoud", 25.284, 51.503, 1.4, 14, 14000, "POP-SADD", "5G"],
  ["Old Airport & Al Hilal", 25.257, 51.552, 1.7, 14, 16000, "POP-OAP", "5G"],
  ["Al Thumama & Nuaija", 25.24, 51.53, 1.7, 12, 15000, "CO-MS", "5G"],
  ["Abu Hamour & Ain Khaled", 25.23, 51.49, 1.9, 14, 15000, "POP-ABH", "5G"],
  ["Al Rayyan", 25.29, 51.42, 2.1, 18, 25000, "CO-RY", "5G"],
  ["Education City", 25.315, 51.44, 1.2, 10, 4000, "POP-QF", "5G"],
  ["Aspire & Al Waab", 25.265, 51.455, 1.5, 12, 10000, "CO-RY", "5G"],
  ["Al Gharrafa", 25.338, 51.455, 1.5, 12, 14000, "POP-GHR", "5G"],
  ["Al Duhail & Al Kharaitiyat", 25.36, 51.47, 1.7, 10, 10000, "POP-DUH", "5G"],
  ["Madinat Khalifa", 25.315, 51.478, 1.3, 10, 12000, "POP-MKH", "5G"],
  ["Industrial Area", 25.19, 51.44, 2.3, 14, 8000, "POP-IA", "5G"],
  ["Muaither & Al Luqta", 25.29, 51.385, 1.9, 10, 12000, "CO-RY", "5G"],
  ["Umm Salal Mohammed", 25.41, 51.405, 1.9, 10, 10000, "POP-UMS", "5G"],
  ["Umm Salal Ali & Al Kheesa", 25.455, 51.425, 1.9, 8, 5000, "POP-UMA", "4G/5G"],
  ["Airport City", 25.265, 51.59, 1.4, 8, 2000, "POP-HIA", "5G"],
  ["Al Wakrah", 25.17, 51.595, 1.9, 16, 22000, "CO-WK", "5G"],
  ["Al Wukair", 25.145, 51.52, 1.9, 10, 12000, "POP-WKR", "5G"],
  ["Barwa City", 25.188, 51.49, 1.1, 6, 6000, "POP-BRW", "4G/5G"],
  ["Mesaieed", 24.99, 51.54, 1.9, 8, 5000, "POP-MSD", "4G/5G"],
  ["Hamad Port", 25.02, 51.59, 1.3, 5, 500, "POP-HP", "4G/5G"],
  ["Sealine", 24.905, 51.475, 1.4, 3, 300, "POP-SLN", "4G"],
  ["Simaisma", 25.575, 51.48, 1.4, 5, 1500, "POP-SIM", "4G/5G"],
  ["Al Khor", 25.68, 51.49, 2.1, 14, 12000, "CO-KH", "5G"],
  ["Al Thakhira", 25.72, 51.545, 1.0, 4, 1500, "CO-KH", "4G"],
  ["Ras Laffan Industrial City", 25.9, 51.53, 2.4, 10, 2000, "POP-RL", "4G/5G"],
  ["Al Ghuwariyah", 25.835, 51.255, 1.2, 3, 500, "POP-GWR", "4G"],
  ["Madinat ash Shamal & Al Ruwais", 26.11, 51.2, 1.9, 8, 3000, "POP-RW", "4G/5G"],
  ["Fuwairit", 26.02, 51.36, 1.0, 3, 300, "POP-FWT", "4G"],
  ["Al Zubarah", 25.975, 51.05, 1.0, 3, 200, "POP-ZBR", "4G"],
  ["Al Jemailiya", 25.615, 51.095, 1.4, 4, 1000, "POP-JML", "4G"],
  ["Al Shahaniya", 25.39, 51.21, 1.9, 6, 4000, "POP-SH", "4G/5G"],
  ["Dukhan", 25.42, 50.8, 1.9, 8, 3000, "POP-DK", "4G/5G"],
  ["Zekreet", 25.475, 50.855, 0.9, 3, 500, "POP-ZKR", "4G"],
  ["Umm Bab", 25.205, 50.82, 0.9, 3, 500, "POP-DK", "4G"],
  ["Abu Nakhla", 25.185, 51.335, 1.4, 4, 1500, "POP-ANK", "4G/5G"],
  ["Salwa Road (km 45)", 25.075, 51.17, 1.4, 2, 300, "POP-SR1", "4G"],
  ["Salwa Road (km 80)", 24.93, 50.98, 1.4, 2, 300, "POP-SR2", "4G"],
  ["Abu Samra", 24.77, 50.87, 0.8, 2, 200, "POP-AS", "4G"],
];
// The operators' backhaul circuits that carry named 5G sites: [circuit, operator, cluster, how many].
const CELL_BACKHAUL = [
  ["OOR-5G-LUS", "Ooredoo", "Lusail City", 14],
  ["VFQ-LUS-06", "Vodafone Qatar", "Lusail City", 6],
  ["OOR-LST-BC", "Ooredoo", "Lusail Stadium", 8],
  ["VFQ-PRL-04", "Vodafone Qatar", "The Pearl", 4],
  ["OOR-NW-01", "Ooredoo", ["Al Zubarah", "Al Jemailiya", "Al Ghuwariyah"], 9],
  ["VFQ-SW-02", "Vodafone Qatar", ["Abu Nakhla", "Salwa Road (km 45)"], 6],
];
// Fibre-to-the-home coverage: a hexagonal grid over the land (cell radius in km), with the homes each cell passes.
const HEX_RADIUS_KM = 1.5;

const SEVERITY_RANK = { critical: 3, high: 2, standard: 1 };
// Lookups by ids that come from people and the AI: without a prototype, "constructor" or "__proto__" find nothing.
const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const KIND_LABEL = table(Object.entries({ cut: "Fibre cut", degrade: "Fibre degrading", dig: "Excavation near a trunk", water: "Water in a splice closure", power: "Central office on batteries" }));
const RUNBOOKS = table(Object.entries({
  "cut:LUS-WB-02": "Lusail fibre cut: towers, government circuits and traffic signals down",
  cut: "Fibre cut on a trunk: locate, reroute and repair (network twin)",
  degrade: "Fibre degrading before it breaks (predictive repair)",
  dig: "DAS: excavation next to a trunk, stopped before it cuts",
  water: "Splice closure taking in water after rain (IoT)",
  power: "Central office on batteries: mains and generator failure",
}));

// ---------- geometry ----------
const toRad = (d) => (d * Math.PI) / 180;
function km([lat1, lon1], [lat2, lon2]) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** The point `at` km along a path, with the index of the leg it is on. */
function along(points, at) {
  let left = Math.max(0, at);
  for (let i = 1; i < points.length; i++) {
    const leg = km(points[i - 1], points[i]);
    if (left <= leg || i === points.length - 1) {
      const t = leg ? Math.min(1, left / leg) : 0;
      return { point: [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t], leg: i };
    }
    left -= leg;
  }
  return { point: points.at(-1), leg: points.length - 1 };
}

// A small seeded generator: the same closures, manholes and sensor baselines on every start.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const hash = (text) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

function build() {
  const sites = SITES.map(([id, name, kind, lat, lon, detail]) => ({ id, name, kind, lat, lon, detail }));
  const site = Object.fromEntries(sites.map((s) => [s.id, s]));
  const segments = SEGMENTS.map(([id, name, from, to, fibres, tier, ring, waypoints]) => {
    const points = [[site[from].lat, site[from].lon], ...waypoints, [site[to].lat, site[to].lon]];
    let lengthKm = 0;
    for (let i = 1; i < points.length; i++) lengthKm += km(points[i - 1], points[i]);
    return { id, name, from, to, fibres, tier, ring, points, lengthKm: round(lengthKm, 1) };
  });
  // Splice closures about every 3.5 km (more often on short access cables), each in a manhole.
  const closures = [];
  for (const s of segments) {
    const rand = seeded(hash(s.id));
    const count = Math.max(1, Math.round(s.lengthKm / 3.5));
    const tag = s.id.replace(/-\d+$/, "").replace(/-/g, "");
    for (let i = 1; i <= count; i++) {
      const at = round((s.lengthKm * i) / (count + 1) + (rand() - 0.5) * 0.6, 2);
      const { point } = along(s.points, at);
      closures.push({ id: `SC-${tag}-${String(i).padStart(2, "0")}`, segment: s.id, km: at, lat: round(point[0], 5), lon: round(point[1], 5), manhole: `MH-${tag}-${100 + Math.round(at * 10)}`, humidity: round(38 + rand() * 14, 1), temperature: round(31 + rand() * 6, 1) });
    }
  }
  const circuits = CIRCUITS.map(([id, client, contact, type, bandwidth, criticality, monthlyQar, path, protection]) => ({ id, client, contact, type, bandwidth, criticality, monthlyQar, path, protection }));
  const permits = PERMITS.map(([id, holder, segment, at]) => {
    const s = segments.find((x) => x.id === segment);
    const { point } = along(s.points, at);
    return { id, holder, segment, km: at, lat: round(point[0], 5), lon: round(point[1], 5) };
  });
  // 5G sites: around each town (on land, never in the sea) and along the long-haul roads, each backhauled by its hub.
  const cells = [];
  const addCell = (fields) => cells.push({ id: `CELL-${String(cells.length + 1).padStart(4, "0")}`, operator: null, circuit: null, ...fields });
  for (const [cluster, lat, lon, radius, count, , hub, tech] of CLUSTERS) {
    const rand = seeded(hash(`cells:${cluster}`));
    for (let i = 0; i < count; i++) {
      for (let attempt = 0; attempt < 60; attempt++) {
        const r = radius * Math.sqrt(rand());
        const a = rand() * 2 * Math.PI;
        const la = lat + (r * Math.sin(a)) / 110.574;
        const lo = lon + (r * Math.cos(a)) / (111.32 * Math.cos(toRad(lat)));
        if (!inland(la, lo, 120)) continue;
        addCell({ lat: round(la, 5), lon: round(lo, 5), cluster, hub, tech });
        break;
      }
    }
  }
  for (const s of segments.filter((x) => x.tier === "long-haul")) {
    const rand = seeded(hash(`cells:${s.id}`));
    const count = Math.floor(s.lengthKm / 9);
    for (let i = 1; i <= count; i++) {
      const at = (s.lengthKm * i) / (count + 1);
      const { point } = along(s.points, at);
      const la = point[0] + (rand() - 0.5) * 0.008;
      const lo = point[1] + (rand() - 0.5) * 0.008;
      if (inland(la, lo, 120)) addCell({ lat: round(la, 5), lon: round(lo, 5), cluster: `${s.name} (highway)`, hub: at < s.lengthKm / 2 ? s.from : s.to, tech: "4G/5G" });
    }
  }
  for (const [circuit, operator, names, count] of CELL_BACKHAUL) {
    const pool = cells.filter((c) => [names].flat().includes(c.cluster) && !c.circuit);
    for (const c of pool.slice(0, count)) Object.assign(c, { operator, circuit });
  }
  for (const c of cells.filter((x) => !x.operator)) {
    const h = hash(c.id) % 20;
    c.operator = h < 11 ? "Ooredoo" : h < 18 ? "Vodafone Qatar" : "Shared (Ooredoo + Vodafone)";
  }
  // Fibre to the home: a pointy-top hexagonal grid over all of Qatar's land; each cell's homes come from the towns around it
  // (a Gaussian around each), plus the farms and camps everywhere. The hub is the nearest town's.
  const hexes = [];
  const hexArea = ((3 * Math.sqrt(3)) / 2) * HEX_RADIUS_KM ** 2;
  const dLat = (1.5 * HEX_RADIUS_KM) / 110.574;
  for (let row = 0; 24.47 + row * dLat <= 26.2; row++) {
    const lat = 24.47 + row * dLat;
    const dLon = (Math.sqrt(3) * HEX_RADIUS_KM) / (111.32 * Math.cos(toRad(lat)));
    for (let lon = 50.74 + (row % 2 ? dLon / 2 : 0); lon <= 51.66; lon += dLon) {
      if (!onLand(lat, lon)) continue;
      let homes = 0;
      let hub = null;
      let nearest = Infinity;
      for (const [, cl, co, radius, , h, clusterHub] of CLUSTERS) {
        const d = km([lat, lon], [cl, co]);
        const sigma = radius * 1.1;
        homes += h * (hexArea / (2 * Math.PI * sigma * sigma)) * Math.exp((-d * d) / (2 * sigma * sigma));
        if (d < nearest) [nearest, hub] = [d, clusterHub];
      }
      const rand = seeded(hash(`hex:${row}:${Math.round(lon * 1e4)}`));
      homes = Math.round(homes + 2 + rand() * 10);
      hexes.push({ lat: round(lat, 4), lon: round(lon, 4), homes, takeup: Math.round(homes > 400 ? 72 + rand() * 22 : 38 + rand() * 34), hub });
    }
  }
  return { sites, segments, closures, circuits, permits, cells, hexes };
}

const NET = build();
const SITE = table(NET.sites.map((s) => [s.id, s]));
const SEGMENT = table(NET.segments.map((s) => [s.id, s]));
const CIRCUIT = table(NET.circuits.map((c) => [c.id, c]));
const CLOSURE = table(NET.closures.map((c) => [c.id, c]));
const CELL = table(NET.cells.map((c) => [c.id, c]));
// The core the rest of the network hangs off: a site with no lit path to it is cut off.
const CORE = ["CO-WB", "CO-MS"];

/** The shortest way between two sites over the cables that are up (Dijkstra on length); null when there is none. */
function route(from, to, down) {
  const dist = new Map([[from, 0]]);
  const prev = new Map();
  const open = new Set([from]);
  while (open.size) {
    let here = null;
    for (const n of open) if (here === null || dist.get(n) < dist.get(here)) here = n;
    open.delete(here);
    if (here === to) break;
    for (const s of NET.segments) {
      if (down.has(s.id) || (s.from !== here && s.to !== here)) continue;
      // Traffic is never rerouted through a customer's own access cables: they carry only what goes to or from that site.
      if (s.tier === "access" && s.to !== from && s.to !== to) continue;
      const next = s.from === here ? s.to : s.from;
      const d = dist.get(here) + s.lengthKm;
      if (d < (dist.get(next) ?? Infinity)) {
        dist.set(next, d);
        prev.set(next, { site: here, segment: s.id });
        open.add(next);
      }
    }
  }
  if (!prev.has(to)) return null;
  const legs = [];
  for (let at = to; at !== from; at = prev.get(at).site) legs.unshift({ segment: prev.get(at).segment, from: prev.get(at).site, to: at });
  const points = legs.flatMap(({ segment, from: a }, i) => {
    const s = SEGMENT[segment];
    const pts = s.from === a ? s.points : [...s.points].reverse();
    return i ? pts.slice(1) : pts;
  });
  return { segments: legs.map((l) => l.segment), km: round(dist.get(to), 1), points };
}

// ---------- the live twin ----------
const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const jitter = (value, spread) => value + (Math.random() - 0.5) * spread;

class NetworkTwin extends EventEmitter {
  #state = { segments: {}, closures: {}, sites: {}, incidents: [] };
  #sensors = {};
  #timer = null;
  #write = writeQueue(FILE, "network-twin");
  #raise = null;

  /** `raise(alarm)` hands an alarm to the edition's runbooks (server/network-alarms.js), set once at startup. */
  useAlarms(raise) {
    this.#raise = raise;
  }

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) this.#state = { segments: data.segments ?? {}, closures: data.closures ?? {}, sites: data.sites ?? {}, incidents: data.incidents ?? [] };
    for (const s of NET.segments) {
      const rand = seeded(hash(`${s.id}:otdr`));
      this.#sensors[s.id] = { lossDbPerKm: round(0.21 + rand() * 0.05, 3), das: round(8 + rand() * 10, 1), traffic: round(35 + rand() * 40, 0) };
    }
    for (const site of NET.sites.filter((x) => ["co", "pop", "landing", "dc"].includes(x.kind))) {
      const rand = seeded(hash(`${site.id}:plant`));
      this.#sensors[site.id] = { temperature: round(22 + rand() * 3, 1), battery: 100, mains: true, generator: "standby", load: round(40 + rand() * 30, 0) };
    }
  }

  start() {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.#tick(), TICK_MS);
    this.#timer.unref?.();
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, ...this.#state }, null, 1));
  }

  #segmentState(id) {
    return this.#state.segments[id] ?? { status: "ok" };
  }

  /** Live sensor values move a little every tick; a fault moves the ones it touches. */
  #tick() {
    for (const s of NET.segments) {
      const v = this.#sensors[s.id];
      const st = this.#segmentState(s.id);
      v.das = round(Math.max(2, jitter(st.status === "at_risk" ? 74 : 13, st.status === "at_risk" ? 16 : 6)), 1);
      v.traffic = round(Math.min(98, Math.max(5, jitter(v.traffic, 4))), 0);
      v.lossDbPerKm = round(st.status === "degraded" ? Math.min(0.9, v.lossDbPerKm + 0.006) : Math.max(0.19, jitter(v.lossDbPerKm, 0.004)), 3);
    }
    for (const c of NET.closures) {
      const st = this.#state.closures[c.id];
      if (st?.status === "water") st.humidity = round(Math.min(99, (st.humidity ?? 88) + Math.random() * 0.6), 1);
    }
    for (const site of NET.sites) {
      const v = this.#sensors[site.id];
      if (!v) continue;
      const st = this.#state.sites[site.id];
      if (st?.status === "battery") {
        v.mains = false;
        v.generator = "failed";
        v.battery = round(Math.max(18, v.battery - 0.35), 1);
        v.temperature = round(Math.min(34, v.temperature + 0.08), 1);
      } else {
        Object.assign(v, { mains: true, generator: "standby", battery: round(Math.min(100, v.battery + 1), 1), temperature: round(Math.max(21.5, Math.min(25.5, jitter(v.temperature, 0.3))), 1) });
      }
    }
    this.emit("tick", this.live());
  }

  // ---- what the twin knows ----

  /** The cables that carry no light right now. */
  #down() {
    return new Set(NET.segments.filter((s) => this.#segmentState(s.id).status === "cut").map((s) => s.id));
  }

  /** Each circuit's state: up, on its diverse route (protected) or down. */
  #circuits() {
    const down = this.#down();
    return NET.circuits.map((c) => {
      const hit = c.path.filter((s) => down.has(s));
      if (!hit.length) return { ...c, status: "up", on: "primary" };
      const protectedOk = c.protection && !c.protection.some((s) => down.has(s));
      return { ...c, status: protectedOk ? "rerouted" : "down", on: protectedOk ? "protection" : null, hit };
    });
  }

  /** The sites with a lit path to the core (West Bay or Msheireb): any other is cut off. */
  #reachable() {
    const down = this.#down();
    const seen = new Set(CORE);
    const queue = [...CORE];
    while (queue.length) {
      const here = queue.shift();
      for (const s of NET.segments) {
        if (down.has(s.id) || (s.from !== here && s.to !== here)) continue;
        const next = s.from === here ? s.to : s.from;
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return seen;
  }

  /** Each 5G site's state: its named backhaul circuit decides; otherwise its hub (cut off: down; on batteries: battery). */
  #cells(circuits = this.#circuits(), reach = this.#reachable()) {
    const byId = new Map(circuits.map((c) => [c.id, c]));
    return NET.cells.map((c) => {
      const circuit = c.circuit ? byId.get(c.circuit) : null;
      const status = circuit ? (circuit.status === "up" ? "up" : circuit.status) : !reach.has(c.hub) ? "down" : this.#state.sites[c.hub]?.status === "battery" ? "battery" : "up";
      return { ...c, status };
    });
  }

  /** Fibre-to-the-home cells hit by a fault: their hub cut off, or the distribution fibre along a cut trunk (1.5 km). */
  #coverage(reach = this.#reachable()) {
    const cuts = this.#state.incidents.filter((i) => i.status !== "resolved" && i.kind === "cut");
    return NET.hexes.map((h) => {
      if (!reach.has(h.hub) || cuts.some((i) => km([h.lat, h.lon], [i.lat, i.lon]) < 1.5)) return 1;
      return this.#state.sites[h.hub]?.status === "battery" ? 2 : 0;
    });
  }

  /** The impact of the cables down: circuits, clients, SLA and money at risk, 5G sites off air and homes cut off. */
  impact() {
    const all = this.#circuits();
    const circuits = all.filter((c) => c.status !== "up");
    const down = circuits.filter((c) => c.status === "down");
    const clients = [...new Set(circuits.map((c) => c.client))].map((client) => {
      const mine = circuits.filter((c) => c.client === client);
      return { client, contact: mine[0].contact, down: mine.filter((c) => c.status === "down").length, rerouted: mine.filter((c) => c.status === "rerouted").length, critical: mine.some((c) => c.criticality === "critical" && c.status === "down") };
    });
    // Service credits: 10% of a down circuit's monthly fee for a P1 over 4 hours (SLA annex, demonstration figures).
    const atRisk = down.reduce((sum, c) => sum + c.monthlyQar * (c.criticality === "critical" ? 0.25 : 0.1), 0);
    const reach = this.#reachable();
    const cells = this.#cells(all, reach);
    const flags = this.#coverage(reach);
    const homesAffected = NET.hexes.reduce((sum, h, i) => sum + (flags[i] === 1 ? h.homes : 0), 0);
    return {
      circuits: circuits.map(({ id, client, status, criticality, type, bandwidth }) => ({ id, client, status, criticality, type, bandwidth })),
      down: down.length,
      rerouted: circuits.length - down.length,
      clients,
      criticalDown: down.filter((c) => c.criticality === "critical").length,
      creditsAtRiskQar: Math.round(atRisk),
      cells: { down: cells.filter((c) => c.status === "down").length, rerouted: cells.filter((c) => c.status === "rerouted").length, battery: cells.filter((c) => c.status === "battery").length },
      homesAffected,
    };
  }

  /** The heat map: faults and risks with their weight (a cut is hot, an excavator near a trunk warm, a closure taking water mild). */
  #heat() {
    const points = [];
    for (const inc of this.#state.incidents.filter((i) => i.status !== "resolved")) points.push({ lat: inc.lat, lon: inc.lon, weight: { cut: 1, dig: 0.8, degrade: 0.6, water: 0.5, power: 0.7 }[inc.kind] ?? 0.5 });
    for (const p of NET.permits) points.push({ lat: p.lat, lon: p.lon, weight: 0.18 });
    for (const s of NET.segments) {
      const v = this.#sensors[s.id];
      if (v && v.das > 40) {
        const { point } = along(s.points, s.lengthKm / 2);
        points.push({ lat: point[0], lon: point[1], weight: Math.min(1, v.das / 100) });
      }
    }
    return points;
  }

  /** The live state of some cables, sites and closures, cheaply (no routing or coverage): for the 3D Digital Twin's district. */
  states({ segments = [], sites = [], closures = [] } = {}) {
    const down = this.#down();
    const wanted = new Set([...segments, ...sites, ...closures]);
    return {
      segments: Object.fromEntries(
        segments
          .filter((id) => SEGMENT[id])
          .map((id) => {
            const s = SEGMENT[id];
            const st = this.#segmentState(id);
            const v = this.#sensors[id] ?? {};
            const riding = NET.circuits.filter((c) => c.path.includes(id));
            return [id, { id, name: s.name, from: s.from, to: s.to, tier: s.tier, fibres: s.fibres, lengthKm: s.lengthKm, status: st.status, faultKm: st.faultKm ?? null, since: st.since ?? null, traffic: v.traffic ?? null, das: v.das ?? null, lossDbPerKm: v.lossDbPerKm ?? null, circuits: riding.length, critical: riding.filter((c) => c.criticality === "critical").length, lit: down.has(id) ? 0 : Math.round(s.fibres * (0.4 + (hash(s.id) % 30) / 100)) }];
          }),
      ),
      sites: Object.fromEntries(sites.filter((id) => SITE[id]).map((id) => [id, { id, name: SITE[id].name, status: this.#state.sites[id]?.status ?? "ok", since: this.#state.sites[id]?.since ?? null, ...(this.#sensors[id] ?? {}) }])),
      closures: Object.fromEntries(
        closures
          .filter((id) => CLOSURE[id])
          .map((id) => {
            const st = this.#state.closures[id];
            return [id, { ...CLOSURE[id], status: st?.status ?? "ok", humidity: st?.humidity ?? CLOSURE[id].humidity }];
          }),
      ),
      incidents: this.#state.incidents.filter((i) => i.status !== "resolved" && wanted.has(i.target)),
    };
  }

  /** The whole twin for the map: places, cables (with their state), closures, circuits, permits, incidents and KPIs. */
  view() {
    const circuits = this.#circuits();
    const down = this.#down();
    const reroutes = this.#state.incidents.filter((i) => i.status !== "resolved" && i.reroute).map((i) => ({ incident: i.id, segments: i.reroute.segments, points: i.reroute.points }));
    const reach = this.#reachable();
    const flags = this.#coverage(reach);
    return {
      center: { lat: 25.33, lon: 51.2, zoom: 8.2 },
      sites: NET.sites.map((s) => ({ ...s, status: this.#state.sites[s.id]?.status ?? "ok", isolated: !reach.has(s.id) })),
      segments: NET.segments.map((s) => {
        const st = this.#segmentState(s.id);
        const riding = circuits.filter((c) => c.path.includes(s.id));
        return { id: s.id, name: s.name, from: s.from, to: s.to, fibres: s.fibres, tier: s.tier, ring: s.ring, lengthKm: s.lengthKm, points: s.points, status: st.status, faultKm: st.faultKm ?? null, circuits: riding.length, critical: riding.filter((c) => c.criticality === "critical").length, lit: down.has(s.id) ? 0 : Math.round(s.fibres * (0.4 + (hash(s.id) % 30) / 100)) };
      }),
      subsea: SUBSEA.map(([id, name, points]) => ({ id, name, points })),
      closures: NET.closures.map((c) => ({ ...c, status: this.#state.closures[c.id]?.status ?? "ok", humidity: this.#state.closures[c.id]?.humidity ?? c.humidity })),
      circuits: circuits.map(({ id, client, type, bandwidth, criticality, status, path, protection }) => ({ id, client, type, bandwidth, criticality, status, path, protection })),
      permits: NET.permits,
      // 5G sites and fibre-to-the-home coverage, compact: [lat, lon, homes, take-up %, state (0 ok · 1 cut off · 2 hub on batteries)].
      cells: this.#cells(circuits, reach).map(({ id, lat, lon, operator, tech, status, hub, circuit, cluster }) => ({ id, lat, lon, operator, tech, status, hub, circuit, cluster })),
      coverage: { radiusKm: HEX_RADIUS_KM, cells: NET.hexes.map((h, i) => [h.lat, h.lon, h.homes, h.takeup, flags[i]]) },
      incidents: this.#state.incidents.slice(0, 12),
      reroutes,
      heat: this.#heat(),
      impact: this.impact(),
      live: this.live(),
      kpis: this.kpis(),
    };
  }

  /** The sensor values that change every few seconds. */
  live() {
    return { at: new Date().toISOString(), clock: hotelClock.hhmm(), sensors: this.#sensors };
  }

  kpis() {
    const circuits = this.#circuits();
    const open = this.#state.incidents.filter((i) => i.status !== "resolved");
    const km = NET.segments.reduce((sum, s) => sum + s.lengthKm, 0);
    const up = circuits.filter((c) => c.status !== "down").length;
    const cells = this.#cells(circuits);
    const homes = NET.hexes.reduce((sum, h) => sum + h.homes, 0);
    return {
      routeKm: Math.round(km),
      cables: NET.segments.length,
      closures: NET.closures.length,
      sites: NET.sites.length,
      circuits: circuits.length,
      availability: round((up / circuits.length) * 100, 2),
      openIncidents: open.length,
      down: circuits.filter((c) => c.status === "down").length,
      rerouted: circuits.filter((c) => c.status === "rerouted").length,
      cells: cells.length,
      cellsOnAir: cells.filter((c) => c.status !== "down").length,
      homesPassed: homes,
      coverageCells: NET.hexes.length,
      sensors: NET.segments.length * 2 + NET.closures.length * 2 + NET.sites.length * 3 + NET.cells.length * 2,
    };
  }

  /** One thing on the map, with what rides on it and what is happening to it: for the side panel, the AI and the orchestrator. */
  entity(id) {
    const key = String(id ?? "").replace(/^(segment|site|circuit|closure|cell):/, "");
    if (CELL[key]) {
      const c = this.#cells().find((x) => x.id === key);
      const hub = SITE[c.hub];
      // Live radio figures: steady for a few seconds at a time, nothing on air when the site is down.
      const rand = seeded(hash(`${key}:${Math.floor(Date.now() / TICK_MS)}`));
      const onAir = c.status !== "down";
      return {
        type: "cell",
        id: key,
        name: `${c.operator.split(" (")[0]} ${c.tech} site ${key}`,
        detail: `${c.cluster} · backhaul to ${hub?.name ?? c.hub}${c.circuit ? ` on ${c.circuit}` : ""}`,
        lat: c.lat,
        lon: c.lon,
        status: c.status,
        operator: c.operator,
        tech: c.tech,
        cluster: c.cluster,
        hub: c.hub,
        hubName: hub?.name ?? c.hub,
        circuit: c.circuit,
        sectors: 3,
        users: onAir ? Math.round(60 + rand() * 840) : 0,
        loadPercent: onAir ? Math.round(18 + rand() * 70) : 0,
        power: c.status === "battery" ? "On the hub's batteries" : "Mains",
      };
    }
    if (SEGMENT[key]) {
      const s = SEGMENT[key];
      const st = this.#segmentState(key);
      const riding = this.#circuits().filter((c) => c.path.includes(key) || c.protection?.includes(key));
      return {
        type: "segment",
        id: key,
        name: s.name,
        detail: `${s.fibres}-fibre ${s.tier} cable · ${s.lengthKm} km · ${s.ring}`,
        from: SITE[s.from].name,
        to: SITE[s.to].name,
        status: st.status,
        faultKm: st.faultKm ?? null,
        sensors: this.#sensors[key],
        closures: NET.closures.filter((c) => c.segment === key).map((c) => ({ id: c.id, km: c.km, manhole: c.manhole, status: this.#state.closures[c.id]?.status ?? "ok" })),
        permits: NET.permits.filter((p) => p.segment === key),
        circuits: riding.map((c) => ({ id: c.id, client: c.client, type: c.type, criticality: c.criticality, status: c.status, role: c.path.includes(key) ? "primary" : "protection" })),
        incidents: this.#state.incidents.filter((i) => i.target === key).slice(0, 5),
      };
    }
    if (SITE[key]) {
      const s = SITE[key];
      const cables = NET.segments.filter((x) => x.from === key || x.to === key);
      return { type: "site", id: key, name: s.name, kind: s.kind, detail: s.detail, lat: s.lat, lon: s.lon, status: this.#state.sites[key]?.status ?? "ok", sensors: this.#sensors[key] ?? null, cables: cables.map((c) => ({ id: c.id, name: c.name, status: this.#segmentState(c.id).status })), incidents: this.#state.incidents.filter((i) => i.target === key).slice(0, 5) };
    }
    if (CIRCUIT[key]) {
      const c = this.#circuits().find((x) => x.id === key);
      return { type: "circuit", id: key, name: `${c.client} · ${c.type}`, detail: `${c.bandwidth} · ${c.criticality}`, ...c, monthlyQar: undefined };
    }
    if (CLOSURE[key]) {
      const c = CLOSURE[key];
      const st = this.#state.closures[key];
      return { type: "closure", id: key, name: `Splice closure ${key}`, detail: `${c.manhole} · ${SEGMENT[c.segment].name} at ${c.km} km`, segment: c.segment, km: c.km, lat: c.lat, lon: c.lon, status: st?.status ?? "ok", humidity: st?.humidity ?? c.humidity, temperature: c.temperature };
    }
    return null;
  }

  /** What can be @mentioned: cables, places, circuits (closures by search only). */
  mentionables() {
    return [
      ...NET.segments.map((s) => ({ type: "entity", id: `segment:${s.id}`, label: s.id, detail: s.name, group: "Fibre cables", status: this.#segmentState(s.id).status })),
      ...NET.sites.map((s) => ({ type: "entity", id: `site:${s.id}`, label: s.name, detail: s.detail, group: s.kind === "venue" ? "Customer sites" : "Central offices & POPs", status: this.#state.sites[s.id]?.status ?? "ok" })),
      ...NET.circuits.map((c) => ({ type: "entity", id: `circuit:${c.id}`, label: c.id, detail: `${c.client} · ${c.type}`, group: "Circuits" })),
      ...NET.closures.map((c) => ({ type: "entity", id: `closure:${c.id}`, label: c.id, detail: `Splice closure · ${c.manhole}`, group: "Splice closures", hidden: true })),
      ...NET.cells.map((c) => ({ type: "entity", id: `cell:${c.id}`, label: c.id, detail: `${c.operator} ${c.tech} site · ${c.cluster}`, group: "5G sites", hidden: true })),
    ];
  }

  /** The clients on the network, from its circuits (for @mentions and the orchestrator). */
  clients() {
    const map = new Map();
    for (const c of NET.circuits) {
      const entry = map.get(c.client) ?? { client: c.client, contact: c.contact, circuits: [], monthlyQar: 0 };
      entry.circuits.push(c.id);
      entry.monthlyQar += c.monthlyQar;
      map.set(c.client, entry);
    }
    return [...map.values()];
  }

  /** A compact summary for the AI: the network, what is wrong now, and the risks. */
  summary() {
    const impact = this.impact();
    return {
      kpis: this.kpis(),
      problems: [
        ...NET.segments.filter((s) => this.#segmentState(s.id).status !== "ok").map((s) => ({ id: s.id, name: s.name, status: this.#segmentState(s.id).status, faultKm: this.#segmentState(s.id).faultKm ?? null })),
        ...Object.entries(this.#state.closures).filter(([, v]) => v.status !== "ok").map(([id, v]) => ({ id, status: v.status, humidity: v.humidity })),
        ...Object.entries(this.#state.sites).filter(([, v]) => v.status !== "ok").map(([id, v]) => ({ id, name: SITE[id]?.name, status: v.status, battery: this.#sensors[id]?.battery })),
      ],
      impact: { down: impact.down, rerouted: impact.rerouted, criticalDown: impact.criticalDown, creditsAtRiskQar: impact.creditsAtRiskQar, cellsOffAir: impact.cells.down, cellsOnBatteries: impact.cells.battery, homesAffected: impact.homesAffected, clients: impact.clients.slice(0, 12) },
      incidents: this.#state.incidents.slice(0, 6).map(({ id, kind, title, status, clock, missionId, target }) => ({ id, kind, title, status, clock, missionId, target })),
      permits: NET.permits.map(({ id, holder, segment, km: at }) => ({ id, holder, segment, km: at })),
    };
  }

  // ---- simulating faults ----

  /**
   * A fault on the twin: `kind` cut | degrade | dig (on a cable) | water (a closure, or the cable's first one) | power (a
   * central office). Updates the twin, works out the impact and the reroute, and raises the monitoring alarm.
   */
  async simulate({ kind, target, at = null, by = null }) {
    if (!KIND_LABEL[kind]) throw Object.assign(new Error("kind must be cut, degrade, dig, water or power"), { status: 400 });
    const open = this.#state.incidents.find((i) => i.status !== "resolved" && i.target === target && i.kind === kind);
    if (open) throw Object.assign(new Error(`${KIND_LABEL[kind]} is already active on ${target} (${open.id}): restore it first`), { status: 409 });
    let incident;
    if (kind === "power") {
      const site = SITE[target];
      if (!site || !["co", "pop", "landing", "dc"].includes(site.kind)) throw Object.assign(new Error("Choose a central office or POP"), { status: 400 });
      this.#state.sites[target] = { status: "battery", since: new Date().toISOString() };
      this.#sensors[target].battery = 96;
      incident = this.#incident({ kind, target, lat: site.lat, lon: site.lon, title: `${site.name} on batteries`, alarm: `CRITICAL ALARM · ${site.name} (${target}): mains failed at ${hotelClock.hhmm()} and the standby generator did not start. Site on batteries (96%, about 3 hours). Network twin: every circuit through ${target} at risk.` });
    } else {
      const closure = kind === "water" ? (CLOSURE[target] ?? NET.closures.find((c) => c.segment === target)) : null;
      const segment = SEGMENT[closure?.segment ?? target];
      if (!segment) throw Object.assign(new Error("Choose a fibre cable"), { status: 400 });
      const where = closure ? closure.km : Math.min(segment.lengthKm - 0.1, Math.max(0.1, Number.isFinite(Number(at)) && at !== null ? Number(at) : round(segment.lengthKm * (0.25 + Math.random() * 0.5), 2)));
      const { point } = along(segment.points, where);
      const near = NET.closures.filter((c) => c.segment === segment.id).sort((a, b) => Math.abs(a.km - where) - Math.abs(b.km - where))[0];
      const permit = NET.permits.find((p) => p.segment === segment.id && Math.abs(p.km - where) < 1.2);
      const from = SITE[segment.from].name;
      const to = SITE[segment.to].name;
      if (kind === "cut") {
        this.#state.segments[segment.id] = { status: "cut", faultKm: round(where, 2), since: new Date().toISOString() };
        const impact = this.impact();
        const mine = impact.circuits.filter((c) => NET.circuits.find((x) => x.id === c.id)?.path.includes(segment.id));
        const reroute = route(segment.from, segment.to, this.#down());
        incident = this.#incident({
          kind,
          target: segment.id,
          lat: point[0],
          lon: point[1],
          km: round(where, 2),
          title: `Fibre cut on ${segment.id} at ${round(where, 2)} km`,
          reroute: reroute ? { segments: reroute.segments, km: reroute.km, points: reroute.points } : null,
          impact: { down: mine.filter((c) => c.status === "down").map((c) => c.id), rerouted: mine.filter((c) => c.status === "rerouted").map((c) => c.id), clients: [...new Set(mine.map((c) => c.client))] },
          alarm: `CRITICAL ALARM · RFTS/OTDR (Live Operations): LOS on trunk ${segment.id} (${from} → ${to}), ${segment.fibres} fibres. OTDR break at ${round(where, 2)} km from ${from}${near ? `, near ${near.manhole}` : ""}. Fibre cut: ${mine.filter((c) => c.status === "down").length} circuits down (${[...new Set(mine.filter((c) => c.status === "down").map((c) => c.client))].join(", ") || "none"}), ${mine.filter((c) => c.status === "rerouted").length} moved to their diverse route.${permit ? ` Active dig permit ${permit.id} (${permit.holder}) at ${permit.km} km.` : ""}`,
        });
      } else if (kind === "degrade") {
        this.#state.segments[segment.id] = { status: "degraded", faultKm: round(where, 2), since: new Date().toISOString() };
        incident = this.#incident({ kind, target: segment.id, lat: point[0], lon: point[1], km: round(where, 2), title: `${segment.id} degrading at ${round(where, 2)} km`, alarm: `WARNING · OTDR trend (Live Operations): loss on ${segment.id} (${from} → ${to}) up 2.8 dB at ${round(where, 2)} km${near ? ` (${near.manhole})` : ""} in 6 hours and still rising: fibre degrading, likely a stressed splice or a crushed duct. ${NET.circuits.filter((c) => c.path.includes(segment.id)).length} circuits at risk.` });
      } else if (kind === "dig") {
        this.#state.segments[segment.id] = { status: "at_risk", faultKm: round(where, 2), since: new Date().toISOString() };
        incident = this.#incident({ kind, target: segment.id, lat: point[0], lon: point[1], km: round(where, 2), title: `Excavator 3 m from ${segment.id} at ${round(where, 2)} km`, permit: permit?.id ?? null, alarm: `MAJOR ALERT · DAS (distributed acoustic sensing, Live Operations): mechanical excavation 3 m from trunk ${segment.id} (${from} → ${to}) at ${round(where, 2)} km${near ? `, near ${near.manhole}` : ""}. ${permit ? `Dig permit ${permit.id} (${permit.holder}) is active nearby.` : "No dig permit on file within 50 m."} ${NET.circuits.filter((c) => c.path.includes(segment.id)).length} circuits on this cable.` });
      } else {
        const c = closure ?? near;
        this.#state.closures[c.id] = { status: "water", humidity: 88, since: new Date().toISOString() };
        incident = this.#incident({ kind, target: c.id, lat: c.lat, lon: c.lon, km: c.km, title: `Water in splice closure ${c.id}`, alarm: `MINOR ALERT · IoT (Live Operations): humidity 88% and rising in splice closure ${c.id} (${c.manhole}, cable ${segment.id}, ${c.km} km from ${from}) after rain; OTDR step of 1.9 dB growing at the closure. Water ingress: re-enter and reseal before the fibres fail.` });
      }
    }
    await this.#save();
    this.emit("change", this.view());
    this.emit("incident", { type: "opened", incident });
    // The alarm the NMS would send: it starts (or joins) the edition's runbook.
    if (this.#raise) {
      const runbook = RUNBOOKS[`${kind}:${incident.target}`] ?? RUNBOOKS[kind];
      try {
        const alarm = await this.#raise({ text: incident.alarm, from: by ?? null, runbook });
        Object.assign(incident, { alarmId: alarm.id, missionId: alarm.missionId ?? null, runbook: alarm.scenarioName ?? null, runbookStatus: alarm.statusText });
      } catch (error) {
        Object.assign(incident, { runbookStatus: `No runbook started: ${clip(error.message, 160)}` });
      }
      await this.#save();
      this.emit("change", this.view());
      this.emit("incident", { type: "updated", incident });
    }
    console.log(`[network] ${incident.id} ${kind} on ${incident.target}${incident.missionId ? ` -> ${incident.missionId}` : ""}`);
    return incident;
  }

  #incident(fields) {
    const incident = { id: newId("NI"), at: new Date().toISOString(), clock: hotelClock.hhmm(), status: "active", label: KIND_LABEL[fields.kind], ...fields };
    this.#state.incidents = [incident, ...this.#state.incidents].slice(0, MAX_INCIDENTS);
    return incident;
  }

  /** Repair done (or a false alarm): the target is back to normal and its incidents resolved. */
  async restore(target) {
    const key = String(target ?? "");
    const open = this.#state.incidents.filter((i) => i.status !== "resolved" && i.target === key);
    if (!open.length && ![this.#state.segments, this.#state.closures, this.#state.sites].some((m) => Object.hasOwn(m, key))) throw Object.assign(new Error("Nothing to restore there"), { status: 404 });
    delete this.#state.segments[key];
    delete this.#state.closures[key];
    delete this.#state.sites[key];
    for (const i of open) Object.assign(i, { status: "resolved", resolvedAt: new Date().toISOString(), resolvedClock: hotelClock.hhmm() });
    if (Object.hasOwn(this.#sensors, key) && this.#sensors[key].battery !== undefined) this.#sensors[key].battery = Math.max(this.#sensors[key].battery, 60);
    await this.#save();
    this.emit("change", this.view());
    for (const i of open) this.emit("incident", { type: "resolved", incident: i });
    return { restored: key, incidents: open.map((i) => i.id) };
  }

  /** Everything back to normal (the demo's reset). */
  async reset() {
    this.#state = { segments: {}, closures: {}, sites: {}, incidents: [] };
    await this.#save();
    this.emit("change", this.view());
    this.emit("incident", { type: "reset" });
  }

  /** The cables carrying no light right now (for the business records' impact and feasibility). */
  downSegments() {
    return [...this.#down()];
  }

  // ---- the AI's analysis ----

  /** The AI's read of one thing on the map: what is happening, why, the impact and what to do, grounded in the twin's data. */
  async analyze(id) {
    const entity = this.entity(id);
    if (!entity) throw Object.assign(new Error("Not on the live network"), { status: 404 });
    const facts = { entity, network: this.summary() };
    const fallback = this.#ruleAnalysis(entity, facts.network);
    if (!config.chat.endpoint || !config.chat.deployment) return { ...fallback, source: "rules" };
    try {
      const result = await chatJson(
        [
          {
            role: "system",
            content: `You are Aya, the network twin and AIOps agent of Qatar National Broadband Network (QNBN), Qatar's national passive fibre provider. Analyse ONE element of the live network twin for the duty NOC manager, using ONLY the JSON facts given (sensor values, circuits, permits, incidents, impact). Return JSON only: {"headline": "max 12 words", "summary": "2-3 sentences", "cause": "most likely cause, or 'No fault' ", "impact": "who and what is affected, with numbers from the facts", "risk": "low"|"medium"|"high"|"critical", "confidence": 0-1, "actions": [{"who": "an agent or team (Yousef NOC, Karim field dispatch, Basel permits, Ziad partners, Rania client comms, Amira SLA)", "what": "one concrete action"}] (2-5 actions), "watch": "the one sensor or figure to watch next"}. Never invent circuits, clients, permits or numbers that are not in the facts.`,
          },
          { role: "user", content: JSON.stringify(facts).slice(0, 14_000) },
        ],
        { maxTokens: 1500, timeoutMs: 30_000 },
      );
      return {
        headline: clip(result.headline, 120) || fallback.headline,
        summary: clip(result.summary, 600) || fallback.summary,
        cause: clip(result.cause, 240) || fallback.cause,
        impact: clip(result.impact, 400) || fallback.impact,
        risk: ["low", "medium", "high", "critical"].includes(result.risk) ? result.risk : fallback.risk,
        confidence: Number.isFinite(Number(result.confidence)) ? Math.max(0, Math.min(1, Number(result.confidence))) : fallback.confidence,
        actions: (Array.isArray(result.actions) ? result.actions : []).slice(0, 5).map((a) => ({ who: clip(a?.who, 60), what: clip(a?.what, 200) })).filter((a) => a.what),
        watch: clip(result.watch, 160) || fallback.watch,
        source: "ai",
        model: config.chat.deployment,
        at: new Date().toISOString(),
      };
    } catch (error) {
      console.warn("[network] AI analysis fell back to rules:", error.message);
      return { ...fallback, source: "rules" };
    }
  }

  #ruleAnalysis(e, net) {
    const at = new Date().toISOString();
    if (e.type === "segment") {
      const critical = e.circuits.filter((c) => c.criticality === "critical" && c.role === "primary").length;
      if (e.status === "cut") return { headline: `${e.id} is cut at ${e.faultKm} km`, summary: `Loss of light on ${e.id} (${e.from} → ${e.to}). Protected circuits moved to their diverse route; the others are down until the splice.`, cause: e.permits.length ? `Third-party excavation (permit ${e.permits[0].id} nearby)` : "Third-party damage or a duct failure", impact: `${net.impact.down} circuits down, ${net.impact.rerouted} on their diverse route; ${qar(net.impact.creditsAtRiskQar)} in service credits at risk.`, risk: "critical", confidence: 0.9, actions: [{ who: "Karim · field dispatch", what: `Duty engineer and splicing crew to the break at ${e.faultKm} km` }, { who: "Rania · client comms", what: "Notify every affected client within 15 minutes" }, { who: "Basel · permits", what: "Stop any works near the break and open a cost-recovery file" }], watch: "OTDR trace after the first splice", at };
      if (e.status === "at_risk") return { headline: `Excavation threatens ${e.id}`, summary: `DAS hears mechanical digging next to ${e.id}. ${critical} critical circuits ride on this cable.`, cause: "Excavator working near the duct", impact: `${e.circuits.length} circuits would be affected by a cut.`, risk: "high", confidence: 0.85, actions: [{ who: "Basel · permits", what: "Call the contractor and Ashghal to stop the works" }, { who: "Karim · field dispatch", what: "Send the nearest engineer to mark the duct" }], watch: "DAS vibration level at the hotspot", at };
      if (e.status === "degraded") return { headline: `${e.id} losing light`, summary: `Attenuation on ${e.id} is rising at ${e.faultKm} km. A planned repair tonight avoids an outage.`, cause: "Stressed splice or crushed duct", impact: `${e.circuits.length} circuits at risk if it breaks.`, risk: "medium", confidence: 0.75, actions: [{ who: "Ziad · partners", what: "Book a splicing crew for the next maintenance window" }, { who: "Rania · client comms", what: "Send planned-works notices" }], watch: "Loss in dB/km on the OTDR trend", at };
      return { headline: `${e.id} healthy`, summary: `${e.id} carries ${e.circuits.length} circuits with normal loss (${e.sensors?.lossDbPerKm} dB/km) and quiet DAS.`, cause: "No fault", impact: "None", risk: e.permits.length ? "medium" : "low", confidence: 0.8, actions: e.permits.length ? [{ who: "Basel · permits", what: `Watch permit ${e.permits[0].id} near ${e.permits[0].km} km` }] : [], watch: "DAS near active permits", at };
    }
    if (e.type === "site") return { headline: e.status === "battery" ? `${e.name} running on batteries` : `${e.name} normal`, summary: e.status === "battery" ? `Mains and generator failed; batteries at ${e.sensors?.battery}% and the room is warming.` : `Mains on, generator on standby, ${e.sensors?.temperature} °C.`, cause: e.status === "battery" ? "Utility outage and generator failure" : "No fault", impact: e.status === "battery" ? `${e.cables.length} cables terminate here.` : "None", risk: e.status === "battery" ? "critical" : "low", confidence: 0.8, actions: e.status === "battery" ? [{ who: "Yousef · NOC", what: "Get the MEP contractor and a portable generator on site" }] : [], watch: "Battery %", at };
    if (e.type === "closure") return { headline: e.status === "water" ? `Water in ${e.id}` : `${e.id} dry`, summary: e.status === "water" ? `Humidity ${e.humidity}% in the closure after rain.` : `Humidity ${e.humidity}%.`, cause: e.status === "water" ? "Seal failure, water ingress" : "No fault", impact: e.status === "water" ? "Fibres in the closure degrade within days" : "None", risk: e.status === "water" ? "medium" : "low", confidence: 0.8, actions: e.status === "water" ? [{ who: "Ziad · partners", what: "Re-enter and reseal tonight" }] : [], watch: "Humidity trend", at };
    if (e.type === "cell") {
      if (e.status === "down") return { headline: `${e.id} off air`, summary: `${e.operator}'s ${e.tech} site lost its backhaul${e.circuit ? ` (${e.circuit})` : ` to ${e.hubName}`}: about ${e.sectors} sectors of coverage are dark.`, cause: "Backhaul fibre cut upstream", impact: `${e.operator} subscribers around ${e.cluster} fall back to neighbouring sites.`, risk: "high", confidence: 0.85, actions: [{ who: "Rania · client comms", what: `Tell ${e.operator}'s NOC the site and the restore estimate` }, { who: "Karim · field dispatch", what: "Splice the cable that carries its backhaul" }], watch: "Backhaul light level", at };
      if (e.status === "battery") return { headline: `${e.id} on batteries`, summary: `${e.hubName} lost mains and its generator: the site runs on the hub's batteries.`, cause: "Power failure at the hub", impact: "Coverage holds until the batteries run out", risk: "high", confidence: 0.8, actions: [{ who: "Yousef · NOC", what: "Portable generator to the hub" }], watch: "Hub battery %", at };
      return { headline: `${e.id} on air`, summary: `${e.operator}'s ${e.tech} site: ${e.users} users, ${e.loadPercent}% load, backhaul to ${e.hubName}${e.status === "rerouted" ? " on its diverse route" : ""}.`, cause: "No fault", impact: "None", risk: e.status === "rerouted" ? "medium" : "low", confidence: 0.8, actions: [], watch: "Load at the busy hour", at };
    }
    return { headline: `${e.name}`, summary: `${e.status ?? "up"}`, cause: "No fault", impact: "None", risk: "low", confidence: 0.7, actions: [], watch: "Its path", at };
  }
}

export const networkTwin = new NetworkTwin();
export const NETWORK = NET;
export { route as networkRoute, along as networkAlong, KIND_LABEL as NETWORK_FAULTS, RUNBOOKS as NETWORK_RUNBOOKS };
