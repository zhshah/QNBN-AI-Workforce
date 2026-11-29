// Media: its live map, the value chain on Azure Maps (server/edition-map.js reads it).
// Al Thuraya Media Network from camera to viewer: the OB vans and SNG trucks at the venues, the contribution fibre and
// satellite paths into the master control room at Media City (Msheireb), the playout, data centre and studios there, the
// Sadaf Teleport uplinks to Hilal 2, the FM transmitter sites, the Thuraya+ CDN paths, and the crews, spares and news vans
// on Doha's roads. Sites carry the edition's record ids (equipment, schedule, inventory), so its live alarms light up
// where they happen. The organisation, units and IDs are demonstration data; places, stadiums and roads are Qatar's.

const views = [
  { id: "qatar", label: "All of Qatar", center: [51.3, 25.36], zoom: 8.3, pitch: 35, bearing: 0 },
  { id: "doha", label: "Doha · live OBs", center: [51.49, 25.33], zoom: 11.6, pitch: 50, bearing: -20 },
  { id: "mediacity", label: "Media City · MCR", center: [51.5246, 25.2866], zoom: 17, pitch: 60, bearing: 20 },
  { id: "lusail", label: "Lusail · Cup final", center: [51.4895, 25.4198], zoom: 16, pitch: 55, bearing: -30 },
  { id: "decc", label: "DECC · MWC Doha", center: [51.5305, 25.3226], zoom: 16.4, pitch: 55, bearing: 15 },
  { id: "chain", label: "Uplink & FM chain", center: [51.45, 25.45], zoom: 9.9, pitch: 45, bearing: 0 },
];

const kinds = {
  mcr: { label: "Master control & playout", color: "#ff5ccd", beam: false },
  studio: { label: "Studios & newsroom", color: "#d68bff", beam: true },
  datacentre: { label: "Data centre & streaming", color: "#2ee6ff", beam: false },
  power: { label: "Power & cooling", color: "#c8ff3d", beam: false },
  teleport: { label: "Satellite teleport", color: "#4fa8ff", beam: true },
  transmitter: { label: "FM transmitter sites", color: "#fff36b", beam: true },
  venue: { label: "Stadiums & venues", color: "#5cff7a", beam: true },
  ob: { label: "OB vans, SNG & encoders", color: "#2fe0b0", beam: false },
  live: { label: "Live & news positions", color: "#ffffff", beam: false },
  store: { label: "Stores, depots & rentals", color: "#8f9bff", beam: false },
};

