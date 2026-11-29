// International connectivity through Gulf Bridge International (GBI), part of QNBN Group, as public record has it
// (TeleGeography, Submarine Networks, GBI's and Nokia's announcements): the GBI Cable System (GBICS: ready for service in
// February 2012, 5,270 km) with its self-healing Gulf Ring between the double landings in Qatar and Fujairah, the branches
// to Bahrain, Saudi Arabia, Kuwait, Iraq, Iran and Oman and the leg to Mumbai; GBI's fibre pair on the MENA cable to Egypt
// and Italy; the North Express Route across Iraq (commissioned on 9 November 2026); and the terrestrial route from Doha to
// Al Khobar over QNBN's long-haul to the Abu Samra border POP (the twin's GBI-INT-01). Landing places and systems are real;
// the segments' routes are indicative, and capacities, utilisation, circuits and revenue are demonstration data,
// deterministic. A subsea fault is kept here, never in the live twin: its circuits move to their protection, to the spare
// capacity GBI's subsea NOC can restore, or wait for the repair ship (its ETA worked out from E-Marine's cable depot at
// Jebel Ali, with the permit for the waters the fault is in), and the fault raises the alarm that starts GBI's runbook.
import { EventEmitter } from "node:events";
import { NETWORK, networkTwin } from "../network-twin.js";
import { hotelClock } from "../clock.js";
import { readJson, writeQueue } from "../store.js";
import { nocFile } from "./files.js";

const H = 3_600_000;
const MINUTE = 60_000;
const MAX_HISTORY = 10;
/** The designed process the subsea alarm starts (server/industry-telecom.js). */
export const GBI_RUNBOOK = "GBI subsea cable fault: international capacity rerouted";

