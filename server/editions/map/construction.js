// Construction & Infrastructure: its live map, the value chain on Azure Maps (server/edition-map.js reads it).
// Al Thuraya Construction's nine live projects and the work behind them: the towers in West Bay and Lusail Marina with
// their tower cranes and hoists, Lusail North station next to the operating Red Line, the deep storm-water tunnel DT-03
// from Musaimeer to Al Wakrah (shafts, TBM-1 and TBM-2, the ventilation fans), the Al Wakrah Interchange and the Al Wukair
// link road, the logistics park by Hamad Port, the batching plant BP-1 in the Industrial Area, the Mesaieed central and
// precast yards, the site yards and the plant workshop, the labour accommodation, and the trucks between them: truck
// mixers, rebar trailers, segment trailers, the night beam convoy, gabbro tippers and the crew buses. Gabbro comes by sea
// from Fujairah to Mesaieed port; rebar and cement land at Hamad Port. Site ids are the edition's own records (projects,
// plant, permits, inventory), so its live alarms light up where they happen. Places are approximate; the organisation,
// its partners and the figures are demonstration data.

// Camera presets: the whole chain first, then where the action is.
const views = [
  { id: "qatar", label: "All sites, Qatar", center: [51.5, 25.33], zoom: 8.6, pitch: 35, bearing: -12 },
  { id: "lusail", label: "Lusail & West Bay towers", center: [51.512, 25.382], zoom: 12.3, pitch: 55, bearing: -20 },
  { id: "westbay", label: "Corniche Gate cranes", center: [51.5276, 25.3195], zoom: 16.4, pitch: 62, bearing: 30 },
  { id: "tunnel", label: "DT-03 tunnel & interchange", center: [51.548, 25.18], zoom: 12.7, pitch: 50, bearing: -25 },
  { id: "batching", label: "Batching plant BP-1", center: [51.4396, 25.1976], zoom: 16, pitch: 60, bearing: 20 },
  { id: "hamadgate", label: "Hamad Gate & Mesaieed", center: [51.558, 25.012], zoom: 11.9, pitch: 45, bearing: -15 },
];

// The legend: bright on a dark satellite map, one colour per kind (red and amber are the alarms' own).
const kinds = {
  project: { label: "Project site", color: "#38bdf8", beam: true },
  crane: { label: "Crane", color: "#f472b6", beam: false },
  plant: { label: "Heavy plant", color: "#facc15", beam: false },
  tunnel: { label: "Tunnel, TBM & shaft", color: "#818cf8", beam: false },
  batching: { label: "Batching plant", color: "#f1f5f9", beam: true },
  yard: { label: "Yard & store", color: "#2dd4bf", beam: false },
  depot: { label: "Depot & workshop", color: "#4ade80", beam: false },
  camp: { label: "Labour accommodation", color: "#c084fc", beam: false },
  permit: { label: "Permit & road works", color: "#fb923c", beam: false },
  supplier: { label: "Supplier & port", color: "#a3e635", beam: false },
};

