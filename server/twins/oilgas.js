// The Oil & Gas edition's 3D digital twin: North Field Alpha, Al Thuraya Petroleum & LNG's offshore platform complex in
// the North Field (the scene is src/components/twins/oilgas/Scene.jsx). Its live figures, and every asset on screen with
// its sensors; the assets that are the edition's own records (server/editions/oilgas.js and more/oilgas.js) light up
// when the live operation raises an alarm on them. Figures are demonstration data.

const s = (key, label, unit, base, noise, period, decimals, min, max, warn, alarm, alarmValue) => ({ key, label, unit, base, noise, period, decimals, min, max, warn, alarm, ...(alarmValue == null ? {} : { alarmValue }) });
// A reading that only some of its record's alarms move, each to the value its own words give (alarm key → value).
const by = (sensor, alarmValues) => ({ ...sensor, alarmValues });
// The far wellhead platforms' alarms: gas confirmed with an ESD-2 shut-in (26% LEL), a drifting detector (4% LEL at
// zero), H2S at the test separator (7 ppm) and flowline corrosion (0.42 mm/yr).
const WELL_GAS = { "wellhead-gas-esd2": 26, "gas-detector-drift": 4 };
const WELL_H2S = { "h2s-test-separator": 7 };
const WELL_LOSS = { "flowline-corrosion": 0.42 };