const sites = [
  // Media City, Msheireb: the master control room (playout chains A and B for the four channels), the router and sync.
  { id: "PO-NEWS-A", name: "Playout A · Thuraya News", kind: "mcr", lat: 25.2871, lon: 51.5233, where: "land", tab: "equipment", detail: "On air from chain A; storage latency 3 ms" },
  { id: "PO-NEWS-B", name: "Playout B (backup) · Thuraya News", kind: "mcr", lat: 25.2871, lon: 51.52355, where: "land", tab: "equipment", detail: "Synchronised backup; changeover tested 3 Nov" },
  { id: "PO-SPT-A", name: "Playout A · Thuraya Sports", kind: "mcr", lat: 25.2871, lon: 51.5238, where: "land", tab: "equipment", detail: "On air; live matches switched in through router RTR-MCR-1" },
  { id: "PO-SPT-B", name: "Playout B (backup) · Thuraya Sports", kind: "mcr", lat: 25.2871, lon: 51.52405, where: "land", tab: "equipment", detail: "Watch: SSD module 3 at 91% of rated wear; swap with SP-PO-SSD in the 02:00 window" },
  { id: "PO-ONE-A", name: "Playout A · Thuraya One", kind: "mcr", lat: 25.28685, lon: 51.5233, where: "land", tab: "equipment", detail: "Failed: froze with storage latency above 400 ms (INC-26-0412); Thuraya One on chain B" },
  { id: "PO-ONE-B", name: "Playout B (backup) · Thuraya One", kind: "mcr", lat: 25.28685, lon: 51.52355, where: "land", tab: "equipment", detail: "On air without redundancy since INC-26-0412; the DR playout is on hot standby" },
  { id: "PO-KIDS-A", name: "Playout A · Thuraya Kids", kind: "mcr", lat: 25.28685, lon: 51.5238, where: "land", tab: "equipment", detail: "On air; the kids code break rules are in the automation" },
  { id: "PO-KIDS-B", name: "Playout B (backup) · Thuraya Kids", kind: "mcr", lat: 25.28685, lon: 51.52405, where: "land", tab: "equipment", detail: "Synchronised backup; changeover tested 3 Nov" },
  { id: "RTR-MCR-1", name: "MCR router 12G-SDI 288 × 288", kind: "mcr", lat: 25.2866, lon: 51.5233, where: "land", tab: "equipment", detail: "Dual crosspoint cards and power supplies; every venue feed switches through it" },
  { id: "SPG-MCR", name: "PTP grandmaster and sync (SMPTE 2059)", kind: "mcr", lat: 25.2866, lon: 51.52355, where: "land", tab: "equipment", detail: "GNSS-locked; a second grandmaster is the backup" },
  { id: "MV-MCR-1", name: "MCR multiviewer wall (64 sources)", kind: "mcr", lat: 25.2866, lon: 51.5238, where: "land", tab: "equipment", detail: "Degraded: 2 screens dark; input module SP-MV-MOD on order, due 19 Nov" },
  { id: "MC-INGEST", name: "Ingest and file QC · MCR", kind: "mcr", lat: 25.2866, lon: 51.52405, where: "land", tab: "schedule", record: "PRG-26-3122", detail: "Doha Nights (recorded at Souq Waqif) in file QC for 17:30 on Thuraya One" },
  // The equipment room's cooling and UPS, the energy centre's standby generators.
  { id: "HVAC-MCR-1", name: "Precision cooling unit 1 · equipment room", kind: "power", lat: 25.28635, lon: 51.5233, where: "land", tab: "equipment", detail: "Supply air 18 °C; rack inlets 24 °C" },
  { id: "HVAC-MCR-2", name: "Precision cooling unit 2 · equipment room", kind: "power", lat: 25.28635, lon: 51.52355, where: "land", tab: "equipment", detail: "Service 5 weeks late; compressor current up 12%; fan module SP-CRAC-FAN reserved" },
  { id: "UPS-MCR-A", name: "UPS A · playout equipment room (200 kVA)", kind: "power", lat: 25.28635, lon: 51.5238, where: "land", tab: "equipment", detail: "Carrying the playout load alone while UPS B's string 3 is out" },
  { id: "UPS-MCR-B", name: "UPS B · playout equipment room (200 kVA)", kind: "power", lat: 25.28635, lon: 51.52405, where: "land", tab: "equipment", detail: "Battery fault: string 3 block 17 at 11.2 V; 40 blocks to swap tonight" },
  { id: "GEN-MC-1", name: "Standby generator 1 · energy centre (1,250 kVA)", kind: "power", lat: 25.286, lon: 51.52325, where: "land", tab: "equipment", detail: "Weekly off-load test passed 1 Nov; fuel 92% (about 36 hours)" },
  { id: "GEN-MC-2", name: "Standby generator 2 · energy centre (1,250 kVA)", kind: "power", lat: 25.286, lon: 51.52355, where: "land", tab: "equipment", detail: "Weekly off-load test passed 1 Nov; fuel 88%" },
  // The data centre: the IPTV head-end, the Thuraya+ origin, DRM, the ad server and the archive.
  { id: "IPTV-HE", name: "IPTV head-end · data centre", kind: "datacentre", lat: 25.2863, lon: 51.5245, where: "land", tab: "equipment", detail: "Multicast to Nujoom TV and hotel SMATV: 4 channels in HD, Thuraya Sports also in UHD" },
  { id: "PKG-ORIGIN", name: "Thuraya+ streaming origin and packagers", kind: "datacentre", lat: 25.2863, lon: 51.52475, where: "land", tab: "equipment", detail: "Tonight's Cup final: 420,000 streams forecast against 400,000 committed with Nimbus Edge" },
  { id: "DRM-LIC", name: "DRM licence servers (Thuraya+)", kind: "datacentre", lat: 25.2863, lon: 51.525, where: "land", tab: "equipment", detail: "Three DRM systems for Android, Windows and Apple devices; licence p95 120 ms" },
  { id: "AD-SRV", name: "Ad server and SSAI (Thuraya+)", kind: "datacentre", lat: 25.28605, lon: 51.5245, where: "land", tab: "equipment", detail: "Watch: SCTE-35 cue drift 1.2 s on Thuraya Sports; mid-roll fill 91% against 97%" },
  { id: "MAM-ARCH", name: "Media asset management and LTO-9 archive", kind: "datacentre", lat: 25.28605, lon: 51.52475, where: "land", tab: "equipment", detail: "6.2 PB on six LTO-9 drives; a 90-minute programme restores in about 25 minutes" },
  // The newsroom and the studios, each with the programme live from it.
  { id: "NRCS-1", name: "Newsroom · newsroom computer system", kind: "studio", lat: 25.28715, lon: 51.5245, where: "land", tab: "equipment", detail: "Rundowns, wires and prompters; MOS gateways to studios 1, 2 and 3" },
  { id: "MC-STUDIO-2", name: "Studio 2 · Thuraya News", kind: "studio", lat: 25.28715, lon: 51.52475, where: "land", tab: "schedule", record: "PRG-26-3110", detail: "Afternoon bulletin, live at 15:00 on playout chain A" },
  { id: "MC-STUDIO-3", name: "Studio 3 · Gulf Markets Tonight", kind: "studio", lat: 25.28715, lon: 51.525, where: "land", tab: "schedule", record: "PRG-26-3113", detail: "Live at 22:30; the market data feed to the graphics runs 9 minutes behind" },
  { id: "MC-STUDIO-4", name: "Studio 4 · Thuraya Sports", kind: "studio", lat: 25.28688, lon: 51.5245, where: "land", tab: "schedule", record: "PRG-26-3116", detail: "Cup final reaction and highlights, live at 21:45" },
  { id: "MC-STUDIO-5", name: "Studio 5 · Thuraya One", kind: "studio", lat: 25.28688, lon: 51.52475, where: "land", tab: "schedule", record: "PRG-26-3140", detail: "Friday Family Brunch, live at 11:00 on chain B (PO-ONE-B)" },
  { id: "MC-RADIO-A", name: "Radio studio A · Thuraya FM", kind: "studio", lat: 25.28688, lon: 51.525, where: "land", tab: "schedule", record: "PRG-26-3132", detail: "Weekend Starts Here, live at 19:00 on FM and Thuraya+" },
  // The technical store (the engineering depot), three of its bins, and the SNG yard.
  { id: "MC-STORE", name: "Media City technical store · engineering depot", kind: "store", lat: 25.2866, lon: 51.52545, where: "land", depot: true, detail: "Spares bench-tested and released against the work order; broadcast engineers on call" },
  { id: "SP-SFP-25G", name: "Bin MC-TS-B1-10 · 25GbE SFP28 transceivers", kind: "store", lat: 25.2868, lon: 51.52565, where: "land", tab: "inventory", detail: "SMPTE ST 2110 optics for the MCR; 46 on hand, minimum 30" },
  { id: "SP-MIC-RF", name: "Bin MC-TS-C3-05 · UHF radio mic beltpacks", kind: "store", lat: 25.2866, lon: 51.52578, where: "land", tab: "inventory", detail: "Studio and OB radio mics; 14 on hand, minimum 12" },
  { id: "SP-LED-PNL", name: "Bin MC-TS-E1-03 · LED studio light panels", kind: "store", lat: 25.2864, lon: 51.52565, where: "land", tab: "inventory", detail: "Bi-colour 200 W panels; 12 on hand, minimum 8" },
  { id: "SNG-2", name: "SNG-2 · Media City yard, bay 4", kind: "ob", lat: 25.28605, lon: 51.52545, where: "land", tab: "equipment", detail: "Ku-band SNG truck, 1.8 m dish; breaking news standby" },
  // Downtown live positions next door.
  { id: "LIVE-MSHEIREB", name: "Msheireb Downtown courtyard · RB-1 radio OB", kind: "live", lat: 25.2856, lon: 51.528, where: "land", tab: "schedule", record: "PRG-26-3133", detail: "Thuraya Talk: Community Majlis, live at 19:00; line-up 18:00" },
  { id: "LIVE-SOUQ", name: "Souq Waqif · 5G-3 vox pops", kind: "live", lat: 25.2873, lon: 51.533, where: "land", detail: "Bonded 5G unit 5G-3 recording vox pops for Doha Nights on Thuraya One" },
  // West Bay: DECC, the MWC Doha venue, with SNG-1 and the live positions.
  { id: "VEN-DECC", name: "DECC · MWC Doha", kind: "venue", lat: 25.3226, lon: 51.5305, where: "land", tab: "schedule", record: "PRG-26-3105", detail: "MWC Doha live inserts on Thuraya News every :30 by SNG-1, bonded 5G backup" },
  { id: "SNG-1", name: "SNG-1 · DECC SNG park", kind: "ob", lat: 25.3235, lon: 51.5292, where: "land", tab: "equipment", detail: "Ku-band SNG truck, 2.4 m dish; on air at :30 for MWC Doha" },
  { id: "LIVE-DECC", name: "DECC live position · Night bulletin", kind: "live", lat: 25.3221, lon: 51.5318, where: "land", tab: "schedule", record: "PRG-26-3112", detail: "21:00 Night bulletin and MWC Doha preview, live from DECC by SNG-1" },
  { id: "DECC-MEDIA", name: "DECC media centre · The Business Hour special", kind: "live", lat: 25.323, lon: 51.5315, where: "land", tab: "schedule", record: "PRG-26-3139", detail: "Mon 9 Nov 18:00 on Thuraya Talk with MWC Doha exhibitors; radio OB kit RB-1" },
  { id: "DECC-FLY1", name: "DECC · FLY-1 fly-away position", kind: "live", lat: 25.3218, lon: 51.5296, where: "land", tab: "schedule", record: "PRG-26-3138", detail: "Sun 8 Nov 09:00 opening day special; accreditation for 6 crew and FLY-1 pending" },
  // Katara: OB-3 for Thuraya Kids.
  { id: "VEN-KATARA", name: "Katara Cultural Village", kind: "venue", lat: 25.36, lon: 51.5255, where: "land", tab: "schedule", record: "PRG-26-3106", detail: "Thuraya Kids: Science Club, live at 17:00 from OB-3" },
  { id: "OB-3", name: "OB-3 (HD, 8 cameras) · Katara", kind: "ob", lat: 25.3585, lon: 51.5235, where: "land", tab: "equipment", detail: "Rigging for Science Club live at 17:00" },
  { id: "ENC-OB3-A", name: "Encoder ENC-OB3-A (OB-3)", kind: "ob", lat: 25.3582, lon: 51.523, where: "land", tab: "equipment", detail: "HD contribution encoder on the fibre path to Media City" },
  // Lusail Stadium: the Doha Invitational Cup final, OB-1 and its two contribution paths.
  { id: "VEN-LUSAIL", name: "Lusail Stadium · Doha Invitational Cup final", kind: "venue", lat: 25.4206, lon: 51.49, where: "land", tab: "schedule", record: "PRG-26-3101", detail: "Live at 19:30 on Thuraya Sports in UHD; OB-1 with 16 cameras, fibre and satellite paths" },
  { id: "OB-1", name: "OB-1 (UHD, 16 cameras) · broadcast compound", kind: "ob", lat: 25.4185, lon: 51.488, where: "land", tab: "equipment", detail: "Encoder fault: on the satellite path only until the spare encoder is fitted" },
  { id: "ENC-OB1-A", name: "Encoder ENC-OB1-A (OB-1, fibre path)", kind: "ob", lat: 25.4182, lon: 51.4875, where: "land", tab: "equipment", detail: "Failed self-test: no output on the fibre path to Media City; spare SP-ENC-UHD on its way" },
  { id: "ENC-OB1-B", name: "Encoder ENC-OB1-B (OB-1, satellite path)", kind: "ob", lat: 25.4188, lon: 51.48745, where: "land", tab: "equipment", detail: "The only working contribution path until ENC-OB1-A is replaced" },
  { id: "LUS-STUDIO", name: "Lusail pitch-side studio · Cup Final Countdown", kind: "live", lat: 25.422, lon: 51.4888, where: "land", tab: "schedule", record: "PRG-26-3115", detail: "Live at 17:45; line-up with the MCR at 16:30" },
  { id: "LUS-FANZONE", name: "Lusail Stadium fan zone · ENG-2", kind: "live", lat: 25.423, lon: 51.4945, where: "land", detail: "News crew ENG-2 with the Cup final fans for the 18:00 news" },
  // Khalifa International Stadium: OB-2 for Friday's Doha League double-header; Al Thumama on Saturday.
  { id: "VEN-KHALIFA", name: "Khalifa International Stadium", kind: "venue", lat: 25.2636, lon: 51.4481, where: "land", tab: "schedule", record: "PRG-26-3117", detail: "Fri 15:00 Doha League: Pearl City v Mariners on Thuraya Sports (OB-2)" },
  { id: "KIS-TRIBUNE", name: "Khalifa commentary positions · 18:30 match", kind: "live", lat: 25.2639, lon: 51.4467, where: "land", tab: "schedule", record: "PRG-26-3118", detail: "Fri 18:30 Doha League: Desert Hawks v Dunes (OB-2)" },
  { id: "OB-2", name: "OB-2 (HD, 12 cameras) · broadcast compound", kind: "ob", lat: 25.2622, lon: 51.4462, where: "land", tab: "equipment", detail: "Rigged for Friday's Doha League double-header" },
  { id: "ENC-OB2-A", name: "Encoder ENC-OB2-A (OB-2)", kind: "ob", lat: 25.2619, lon: 51.4457, where: "land", tab: "equipment", detail: "HD contribution encoder; fibre path to Media City, satellite as the second path" },
  { id: "VEN-THUMAMA", name: "Al Thumama Stadium", kind: "venue", lat: 25.2354, lon: 51.5322, where: "land", tab: "schedule", record: "PRG-26-3119", detail: "Sat 7 Nov 19:00 Doha League: Sandstorm v Oasis (OB-2, UHD encoder SP-ENC-UHD)" },
  { id: "VEN-EDUCITY", name: "Education City Stadium", kind: "venue", lat: 25.311, lon: 51.4245, where: "land", detail: "Contribution fibre to Media City, tested monthly" },
  { id: "VEN-JANOUB", name: "Al Janoub Stadium · Al Wakrah", kind: "venue", lat: 25.1595, lon: 51.5735, where: "land", detail: "Contribution fibre to Media City, tested monthly" },
  { id: "VEN-BAYT", name: "Al Bayt Stadium · Al Khor", kind: "venue", lat: 25.652, lon: 51.4875, where: "land", detail: "Contribution fibre to Media City, tested monthly" },
  { id: "VEN-ABA", name: "Ahmad bin Ali Stadium · Al Rayyan", kind: "venue", lat: 25.3297, lon: 51.3424, where: "land", detail: "Contribution fibre to Media City, tested monthly" },
  { id: "VEN-974", name: "Stadium 974 · Ras Abu Aboud", kind: "venue", lat: 25.29, lon: 51.565, where: "land", detail: "Contribution fibre to Media City, tested monthly" },
  // News positions at the airport and the port.
  { id: "LIVE-HIA", name: "HIA arrivals · 5G-2 live position", kind: "live", lat: 25.2605, lon: 51.609, where: "land", tab: "schedule", record: "PRG-26-3111", detail: "Evening News at 18:00: MWC Doha delegations arrive, live by bonded 5G at 18:05" },
  { id: "LIVE-PORT", name: "Hamad Port · ENG-4 feature", kind: "live", lat: 25.025, lon: 51.615, where: "land", detail: "News crew ENG-4: container volumes before year end; edit by 16:00" },
  // Transmission: the Sadaf Teleport uplinks to Hilal 2 and the FM transmitter sites.
  { id: "UPL-TP14", name: "Uplink TP14 · News and Sports (Sadaf Teleport)", kind: "teleport", lat: 25.2125, lon: 51.4035, where: "land", tab: "equipment", detail: "Interference: carrier-to-noise 8.1 dB against 14.2; the teleport is geolocating it" },
  { id: "UPL-TP15", name: "Uplink TP15 · One and Kids (Sadaf Teleport)", kind: "teleport", lat: 25.2125, lon: 51.4048, where: "land", tab: "equipment", detail: "Healthy; carrier-to-noise 14.0 dB" },
  { id: "UPL-TP16", name: "Spare uplink TP16 (Sadaf Teleport)", kind: "teleport", lat: 25.2115, lon: 51.40415, where: "land", tab: "equipment", detail: "Ready; a move takes about 25 minutes, between 02:00 and 05:00" },
  { id: "TX-FM-USL-1", name: "Thuraya FM main transmitter (10 kW) · Umm Salal", kind: "transmitter", lat: 25.4238, lon: 51.3885, where: "land", tab: "equipment", detail: "Forward power 10 kW, VSWR 1.1; standby at the Al Khor site" },
  { id: "TX-TALK-USL-1", name: "Thuraya Talk main transmitter (10 kW) · Umm Salal", kind: "transmitter", lat: 25.4232, lon: 51.3896, where: "land", tab: "equipment", detail: "Forward power 10 kW; standby at the Al Wakrah site" },
  { id: "TX-FM-ALK-S", name: "Thuraya FM standby transmitter (5 kW) · Al Khor", kind: "transmitter", lat: 25.702, lon: 51.468, where: "land", tab: "equipment", detail: "VSWR fault: reflected power 410 W (VSWR 1.8); antenna feeder inspection booked" },
  { id: "AK-STORE", name: "Transmitter site store · Al Khor", kind: "store", lat: 25.7012, lon: 51.4692, where: "land", depot: true, detail: "FM amplifier modules, exciters and fans; the transmission engineers' depot" },
  { id: "TX-WAKRAH", name: "Transmitter site · Al Wakrah", kind: "transmitter", lat: 25.145, lon: 51.565, where: "land", detail: "Thuraya Talk standby transmitter" },
  // Al Rayyan and the south-west: the DR playout, the OB base and its store, the CDN PoP and the rental house.
  { id: "DR-PLAYOUT", name: "DR playout · Al Rayyan site", kind: "datacentre", lat: 25.301, lon: 51.4395, where: "land", tab: "equipment", detail: "Hot standby for 4 channels; takes a channel within 5 minutes" },
  { id: "OB-BASE", name: "OB base and store · Al Rayyan", kind: "store", lat: 25.286, lon: 51.4265, where: "land", depot: true, detail: "OB crews, cameras, lenses and satellite spares; drivers on call" },
  { id: "SP-LNB-KU", name: "Bin OB-BS-04-04 · Ku-band PLL LNBs", kind: "store", lat: 25.28625, lon: 51.4268, where: "land", tab: "inventory", detail: "SNG and fly-away receive spares; 6 on hand, minimum 4" },
  { id: "SP-FIB-SMPTE", name: "Bin OB-BS-02-03 · SMPTE fibre camera cables", kind: "store", lat: 25.2858, lon: 51.4269, where: "land", tab: "inventory", detail: "150 m hybrid cables; 2 of 6 reserved for OB-1's Cup final" },
  { id: "SP-CAM-VF", name: "Bin OB-BS-02-02 · 7-inch camera viewfinders", kind: "store", lat: 25.2861, lon: 51.4271, where: "land", tab: "inventory", detail: "HD viewfinders for the system cameras; 4 on hand, minimum 3" },
  { id: "CDN-NE-DOH", name: "Nimbus Edge Doha PoP (DOH-1, DOH-2)", kind: "datacentre", lat: 25.212, lon: 51.451, where: "land", tab: "equipment", detail: "Thuraya+ for Qatar's viewers: 61,200 streams now" },
  { id: "RENTALS", name: "Mirage Broadcast Rentals · Doha", kind: "store", lat: 25.203, lon: 51.438, where: "land", detail: "Rental house: UHD encoders at the framework day rate, anywhere in Doha within 3 hours" },
];