// Sites in Doha, West Bay, The Pearl, Lusail, Umm Salal and Al Khor.
const north = [
  // West Bay: Corniche Gate Tower, its two tower cranes, the hoist and the high-pressure pump on the core.
  { id: "CGT-01", name: "Corniche Gate Tower (52 floors)", kind: "project", lat: 25.3195, lon: 51.5275, where: "land", tab: "projects", detail: "Corniche Gate Properties · 64% complete, SPI 0.94 · level 39 slab, two tower cranes on the core" },
  { id: "TC-3", name: "Tower crane TC-3 (flat-top, 16 t)", kind: "crane", lat: 25.32, lon: 51.5269, where: "land", tab: "plant", detail: "Jib anemometer every 10 s: amber at 13 m/s, lifting stops at 20 m/s · cleared to 268 m above sea level" },
  { id: "TC-4", name: "Tower crane TC-4 (luffing, 12 t)", kind: "crane", lat: 25.319, lon: 51.5281, where: "land", tab: "plant", detail: "Amber on wind: no large-area loads such as formwork tables or facade panels" },
  { id: "PH-CGT-2", name: "Passenger hoist PH-CGT-2 (twin cage, 3.2 t)", kind: "plant", lat: 25.3192, lon: 51.5268, where: "land", tab: "plant", detail: "Takes the gangs to level 39 · intermittent fault, checked by the fitter every shift" },
  { id: "CP-HP-02", name: "High-pressure concrete pump CP-HP-02", kind: "plant", lat: 25.3199, lon: 51.5283, where: "land", tab: "plant", detail: "Static pump: 165 bar to level 39 · the line is washed out after every pour" },
  // Doha and Al Rayyan: finished buildings in their defects period.
  { id: "ALS-01", name: "Al Sadd Heights tower (32 floors)", kind: "project", lat: 25.284, lon: 51.499, where: "land", tab: "projects", detail: "Al Sadd Heights Real Estate · 214 apartments · in the defects period" },
  { id: "RMC-01", name: "Al Rayyan Medical Centre (120 beds)", kind: "project", lat: 25.296, lon: 51.421, where: "land", tab: "projects", detail: "Latent defect NCR-RMC-0019: a chilled water leak above ward 3B, opened up with the MEP subcontractor" },
  { id: "PLR-01", name: "Pearl Lagoon Residences", kind: "project", lat: 25.3722, lon: 51.5555, where: "land", tab: "projects", detail: "Two 22-floor towers, 286 apartments · final account in adjudication on 18 November" },
  // Lusail Marina: Marina Crest Towers 1 and 2, their cranes, hoist and boom pump, and the suspended promenade.
  { id: "MCT-1", name: "Marina Crest Tower 1 (46 floors)", kind: "project", lat: 25.3872, lon: 51.5258, where: "land", tab: "projects", detail: "Marina Crest Developments · 312 apartments · 72% complete, on track" },
  { id: "MCT-2", name: "Marina Crest Tower 2 (38 floors)", kind: "project", lat: 25.3857, lon: 51.5281, where: "land", tab: "projects", detail: "Raft pour 2 at risk after BP-1 lost a mixer · thermocouples in the raft (core-to-surface limit 20 °C)" },
  { id: "TC-1", name: "Tower crane TC-1 (flat-top, 12 t)", kind: "crane", lat: 25.3876, lon: 51.5253, where: "land", tab: "plant", detail: "In service on Marina Crest Tower 1 · wind and overload cut-out watched live" },
  { id: "PH-MCT1-1", name: "Passenger hoist PH-MCT1-1 (twin cage, 2 t)", kind: "plant", lat: 25.3868, lon: 51.5263, where: "land", tab: "plant", detail: "Lifts the gangs on Marina Crest Tower 1" },
  { id: "TC-2", name: "Tower crane TC-2 (luffing, 16 t)", kind: "crane", lat: 25.3861, lon: 51.5276, where: "land", tab: "plant", detail: "In service on Marina Crest Tower 2 · thorough examination TPI-TC2-26-01 valid" },
  { id: "CP-52-01", name: "Truck-mounted boom pump CP-52-01 (52 m)", kind: "plant", lat: 25.3852, lon: 51.5286, where: "land", tab: "plant", detail: "Booked for raft pour 2 from 18:00 with a second placing line" },
  { id: "LMP-02", name: "Lusail marina promenade, phase 2", kind: "project", lat: 25.3885, lon: 51.531, where: "land", tab: "projects", detail: "1.2 km of promenade and quay wall capping · suspended by the client since 1 September" },
  // Lusail: the hotel, Lusail North station by the operating Red Line, the site yard and the ready-mix partner's plant.
  { id: "LBH-01", name: "Lusail Boulevard hotel (240 keys)", kind: "project", lat: 25.406, lon: 51.5145, where: "land", tab: "projects", detail: "28-floor hotel with a ballroom and spa · in the defects period" },
  { id: "LNS-01", name: "Lusail North station (Qatar Rail)", kind: "project", lat: 25.4405, lon: 51.4935, where: "land", tab: "projects", detail: "Underground station box next to the operating Red Line · NCR open · tunnel movement action level 10 mm" },
  { id: "DW-HF-01", name: "Diaphragm wall cutter DW-HF-01 (1.2 m)", kind: "plant", lat: 25.4411, lon: 51.4929, where: "land", tab: "plant", detail: "Hydraulic cutter for the station box's diaphragm wall panels" },
  { id: "DSP-LNS-01", name: "Desanding plant DSP-LNS-01 (250 m³/h)", kind: "plant", lat: 25.4399, lon: 51.4944, where: "land", tab: "plant", detail: "Bentonite sand content 4.8% after desanding (limit 4% before concreting) · cyclone 2 worn" },
  { id: "YARD-LUS", name: "Lusail site yard and north crew base", kind: "depot", lat: 25.43, lon: 51.486, where: "land", depot: true, detail: "Rebar, formwork tables, PT strand and bentonite · fitters and the crew base for the Lusail and West Bay sites" },
  { id: "QRM-LUS", name: "Qatar ReadyMix Partners, Lusail plant", kind: "batching", lat: 25.456, lon: 51.487, where: "land", detail: "Partner ready-mix plant · ice plant down until tomorrow, so Lusail North's pour moved to Umm Salal" },
  // Umm Salal: the partner's second plant, the health centre and the roads and drainage package.
  { id: "QRM-UMS", name: "Qatar ReadyMix Partners, Umm Salal plant", kind: "batching", lat: 25.442, lon: 51.425, where: "land", detail: "75 m³/h with chilled water · supplies tonight's 620 m³ base slab pour at Lusail North" },
  { id: "HC-05", name: "Umm Salal health centre", kind: "project", lat: 25.415, lon: 51.404, where: "land", tab: "projects", detail: "Primary health centre, 9,800 m² and 36 clinic rooms · defects period" },
  { id: "LRD-UMS-02", name: "Umm Salal Ali roads and drainage, package 2", kind: "project", lat: 25.4705, lon: 51.3965, where: "land", tab: "projects", detail: "38 km of local roads, 21 km of sewers, 1,420 house connections · defects overdue" },
  // Al Khor: roads and drainage, the primary school and the coastal resort on tender.
  { id: "LRD-AKH-05", name: "Al Khor roads and drainage, package 5", kind: "project", lat: 25.665, lon: 51.475, where: "land", tab: "projects", detail: "26 km of local roads, a trunk sewer and a lift station · mobilising: trial pits at 6 of 24 crossings" },
  { id: "SCH-AK-07", name: "Al Khor primary school", kind: "project", lat: 25.695, lon: 51.478, where: "land", tab: "projects", detail: "Primary school for 720 pupils · opened on 31 August · defects period" },
  { id: "TND-26-041", name: "Al Khor coastal resort, phase 1 (tender)", kind: "project", lat: 25.704, lon: 51.5235, where: "land", tab: "projects", detail: "Al Khor Coastal Resorts · bid/no-bid review on 9 November" },
];