export default {
  id: "oilgas",
  title: "North Field Alpha · offshore platform",
  subtitle: "Al Thuraya Petroleum & LNG · North Field, 80 km off Ras Laffan",
  subjects: null,
  kpis: [
    { key: "export", label: "Gas export", unit: "MMscfd", base: 1180, noise: 14, period: 1200, decimals: 0, min: 0, max: 1500 },
    { key: "condensate", label: "Condensate", unit: "kbbl/d", base: 46.5, noise: 0.8, period: 900, decimals: 1, min: 0, max: 70 },
    { key: "flare", label: "Flare rate", unit: "t/h", base: 1.6, noise: 0.25, period: 300, decimals: 1, min: 0, max: 60 },
    { key: "pob", label: "People on board", unit: "POB", base: 112, noise: 1, period: 3600, decimals: 0, min: 0, max: 160 },
    { key: "wind", label: "Wind", unit: "kn", base: 14, noise: 3, period: 600, decimals: 0, min: 0, max: 60 },
    { key: "power", label: "Power demand", unit: "MW", base: 31, noise: 1.2, period: 700, decimals: 1, min: 0, max: 50 },
  ],
  assets: [
    {
      id: "NFA-V-101", name: "Test separator NFA-V-101", short: "Test separator", kind: "separator", zone: "Process deck", tab: "assets", record: "NFA-V-101", keys: null,
      sensors: [
        s("level", "Liquid level", "%", 48, 3, 600, 0, 0, 100, 70, 80, 86),
        s("pressure", "Operating pressure", "barg", 68, 1.2, 900, 1, 0, 100, 78, 84),
        s("rate", "Well test rate", "MMscfd", 42, 2, 1200, 0, 0, 120, 20, 10),
        s("h2s", "H2S at the skid", "ppm", 0.3, 0.2, 400, 1, 0, 50, 3, 5),
      ],
    },
    {
      id: "NFA-K-110", name: "Export gas compressor NFA-K-110", short: "Compressor K-110", kind: "compressor", zone: "Compression", tab: "assets", record: "NFA-K-110", keys: null,
      sensors: [
        s("speed", "Speed", "rpm", 9850, 40, 500, 0, 0, 12000, 8000, 6000, 0),
        s("gas", "Enclosure gas detection", "% LEL", 0.4, 0.3, 300, 0, 0, 100, 10, 20, 21),
        s("discharge", "Discharge pressure", "bar", 142, 1.5, 700, 0, 0, 180, 152, 158),
        s("vibration", "Vibration", "mm/s", 2.8, 0.25, 400, 1, 0, 20, 7.1, 10),
      ],
    },
    {
      id: "NFA-K-120", name: "Export gas compressor K-120", short: "Compressor K-120", kind: "compressor", zone: "Compression", tab: null, record: null, keys: null,
      sensors: [
        s("speed", "Speed", "rpm", 9800, 40, 520, 0, 0, 12000, 8000, 6000),
        s("discharge", "Discharge pressure", "bar", 141, 1.5, 720, 0, 0, 180, 152, 158),
        s("vibration", "Vibration", "mm/s", 3.1, 0.25, 430, 1, 0, 20, 7.1, 10),
      ],
    },
    {
      id: "NFA-GTG-1", name: "Gas turbine generator NFA-GTG-1", short: "Generator GTG-1", kind: "generator", zone: "Utilities", tab: "assets", record: "NFA-GTG-1", keys: null,
      sensors: [
        s("load", "Load", "MW", 15.5, 0.6, 600, 1, 0, 22, 20, 21.5),
        s("exhaust", "Exhaust temperature", "°C", 485, 4, 500, 0, 0, 650, 545, 565),
        s("vibration", "Vibration", "mm/s", 3.1, 0.3, 450, 1, 0, 20, 7.1, 10),
      ],
    },
    {
      id: "NFA-FL-1", name: "Flare system NFA-FL-1", short: "Flare", kind: "flare", zone: "Flare boom", tab: "assets", record: "NFA-FL-1", keys: null,
      sensors: [
        s("rate", "Flare rate", "t/h", 1.6, 0.25, 300, 1, 0, 60, 8, 20, 34),
        s("pilot", "Pilot flame temperature", "°C", 640, 12, 400, 0, 0, 900, 450, 300),
        s("ko", "Knock-out drum level", "%", 22, 2, 600, 0, 0, 100, 60, 75),
      ],
    },
    {
      id: "NFA-CR-1", name: "Pedestal crane NFA-CR-1 (south)", short: "Crane CR-1", kind: "crane", zone: "Cranes & laydown", tab: "assets", record: "NFA-CR-1", keys: null,
      sensors: [
        s("load", "Hook load", "t", 8.5, 2, 240, 1, 0, 40, 26, 30, 31.6),
        s("wind", "Wind at the boom tip", "kn", 16, 3, 600, 0, 0, 60, 35, 40),
        s("motor", "Slew motor temperature", "°C", 64, 2, 500, 0, 0, 140, 95, 110),
      ],
    },
    {
      id: "NFA-CR-2", name: "Pedestal crane NFA-CR-2 (north)", short: "Crane CR-2", kind: "crane", zone: "Cranes & laydown", tab: "assets", record: "NFA-CR-2", keys: null,
      sensors: [
        s("load", "Hook load", "t", 0.4, 0.1, 300, 1, 0, 40, 26, 30, 31.6),
        s("wind", "Wind at the boom tip", "kn", 16, 3, 620, 0, 0, 60, 35, 40),
        s("motor", "Slew motor temperature", "°C", 41, 1.5, 520, 0, 0, 140, 95, 110),
      ],
    },
    {
      id: "NFA-HD", name: "Helideck NFA-HD", short: "Helideck", kind: "helideck", zone: "Quarters & helideck", tab: "assets", record: "NFA-HD", keys: null,
      sensors: [
        s("wind", "Wind over the deck", "kn", 14, 3, 600, 0, 0, 70, 40, 50),
        s("visibility", "Visibility", "km", 9, 1, 1800, 1, 0, 20, 3, 1.5),
        s("foam", "Foam monitor pressure", "bar", 9.5, 0.2, 900, 1, 0, 16, 7, 6),
      ],
    },
    {
      id: "NFA-LQ", name: "Living quarters and lifeboats NFA-LQ", short: "Quarters", kind: "quarters", zone: "Quarters & helideck", tab: "assets", record: "NFA-LQ", keys: null,
      sensors: [
        s("pob", "People on board", "POB", 112, 1, 3600, 0, 0, 160, 150, 160),
        s("lifeboats", "Lifeboats ready", "of 4", 4, 0, 3600, 0, 0, 4, 3.5, 2.5),
        s("hvac", "Quarters overpressure", "Pa", 50, 4, 600, 0, 0, 120, 30, 20),
      ],
    },
    {
      id: "NFA-FW-1", name: "Fire water pump NFA-FW-1", short: "Fire pump FW-1", kind: "pump", zone: "Utilities", tab: "assets", record: "NFA-FW-1", keys: null,
      sensors: [
        s("start", "Diesel start time", "s", 7, 0.4, 900, 0, 0, 60, 12, 20, 45),
        s("battery", "Starter battery", "V", 26.8, 0.1, 900, 1, 0, 30, 24, 23, 22.6),
        s("ring", "Ring main pressure", "bar", 10.5, 0.15, 600, 1, 0, 16, 9, 8),
      ],
    },
    {
      id: "NFA-DR-1", name: "Platform drilling rig NFA-DR-1", short: "Derrick", kind: "drilling rig", zone: "Drilling", tab: "assets", record: "NFA-DR-1", keys: null,
      sensors: [
        s("hookload", "Hook load", "t", 142, 4, 300, 0, 0, 500, 380, 420),
        s("pits", "Mud pit volume", "m³", 186, 2, 900, 0, 0, 260, 200, 210),
        s("h2s", "H2S at the shakers", "ppm", 0.2, 0.15, 400, 1, 0, 50, 5, 10),
      ],
    },
    {
      id: "PL-07", name: "Subsea trunkline PL-07 to Ras Laffan", short: "PL-07 trunkline", kind: "pipeline", zone: "Subsea", tab: "assets", record: "PL-07", keys: null,
      sensors: [
        s("pressure", "Export pressure", "bar", 112, 1, 900, 0, 0, 160, 125, 132),
        s("loss", "Metal loss rate (CP-0716)", "mm/yr", 0.09, 0.01, 1800, 2, 0, 1, 0.15, 0.3, 0.42),
        s("inhibitor", "Corrosion inhibitor", "l/h", 25, 0.5, 900, 1, 0, 40, 22, 20, 18),
        s("flow", "Export flow", "MMscfd", 1180, 14, 1200, 0, 0, 1500, 800, 600),
      ],
    },
    {
      id: "NFA-07-WH", name: "Wellhead module NFA-07", short: "NFA-07 wellheads", kind: "wellhead", zone: "Wellhead platform", tab: "assets", record: "NFA-07-WH", keys: null,
      sensors: [
        s("thp", "Tubing head pressure", "bar", 148, 2.5, 900, 0, 0, 250, 175, 190),
        by(s("h2s", "H2S at the test skid", "ppm", 0.3, 0.2, 400, 1, 0, 50, 3, 5), WELL_H2S),
        by(s("gas", "Gas detector GD-0714", "% LEL", 0.5, 0.3, 300, 0, 0, 100, 10, 20), { "gas-detector-drift": 4 }),
        s("rate", "Production", "MMscfd", 310, 5, 1200, 0, 0, 450, 200, 150),
      ],
    },
    {
      id: "NFA-03-WH", name: "Wellhead platform NFA-03", short: "NFA-03", kind: "wellhead platform", zone: "North Field", tab: "assets", record: "NFA-03-WH", keys: null,
      sensors: [
        s("thp", "Tubing head pressure", "bar", 151, 2.5, 900, 0, 0, 250, 175, 190),
        by(s("gas", "Wellhead deck gas", "% LEL", 0.4, 0.3, 300, 0, 0, 100, 10, 20), WELL_GAS),
        by(s("h2s", "H2S at the test skid", "ppm", 0.2, 0.2, 400, 1, 0, 50, 3, 5), WELL_H2S),
        by(s("loss", "Flowline metal loss", "mm/yr", 0.08, 0.01, 1800, 2, 0, 1, 0.15, 0.3), WELL_LOSS),
      ],
    },
    {
      id: "NFB-11-WH", name: "Wellhead platform NFB-11", short: "NFB-11", kind: "wellhead platform", zone: "North Field", tab: "assets", record: "NFB-11-WH", keys: null,
      sensors: [
        s("thp", "Tubing head pressure", "bar", 144, 2.5, 900, 0, 0, 250, 175, 190),
        by(s("gas", "Wellhead deck gas", "% LEL", 0.5, 0.3, 320, 0, 0, 100, 10, 20), WELL_GAS),
        by(s("h2s", "H2S at the test skid", "ppm", 0.3, 0.2, 420, 1, 0, 50, 3, 5), WELL_H2S),
        by(s("loss", "Flowline metal loss", "mm/yr", 0.08, 0.01, 1800, 2, 0, 1, 0.15, 0.3), WELL_LOSS),
      ],
    },
    {
      id: "NFC-02-WH", name: "Wellhead platform NFC-02", short: "NFC-02", kind: "wellhead platform", zone: "North Field", tab: "assets", record: "NFC-02-WH", keys: null,
      sensors: [
        s("thp", "Tubing head pressure", "bar", 139, 2.5, 900, 0, 0, 250, 175, 190),
        by(s("gas", "Wellhead deck gas", "% LEL", 0.6, 0.3, 300, 0, 0, 100, 10, 20), WELL_GAS),
        by(s("h2s", "H2S at the test skid", "ppm", 0.8, 0.3, 400, 1, 0, 50, 3, 5), WELL_H2S),
        s("stream", "H2S in the WH-2 stream", "ppm", 36, 2, 900, 0, 0, 200, 60, 80),
      ],
    },
    {
      id: "PSV-DBF", name: "Platform supply vessel Dhow Bay Falcon", short: "PSV Dhow Bay Falcon", kind: "supply vessel", zone: "Marine", tab: null, record: null, keys: null,
      sensors: [
        s("dp", "DP position error", "m", 0.6, 0.2, 120, 1, 0, 10, 3, 5),
        s("thrust", "Thruster load", "%", 38, 4, 300, 0, 0, 100, 80, 92),
        s("standoff", "Distance to the platform", "m", 21, 0.8, 200, 0, 0, 60, 12, 8),
      ],
    },
    {
      id: "ROV-NFA", name: "Work-class ROV on the PL-07 riser", short: "ROV", kind: "rov", zone: "Subsea", tab: null, record: null, keys: null,
      sensors: [
        s("depth", "Depth", "m", 53, 0.6, 200, 0, 0, 70, 58, 62),
        s("cp", "Cathodic protection", "mV", -955, 6, 600, 0, -1200, -600, -850, -800),
        s("tether", "Tether tension", "kN", 6, 0.8, 180, 1, 0, 40, 18, 24),
      ],
    },
    {
      id: "GG-26-079", name: "LNG carrier Umm Salal Voyager (GG-26-079)", short: "Umm Salal Voyager", kind: "lng carrier", zone: "Marine", tab: "cargoes", record: "GG-26-079", keys: null,
      sensors: [
        s("speed", "Speed", "kn", 18.5, 0.3, 600, 1, 0, 22, 14, 12, 11.2),
        s("delay", "ETA delay", "h", 0, 0.2, 900, 0, 0, 72, 6, 12, 16),
        s("tank", "Cargo tank pressure", "mbarg", 120, 4, 900, 0, 0, 250, 190, 220),
      ],
    },
  ],
};