const routes = [
  // Contribution: each venue's fibre into the MCR at Media City, on QNBN's fibre along the roads.
  { id: "f-lusail", name: "Lusail Stadium → Media City (OB-1 fibre path)", kind: "fibre contribution", where: "land", via: ["-LUS-STD-01", "LUS-WB-02", "WB-MS-01"], flow: true },
  { id: "f-khalifa", name: "Khalifa International Stadium → Media City (OB-2 fibre)", kind: "fibre contribution", where: "land", via: ["-RY-KIS-01", "-MS-RY-01"], flow: true },
  { id: "f-katara", name: "Katara → Media City (OB-3 fibre)", kind: "fibre contribution", where: "land", via: ["-WB-KAT-01", "WB-MS-01"], flow: true },
  { id: "f-decc", name: "DECC → Media City (SNG-1 and the MWC Doha feeds)", kind: "fibre contribution", where: "land", via: ["-MS-DECC-01"], flow: true },
  { id: "f-thumama", name: "Al Thumama Stadium → Media City (venue fibre)", kind: "fibre contribution", where: "land", via: ["-MS-THM-01"], flow: true },
  // Distribution: the uplink feeds to the teleport, the DR playout, and Thuraya+ out to the CDN PoPs.
  { id: "f-teleport", name: "Media City → Sadaf Teleport (uplink feeds)", kind: "fibre link", where: "land", flow: true,
    path: [[51.5235, 25.2862], [51.518, 25.28], [51.505, 25.27], [51.49, 25.258], [51.472, 25.245], [51.455, 25.233], [51.435, 25.221], [51.415, 25.214], [51.4041, 25.2122]] },
  { id: "f-dr", name: "Media City → DR playout, Al Rayyan (dark fibre)", kind: "fibre link", where: "land", flow: true,
    path: [[51.5233, 25.2868], [51.51, 25.288], [51.49, 25.289], [51.47, 25.293], [51.452, 25.297], [51.4395, 25.301]] },
  { id: "f-cdn", name: "Thuraya+ origin → Nimbus Edge Doha PoP", kind: "fibre link", where: "land", flow: true,
    path: [[51.5245, 25.2858], [51.528, 25.26], [51.515, 25.24], [51.4955, 25.2365], [51.475, 25.225], [51.46, 25.216], [51.451, 25.212]] },
  { id: "f-jed", name: "Thuraya+ → Nimbus Edge Jeddah PoP (via Abu Samra)", kind: "fibre link", where: "land", flow: true,
    path: [[51.451, 25.212], [51.42, 25.205], [51.38, 25.2], [51.335, 25.185], [51.25, 25.13], [51.17, 25.075], [51.07, 25.0], [50.98, 24.93], [50.9, 24.84], [50.855, 24.752]] },
  { id: "f-landing", name: "Media City → Doha cable landing station", kind: "fibre link", where: "land", via: ["-LS-MS-01"], flow: true },
  { id: "s-dxb", name: "Thuraya+ → Nimbus Edge Dubai PoP (subsea cable)", kind: "subsea fibre", where: "sea", flow: true,
    path: [[51.567, 25.2885], [51.572, 25.296], [51.578, 25.302], [51.6, 25.315], [51.64, 25.33], [51.7, 25.34], [51.85, 25.33], [52.1, 25.28], [52.45, 25.18], [52.85, 25.05], [53.15, 24.95]] },
  // Satellite: the teleport's uplink, and SNG-1's and OB-1's own, towards Hilal 2 in the south-west.
  { id: "up-teleport", name: "Sadaf Teleport → Hilal 2 (TP14, TP15)", kind: "satellite uplink", where: "air", flow: true,
    path: [[51.4041, 25.212], [51.33, 25.15], [51.25, 25.08]] },
  { id: "up-sng1", name: "SNG-1 at DECC → Hilal 2 (Ku-band)", kind: "satellite uplink", where: "air", flow: true,
    path: [[51.5292, 25.3235], [51.49, 25.295], [51.45, 25.265]] },
  { id: "up-ob1", name: "OB-1 satellite path → Hilal 2 (ENC-OB1-B)", kind: "satellite uplink", where: "air", flow: true,
    path: [[51.48745, 25.4188], [51.44, 25.38], [51.39, 25.34]] },
  // Radio: the studio-transmitter links to the FM sites.
  { id: "stl-usl", name: "Media City → Umm Salal transmitters (STL)", kind: "microwave link", where: "air", flow: true,
    path: [[51.5243, 25.2875], [51.455, 25.356], [51.3891, 25.4235]] },
  { id: "stl-alk", name: "Umm Salal → Al Khor standby transmitter (STL)", kind: "microwave link", where: "air", flow: true,
    path: [[51.3891, 25.4235], [51.43, 25.56], [51.468, 25.702]] },
  { id: "stl-wak", name: "Media City → Al Wakrah standby transmitter (STL)", kind: "microwave link", where: "air", flow: true,
    path: [[51.5243, 25.2862], [51.545, 25.215], [51.565, 25.145]] },
  // Roads: crews, spares, rentals and news vans.
  { id: "rd-mc-lusail", name: "Media City → Lusail Stadium (Corniche, Lusail Expressway)", kind: "road", where: "land", via: ["-WB-MS-01", "-LUS-WB-02", "LUS-STD-01"] },
  { id: "rd-base-lusail", name: "OB base → Lusail Stadium (via Umm Salal)", kind: "road", where: "land", via: ["-LUS-RY-01", "LUS-STD-01"] },
  { id: "rd-ia-lusail", name: "Industrial Area → Lusail Stadium", kind: "road", where: "land", via: ["IA-RY-01", "-LUS-RY-01", "LUS-STD-01"] },
  { id: "rd-mc-khalifa", name: "Media City → Khalifa International Stadium (C-Ring)", kind: "road", where: "land", via: ["MS-RY-01", "RY-KIS-01"] },
  { id: "rd-base-khalifa", name: "OB base → Khalifa International Stadium", kind: "road", where: "land", via: ["RY-KIS-01"] },
  { id: "rd-base-decc", name: "OB base → DECC (Al Waab, West Bay)", kind: "road", where: "land", via: ["RY-WB-01", "WB-DECC-01"] },
  { id: "rd-mc-decc", name: "Media City → DECC (Corniche)", kind: "road", where: "land", via: ["MS-DECC-01"] },
  { id: "rd-mc-hia", name: "Media City → Hamad International Airport (D-Ring)", kind: "road", where: "land", via: ["MS-HIA-01"] },
  { id: "rd-mc-port", name: "Media City → Hamad Port", kind: "road", where: "land", via: ["MS-HIA-01", "HIA-WK-01", "WK-HP-01"] },
  { id: "rd-mc-rayyan", name: "Media City → Al Rayyan (DR site and OB base)", kind: "road", where: "land", via: ["MS-RY-01"] },
  { id: "rd-base-thumama", name: "OB base → Al Thumama Stadium (Al Waab, Abu Hamour)", kind: "road", where: "land",
    path: [[51.4265, 25.286], [51.44, 25.275], [51.46, 25.265], [51.48, 25.255], [51.4955, 25.242], [51.515, 25.237], [51.5322, 25.2354]] },
  { id: "rd-downtown", name: "Media City yard → Msheireb courtyard → Souq Waqif", kind: "road", where: "land",
    path: [[51.5255, 25.2861], [51.5268, 25.2857], [51.528, 25.2856], [51.5295, 25.286], [51.531, 25.2866], [51.533, 25.2873]] },
  { id: "rd-alkhor-usl", name: "Al Khor store → Umm Salal transmitters", kind: "road", where: "land",
    path: [[51.4692, 25.7012], [51.47, 25.67], [51.465, 25.62], [51.455, 25.57], [51.445, 25.52], [51.44, 25.48], [51.425, 25.45], [51.405, 25.432], [51.3896, 25.4232]] },
];