// Sites in the Industrial Area, along the deep tunnel DT-03 (Musaimeer to Al Wakrah), in Al Wakrah and at Ras Bufontas.
const south = [
  // The Industrial Area: batching plant BP-1 (mixers, chiller and ice plant, silos), its loader and the plant depot.
  { id: "BP-1", name: "Batching plant BP-1 (two mixers, 120 m³/h)", kind: "batching", lat: 25.1975, lon: 51.4395, where: "land", tab: "plant", detail: "Concrete for the towers, Lusail North, the interchange and Hamad Gate · 22 truck mixers · M2 alone gives 60 m³/h" },
  { id: "CH-BP1", name: "Chiller and ice plant CH-BP1", kind: "batching", lat: 25.1981, lon: 51.4403, where: "land", tab: "plant", detail: "Chilled water at 4.2 °C, ice store 61 t · concrete leaves at 27 °C (placing limit 32 °C)" },
  { id: "BP1-SILOS", name: "BP-1 cement silos 1-3", kind: "batching", lat: 25.198, lon: 51.4389, where: "land", tab: "inventory", record: "CEM-OPC-BP1", detail: "OPC 52.5: 640 t against a 400 t minimum · GGBS in silo 4, reserved for the Marina Crest raft" },
  { id: "WL-25-02", name: "Wheel loader WL-25-02 (25 t)", kind: "plant", lat: 25.1969, lon: 51.4387, where: "land", tab: "plant", detail: "Feeds BP-1's aggregate bins: 4.6 m³ bucket, up to 38 loads an hour" },
  { id: "TM-27", name: "Truck mixer TM-27 (10 m³)", kind: "plant", lat: 25.1966, lon: 51.4405, where: "land", tab: "plant", detail: "Under repair at BP-1: drum hydraulic motor leaking · 1 of 22 truck mixers out" },
  { id: "DEP-IA", name: "Industrial Area plant and transport depot", kind: "depot", lat: 25.204, lon: 51.429, where: "land", depot: true, detail: "Fitters, low-loaders, crew buses and the fuel bowser for the Doha sites and BP-1" },
  { id: "CAMP-IA", name: "Industrial Area camp (1,850 beds)", kind: "camp", lat: 25.21, lon: 51.42, where: "land", tab: "permits", record: "MOL-26-IA-131", detail: "Labour accommodation · Ministry of Labour inspection passed · buses to West Bay and Lusail from 05:00" },
  // Deep tunnel DT-03: Shaft 1 at Musaimeer (DT-02), Shaft 2 (TBM-2's shaft), the two faces, Shaft 3, Shaft 4 (TBM-1's).
  { id: "DT-02", name: "Deep tunnel DT-02: shafts and adits (Musaimeer)", kind: "project", lat: 25.2135, lon: 51.5025, where: "land", tab: "projects", detail: "3 shafts up to 42 m deep and 1.1 km of connecting adits at Musaimeer · final account agreed" },
  { id: "DT-03", name: "Deep tunnel DT-03 (Shaft 2 compound)", kind: "project", lat: 25.2068, lon: 51.5137, where: "land", tab: "projects", detail: "6.8 km storm-water tunnel, Musaimeer to Al Wakrah, 4 shafts · 41% complete, SPI 0.93" },
  { id: "VF-2", name: "Tunnel ventilation fan VF-2 (Shaft 2)", kind: "tunnel", lat: 25.2061, lon: 51.5151, where: "land", tab: "plant", detail: "Tripped at 9.4 mm/s · bearing kit SP-VF-BRG to fit · TBM-2 on a work/rest cycle meanwhile" },
  { id: "VF-2B", name: "Standby ventilation fan VF-2B (Shaft 2)", kind: "tunnel", lat: 25.2056, lon: 51.5143, where: "land", tab: "plant", detail: "Duty fan since VF-2 tripped · 31 m³/s at the TBM-2 face (design 36)" },
  { id: "GEN-1250-01", name: "Standby generator GEN-1250-01 (1,250 kVA)", kind: "tunnel", lat: 25.2072, lon: 51.5151, where: "land", tab: "plant", detail: "Backs up the fans and the TBM-2 back-up gantry · fuel 71% · weekly start test" },
  { id: "STORE-S2", name: "Shaft 2 tunnel store", kind: "yard", lat: 25.2074, lon: 51.5141, where: "land", tab: "inventory", record: "TBM-DC17", detail: "Disc cutters (14, minimum 12), grout accelerator and vent duct · TBM-2 changes about 4 cutters a week" },
  { id: "TBM-2", name: "TBM-2 at the face (chainage 3+410)", kind: "tunnel", lat: 25.1957, lon: 51.5313, where: "land", tab: "plant", detail: "EPB, 5.2 m · 2.1 km from Shaft 2 · WBGT 30.6 °C at the back-up gantry" },
  { id: "SHAFT-3", name: "Shaft 3 valve chamber (DT-03)", kind: "tunnel", lat: 25.1923, lon: 51.5369, where: "land", tab: "permits", record: "PTW-DT3-26-0884", detail: "Confined space permit suspended: H2S 6 ppm (alarm 5) · secant piling waits for the water main diversion" },
  { id: "TBM-1", name: "TBM-1 at the face (ring 1,642)", kind: "tunnel", lat: 25.1887, lon: 51.5427, where: "land", tab: "plant", detail: "EPB, 5.2 m · 1.97 km bored from Shaft 4 · 12.6 m a day this week · face pressure 1.6 bar" },
  { id: "VF-1", name: "Tunnel ventilation fan VF-1 (Shaft 4)", kind: "tunnel", lat: 25.179, lon: 51.5585, where: "land", tab: "plant", detail: "TBM-1's fan: 2.1 mm/s, 38 m³/s at the face · Shaft 4 on a 1,600 kVA temporary supply" },
  // Al Wakrah: the interchange and its crane, the link road, the lane closures, the substation, the school and the workshop.
  { id: "EXP-07", name: "Al Wakrah Interchange (four levels)", kind: "project", lat: 25.156, lon: 51.579, where: "land", tab: "projects", detail: "Ashghal Expressway Programme · 6 bridges, 9 km of ramps · 58% complete, SPI 0.97" },
  { id: "CC-250-01", name: "Crawler crane CC-250-01 (250 t)", kind: "crane", lat: 25.1566, lon: 51.5779, where: "land", tab: "permits", record: "TPI-CC250-26-01", detail: "Lifts the 38 m bridge beams · thorough examination booked for 16 November, after bridge B4" },
  { id: "EX-45-09", name: "Excavator EX-45-09 (45 t crawler)", kind: "plant", lat: 25.1552, lon: 51.5801, where: "land", tab: "plant", detail: "On the interchange earthworks · past its 250-hour service" },
  { id: "YARD-AW", name: "Al Wakrah site yard", kind: "yard", lat: 25.152, lon: 51.574, where: "land", tab: "inventory", record: "RB16-AWY", detail: "Rebar 16 mm: 38 t against a 120 t minimum · precast barriers and DN400 pipe" },
  { id: "ROP-ASH-26-5512", name: "Lane closure on Mesaieed Road (Ashghal)", kind: "permit", lat: 25.145, lon: 51.5804, where: "land", tab: "permits", detail: "Lane closure for the interchange works · renewal due on 7 November" },
  { id: "ROP-ASH-26-5630", name: "Night lane closure on Al Wukair Road", kind: "permit", lat: 25.153, lon: 51.548, where: "land", tab: "permits", detail: "The beam delivery route: 23:00 to 04:30 only, with a traffic management crew" },
  { id: "EXP-09", name: "Al Wukair link road and bridges", kind: "project", lat: 25.146, lon: 51.545, where: "land", tab: "projects", detail: "7.5 km of dual carriageway and 2 bridges · mobilisation held for the 132 kV crossing NOC" },
  { id: "NOC-KM-26-3466", name: "132 kV cable crossing, western section (NOC)", kind: "permit", lat: 25.1415, lon: 51.526, where: "land", tab: "permits", detail: "Kahramaa NOC: comments to answer · EXP-09's western section waits for it" },
  { id: "KSS-01", name: "Al Wakrah South substation (132/11 kV)", kind: "project", lat: 25.148, lon: 51.6, where: "land", tab: "projects", detail: "Kahramaa · civil and building works · 22% complete, SPI 1.03" },
  { id: "MC-60-03", name: "Mobile crane MC-60-03 (60 t)", kind: "crane", lat: 25.1486, lon: 51.6009, where: "land", tab: "permits", record: "TPI-MC6003-26-01", detail: "Thorough examination expires on 12 November and no inspector slot yet: it stops lifting without one" },
  { id: "AWS-01", name: "Al Wakrah school campus", kind: "project", lat: 25.165, lon: 51.5905, where: "land", tab: "projects", detail: "Secondary school for 1,200 students and a sports hall · snagging, 93% · handover on 15 December" },
  { id: "QCD-26-1047", name: "School sports hall: fire and life safety", kind: "permit", lat: 25.1656, lon: 51.5916, where: "land", tab: "permits", detail: "Civil Defence final inspection failed, re-inspect by 18 November · smoke curtain 600 mm short" },
  { id: "QRP-WKR", name: "Al Wakrah station park-and-ride", kind: "project", lat: 25.176, lon: 51.599, where: "land", tab: "projects", detail: "Qatar Rail · 1,100 spaces and a bus interchange · defects period" },
  { id: "WS-AW", name: "Al Wakrah plant workshop", kind: "depot", lat: 25.162, lon: 51.566, where: "land", depot: true, tab: "inventory", record: "SP-EX45-PMP", detail: "On-call fitter Ravi Pillai · pump exchange unit for the 45 t excavators: 0 in stock (minimum 1)" },
  { id: "CAMP-AW", name: "Al Wakrah labour accommodation", kind: "camp", lat: 25.137, lon: 51.56, where: "land", tab: "permits", record: "MOL-26-WA-118", detail: "Ministry of Labour heat-stress and welfare inspection on 12 November · 05:00 buses to Hamad Gate" },
  // Ras Bufontas Free Zone, by the airport: data hall 2 waits for its permits (cranes capped at 45 m).
  { id: "DC-RBF-2", name: "Ras Bufontas data centre, hall 2", kind: "project", lat: 25.2165, lon: 51.5985, where: "land", tab: "permits", record: "BLD-26-06218", detail: "Gulf Data Centres · 12 MW hall · waits for building permit BLD-26-06218 and crane permit QCAA-26-0531" },
];