const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const toRad = (d) => (d * Math.PI) / 180;
function km([lat1, lon1], [lat2, lon2]) {
  const a = Math.sin(toRad(lat2 - lat1) / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const hash = (text) => [...String(text)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const failure = (message, status) => Object.assign(new Error(message), { status });
const lengthOf = (points) => points.reduce((sum, p, i) => (i ? sum + km(points[i - 1], p) : 0), 0);
/** The point `at` km along a polyline. */
function pointAt(points, at) {
  let left = Math.max(0, at);
  for (let i = 1; i < points.length; i++) {
    const leg = km(points[i - 1], points[i]);
    if (left <= leg || i === points.length - 1) {
      const t = leg ? Math.min(1, left / leg) : 0;
      return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t];
    }
    left -= leg;
  }
  return points.at(-1);
}
// A cable lies longer than the line on the chart (slack over the seabed, around shoals, platforms and anchorages): the GBI
// Cable System's segments are scaled to its published 5,270 km, the others take a usual slack.
const SLACK = 1.06;
const GBICS_KM = 5270;
// Light in fibre: about 5 µs a km each way; the terminals add a little.
const rttMs = (cableKm) => round((cableKm * 2 * 5) / 1000 + 0.4, 1);

// ---------- what is public record ----------
export const GBI_SOURCES = [
  { label: "TeleGeography · Submarine Cable Map: GBICS/MENA", url: "https://www.submarinecablemap.com/submarine-cable/gulf-bridge-international-cable-systemmiddle-east-north-africa-cable-system-gbicsmena", facts: "Ready for service February 2012 · 5,270 km · owned by GBI · landings Al Daayen (Qatar), Al Hidd, Al Khobar, Kuwait City, Al Faw, Bushehr, Fujairah, Al Seeb and Mumbai · Telecom Egypt owns one fibre pair from the branching unit near Oman to Mumbai; GBI owns one fibre pair on MENA" },
  { label: "Submarine Networks · GBI cable system", url: "https://www.submarinenetworks.com/en/systems/asia-europe-africa/gbi", facts: "A self-healing core ring in the Gulf with double landings in Qatar and Fujairah and branched landings in Iran, Iraq, Kuwait, Saudi Arabia, Bahrain and Oman · the first submarine cable to land in Iraq (Al Faw, with ITPC) · landing partners include Ooredoo, Vodafone Qatar, Batelco, stc, du and Omantel" },
  { label: "TeleGeography · MENA cable", url: "https://www.submarinecablemap.com/submarine-cable/middle-east-north-africa-mena-cable-systemgulf-bridge-international", facts: "Al Seeb, Jeddah, Zafarana, Abu Talat and Mazara del Vallo · Telecom Egypt owns five fibre pairs, GBI one that connects to its Gulf ring" },
  { label: "Qatar News Agency · 2 October 2024", url: "https://qna.org.qa/en/news/news-details?id=0019-qia-to-combine-qnbn-and-gbi-as-part-of-efforts-to-enhance-qatars-digital-infrastructure-ecosystem&date=2/10/2024", facts: "The Qatar Investment Authority announced its intention to combine QNBN and GBI into a carrier-neutral digital and AI infrastructure leader" },
  { label: "Nokia · 22 October 2025", url: "https://fiberbroadband.org/2025/10/22/gbi-selects-nokia-to-build-new-network-for-faster-more-resilient-connectivity-across-the-middle-east/", facts: "GBI selected Nokia's optical platform for a new terrestrial network through Iraq, also designed for subsea backhaul: more than 50 Tbps, 100G to 400G services" },
  { label: "GBI · 9 November 2026", url: "https://www.gbiinc.com/from-doha-iraqs-minister-of-communications-commissions-qatari-company-gbis-north-express-route-carrying-capacity-from-east-to-west-via-iraq-alongside-the-board-member-chief-executive-offic/", facts: "Iraq's Minister of Communications commissioned GBI's North Express Route, carrying capacity from East to West via Iraq, from GBI's network operations centre in Doha with Eng. Ahmad Mohamed Al-Kuwari" },
  { label: "E-Marine PJSC (Jebel Ali, Dubai)", url: "https://www.uae-shipping.net/directory/e-marine-pjsc-dubai", facts: "Submarine cable installation, maintenance and repair with a cable depot at Jebel Ali; cable ships CS Maram, CS NIWA, CS Umm Al Anber and CS Etisalat" },
];

export const GBI_FACTS = {
  name: "Gulf Bridge International (GBI)",
  group: "Part of QNBN Group: on 2 October 2024 the Qatar Investment Authority announced the combination of QNBN and GBI into a carrier-neutral digital and AI infrastructure leader.",
  leader: "Eng. Ahmad Mohamed Al-Kuwari",
  noc: "GBI's network operations centre in Doha",
  system: "GBI Cable System (GBICS)",
  rfs: "February 2012",
  lengthKm: 5270,
  landings: 9,
  design: "A self-healing core ring in the Gulf with double landings in Qatar and Fujairah, branched landings in Bahrain, Saudi Arabia, Kuwait, Iraq, Iran and Oman, and a leg to Mumbai.",
  reach: "The GBI Smart Network: investments in 9 major subsea cable systems, 9 points of presence and 17 cable landings between London and Singapore.",
  products: "Wavelengths (DWDM), IPLC, Ethernet, IP transit, Azure ExpressRoute in Qatar and Kuwait, SD-WAN and data-centre connectivity",
  milestones: [
    { date: "2012-02", text: "GBI Cable System ready for service" },
    { date: "2014-11", text: "MENA cable completed: GBI's fibre pair to Egypt and Italy" },
    { date: "2024-10-02", text: "QIA announces the combination of QNBN and GBI" },
    { date: "2025-10-22", text: "Nokia selected for the terrestrial network through Iraq (more than 50 Tbps)" },
    { date: "2026-11-09", text: "North Express Route commissioned from GBI's NOC in Doha" },
  ],
  demo: "Landing places, systems and milestones are public record. The routes drawn are indicative; capacities, utilisation, circuits, clients' contracts and revenue are demonstration data.",
};

// ---------- the network ----------
// [id, name, place, country, kind, lat, lon, landing partner, detail]
const NODE_ROWS = [
  ["DOHA", "Doha · QNBN core", "Msheireb CO", "Qatar", "core", 25.2858, 51.5262, "QNBN", "Operators, hyperscalers and the Government Network meet GBI in the meet-me rooms of QNBN's central offices"],
  ["QA", "Qatar landing", "Al Daayen", "Qatar", "landing", 25.57, 51.51, "Ooredoo · Vodafone Qatar", "GBI's Qatar landing: the Gulf Ring lands here twice and the north trunk starts here. QNBN backhauls it to Msheireb CO (the twin's LS-GBI and LS-MS-01)"],
  ["BH", "Bahrain landing", "Al Hidd", "Bahrain", "landing", 26.23, 50.665, "Batelco", "Branch landing off the north trunk"],
  ["SA", "Saudi Arabia landing", "Al Khobar", "Saudi Arabia", "landing", 26.28, 50.215, "stc", "Branch landing off the north trunk; the terrestrial route from Abu Samra meets it"],
  ["KW", "Kuwait landing", "Kuwait City", "Kuwait", "landing", 29.33, 48.08, "Ministry of Communications", "Branch landing at the north end of the trunk"],
  ["IQ", "Iraq landing", "Al Faw", "Iraq", "landing", 29.92, 48.55, "ITPC", "The first submarine cable to land in Iraq; the North Express Route starts here"],
  ["IR", "Iran landing", "Bushehr", "Iran", "landing", 28.97, 50.82, "TIC", "Branch landing off the north trunk"],
  ["AE", "UAE landing", "Fujairah", "United Arab Emirates", "landing", 25.12, 56.355, "du", "The Gulf Ring's other double landing, east of the Strait of Hormuz"],
  ["OM", "Oman landing", "Al Seeb", "Oman", "landing", 23.69, 58.18, "Omantel", "Branch landing; GBI's fibre pair on the MENA cable starts here"],
  ["IN", "India landing", "Mumbai", "India", "landing", 19.08, 72.84, "Sify (landing station)", "The India leg (Telecom Egypt owns its second fibre pair)"],
  ["EU", "Europe", "Mazara del Vallo · Türkiye", "Europe", "onward", 37.65, 12.59, "Telecom Egypt (MENA) · partners in Türkiye", "Onward to Milan, Marseille, London and Frankfurt"],
  ["BU1", "Branching unit BU-1", "off Bahrain", null, "bu", 26.55, 50.95, null, "The north trunk branches to Al Hidd and Al Khobar"],
  ["BU2", "Branching unit BU-2", "off Bushehr", null, "bu", 28.1, 50.05, null, "The north trunk branches to Bushehr"],
  ["BU3", "Branching unit BU-3", "off Kuwait", null, "bu", 29.2, 48.7, null, "The north trunk branches to Kuwait City and Al Faw"],
  ["BU4", "Branching unit BU-4", "Gulf of Oman", null, "bu", 24.05, 58.45, null, "The east leg branches to Al Seeb and Mumbai"],
];

// [id, name, system, kind, from, to, fibre pairs, design Tbps, lit Tbps, carriers' capacity Gbps (IRUs and leases, not
// itemised), deepest water m, QAR a month per carrier Gbps, waypoints [lat, lon]..., extra]
const SEGMENT_ROWS = [
  ["QB", "QNBN backhaul: landing station → Msheireb CO", "QNBN", "backhaul", "DOHA", "QA", null, 25.6, 6.4, 2200, 0, 0, [[25.36, 51.52], [25.45, 51.5]], { twin: ["LS-MS-01"], group: "QNBN in Qatar", note: "QNBN's 144-fibre backhaul between GBI's landing station and Msheireb CO (LS-MS-01 in the network twin): every subsea circuit to Doha rides it" }],
  ["S1", "Gulf Ring south: Qatar → Fujairah", "GBICS", "subsea", "QA", "AE", 2, 12.8, 2.8, 2000, 90, 520, [[25.58, 51.72], [25.3, 52.25], [24.95, 52.95], [24.92, 53.8], [25.2, 54.55], [25.6, 55.05], [26.02, 55.55], [26.45, 56.18], [26.42, 56.62], [25.95, 56.68], [25.45, 56.55]], { group: "Gulf Ring", twinSubsea: "GBI-E" }],
  ["S2", "Gulf Ring north: Qatar → Fujairah", "GBICS", "subsea", "QA", "AE", 2, 12.8, 3.2, 1500, 95, 520, [[25.8, 51.78], [25.95, 52.25], [26.25, 52.9], [26.5, 53.5], [26.3, 54.2], [26.25, 54.95], [26.42, 55.55], [26.64, 56.25], [26.62, 56.75], [26.05, 56.95], [25.5, 56.8]], { group: "Gulf Ring", twinSubsea: "GBI-E" }],
  ["S3", "North trunk: Qatar → BU-1", "GBICS", "subsea", "QA", "BU1", 2, 9.6, 1.8, 1250, 60, 560, [[25.78, 51.66], [26.1, 51.64], [26.38, 51.42]], { group: "North trunk", twinSubsea: "GBI-W" }],
  ["S4", "Bahrain branch: BU-1 → Al Hidd", "GBICS", "subsea", "BU1", "BH", 1, 4.8, 0.6, 350, 25, 600, [[26.38, 50.8]], { group: "Branches" }],
  ["S5", "Saudi branch: BU-1 → Al Khobar", "GBICS", "subsea", "BU1", "SA", 1, 4.8, 0.8, 520, 30, 600, [[26.55, 50.55], [26.4, 50.36]], { group: "Branches" }],
  ["S6", "North trunk: BU-1 → BU-2", "GBICS", "subsea", "BU1", "BU2", 2, 9.6, 1.6, 1000, 75, 560, [[27.2, 50.7], [27.7, 50.35]], { group: "North trunk" }],
  ["S7", "Iran branch: BU-2 → Bushehr", "GBICS", "subsea", "BU2", "IR", 1, 4.8, 0.4, 180, 45, 0, [[28.55, 50.45]], { group: "Branches", note: "Capacity held by the landing party under its landing agreement" }],
  ["S8", "North trunk: BU-2 → BU-3", "GBICS", "subsea", "BU2", "BU3", 2, 9.6, 1.4, 820, 40, 560, [[28.65, 49.35]], { group: "North trunk" }],
  ["S9", "Kuwait branch: BU-3 → Kuwait City", "GBICS", "subsea", "BU3", "KW", 1, 4.8, 0.6, 330, 25, 600, [[29.28, 48.35]], { group: "Branches" }],
  ["S10", "Iraq branch: BU-3 → Al Faw", "GBICS", "subsea", "BU3", "IQ", 1, 4.8, 0.8, 360, 20, 600, [[29.6, 48.68]], { group: "Branches" }],
  ["S11", "East leg: Fujairah → BU-4", "GBICS", "subsea", "AE", "BU4", 2, 12.8, 2.4, 1450, 2900, 640, [[24.9, 56.95], [24.45, 57.7]], { group: "East leg" }],
  ["S12", "Oman branch: BU-4 → Al Seeb", "GBICS", "subsea", "BU4", "OM", 1, 6.4, 1.2, 560, 1800, 640, [[23.85, 58.3]], { group: "Branches" }],
  ["S13", "India leg: BU-4 → Mumbai", "GBICS", "subsea", "BU4", "IN", 1, 8, 1.8, 1150, 4100, 720, [[23.8, 59.3], [23.3, 60.4], [22.4, 62.8], [21.2, 66.5], [20, 70], [19.3, 72.2]], { group: "East leg", offMap: "Mumbai", note: "GBI's fibre pair; Telecom Egypt owns the other" }],
  ["MENA", "MENA (GBI's fibre pair): Al Seeb → Jeddah → Egypt → Mazara del Vallo", "MENA", "subsea", "OM", "EU", 1, 6.4, 1.6, 980, 3600, 980, [[23.62, 58.75], [23.05, 59.45], [22.45, 60.05], [21.5, 60.2], [19, 58.7], [16.5, 55.5], [13.8, 51.5], [12.3, 45.5], [12.6, 43.3], [15.5, 41.8], [19.5, 39.4], [21.48, 39.15], [24.5, 36.3], [27.8, 33.8], [29.12, 32.65], [30.1, 31.4], [31.07, 29.7], [32.8, 25.5], [34.7, 19], [36.8, 14]], { group: "Onward", offMap: "Jeddah · Egypt · Italy", rfs: "November 2014", note: "Telecom Egypt's cable (five fibre pairs); GBI holds one, joined to its Gulf ring at Al Seeb" }],
  ["NER", "North Express Route (terrestrial): Al Faw → Basra → Baghdad → Türkiye", "North Express Route", "terrestrial", "IQ", "EU", null, 50, 1.2, 420, 0, 940, [[30.5, 47.81], [31.05, 46.25], [32.5, 45.82], [33.31, 44.36], [34.6, 43.68], [36.34, 43.13], [37.13, 42.68]], { group: "Onward", openEnd: true, onwardKm: 3300, offMap: "Baghdad · Türkiye · Europe", rfs: "Commissioned 9 November 2026", note: "Built on Nokia's 1830 GX optical platform (more than 50 Tbps): East–West capacity that does not cross the Red Sea" }],
  ["T1", "Abu Samra terrestrial: Doha → Abu Samra → Al Khobar", "QNBN long-haul + cross-border", "terrestrial", "DOHA", "SA", null, 9.6, 0.4, 0, 0, 0, null, { twin: ["MS-RY-01", "RY-SH-01", "SH-DK-01", "DK-AS-01"], group: "QNBN in Qatar", note: "GBI's 4 x 100G international backhaul over QNBN's west long-haul to the Abu Samra border POP (GBI-INT-01 in the twin), then a Saudi carrier's fibre to Al Khobar" }],
];
// The international circuits QNBN Group's clients and GBI's carrier customers buy, itemised (the rest is carriers'
// capacity per segment). [id, client, QNBN client ID, contact key, customer type, service, bandwidth, Gbps, from, to,
// destination, path, protection: a pre-provisioned diverse path | "restorable" (GBI's NOC moves it to spare capacity) |
// "bgp" (IP transit: the routes move to GBI's other upstreams) | "none", restoration class (1 national operators and the
// Government Network, 2 cloud, 3 carriers, 4 enterprises), QAR a month, since]
const CIRCUIT_ROWS = [
  ["GBI-WAV-1001", "Ooredoo", "ACC-OOREDOO", "c_ooredoo", "Operator", "Wavelength", "100G", 100, "DOHA", "IN", "Mumbai", ["QB", "S2", "S11", "S13"], "restorable", 1, 165000, 2019],
  ["GBI-IPT-1002", "Ooredoo", "ACC-OOREDOO", "c_ooredoo", "Operator", "IP transit", "100G port", 100, "DOHA", "AE", "GBI IP core, Fujairah", ["QB", "S2"], "bgp", 1, 120000, 2018],
  ["GBI-WAV-1003", "Ooredoo", "ACC-OOREDOO", "c_ooredoo", "Operator", "Wavelength", "100G", 100, "DOHA", "EU", "Milan, over MENA", ["QB", "S1", "S11", "S12", "MENA"], ["QB", "S2", "S11", "S12", "MENA"], 1, 245000, 2021],
  ["GBI-WAV-1004", "Vodafone Qatar", "ACC-VODAFONE", "c_vodafone", "Operator", "Wavelength", "100G", 100, "DOHA", "AE", "Fujairah", ["QB", "S2"], "restorable", 1, 98000, 2020],
  ["GBI-IPT-1005", "Vodafone Qatar", "ACC-VODAFONE", "c_vodafone", "Operator", "IP transit", "40G", 40, "DOHA", "IN", "GBI IP core, Mumbai", ["QB", "S1", "S11", "S13"], "bgp", 1, 54000, 2019],
  ["GBI-IPLC-1006", "Vodafone Qatar", "ACC-VODAFONE", "c_vodafone", "Operator", "IPLC", "10G", 10, "DOHA", "KW", "Kuwait City", ["QB", "S3", "S6", "S8", "S9"], "restorable", 1, 36000, 2022],
  ["GBI-WAV-1007", "Microsoft", "ACC-MSFT", "c_microsoft", "Hyperscaler", "Wavelength", "100G (Azure backbone)", 100, "DOHA", "AE", "Fujairah, to the UAE cloud regions", ["QB", "S2"], "restorable", 2, 118000, 2022],
  ["GBI-WAV-1008", "Microsoft", "ACC-MSFT", "c_microsoft", "Hyperscaler", "Wavelength", "100G (Azure backbone)", 100, "DOHA", "EU", "Europe, over the North Express Route", ["QB", "S3", "S6", "S8", "S10", "NER"], "restorable", 2, 230000, 2026],
  ["GBI-ER-1009", "Azure ExpressRoute clients (Kuwait)", null, null, "Enterprise", "ExpressRoute", "4 x 10G", 40, "KW", "DOHA", "Azure Qatar Central, Doha", ["S9", "S8", "S6", "S3", "QB"], "restorable", 2, 96000, 2023],
  ["GBI-WAV-1010", "Google", "ACC-GOOGLE", "c_google", "Hyperscaler", "Wavelength", "100G", 100, "DOHA", "AE", "Fujairah", ["QB", "S2"], "restorable", 2, 112000, 2023],
  ["GBI-WAV-1011", "Google", "ACC-GOOGLE", "c_google", "Hyperscaler", "Wavelength", "100G", 100, "DOHA", "IN", "Mumbai", ["QB", "S1", "S11", "S13"], ["QB", "S2", "S11", "S13"], 2, 158000, 2024],
  ["GBI-WAV-1012", "Bharti Airtel", null, null, "Carrier", "Wavelength", "100G", 100, "IN", "EU", "Mumbai to Milan", ["S13", "S12", "MENA"], "none", 3, 210000, 2018],
  ["GBI-IPLC-1013", "Batelco", null, null, "Carrier", "IPLC", "10G", 10, "BH", "DOHA", "Doha", ["S4", "S3", "QB"], "restorable", 3, 32000, 2016],
  ["GBI-IPLC-1014", "stc", null, null, "Carrier", "IPLC", "10G", 10, "SA", "DOHA", "Doha", ["S5", "S3", "QB"], ["T1"], 3, 34000, 2017],
  ["GBI-EPL-1015", "Zain Kuwait", null, null, "Carrier", "Ethernet", "10G", 10, "KW", "AE", "Fujairah", ["S9", "S8", "S6", "S3", "S1"], "restorable", 3, 52000, 2020],
  ["GBI-IPT-1016", "ITPC (Iraq)", null, null, "Carrier", "IP transit", "100G", 100, "IQ", "DOHA", "GBI IP core, Doha", ["S10", "S8", "S6", "S3", "QB"], "bgp", 3, 175000, 2019],
  ["GBI-WAV-1017", "Omantel", null, null, "Carrier", "Wavelength", "100G", 100, "OM", "DOHA", "Doha", ["S12", "S11", "S1", "QB"], ["S12", "S11", "S2", "QB"], 3, 96000, 2021],
  ["GBI-WAV-1018", "Telecom Egypt", null, null, "Carrier", "Wavelength", "100G", 100, "OM", "DOHA", "Doha, from the MENA landing", ["S12", "S11", "S2", "QB"], ["S12", "S11", "S1", "QB"], 3, 102000, 2022],
  ["GBI-WAV-1019", "du", null, null, "Carrier", "Wavelength", "100G", 100, "AE", "DOHA", "Doha", ["S1", "QB"], ["S2", "QB"], 3, 84000, 2020],
  ["GBI-EPL-1020", "beIN Sports", "ACC-BEIN", "c_bein", "Broadcaster", "Ethernet", "10G (contribution)", 10, "DOHA", "EU", "London, over MENA", ["QB", "S1", "S11", "S12", "MENA"], ["QB", "S2", "S11", "S12", "MENA"], 4, 72000, 2019],
  ["GBI-IPLC-1021", "QIIB", "ACC-QIIB", "c_qiib", "Enterprise", "IPLC", "1G", 1, "DOHA", "AE", "Dubai, disaster recovery", ["QB", "S2"], ["QB", "S1"], 4, 18000, 2021],
  ["GBI-IPLC-1022", "Government Network (GN)", "ACC-GN", "c_gn", "Government", "IPLC", "10G", 10, "DOHA", "SA", "Riyadh, GCC government exchange", ["T1"], ["QB", "S3", "S5"], 1, 46000, 2018],
];
const CLASS_LABEL = { 1: "National operators and government", 2: "Cloud", 3: "Carriers", 4: "Enterprises and broadcasters" };
// Where GBI's IP core peers and buys upstream transit: IP transit follows BGP to any of them.
const IP_POPS = ["DOHA", "AE", "IN", "EU"];
// GBI's international SLA (demonstration terms): 5% of the monthly charge for every started 24 hours of outage after the
// first 4 hours, up to half of it.
const CREDIT = { graceH: 4, perDay: 0.05, cap: 0.5 };

// ---------- the Gulf, simplified (the map and the waters a fault is in) ----------
// Coastlines as runs per country, walked with the sea on the right: together with the map's edge they close the sea.
const COAST = [
  ["IR", [[29.93, 48.66], [30.02, 48.92], [30.1, 49.05], [30.2, 49.45], [30.24, 49.72], [30.12, 50.05], [30.05, 50.17], [29.75, 50.33], [29.58, 50.51], [29.25, 50.66], [28.98, 50.8], [28.8, 50.88], [28.45, 51.08], [28.15, 51.25], [27.95, 51.55], [27.84, 51.94], [27.8, 52.1], [27.48, 52.6], [27.3, 52.95], [27.05, 53.35], [26.85, 53.75], [26.73, 54.27], [26.56, 54.88], [26.72, 55.25], [26.88, 55.55], [27.1, 56.05], [27.18, 56.3], [27.1, 56.75], [26.85, 57.05], [26.5, 57.1], [26.1, 57.2], [25.83, 57.32], [25.65, 57.78], [25.58, 58.3], [25.47, 58.85], [25.38, 59.4], [25.4, 60]]],
  ["OM", [[22, 59.66], [22.3, 59.79], [22.53, 59.8], [22.58, 59.53], [22.9, 59.2], [23.15, 58.95], [23.45, 58.75], [23.6, 58.58], [23.67, 58.19], [23.72, 57.88], [23.9, 57.55], [24.2, 57.05], [24.36, 56.74], [24.75, 56.48], [24.97, 56.39]]],
  ["AE", [[24.99, 56.37], [25.12, 56.35], [25.4, 56.36], [25.62, 56.28]]],
  ["OM", [[25.64, 56.3], [25.9, 56.38], [26.15, 56.47], [26.38, 56.41], [26.25, 56.28], [26.18, 56.24], [26.05, 56.1], [25.95, 56.05]]],
  ["AE", [[25.8, 55.95], [25.56, 55.55], [25.38, 55.4], [25.25, 55.28], [25.05, 55.1], [24.85, 54.8], [24.55, 54.42], [24.25, 53.95], [24.12, 53.45], [24.1, 52.75], [24.2, 52.55], [24, 52.1], [24.05, 51.75], [24.25, 51.6]]],
  ["SA", [[24.45, 51.45]]],
  ["QA", [[24.62, 51.38], [24.82, 51.5], [24.99, 51.56], [25.17, 51.61], [25.26, 51.61], [25.3, 51.54], [25.37, 51.55], [25.45, 51.52], [25.57, 51.51], [25.68, 51.51], [25.92, 51.6], [26.03, 51.37], [26.15, 51.22], [25.98, 51.03], [25.75, 50.94], [25.55, 50.83], [25.42, 50.76], [25.1, 50.8], [24.75, 50.82]]],
  ["SA", [[24.9, 50.62], [25.25, 50.52], [25.6, 50.3], [25.95, 50.18], [26.28, 50.21], [26.45, 50.12], [26.65, 50.17], [26.9, 49.85], [27.05, 49.65], [27.45, 49.3], [27.95, 48.85], [28.42, 48.52]]],
  ["KW", [[28.55, 48.42], [28.85, 48.28], [29.08, 48.15], [29.35, 48.1], [29.38, 47.98], [29.55, 47.75], [29.6, 47.95], [29.62, 48.1], [29.8, 48.15], [29.88, 48.38]]],
  ["IQ", [[29.95, 48.42], [29.89, 48.6]]],
];
const ISLANDS = [
  ["BH", "Bahrain", [[26.29, 50.6], [26.27, 50.66], [26.22, 50.67], [26.15, 50.62], [26, 50.62], [25.83, 50.58], [25.8, 50.53], [25.9, 50.46], [26.1, 50.45], [26.22, 50.48], [26.26, 50.55]]],
  ["IR", "Qeshm", [[26.55, 55.27], [26.7, 55.6], [26.82, 55.92], [26.93, 56.28], [27, 56.2], [26.92, 55.92], [26.8, 55.55], [26.66, 55.3]]],
];
// Small islands that count for the waters a fault is in (not drawn).
const ISLETS = [["QA", 25.67, 52.41], ["AE", 25.15, 52.87], ["IR", 26.53, 53.97]];
const BORDERS = [
  [[29.1, 46.62], [29.62, 46.95], [30.07, 47.25], [30.1, 47.72], [29.915, 48.4]],
  [[29.1, 46.62], [28.98, 47.45], [28.55, 48.42]],
  [[30.8, 47.66], [30.45, 48], [30.15, 48.32], [29.91, 48.63]],
  [[24.75, 50.82], [24.62, 51.05], [24.62, 51.38]],
  [[24.25, 51.6], [22.95, 52.58], [22.7, 55.2]],
  [[22.7, 55.2], [23.6, 55.48], [24.22, 55.78], [24.62, 56.02], [24.98, 56.38]],
  [[25.95, 56.05], [25.8, 56.17], [25.63, 56.29]],
  [[22.7, 55.2], [22, 54.55]],
];
const COUNTRY = table([["QA", "Qatar"], ["BH", "Bahrain"], ["SA", "Saudi Arabia"], ["KW", "Kuwait"], ["IQ", "Iraq"], ["IR", "Iran"], ["AE", "United Arab Emirates"], ["OM", "Oman"], ["IN", "India"]]);
const LABELS = [
  { text: "IRAQ", lat: 30.55, lon: 47.05, kind: "country" },
  { text: "KUWAIT", lat: 28.88, lon: 47.5, kind: "country" },
  { text: "SAUDI ARABIA", lat: 25.3, lon: 48.4, kind: "country" },
  { text: "QATAR", lat: 25.08, lon: 51.18, kind: "country" },
  { text: "BAHRAIN", lat: 25.55, lon: 50.5, kind: "country" },
  { text: "UNITED ARAB EMIRATES", lat: 23.55, lon: 54.1, kind: "country" },
  { text: "OMAN", lat: 22.75, lon: 57.6, kind: "country" },
  { text: "IRAN", lat: 29.1, lon: 52.6, kind: "country" },
  { text: "Arabian Gulf", lat: 27.3, lon: 51.4, kind: "sea" },
  { text: "Gulf of Oman", lat: 24.95, lon: 58.1, kind: "sea" },
  { text: "Strait of Hormuz", lat: 26.93, lon: 56.72, kind: "strait" },
];
export const GULF_BBOX = [46.6, 22, 60, 30.8];

// The repair: E-Marine's cable ships sail from the cable depot at Jebel Ali; the Strait of Hormuz is on the way east.
export const DEPOT = { name: "E-Marine cable depot, Jebel Ali (Dubai)", lat: 25.01, lon: 55.06 };
const HORMUZ = [26.5, 56.45];
const SHIPS = {
  shallow: { name: "CS Etisalat", detail: "E-Marine's shallow-water cable ship, for the Gulf's 20–100 m depths" },
  deep: { name: "CS Niwa", detail: "E-Marine's DP2 cable ship with a work-class ROV, for deep water" },
};
const KNOTS = 18.52;
// Hours to a permit to work in each state's territorial waters (outside them, on its continental shelf, half, at least 12).
const PERMIT_H = table([["QA", 30], ["BH", 48], ["SA", 72], ["KW", 72], ["IQ", 96], ["IR", 120], ["AE", 48], ["OM", 48], ["IN", 96]]);
const TERRITORIAL_KM = 22.2;
// ---------- the model, built once ----------
const NODES = NODE_ROWS.map(([id, name, place, country, kind, lat, lon, partner, detail]) => ({ id, name, place, country, kind, lat, lon, partner, detail }));
const NODE = table(NODES.map((n) => [n.id, n]));
const TWIN_SEGMENT = table(NETWORK.segments.map((s) => [s.id, s]));

/** The twin's cables joined into one line, each the right way round (from `start`). */
function twinLine(ids, start) {
  const out = [];
  let at = start;
  for (const id of ids) {
    const s = TWIN_SEGMENT[id];
    if (!s) continue;
    const pts = s.from === at ? s.points : [...s.points].reverse();
    out.push(...(out.length ? pts.slice(1) : pts));
    at = s.from === at ? s.to : s.from;
  }
  return out;
}

const linePoints = (id, from, to, waypoints, extra) => {
  const a = NODE[from];
  const b = NODE[to];
  const points = id === "T1" ? [...twinLine(extra.twin, "CO-MS"), [24.73, 50.7], [25.3, 49.68], [25.95, 49.95], [b.lat, b.lon]] : [[a.lat, a.lon], ...waypoints, ...(extra.openEnd ? [] : [[b.lat, b.lon]])];
  return points.map(([la, lo]) => [round(la, 4), round(lo, 4)]);
};
const GBICS_SLACK = GBICS_KM / SEGMENT_ROWS.filter((r) => r[2] === "GBICS").reduce((sum, r) => sum + lengthOf(linePoints(r[0], r[4], r[5], r[12], r[13])), 0);
const SEGMENTS = SEGMENT_ROWS.map(([id, name, system, kind, from, to, pairs, designTbps, litTbps, carriersGbps, depthM, rateQar, waypoints, extra]) => {
  const points = linePoints(id, from, to, waypoints, extra);
  const slack = system === "GBICS" ? GBICS_SLACK : kind === "subsea" ? SLACK : 1.03;
  const lengthKm = Math.round(lengthOf(points) * slack);
  return { id, name, system, kind, from, to, pairs, designTbps, litTbps, carriersGbps, depthM, rateQar, points, slack, lengthKm, routeKm: lengthKm + (extra.onwardKm ?? 0), ...extra };
});
const SEGMENT = table(SEGMENTS.map((s) => [s.id, s]));

const CIRCUITS = CIRCUIT_ROWS.map(([id, client, clientId, contact, type, service, bandwidth, gbps, from, to, destination, path, protection, cls, monthlyQar, since]) => ({
  id,
  client,
  clientId,
  contact,
  type,
  service,
  bandwidth,
  gbps,
  from,
  to,
  destination,
  path,
  protection: Array.isArray(protection) ? protection : null,
  mode: Array.isArray(protection) ? "protected" : protection,
  cls,
  monthlyQar,
  since,
}));

/** The nodes a path walks through from `from`, or null when its segments do not join up into one walk. */
export function walk(path, from) {
  const nodes = [from];
  let at = from;
  for (const id of path) {
    const s = SEGMENT[id];
    if (!s || (s.from !== at && s.to !== at)) return null;
    at = s.from === at ? s.to : s.from;
    nodes.push(at);
  }
  return nodes;
}
/** A path's line on the chart, from `from`. */
function pathPoints(path, from) {
  const out = [];
  let at = from;
  for (const id of path) {
    const s = SEGMENT[id];
    const pts = s.from === at ? s.points : [...s.points].reverse();
    // An open-ended route (the North Express Route to Türkiye) is drawn as far as it goes.
    out.push(...(out.length ? pts.slice(1) : pts));
    at = s.from === at ? s.to : s.from;
  }
  return out;
}
const pathKm = (path) => path.reduce((sum, id) => sum + (SEGMENT[id]?.routeKm ?? 0), 0);

// What each segment carries in normal service: its circuits (primary), the protection reserved for circuits whose diverse
// path crosses it, and the carriers' capacity.
const LOAD = (() => {
  const load = table(SEGMENTS.map((s) => [s.id, { primary: 0, reserved: 0, circuits: 0, protecting: 0, itemisedQar: 0 }]));
  for (const c of CIRCUITS) {
    const total = pathKm(c.path) || 1;
    for (const id of c.path) {
      load[id].primary += c.gbps;
      load[id].circuits += 1;
      load[id].itemisedQar += (c.monthlyQar * SEGMENT[id].routeKm) / total;
    }
    for (const id of c.protection ?? []) {
      if (c.path.includes(id)) continue;
      load[id].reserved += c.gbps;
      load[id].protecting += 1;
    }
  }
  for (const s of SEGMENTS) {
    const l = load[s.id];
    l.used = l.primary + l.reserved + s.carriersGbps;
    l.spare = Math.max(0, Math.round(s.litTbps * 1000 - l.used));
    l.carriersQar = s.carriersGbps * s.rateQar;
  }
  return load;
})();

/**
 * Every way from `from` to `to` over the segments not in `down`, shortest first. Europe is a destination, never a way
 * through (no Doha–Fujairah wavelength is restored by way of Sicily).
 */
function routes(from, to, down, maxKm = Infinity) {
  const out = [];
  const seen = new Set([from]);
  const step = (at, path, length) => {
    if (length > maxKm) return;
    if (at === to) return void out.push({ segments: [...path], km: Math.round(length) });
    if (at === "EU" && path.length) return;
    for (const s of SEGMENTS) {
      if (down.has(s.id) || (s.from !== at && s.to !== at)) continue;
      const next = s.from === at ? s.to : s.from;
      if (seen.has(next)) continue;
      seen.add(next);
      path.push(s.id);
      step(next, path, length + s.routeKm);
      path.pop();
      seen.delete(next);
    }
  };
  step(from, [], 0);
  return out.sort((a, b) => a.km - b.km || a.segments.length - b.segments.length);
}

// ---------- the waters a fault is in ----------
const COAST_POINTS = (() => {
  const out = [];
  const densify = (cc, pts, closed = false) => {
    const list = closed ? [...pts, pts[0]] : pts;
    for (let i = 0; i < list.length; i++) {
      out.push([cc, ...list[i]]);
      if (i === list.length - 1) break;
      const steps = Math.ceil(km(list[i], list[i + 1]) / 8);
      for (let k = 1; k < steps; k++) out.push([cc, list[i][0] + ((list[i + 1][0] - list[i][0]) * k) / steps, list[i][1] + ((list[i + 1][1] - list[i][1]) * k) / steps]);
    }
  };
  for (const [cc, pts] of COAST) densify(cc, pts);
  for (const [cc, , pts] of ISLANDS) densify(cc, pts, true);
  for (const [cc, lat, lon] of ISLETS) out.push([cc, lat, lon]);
  return out;
})();
const NAVAREA = ([lat, lon]) => (lon < 30 && lat > 30 ? "NAVAREA III (the Mediterranean)" : lon > 68 ? "NAVAREA VIII (India)" : "NAVAREA IX (the Gulf, the Gulf of Oman, the Arabian Sea and the Red Sea)");

/** Whose waters a point is in: territorial (within 12 nautical miles of a coast), a state's continental shelf, or the high seas. */
export function watersAt([lat, lon]) {
  if (lon > 60.5) {
    if (lon > 70.8) return { country: "India", iso: "IN", distanceKm: Math.round(km([lat, lon], [19.08, 72.84])), waters: lon > 72.55 ? "territorial" : "shelf" };
    return { country: null, iso: null, distanceKm: null, waters: "high" };
  }
  if (lon < 46.6 || lat > 30.9 || lat < 21.5) return { country: null, iso: null, distanceKm: null, waters: "outside" };
  let best = null;
  for (const [cc, la, lo] of COAST_POINTS) {
    const d = km([lat, lon], [la, lo]);
    if (!best || d < best.d) best = { cc, d };
  }
  return { country: COUNTRY[best.cc], iso: best.cc, distanceKm: Math.round(best.d), waters: best.d <= TERRITORIAL_KM ? "territorial" : "shelf" };
}
// ---------- a fault: what moves, what waits, and the repair ----------
const KINDS = table([["shunt", "Shunt fault"], ["cut", "Cable cut"]]);
const ADJECTIVE = table([["QA", "Qatari"], ["BH", "Bahraini"], ["SA", "Saudi"], ["KW", "Kuwaiti"], ["IQ", "Iraqi"], ["IR", "Iranian"], ["AE", "Emirati"], ["OM", "Omani"], ["IN", "Indian"]]);
const defaultKind = (s) => (s.id === "S2" ? "shunt" : "cut");
/** Where a fault goes when none is given: 140 km out on the Gulf Ring north (as GBI's runbook has it), elsewhere fixed per segment. */
export const defaultFaultKm = (s) => (s.id === "S2" ? 140 : Math.round(s.lengthKm * (0.25 + seeded(hash(`gbi:fault:${s.id}`))() * 0.5)));
const clampKm = (s, v) => round(Math.min(s.lengthKm - 2, Math.max(2, Number(v))), 1);
function causeOf(kind, s) {
  if (kind === "shunt") return "Shunt fault: the cable's insulation is breached and the power feed voltage at the landing station dropped; the repeaters beyond the fault lost power";
  if (s.depthM > 1000) return "Cable cut in deep water: no vessel was over the route at the time, most likely a seabed slide";
  return "Cable cut: AIS shows a merchant vessel dragging its anchor across the route in the 40 minutes before the fault";
}
const placeOf = (id) => NODE[id]?.place ?? id;

/**
 * What a fault (and any segment the twin has down) does to the circuits: protection switches at once, IP transit follows
 * BGP to GBI's other upstreams, restorable circuits are moved by GBI's subsea NOC onto spare capacity (national operators
 * and the Government Network first, then cloud, carriers and enterprises; smaller first within a class), and the rest
 * wait for the repair. Pure: the same fault always gives the same answer.
 */
export function analyse(fault, { down: also = [] } = {}) {
  const down = new Set([...(fault ? [fault.segment] : []), ...also]);
  const spare = new Map(SEGMENTS.map((s) => [s.id, down.has(s.id) ? 0 : LOAD[s.id].spare]));
  const outcome = new Map();
  const candidates = [];
  for (const c of CIRCUITS) {
    const hit = c.path.filter((id) => down.has(id));
    if (!hit.length) {
      const lost = (c.protection ?? []).filter((id) => down.has(id));
      if (lost.length) outcome.set(c.id, { status: "up", how: "unprotected", lost });
      continue;
    }
    if (c.protection && !c.protection.some((id) => down.has(id))) {
      outcome.set(c.id, { status: "rerouted", how: "protection", path: c.protection, afterMin: 0, hit });
      continue;
    }
    if (c.mode === "bgp") {
      const options = IP_POPS.filter((p) => p !== c.from)
        .flatMap((p) => routes(c.from, p, down, pathKm(c.path) * 3 + 4000))
        .sort((x, y) => x.km - y.km);
      const best = options[0];
      outcome.set(c.id, best ? { status: "rerouted", how: "bgp", path: best.segments, via: walk(best.segments, c.from).at(-1), afterMin: 1, hit } : { status: "down", how: "repair", reason: "No upstream reachable", hit });
      continue;
    }
    if (c.mode === "none") {
      outcome.set(c.id, { status: "down", how: "repair", reason: "No restoration in its contract", hit });
      continue;
    }
    candidates.push({ c, hit, shared: Boolean(c.protection) });
  }
  candidates.sort((x, y) => x.c.cls - y.c.cls || x.c.gbps - y.c.gbps || x.c.id.localeCompare(y.c.id));
  let moved = 0;
  for (const { c, hit, shared } of candidates) {
    const options = routes(c.from, c.to, down, Math.max(pathKm(c.path) * 2.5, pathKm(c.path) + 3000));
    const needs = (r) => r.segments.filter((id) => !c.path.includes(id));
    const fit = options.find((r) => needs(r).every((id) => spare.get(id) >= c.gbps));
    if (fit) {
      for (const id of needs(fit)) spare.set(id, spare.get(id) - c.gbps);
      outcome.set(c.id, { status: "rerouted", how: "restored", path: fit.segments, afterMin: 20 + 6 * moved++, hit, shared });
    } else {
      const blocked = options[0] ? (needs(options[0]).find((id) => spare.get(id) < c.gbps) ?? null) : null;
      outcome.set(c.id, { status: "down", how: "repair", reason: options[0] ? `No spare capacity on ${blocked}` : "No other route", blocked, hit, shared });
    }
  }
  return { down: [...down], outcome, spare };
}

const seaKm = (point) => (point[1] > 56.3 ? km([DEPOT.lat, DEPOT.lon], HORMUZ) + km(HORMUZ, point) : km([DEPOT.lat, DEPOT.lon], point) * 1.12);
const isMena = (s) => s.system === "MENA";

/**
 * The repair of a subsea fault: the cable ship from E-Marine's depot at Jebel Ali (shallow-water or deep-water), its wait,
 * loading and passage, the permit for the waters the fault is in (it may not start work before it), the repair and the
 * final tests. Deterministic for a segment and a distance.
 */
export function repairPlan(fault) {
  const s = SEGMENT[fault.segment];
  const point = [fault.lat, fault.lon];
  const at = Date.parse(fault.at);
  const r = seeded(hash(`gbi:repair:${s.id}:${Math.round(fault.km)}`));
  const waters = watersAt(point);
  const owner = isMena(s);
  const deep = s.depthM > 200;
  const ship = owner ? { name: "The MENA cable's maintenance ship", detail: "Under Telecom Egypt's maintenance agreement for the MENA cable" } : deep ? SHIPS.deep : SHIPS.shallow;
  const distanceKm = Math.round(owner ? 1200 + r() * 900 : seaKm(point));
  const transitH = round(distanceKm / KNOTS, 1);
  const queueH = owner ? Math.round(48 + r() * 48) : r() < 0.35 ? 0 : Math.round(24 + r() * 48);
  const mobiliseH = Math.round(36 + r() * 24);
  const full = PERMIT_H[waters.iso] ?? 72;
  const leadH = owner ? 72 : ["high", "outside"].includes(waters.waters) ? 0 : waters.waters === "territorial" ? full : Math.max(12, Math.round(full / 2));
  const sailsH = queueH + mobiliseH;
  const onSiteH = round(Math.max(sailsH + transitH, leadH), 1);
  const repairH = Math.round(deep ? 120 + r() * 48 : 72 + r() * 24);
  const restoredH = round(onSiteH + repairH + 6, 1);
  const time = (h) => new Date(at + h * H).toISOString();
  const partner = NODES.find((n) => n.kind === "landing" && n.country === waters.country)?.partner?.split(" · ")[0] ?? null;
  const title = owner ? "Permits along the route, arranged by the cable's owner" : waters.waters === "territorial" ? `Permit to work in ${ADJECTIVE[waters.iso]} territorial waters` : waters.waters === "shelf" ? `Permit to work on ${waters.country}'s continental shelf` : "No permit needed: the high seas";
  const permit = {
    waters: owner ? "owner" : waters.waters,
    country: owner ? null : waters.country,
    distanceKm: owner ? null : waters.distanceKm,
    title,
    via: owner ? "Telecom Egypt, the MENA cable's owner" : waters.iso === "QA" ? "QNBN Group (Basel, permits & wayleaves) with Qatar's maritime authorities" : waters.country ? `${partner ?? "GBI"} (GBI's landing party) with the ${waters.country} authorities` : "None: a navigational warning only",
    leadH,
    requestedAt: time(0.75),
    readyAt: time(leadH),
    navWarning: `${NAVAREA(point)}: navigational warning requested, ships keep clear of the repair`,
  };
  return {
    depot: DEPOT,
    ship,
    deep,
    distanceKm,
    transitH,
    queueH,
    mobiliseH,
    repairH,
    permit,
    sailsAt: time(sailsH),
    onSiteAt: time(onSiteH),
    restoredAt: time(restoredH),
    onSiteDays: round(onSiteH / 24, 1),
    etaDays: round(restoredH / 24, 1),
    restoredH,
  };
}

/** GBI's credits for a circuit waiting `hours` for its repair (demonstration terms). */
export function creditFor(monthlyQar, hours) {
  const days = Math.ceil(Math.max(0, hours - CREDIT.graceH) / 24);
  return Math.round(monthlyQar * Math.min(CREDIT.cap, days * CREDIT.perDay));
}
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const counted = (n, one, many) => `${WORDS[n] ?? n} ${n === 1 ? one : many}`;
const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** The monitoring alarm GBI's NMS would send for a fault: it opens like an alarm and names GBI, subsea and the fault. */
function alarmText(fault, a) {
  const s = SEGMENT[fault.segment];
  const lost = CIRCUITS.filter((c) => ["restored", "repair"].includes(a.outcome.get(c.id)?.how));
  const restored = lost.filter((c) => a.outcome.get(c.id).how === "restored");
  const same = lost.length && lost.every((c) => c.gbps === lost[0].gbps);
  const types = [["Operator", "operator", "operators"], ["Hyperscaler", "cloud client", "cloud clients"], ["Carrier", "carrier", "carriers"]];
  const who = [...types.map(([t, one, many]) => [new Set(lost.filter((c) => c.type === t).map((c) => c.client)).size, one, many]), [new Set(lost.filter((c) => !types.some(([t]) => t === c.type)).map((c) => c.client)).size, "enterprise", "enterprises"]].filter(([n]) => n).map(([n, one, many]) => counted(n, one, many));
  const via = [...new Set(restored.flatMap((c) => a.outcome.get(c.id).path.filter((id) => !c.path.includes(id))))];
  const what = !lost.length ? "no circuits down (all protected)" : `${same ? `${lost.length} x ${lost[0].gbps}G ${lost[0].service === "Wavelength" ? "wavelengths" : "circuits"}` : `${lost.length} circuits (${lost.reduce((x, c) => x + c.gbps, 0)}G)`} down: ${listed(who)} (${listed([...new Set(lost.map((c) => c.client))])})`;
  const back = a.down.includes("QB") ? "QNBN's backhaul from the landing station is also down." : "QNBN's backhaul from the landing station is healthy.";
  return `CRITICAL ALARM · GBI subsea segment ${s.id} (${placeOf(s.from)} → ${placeOf(s.to)}, ${s.name.split(":")[0]}): ${KINDS[fault.kind].toLowerCase()} ${fault.km} km from ${placeOf(s.from)}${fault.kind === "shunt" ? ", power feed voltage drop at the landing station" : ""}. ${what}.${restored.length ? ` ${restored.reduce((x, c) => x + c.gbps, 0)}G restorable on ${via.join(" and ")} within 30 minutes.` : " No spare capacity to restore onto."} ${back}`.slice(0, 600);
}
// ---------- state: the fault being worked (never the live twin's) ----------
export const events = new EventEmitter();
let state = { fault: null, history: [] };
let write = null;
const save = () => (write ??= writeQueue(nocFile("international"), "noc-international"))(JSON.stringify({ version: 1, ...state }, null, 1));
const iso = (ms) => new Date(ms).toISOString();
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** The twin's cables this network depends on (QNBN's backhaul and the long-haul to Abu Samra) that are cut now. */
const WATCHED = [...new Set(SEGMENTS.flatMap((s) => s.twin ?? []))];
function twinCut(twin) {
  try {
    const list = twin?.downSegments?.() ?? [];
    return WATCHED.filter((id) => list.includes(id));
  } catch {
    return [];
  }
}
const downFromTwin = (cut) => SEGMENTS.filter((s) => s.twin?.some((id) => cut.includes(id))).map((s) => s.id);

export async function load() {
  const data = await readJson(nocFile("international"));
  state = data?.version === 1 ? { fault: data.fault ?? null, history: Array.isArray(data.history) ? data.history.slice(0, MAX_HISTORY) : [] } : { fault: null, history: [] };
}

let watching = false;
/** Follows the live twin: a cut on QNBN's backhaul or on the long-haul to Abu Samra changes what can be rerouted. */
export function start() {
  if (watching) return;
  watching = true;
  let last = twinCut(networkTwin).join(",");
  networkTwin.on("change", () => {
    const now = twinCut(networkTwin).join(",");
    if (now === last) return;
    last = now;
    events.emit("change");
  });
}

export async function reset() {
  state = { fault: null, history: [] };
  await save();
  events.emit("change");
}

// ---------- the view ----------
const SEA = [...COAST[0][1], [22, 60], ...COAST.slice(1).flatMap(([, pts]) => pts)];
const QATAR = [...COAST.find(([cc]) => cc === "QA")[1], [24.62, 51.05]];
export const GULF_MAP = { bbox: GULF_BBOX, sea: SEA, islands: ISLANDS.map(([, name, points]) => ({ name, points })), qatar: QATAR, borders: BORDERS, labels: LABELS, depot: DEPOT };

function segmentRows(a, fault) {
  const added = new Map();
  for (const c of CIRCUITS) {
    const o = a.outcome.get(c.id);
    if (o?.how === "restored") for (const id of o.path) if (!c.path.includes(id)) added.set(id, (added.get(id) ?? 0) + c.gbps);
  }
  return SEGMENTS.map((s) => {
    const l = LOAD[s.id];
    const lit = s.litTbps * 1000;
    const isDown = a.down.includes(s.id);
    const after = isDown ? 0 : l.used + (added.get(s.id) ?? 0);
    return {
      id: s.id,
      name: s.name,
      system: s.system,
      kind: s.kind,
      group: s.group,
      from: s.from,
      to: s.to,
      fromName: placeOf(s.from),
      toName: placeOf(s.to),
      points: s.points,
      lengthKm: s.lengthKm,
      rttMs: rttMs(s.routeKm),
      pairs: s.pairs,
      depthM: s.depthM || null,
      designTbps: s.designTbps,
      litTbps: s.litTbps,
      usedTbps: round(l.used / 1000, 2),
      utilisation: round(l.used / lit, 3),
      primaryGbps: l.primary,
      reservedGbps: l.reserved,
      carriersGbps: s.carriersGbps,
      spareGbps: l.spare,
      circuits: l.circuits,
      protecting: l.protecting,
      monthlyQar: Math.round(l.itemisedQar + l.carriersQar),
      status: fault?.segment === s.id ? "fault" : isDown ? "down" : added.get(s.id) ? "rerouting" : "ok",
      addedGbps: added.get(s.id) ?? 0,
      utilisationAfter: round(after / lit, 3),
      ...(s.twin ? { twin: s.twin } : {}),
      ...(s.twinSubsea ? { twinSubsea: s.twinSubsea } : {}),
      ...(s.offMap ? { offMap: s.offMap } : {}),
      ...(s.openEnd ? { openEnd: true } : {}),
      ...(s.rfs ? { rfs: s.rfs } : {}),
      ...(s.note ? { note: s.note } : {}),
    };
  });
}

function circuitRows(a) {
  return CIRCUITS.map((c) => {
    const o = a.outcome.get(c.id);
    const via = o?.path ?? null;
    return {
      id: c.id,
      client: c.client,
      clientId: c.clientId,
      contact: c.contact,
      type: c.type,
      service: c.service,
      bandwidth: c.bandwidth,
      gbps: c.gbps,
      from: c.from,
      to: c.to,
      fromName: placeOf(c.from),
      toName: placeOf(c.to),
      destination: c.destination,
      path: c.path,
      protection: c.protection,
      mode: c.mode,
      class: c.cls,
      classLabel: CLASS_LABEL[c.cls],
      monthlyQar: c.monthlyQar,
      since: c.since,
      rttMs: rttMs(pathKm(c.path)),
      status: o?.status ?? "up",
      how: o?.how ?? null,
      via,
      viaRttMs: via && o.status === "rerouted" ? rttMs(pathKm(via)) : null,
      afterMin: o?.afterMin ?? null,
      reason: o?.reason ?? null,
      shared: Boolean(o?.shared),
      lost: o?.lost ?? null,
    };
  });
}

function groupBy(list, key) {
  const map = new Map();
  for (const c of list) {
    const g = map.get(c[key]) ?? { [key]: c[key], circuits: 0, gbps: 0, monthlyQar: 0 };
    g.circuits += 1;
    g.gbps += c.gbps;
    g.monthlyQar += c.monthlyQar;
    map.set(c[key], g);
  }
  return [...map.values()].sort((x, y) => y.monthlyQar - x.monthlyQar);
}

function totalsOf(segments) {
  const itemised = CIRCUITS.reduce((s, c) => s + c.monthlyQar, 0);
  const carriers = SEGMENTS.reduce((s, x) => s + LOAD[x.id].carriersQar, 0);
  const exits = segments.filter((s) => ["S1", "S2", "S3", "T1"].includes(s.id));
  const lit = exits.reduce((s, x) => s + x.litTbps, 0);
  const used = exits.reduce((s, x) => s + x.usedTbps, 0);
  const subsea = segments.filter((s) => s.kind === "subsea");
  const hottest = subsea.slice().sort((x, y) => y.utilisation - x.utilisation)[0];
  return {
    landings: NODES.filter((n) => n.kind === "landing").length,
    segments: SEGMENTS.length,
    subseaKm: subsea.filter((s) => s.system === "GBICS").reduce((x, s) => x + s.lengthKm, 0),
    circuits: CIRCUITS.length,
    gbps: CIRCUITS.reduce((s, c) => s + c.gbps, 0),
    itemisedMonthlyQar: itemised,
    carriersMonthlyQar: Math.round(carriers),
    monthlyQar: Math.round(itemised + carriers),
    annualQar: Math.round((itemised + carriers) * 12),
    exit: { segments: exits.map((s) => s.id), litTbps: round(lit, 1), usedTbps: round(used, 2), utilisation: round(used / lit, 3) },
    hottest: hottest ? { id: hottest.id, name: hottest.name, utilisation: hottest.utilisation, spareGbps: hottest.spareGbps } : null,
    byType: groupBy(CIRCUITS, "type"),
    byService: groupBy(CIRCUITS, "service"),
  };
}

function faultView(fault, a, circuits, now) {
  const s = SEGMENT[fault.segment];
  const plan = repairPlan(fault);
  const at = Date.parse(fault.at);
  const rows = circuits.filter((c) => c.how && c.how !== "unprotected");
  const sum = (list, f) => list.reduce((x, c) => x + f(c), 0);
  const of = (how) => rows.filter((c) => c.how === how);
  const waiting = rows.filter((c) => c.status === "down");
  const restored = of("restored");
  // Each new path drawn once, with what moved onto it.
  const reroutes = new Map();
  for (const c of rows.filter((x) => x.status === "rerouted")) {
    const key = `${c.how}:${c.from}:${c.via.join(">")}`;
    const r = reroutes.get(key) ?? { how: c.how, segments: c.via, points: pathPoints(c.via, c.from), gbps: 0, circuits: [] };
    r.gbps += c.gbps;
    r.circuits.push(c.id);
    reroutes.set(key, r);
  }
  // Every affected client hears it within 15 minutes: QNBN's clients from the service desk, GBI's carriers from its NOC.
  const clients = new Map();
  for (const c of rows) {
    const x = clients.get(c.client) ?? { client: c.client, clientId: c.clientId, contact: c.contact, type: c.type, circuits: [], down: 0, rerouted: 0 };
    x.circuits.push(c.id);
    x[c.status === "down" ? "down" : "rerouted"] += 1;
    clients.set(c.client, x);
  }
  const notifications = [...clients.values()].map((x) => {
    const minutes = x.contact ? 6 + (hash(`${fault.id}:${x.client}`) % 9) : 9 + (hash(`${fault.id}:${x.client}`) % 11);
    const sentAt = at + minutes * MINUTE;
    const updates = Math.max(0, Math.floor((now - sentAt) / (30 * MINUTE)));
    return { ...x, channel: x.contact ? "Email and a call from the service desk" : "GBI carrier notice by email", by: x.contact ? (fault.missionId ? `QNBN service desk · mission ${fault.missionId}` : "QNBN service desk") : "GBI subsea NOC", at: iso(sentAt), sent: now >= sentAt, nextUpdateAt: iso(sentAt + (updates + 1) * 30 * MINUTE) };
  });
  notifications.sort((x, y) => x.at.localeCompare(y.at));
  const step = (key, label, ms, detail = null) => ({ key, label: label.charAt(0).toUpperCase() + label.slice(1), at: iso(ms), done: now >= ms, ...(detail ? { detail } : {}) });
  const lastMove = restored.length ? Math.max(...restored.map((c) => c.afterMin)) : null;
  const timeline = [
    step("detected", `${KINDS[fault.kind]} located ${fault.km} km from ${placeOf(s.from)}`, at, "COTDR on the line terminal at the landing station"),
    ...(of("protection").length ? [step("protection", `${counted(of("protection").length, "circuit", "circuits")} switched to their diverse path`, at, "Automatic protection, within 50 ms")] : []),
    ...(of("bgp").length ? [step("bgp", `IP transit moved to GBI's other upstreams (${sum(of("bgp"), (c) => c.gbps)}G)`, at + MINUTE, "BGP reconverged in about a minute")] : []),
    ...(notifications.length ? [step("notified", `${counted(notifications.length, "client", "clients")} told`, Date.parse(notifications.at(-1).at), "The same facts at the same time; updates every 30 minutes")] : []),
    ...(restored.length ? [step("restored", `${sum(restored, (c) => c.gbps)}G restored by GBI's subsea NOC`, at + lastMove * MINUTE, `${counted(restored.length, "circuit", "circuits")} on spare capacity`)] : []),
    step("permit", plan.permit.leadH ? `${plan.permit.title}: granted` : "Navigational warning issued", Date.parse(plan.permit.readyAt), plan.permit.via),
    step("sails", `${plan.ship.name} sails from ${isMena(s) ? "its base" : "Jebel Ali"}`, Date.parse(plan.sailsAt), `${plan.queueH ? `${plan.queueH} h to finish another job, ` : ""}${plan.mobiliseH} h to load spare cable and jointing kits`),
    step("onsite", `${plan.ship.name} on site`, Date.parse(plan.onSiteAt), `${plan.distanceKm.toLocaleString("en-US")} km at 10 knots`),
    step("repaired", "Cable recovered, spliced and tested", Date.parse(plan.restoredAt) - 6 * H, `${plan.repairH} h at sea`),
    step("service", "Every circuit back on its own path", Date.parse(plan.restoredAt)),
  ];
  return {
    ...fault,
    segmentName: s.name,
    kindLabel: KINDS[fault.kind],
    cause: causeOf(fault.kind, s),
    ageMin: Math.max(0, Math.round((now - at) / MINUTE)),
    impact: {
      litTbps: s.litTbps,
      inUseTbps: round((LOAD[s.id].primary + s.carriersGbps) / 1000, 2),
      capacityLostTbps: s.litTbps,
      carriersGbps: s.carriersGbps,
      circuits: { affected: rows.length, protection: of("protection").length, bgp: of("bgp").length, restored: restored.length, waiting: waiting.length },
      gbps: { affected: sum(rows, (c) => c.gbps), protection: sum(of("protection"), (c) => c.gbps), bgp: sum(of("bgp"), (c) => c.gbps), restored: sum(restored, (c) => c.gbps), waiting: sum(waiting, (c) => c.gbps) },
      revenueAffectedQar: sum(rows, (c) => c.monthlyQar),
      revenueWaitingQar: sum(waiting, (c) => c.monthlyQar),
      creditsAtRiskQar: sum(waiting, (c) => creditFor(c.monthlyQar, plan.restoredH)),
      shared: rows.filter((c) => c.shared).map((c) => c.id),
      unprotected: circuits.filter((c) => c.how === "unprotected").map((c) => c.id),
    },
    reroutes: [...reroutes.values()],
    repair: plan,
    notifications,
    timeline,
  };
}

/**
 * Everything the International (GBI) tab, the AI and the board pack show: the public facts, the network with each
 * segment's capacity and utilisation, the circuits and revenue, the twin's dependencies and the fault being worked.
 * `twin` is the live network twin (or a fixture with downSegments()).
 */
export function view({ twin = networkTwin, now = Date.now() } = {}) {
  const cut = twinCut(twin);
  const fault = state.fault;
  const a = analyse(fault, { down: downFromTwin(cut) });
  const segments = segmentRows(a, fault);
  const circuits = circuitRows(a);
  const T1 = segments.find((s) => s.id === "T1");
  return {
    at: iso(now),
    clock: hotelClock.hhmm(),
    facts: GBI_FACTS,
    sources: GBI_SOURCES,
    nodes: NODES,
    segments,
    circuits,
    totals: totalsOf(segments),
    backhaul: { segment: "QB", twin: ["LS-MS-01"], up: !cut.includes("LS-MS-01") },
    terrestrial: { segment: "T1", twinCircuit: "GBI-INT-01", twin: T1.twin, up: T1.status !== "down", cut: cut.filter((id) => T1.twin.includes(id)), spareGbps: T1.spareGbps },
    twinSubsea: { "GBI-E": fault && SEGMENT[fault.segment]?.twinSubsea === "GBI-E" ? "fault" : "ok", "GBI-W": fault && SEGMENT[fault.segment]?.twinSubsea === "GBI-W" ? "fault" : "ok" },
    fault: fault ? faultView(fault, a, circuits, now) : null,
    history: state.history,
    scenarios: SEGMENTS.filter((s) => s.kind === "subsea").map((s) => ({ segment: s.id, name: s.name, kind: defaultKind(s), kindLabel: KINDS[defaultKind(s)], km: defaultFaultKm(s), default: s.id === "S2" })),
    runbook: GBI_RUNBOOK,
    map: GULF_MAP,
    demo: GBI_FACTS.demo,
  };
}

/** The headline figures (for the board pack and the CEO's views). */
export function summary(options = {}) {
  const v = view(options);
  return {
    at: v.at,
    exit: v.totals.exit,
    circuits: v.totals.circuits,
    gbps: v.totals.gbps,
    monthlyQar: v.totals.monthlyQar,
    annualQar: v.totals.annualQar,
    hottest: v.totals.hottest,
    byType: v.totals.byType,
    segments: v.segments.filter((s) => s.kind === "subsea" || s.id === "T1" || s.id === "NER").map(({ id, name, system, litTbps, usedTbps, utilisation, status, monthlyQar }) => ({ id, name, system, litTbps, usedTbps, utilisation, status, monthlyQar })),
    terrestrial: v.terrestrial,
    backhaul: v.backhaul,
    fault: v.fault ? { id: v.fault.id, segment: v.fault.segment, segmentName: v.fault.segmentName, kindLabel: v.fault.kindLabel, at: v.fault.at, impact: v.fault.impact, etaDays: v.fault.repair.etaDays, restoredAt: v.fault.repair.restoredAt, missionId: v.fault.missionId } : null,
    milestone: GBI_FACTS.milestones.at(-1),
    facts: { system: GBI_FACTS.system, rfs: GBI_FACTS.rfs, lengthKm: GBI_FACTS.lengthKm, landings: GBI_FACTS.landings, group: GBI_FACTS.group },
    demo: GBI_FACTS.demo,
  };
}

/**
 * A subsea fault on a GBI segment (never on the live twin): the reroute, the capacity lost, the repair and the clients
 * told are worked out, and `raise(alarm)` (the routes pass one that runs as the operator) raises the monitoring alarm that
 * starts GBI's subsea runbook.
 */
export async function simulate({ segment = "S2", kind = null, km: at = null, by = null } = {}, { raise = null, twin = networkTwin, now = Date.now() } = {}) {
  const s = SEGMENT[String(segment ?? "S2").trim().toUpperCase()];
  if (!s || s.kind !== "subsea") throw failure("Choose a GBI subsea segment: S1 to S13, or MENA", 400);
  if (state.fault) throw failure(`A subsea fault is already being worked on ${state.fault.segment} (${state.fault.id}): restore it first`, 409);
  if (kind && !KINDS[kind]) throw failure("kind must be shunt or cut", 400);
  const where = clampKm(s, at === null || at === undefined || at === "" || !Number.isFinite(Number(at)) ? defaultFaultKm(s) : at);
  const [lat, lon] = pointAt(s.points, where / s.slack);
  const day = new Date(now + 3 * H).toISOString().slice(2, 10).replace(/-/g, "");
  const base = `GF-${day}-${s.id}`;
  const taken = state.history.filter((f) => f.id === base || f.id.startsWith(`${base}-`)).length;
  const fault = { id: taken ? `${base}-${taken + 1}` : base, segment: s.id, kind: kind ?? defaultKind(s), km: where, lat: round(lat, 4), lon: round(lon, 4), at: iso(now), clock: hotelClock.hhmm(), by: clip(by, 80) || null, status: "active", alarm: null, alarmId: null, missionId: null, runbook: null, runbookStatus: null };
  fault.alarm = alarmText(fault, analyse(fault, { down: downFromTwin(twinCut(twin)) }));
  state.fault = fault;
  await save();
  events.emit("change");
  if (raise) {
    try {
      const alarm = await raise({ text: fault.alarm, from: fault.by });
      Object.assign(fault, { alarmId: alarm?.id ?? null, missionId: alarm?.missionId ?? null, runbook: alarm?.scenarioName ?? null, runbookStatus: alarm?.statusText ?? null });
    } catch (error) {
      fault.runbookStatus = `No runbook started: ${clip(error.message, 160)}`;
    }
    await save();
    events.emit("change");
  }
  console.log(`[noc] international: ${fault.id} ${fault.kind} on ${s.id} at ${where} km${fault.missionId ? ` -> ${fault.missionId}` : ""}`);
  return view({ twin, now });
}

/** The repair is done: the segment is back in service and every circuit on its own path. */
export async function restore({ by = null } = {}, { twin = networkTwin, now = Date.now() } = {}) {
  const f = state.fault;
  if (!f) throw failure("No subsea fault is being worked", 404);
  const done = { ...f, status: "resolved", resolvedAt: iso(now), resolvedClock: hotelClock.hhmm(), resolvedBy: clip(by, 80) || null, durationH: round((now - Date.parse(f.at)) / H, 1) };
  state = { fault: null, history: [done, ...state.history].slice(0, MAX_HISTORY) };
  await save();
  events.emit("change");
  return view({ twin, now });
}

/** The fault being worked (raw), for tests and the board pack. */
export const activeFault = () => state.fault;

export const INTERNATIONAL = { NODES, SEGMENTS, CIRCUITS, LOAD, IP_POPS, CLASS_LABEL, CREDIT, KINDS };
export { routes as internationalRoutes, pathPoints };