const movers = [
  // The Cup final at Lusail: OB-1's crew, the spare encoder, the rentals, the lenses and the fuel.
  { id: "mv-crew-ob1", label: "Crew minibus · OB-1 (14)", kind: "bus", route: "rd-mc-lusail", minutes: 26, offset: 0.15 },
  { id: "mv-enc-uhd", label: "Spare UHD encoder → OB-1", kind: "service-van", route: "rd-mc-lusail", minutes: 24, offset: 0.55, record: "SP-ENC-UHD", tab: "inventory" },
  { id: "mv-eng2", label: "ENG-2 · Lusail fan zone", kind: "ob-van", route: "rd-mc-lusail", minutes: 28, offset: 0.85 },
  { id: "mv-lens", label: "Box lenses 86× → OB-1", kind: "truck", route: "rd-base-lusail", minutes: 30, offset: 0.4, record: "SP-LENS-86X", tab: "inventory" },
  { id: "mv-rental", label: "Mirage · 2 UHD encoders", kind: "delivery-van", route: "rd-ia-lusail", minutes: 36, offset: 0.25 },
  { id: "mv-fuel-ob1", label: "Fuel bowser · OB-1 genset", kind: "tanker-truck", route: "rd-ia-lusail", minutes: 40, offset: 0.7, back: true },
  // Friday's double-header at Khalifa and Saturday's rig at Al Thumama.
  { id: "mv-crew-ob2", label: "Crew bus · OB-2 Khalifa", kind: "bus", route: "rd-mc-khalifa", minutes: 22, offset: 0.35 },
  { id: "mv-ccu", label: "OB-2 tender · spare CCU", kind: "truck", route: "rd-base-khalifa", minutes: 9, offset: 0.2, back: true, record: "SP-CAM-CCU", tab: "inventory" },
  { id: "mv-rig-thumama", label: "Rig crew · Al Thumama (Sat)", kind: "truck", route: "rd-base-thumama", minutes: 24, offset: 0.5, back: true },
  // MWC Doha at DECC.
  { id: "mv-buc", label: "Ku-band BUC → SNG-1", kind: "service-van", route: "rd-base-decc", minutes: 20, offset: 0.3, record: "SP-BUC-KU", tab: "inventory" },
  { id: "mv-mwc-shuttle", label: "MWC Doha crew shuttle", kind: "bus", route: "rd-mc-decc", minutes: 10, offset: 0, back: true },
  { id: "mv-fly1", label: "FLY-1 fly-away · DECC", kind: "ob-van", route: "rd-mc-decc", minutes: 12, offset: 0.5, back: true },
  // News gathering and the radio OB.
  { id: "mv-5g2", label: "5G-2 · live from HIA 18:05", kind: "ob-van", route: "rd-mc-hia", minutes: 16, offset: 0.45 },
  { id: "mv-eng4", label: "ENG-4 · Hamad Port feature", kind: "ob-van", route: "rd-mc-port", minutes: 34, offset: 0.7, back: true },
  { id: "mv-rb1", label: "RB-1 · radio OB van", kind: "ob-van", route: "rd-downtown", minutes: 5, offset: 0.2, back: true },
  { id: "mv-5g3", label: "5G-3 · Souq Waqif vox pops", kind: "ob-van", route: "rd-downtown", minutes: 6, offset: 0.75, back: true },
  // Engineers on the road.
  { id: "mv-oncall", label: "On-call broadcast engineer", kind: "service-van", route: "rd-mc-rayyan", minutes: 18, offset: 0.6, back: true },
  { id: "mv-dr", label: "DR site engineer", kind: "service-van", route: "rd-mc-rayyan", minutes: 18, offset: 0.1, back: true },
  { id: "mv-tx", label: "TX engineer · FM feeders", kind: "service-van", route: "rd-alkhor-usl", minutes: 40, offset: 0.3, back: true },
];