// Sites by Hamad Port, at Umm Alhoul and Mesaieed (the central and precast yards, the gabbro berth) and the hire yard.
const port = [
  // Hamad Gate Logistics Park: the broken-down excavator, its fleet and the site yard.
  { id: "HGL-01", name: "Hamad Gate Logistics Park, phase 1", kind: "project", lat: 25.0365, lon: 51.583, where: "land", tab: "projects", detail: "6 warehouses (210,000 m²), yards and roads by Hamad Port · 47% complete · an excavator down" },
  { id: "EX-45-07", name: "Excavator EX-45-07 (45 t crawler)", kind: "plant", lat: 25.0373, lon: 51.5817, where: "land", tab: "plant", detail: "Broken down: main hydraulic pump at 205 bar against 340 · seal kit from bin AW-PW-03-12" },
  { id: "EX-30-03", name: "Excavator EX-30-03 (30 t crawler)", kind: "plant", lat: 25.0357, lon: 51.5843, where: "land", tab: "plant", detail: "In service on the warehouse foundations" },
  { id: "ADT-40-03", name: "Articulated dump truck ADT-40-03 (40 t)", kind: "plant", lat: 25.0352, lon: 51.5821, where: "land", tab: "plant", detail: "Hauls the cut to the platform fill · past its 250-hour service" },
  { id: "YARD-HG", name: "Hamad Gate site yard", kind: "yard", lat: 25.039, lon: 51.5795, where: "land", tab: "inventory", record: "RB20-HGY", detail: "Rebar 20 mm: 44 t against a 60 t minimum · S355 structural steel for the warehouses" },
  { id: "PORT-HAM", name: "Hamad Port: steel and cement berths", kind: "supplier", lat: 25.022, lon: 51.624, where: "land", detail: "Imported rebar, steel sections and bulk cement land here for the yards and BP-1" },
  // Umm Alhoul, south of the port: the cold store in retention and the free zone warehouses just awarded.
  { id: "UAC-01", name: "Umm Alhoul cold store, phase 1", kind: "project", lat: 24.9985, lon: 51.587, where: "land", tab: "projects", detail: "18,000 pallets, freezers at −25 °C · QAR 3.0 million retention held over freezer chamber 2's floor" },
  { id: "QFZ-UAH-3", name: "Umm Alhoul Free Zone warehouses, phase 3", kind: "project", lat: 24.988, lon: 51.5795, where: "land", tab: "projects", detail: "Qatar Free Zones Authority · 8 warehouses (146,000 m²) · awarded, security due by 26 November" },
  // Mesaieed: the central yard (rebar, PPE, spares), the precast yard (segments, bridge beams), the hall, the gabbro berth.
  { id: "YARD-MSC", name: "Mesaieed central yard", kind: "yard", lat: 24.996, lon: 51.537, where: "land", tab: "inventory", record: "RB25-MSY", detail: "Rebar, cement, formwork and spares for every site · 25 mm rebar 76 t (minimum 100), reorder placed" },
  { id: "PPE-MSC", name: "Mesaieed central yard: PPE store", kind: "yard", lat: 24.9968, lon: 51.5382, where: "land", tab: "inventory", record: "CV-L", detail: "Cooling vests: 140 against a 300 minimum · 600 due on 12 November (PO-26-4512)" },
  { id: "YARD-PCY", name: "Mesaieed precast yard", kind: "yard", lat: 24.9845, lon: 51.529, where: "land", tab: "inventory", record: "SEG-GSK", detail: "Tunnel segment rings, 38 m bridge beams, box culverts · segment gasket sets 58 (minimum 60)" },
  { id: "GC-20-01", name: "Gantry crane GC-20-01 (20 t, precast yard)", kind: "crane", lat: 24.9839, lon: 51.5302, where: "land", tab: "plant", detail: "Loads segment rings for TBM-2 and bridge beams for the interchange onto the trailers" },
  { id: "MIS-02", name: "Mesaieed fabrication hall extension", kind: "project", lat: 24.962, lon: 51.552, where: "land", tab: "projects", detail: "Mesaieed Industrial Services · 12,000 m² steel hall with two 40 t cranes · defects period" },
  { id: "PORT-MSD", name: "Mesaieed port: gabbro berth", kind: "supplier", lat: 24.94, lon: 51.579, where: "land", detail: "Gabbro from Fujairah (Arabian Gabbro Supply) for BP-1 · the next vessel is due on 10 November" },
  // The plant hire partner's yard at Birkat Al Awamer: hire machines go out by low-loader.
  { id: "GHP-YARD", name: "Gulf Heavy Plant Hire yard (Birkat Al Awamer)", kind: "supplier", lat: 25.105, lon: 51.495, where: "land", detail: "Partner hire desk: excavators, rollers and cranes with operators, delivered by low-loader" },
];