const zones = [
  { id: "z-mediacity", name: "Media City campus, Msheireb", kind: "campus", color: "#ff5ccd",
    ring: [[51.5229, 25.2857], [51.5261, 25.2857], [51.5261, 25.2875], [51.5229, 25.2875], [51.5229, 25.2857]] },
  { id: "z-lusail", name: "Lusail Stadium and the broadcast compound", kind: "venue", color: "#5cff7a",
    ring: [[51.4926, 25.42], [51.4916, 25.4221], [51.4892, 25.423], [51.4868, 25.4221], [51.4858, 25.42], [51.4868, 25.4179], [51.4892, 25.417], [51.4916, 25.4179], [51.4926, 25.42]] },
  { id: "z-khalifa", name: "Khalifa International Stadium and the broadcast compound", kind: "venue", color: "#5cff7a",
    ring: [[51.4498, 25.263], [51.449, 25.2646], [51.4472, 25.2652], [51.4454, 25.2646], [51.4446, 25.263], [51.4454, 25.2614], [51.4472, 25.2608], [51.449, 25.2614], [51.4498, 25.263]] },
  { id: "z-decc", name: "DECC · MWC Doha", kind: "venue", color: "#5cff7a",
    ring: [[51.5286, 25.3212], [51.5324, 25.3212], [51.5324, 25.3241], [51.5286, 25.3241], [51.5286, 25.3212]] },
  { id: "z-katara", name: "Katara Cultural Village", kind: "venue", color: "#5cff7a",
    ring: [[51.5222, 25.3575], [51.5268, 25.3575], [51.5272, 25.3608], [51.5226, 25.3612], [51.5222, 25.3575]] },
  { id: "z-teleport", name: "Sadaf Teleport", kind: "compound", color: "#4fa8ff",
    ring: [[51.4028, 25.2108], [51.4056, 25.2108], [51.4056, 25.2132], [51.4028, 25.2132], [51.4028, 25.2108]] },
  { id: "z-ummsalal", name: "Umm Salal transmitter site", kind: "compound", color: "#fff36b",
    ring: [[51.3878, 25.4226], [51.3904, 25.4226], [51.3904, 25.4245], [51.3878, 25.4245], [51.3878, 25.4226]] },
];

export default { views, kinds, sites, routes, movers, zones };