const sites = [...north, ...south, ...port];

// Routes as [lon, lat] paths (or QNBN's road segments with `via`): the concrete and material runs, the expressway and
// tunnel works, the crew buses, the operating Red Line beside Lusail North, and the ships bringing gabbro, rebar and cement.
const routes = [
  // Concrete from BP-1 in the Industrial Area: 90 minutes from batching to placing (120 with an approved retarder).
  { id: "CR-BP1-CGT", name: "Concrete run: BP-1 to Corniche Gate Tower", kind: "concrete run", where: "land", flow: true, path: [[51.4395, 25.1975], [51.436, 25.215], [51.442, 25.235], [51.47, 25.255], [51.49, 25.267], [51.504, 25.2745], [51.51, 25.287], [51.513, 25.299], [51.515, 25.308], [51.52, 25.315], [51.5275, 25.3195]] },
  { id: "CR-BP1-MCT", name: "Concrete run: BP-1 to Marina Crest, Lusail", kind: "concrete run", where: "land", flow: true, path: [[51.4395, 25.1975], [51.432, 25.2], [51.43, 25.24], [51.43, 25.27], [51.4305, 25.2905], [51.441, 25.315], [51.4545, 25.3395], [51.478, 25.357], [51.495, 25.372], [51.51, 25.379], [51.52, 25.383], [51.5281, 25.3857]] },
  { id: "CR-BP1-HGL", name: "Concrete run: BP-1 to Hamad Gate", kind: "concrete run", where: "land", flow: true, path: [[51.4395, 25.1975], [51.448, 25.1945], [51.48, 25.19], [51.52, 25.178], [51.55, 25.17], [51.57, 25.161], [51.579, 25.156], [51.5804, 25.145], [51.583, 25.125], [51.58, 25.1], [51.57, 25.065], [51.576, 25.045], [51.583, 25.0365]] },
  // The partner's Umm Salal plant takes over tonight's Lusail North pour (its Lusail plant's ice plant is down).
  { id: "CR-QRM-LNS", name: "Ready-mix run: Umm Salal plant to Lusail North", kind: "concrete run", where: "land", flow: true, path: [[51.425, 25.442], [51.435, 25.433], [51.45, 25.425], [51.475, 25.425], [51.488, 25.432], [51.4935, 25.4405]] },
  // Materials: rebar from the central yard (heavy trucks keep to the outer roads), Mesaieed Road, beams and segments.
  { id: "MR-MSY-LUS", name: "Rebar run: Mesaieed central yard to Lusail", kind: "materials haul", where: "land", via: ["-WK-MSD-01", "WK-IA-01", "IA-RY-01", "-LUS-RY-01"] },
  { id: "MESAIEED-RD", name: "Mesaieed Road (EXP-04, widened): Mesaieed to Al Wakrah", kind: "expressway", where: "land", flow: true, path: [[51.537, 24.996], [51.55, 24.995], [51.56, 25.03], [51.57, 25.065], [51.58, 25.1], [51.583, 25.125], [51.5804, 25.145], [51.574, 25.152]] },
  { id: "BEAM-RUN", name: "Night beam route: precast yard to the interchange", kind: "abnormal load route", where: "land", path: [[51.529, 24.9845], [51.525, 25.0], [51.515, 25.03], [51.508, 25.07], [51.51, 25.11], [51.515, 25.143], [51.53, 25.148], [51.548, 25.153], [51.565, 25.1555], [51.579, 25.156]] },
  { id: "SEG-RUN", name: "Segment run: precast yard to DT-03 Shaft 2", kind: "materials haul", where: "land", path: [[51.529, 24.9845], [51.525, 25.0], [51.515, 25.03], [51.508, 25.07], [51.51, 25.11], [51.515, 25.143], [51.5, 25.165], [51.497, 25.18], [51.504, 25.195], [51.5137, 25.2068]] },
  { id: "AGG-MSD-BP1", name: "Gabbro tippers: Mesaieed port to BP-1", kind: "materials haul", where: "land", flow: true, path: [[51.579, 24.94], [51.565, 24.96], [51.55, 24.99], [51.525, 25.02], [51.5, 25.05], [51.48, 25.1], [51.46, 25.15], [51.445, 25.185], [51.4395, 25.1975]] },
  { id: "CEM-HP-BP1", name: "Bulk cement tankers: Hamad Port to BP-1", kind: "materials haul", where: "land", path: [[51.624, 25.022], [51.618, 25.035], [51.61, 25.042], [51.595, 25.047], [51.578, 25.05], [51.572, 25.065], [51.58, 25.1], [51.583, 25.125], [51.5804, 25.145], [51.579, 25.156], [51.57, 25.161], [51.55, 25.17], [51.52, 25.178], [51.48, 25.19], [51.448, 25.1945], [51.4395, 25.1975]] },
  // The deep tunnel: the whole alignment, and the two drives where the muck trains and the man-rider run.
  { id: "DT3-ALIGN", name: "Deep tunnel DT-03: Musaimeer to Al Wakrah (6.8 km)", kind: "deep tunnel", where: "land", path: [[51.504, 25.2125], [51.5145, 25.2061], [51.5313, 25.1957], [51.5369, 25.1923], [51.5427, 25.1887], [51.5585, 25.179]] },
  { id: "DT3-TBM2", name: "TBM-2 drive: Shaft 2 to the face (2.1 km)", kind: "tunnel railway", where: "land", flow: true, path: [[51.5145, 25.2061], [51.5229, 25.2009], [51.5313, 25.1957]] },
  { id: "DT3-TBM1", name: "TBM-1 drive: Shaft 4 to the face (1.97 km)", kind: "tunnel railway", where: "land", flow: true, path: [[51.5585, 25.179], [51.5506, 25.1839], [51.5427, 25.1887]] },
  // The expressway works: the link road waiting for its NOC and the interchange's ramps being paved.
  { id: "EXP09-LINK", name: "Al Wukair link road and bridges (EXP-09)", kind: "expressway works", where: "land", path: [[51.515, 25.14], [51.526, 25.1415], [51.545, 25.146], [51.56, 25.15], [51.57, 25.153], [51.579, 25.156]] },
  { id: "EXP07-RAMPS", name: "Al Wakrah Interchange ramps (EXP-07)", kind: "expressway works", where: "land", path: [[51.579, 25.1595], [51.5818, 25.1585], [51.5829, 25.156], [51.5818, 25.1535], [51.579, 25.1525], [51.5762, 25.1535], [51.5751, 25.156], [51.5762, 25.1585], [51.579, 25.1595]] },
  // The operating Red Line, monitored by automatic total stations where it passes Lusail North's station box.
  { id: "RED-LINE", name: "Red Line (operating): Legtaifiya to Lusail North", kind: "metro (operating)", where: "land", flow: true, path: [[51.5025, 25.3735], [51.5045, 25.385], [51.501, 25.4], [51.4975, 25.415], [51.496, 25.424], [51.4945, 25.433], [51.4925, 25.44]] },
  // People and plant: the crew buses, the fitter's van and the hire low-loader.
  { id: "BUS-WK-HG", name: "Crew bus: Al Wakrah accommodation to Hamad Gate", kind: "crew bus", where: "land", path: [[51.56, 25.137], [51.57, 25.131], [51.583, 25.125], [51.58, 25.1], [51.57, 25.065], [51.576, 25.045], [51.583, 25.0365]] },
  { id: "BUS-IA-WB", name: "Crew bus: Industrial Area camp to West Bay", kind: "crew bus", where: "land", path: [[51.42, 25.21], [51.43, 25.24], [51.43, 25.27], [51.4305, 25.2905], [51.446, 25.303], [51.466, 25.312], [51.49, 25.318], [51.508, 25.322], [51.522, 25.3225], [51.5275, 25.3195]] },
  { id: "BUS-LUS-AKH", name: "Crew bus: Lusail to Al Khor (Al Khor road)", kind: "crew bus", where: "land", path: [[51.486, 25.43], [51.475, 25.45], [51.465, 25.48], [51.462, 25.51], [51.465, 25.54], [51.472, 25.57], [51.482, 25.6], [51.485, 25.63], [51.48, 25.65], [51.475, 25.665]] },
  { id: "FITTER-AW-HG", name: "Fitter run: Al Wakrah plant workshop to Hamad Gate", kind: "service route", where: "land", path: [[51.566, 25.162], [51.575, 25.158], [51.579, 25.156], [51.5804, 25.145], [51.583, 25.125], [51.58, 25.1], [51.57, 25.065], [51.576, 25.045], [51.5817, 25.0373]] },
  { id: "HIRE-GHP-HG", name: "Hire low-loader: Birkat Al Awamer to Hamad Gate", kind: "plant delivery", where: "land", path: [[51.495, 25.105], [51.51, 25.095], [51.54, 25.08], [51.57, 25.065], [51.576, 25.045], [51.583, 25.0365]] },
  // By sea: gabbro from Fujairah to Mesaieed port, rebar and cement into Hamad Port.
  { id: "SEA-GABBRO", name: "Gabbro vessels: Fujairah to Mesaieed port", kind: "shipping lane", where: "sea", path: [[53.15, 25.3], [52.7, 25.2], [52.2, 25.05], [51.85, 24.98], [51.68, 24.95], [51.62, 24.945], [51.579, 24.94]] },
  { id: "SEA-HAMAD", name: "Rebar and cement ships into Hamad Port", kind: "shipping lane", where: "sea", path: [[53.15, 25.75], [52.6, 25.55], [52.1, 25.3], [51.8, 25.1], [51.7, 25.0], [51.645, 24.995], [51.634, 25.01], [51.636, 25.022]] },
];

// What moves: truck mixers on the concrete runs (out and back), the material trucks, the night beam convoy, the tunnel
// trains (the loco and the man-rider are plant records), the paving train on the interchange ramps (plant records too),
// the Red Line's trains, the crew buses, the fitter's van, the hire low-loader and the ships.
const movers = [
  { id: "TM-04", label: "TM-04 · C60 core walls", kind: "truck", route: "CR-BP1-CGT", minutes: 45, offset: 0.05, back: true },
  { id: "TM-09", label: "TM-09 · Corniche Gate L39", kind: "truck", route: "CR-BP1-CGT", minutes: 45, offset: 0.55, back: true },
  { id: "TM-02", label: "TM-02 · raft pour 2, MCT-2", kind: "truck", route: "CR-BP1-MCT", minutes: 60, offset: 0.1, back: true },
  { id: "TM-11", label: "TM-11 · raft pour 2, MCT-2", kind: "truck", route: "CR-BP1-MCT", minutes: 60, offset: 0.45, back: true },
  { id: "TM-19", label: "TM-19 · retarded mix, MCT-2", kind: "truck", route: "CR-BP1-MCT", minutes: 60, offset: 0.8, back: true },
  { id: "TM-07", label: "TM-07 · Hamad Gate slabs", kind: "truck", route: "CR-BP1-HGL", minutes: 55, offset: 0.2, back: true },
  { id: "TM-21", label: "TM-21 · Hamad Gate slabs", kind: "truck", route: "CR-BP1-HGL", minutes: 55, offset: 0.7, back: true },
  { id: "QRM-114", label: "QRM-114 · C40, Lusail North", kind: "truck", route: "CR-QRM-LNS", minutes: 22, offset: 0.1, back: true },
  { id: "QRM-131", label: "QRM-131 · C40, Lusail North", kind: "truck", route: "CR-QRM-LNS", minutes: 22, offset: 0.6, back: true },
  { id: "RB-TR-03", label: "Rebar 60 t · RB32 to Lusail", kind: "truck", route: "MR-MSY-LUS", minutes: 95, offset: 0.3, back: true },
  { id: "RB-TR-05", label: "Rebar 90 t · RB16 to Al Wakrah", kind: "truck", route: "MESAIEED-RD", minutes: 30, offset: 0.15, back: true },
  { id: "FUEL-02", label: "Fuel bowser · plant diesel", kind: "tanker-truck", route: "MESAIEED-RD", minutes: 32, offset: 0.65, back: true },
  { id: "BEAM-LL-1", label: "Low-loader · 38 m beam BB38", kind: "truck", route: "BEAM-RUN", minutes: 55, offset: 0.35, back: true },
  { id: "ESCORT-1", label: "Police escort · beam convoy", kind: "escort", route: "BEAM-RUN", minutes: 55, offset: 0.355, back: true },
  { id: "SEG-TR-1", label: "Segments · 4 rings for TBM-2", kind: "truck", route: "SEG-RUN", minutes: 45, offset: 0.2, back: true },
  { id: "SEG-TR-2", label: "Segment trailer 2 · TBM-2", kind: "truck", route: "SEG-RUN", minutes: 45, offset: 0.7, back: true },
  { id: "TIP-11", label: "Tipper · gabbro 20 mm", kind: "truck", route: "AGG-MSD-BP1", minutes: 50, offset: 0.25, back: true },
  { id: "TIP-14", label: "Tipper · gabbro 10 mm", kind: "truck", route: "AGG-MSD-BP1", minutes: 50, offset: 0.75, back: true },
  { id: "CEM-T1", label: "Cement tanker · OPC 52.5", kind: "tanker-truck", route: "CEM-HP-BP1", minutes: 55, offset: 0.3, back: true },
  { id: "CEM-T2", label: "Cement tanker · GGBS", kind: "tanker-truck", route: "CEM-HP-BP1", minutes: 55, offset: 0.8, back: true },
  { id: "LOCO-18-03", label: "Muck train LOCO-18-03", kind: "train", route: "DT3-TBM2", minutes: 18, offset: 0.3, back: true, record: "LOCO-18-03", tab: "plant" },
  { id: "MR-DT3-02", label: "Man-rider MR-DT3-02 (24 seats)", kind: "train", route: "DT3-TBM2", minutes: 15, offset: 0.75, back: true, record: "MR-DT3-02", tab: "plant" },
  { id: "LOCO-TBM1", label: "Muck train · TBM-1 drive", kind: "train", route: "DT3-TBM1", minutes: 18, offset: 0.5, back: true },
  { id: "AP-90-01", label: "Paver AP-90-01 (9 m)", kind: "paver", route: "EXP07-RAMPS", minutes: 120, offset: 0.12, record: "AP-90-01", tab: "plant" },
  { id: "RL-12-05", label: "Roller RL-12-05 (12 t)", kind: "roller", route: "EXP07-RAMPS", minutes: 120, offset: 0.09, record: "RL-12-05", tab: "plant" },
  { id: "GR-16-01", label: "Grader GR-16-01 (16 t)", kind: "grader", route: "EXP07-RAMPS", minutes: 90, offset: 0.6, record: "GR-16-01", tab: "plant" },
  { id: "REDLINE-1", label: "Red Line metro train", kind: "train", route: "RED-LINE", minutes: 9, offset: 0.2, back: true },
  { id: "REDLINE-2", label: "Red Line metro train", kind: "train", route: "RED-LINE", minutes: 9, offset: 0.7, back: true },
  { id: "BUS-0500", label: "05:00 bus · Hamad Gate crew", kind: "bus", route: "BUS-WK-HG", minutes: 25, offset: 0.3, back: true },
  { id: "BUS-0500B", label: "2nd coach · 46 more workers", kind: "bus", route: "BUS-WK-HG", minutes: 25, offset: 0.8, back: true },
  { id: "BUS-IA-1", label: "Crew bus · IA camp → West Bay", kind: "bus", route: "BUS-IA-WB", minutes: 45, offset: 0.4, back: true },
  { id: "BUS-AKH", label: "Crew bus · Al Khor package 5", kind: "bus", route: "BUS-LUS-AKH", minutes: 35, offset: 0.4, back: true },
  { id: "PIPE-TR", label: "Pipe trailer · Al Khor sewer", kind: "truck", route: "BUS-LUS-AKH", minutes: 40, offset: 0.85, back: true },
  { id: "FIT-VAN", label: "Fitter van · Ravi Pillai", kind: "service-van", route: "FITTER-AW-HG", minutes: 35, offset: 0.5, back: true },
  { id: "GHP-LL", label: "Hired 45 t excavator", kind: "truck", route: "HIRE-GHP-HG", minutes: 35, offset: 0.4, back: true },
  { id: "GABBRO-V", label: "Gabbro vessel · due 10 Nov", kind: "bulk-carrier", route: "SEA-GABBRO", minutes: 240, offset: 0.6 },
  { id: "SHIP-RC", label: "Rebar and cement carrier", kind: "bulk-carrier", route: "SEA-HAMAD", minutes: 240, offset: 0.3 },
];

// Areas: the site boundaries, the interchange works, the tunnel corridor, Qatar Rail's protection zone and the yards.
const zones = [
  { id: "ZONE-CGT", name: "Corniche Gate Tower site (West Bay)", kind: "site boundary", color: "#38bdf8", ring: [[51.5262, 25.3185], [51.529, 25.3185], [51.529, 25.3206], [51.5262, 25.3206], [51.5262, 25.3185]] },
  { id: "ZONE-MCT", name: "Marina Crest towers site (Lusail Marina)", kind: "site boundary", color: "#38bdf8", ring: [[51.5245, 25.3848], [51.5295, 25.3848], [51.5295, 25.3882], [51.5245, 25.3882], [51.5245, 25.3848]] },
  { id: "ZONE-LNS", name: "Red Line protection zone, Lusail North", kind: "protection zone", color: "#f472b6", ring: [[51.4905, 25.437], [51.496, 25.437], [51.496, 25.443], [51.4905, 25.443], [51.4905, 25.437]] },
  { id: "ZONE-BP1", name: "Batching plant BP-1 compound", kind: "plant compound", color: "#f1f5f9", ring: [[51.438, 25.196], [51.4412, 25.196], [51.4412, 25.199], [51.438, 25.199], [51.438, 25.196]] },
  { id: "ZONE-DT03", name: "Deep tunnel DT-03 corridor (6.8 km)", kind: "tunnel corridor", color: "#818cf8", ring: [[51.50456, 25.21324], [51.55906, 25.17974], [51.55794, 25.17826], [51.50344, 25.21176], [51.50456, 25.21324]] },
  { id: "ZONE-EXP07", name: "Al Wakrah Interchange works (EXP-07)", kind: "works area", color: "#fb923c", ring: [[51.5725, 25.1505], [51.585, 25.1505], [51.585, 25.1615], [51.5725, 25.1615], [51.5725, 25.1505]] },
  { id: "ZONE-HGL", name: "Hamad Gate Logistics Park, phase 1", kind: "site boundary", color: "#38bdf8", ring: [[51.5785, 25.033], [51.5875, 25.033], [51.5875, 25.0405], [51.5785, 25.0405], [51.5785, 25.033]] },
  { id: "ZONE-MSD", name: "Mesaieed central and precast yards", kind: "yard", color: "#2dd4bf", ring: [[51.5275, 24.983], [51.5315, 24.983], [51.5395, 24.9975], [51.535, 24.9975], [51.5275, 24.983]] },
];

export default { views, kinds, sites, routes, movers, zones };
