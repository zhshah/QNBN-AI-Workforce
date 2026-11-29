// The healthcare edition's 3D digital twin: Al Thuraya Medical Centre's campus as a dollhouse cutaway, with every
// department on its floor and the six ultraclean theatres as the star. Each asset is the edition's own record (devices tab
// of server/editions/more/healthcare.js and the model in server/editions/healthcare.js) so the live operation lights it up;
// the readings tied to an alarm (alarmValue, or alarmValues by the alarm's key) match the alarm's own words. Pure data: the
// scene is src/components/twins/healthcare/Scene.jsx.

// The six theatres share their sensors: ultraclean air from the theatre's own air handling unit (AHU-OT-n).
const theatre = (n, { temp, rh, dp, hepa }) => ({
  id: `OT-${n}`,
  name: `Theatre ${n} · ultraclean air (AHU-OT-${n})`,
  short: `Theatre ${n}`,
  kind: "operating theatre",
  zone: "Operating theatres",
  tab: "devices",
  record: `AHU-OT-${n}`,
  keys: null,
  sensors: [
    { key: "temp", label: "Temperature", unit: "°C", base: temp, noise: 0.3, period: 1500, decimals: 1, min: 14, max: 30, warn: 23, alarm: 25 },
    { key: "rh", label: "Relative humidity", unit: "%", base: rh, noise: 2.5, period: 1800, decimals: 0, min: 20, max: 90, warn: 57, alarm: 60, alarmValue: 63 },
    { key: "dp", label: "Pressure to corridor", unit: "Pa", base: dp, noise: 1.2, period: 900, decimals: 0, min: -10, max: 40, warn: 15, alarm: 10, alarmValue: 4 },
    { key: "ach", label: "Air changes", unit: "/h", base: 25, noise: 0.8, period: 1200, decimals: 0, min: 0, max: 40, warn: 20, alarm: 17, alarmValue: 14 },
    { key: "hepa", label: "HEPA filter ΔP", unit: "Pa", base: hepa, noise: 4, period: 3600, decimals: 0, min: 100, max: 600, warn: 380, alarm: 450 },
  ],
});

const ventilator = (id, name, zone, keys) => ({
  id,
  name,
  short: id,
  kind: "ventilator",
  zone,
  tab: "devices",
  record: id,
  keys,
  sensors: [
    { key: "o2cell", label: "O2 cell calibration error", unit: "%", base: 0.3, noise: 0.3, period: 1200, decimals: 1, min: -10, max: 10, warn: -2.5, alarm: -3.5, alarmValue: -4 },
    { key: "fio2", label: "FiO2 delivered", unit: "%", base: 40, noise: 1, period: 900, decimals: 0, min: 21, max: 100 },
    { key: "peep", label: "PEEP", unit: "cmH2O", base: 8, noise: 0.3, period: 600, decimals: 0, min: 0, max: 30 },
    { key: "rr", label: "Respiratory rate", unit: "/min", base: 16, noise: 1, period: 480, decimals: 0, min: 0, max: 60 },
  ],
});

const pacsScanner = (id, name, short, zone) => ({
  id,
  name,
  short,
  kind: id.startsWith("XR") ? "X-ray room" : "CT scanner",
  zone,
  tab: "devices",
  record: id,
  keys: ["pacs-studies-stuck"],
  sensors: [
    { key: "queue", label: "DICOM send queue", unit: "studies", base: 0.6, noise: 0.6, period: 600, decimals: 0, min: 0, max: 120, warn: 8, alarm: 15, alarmValue: 46 },
    { key: "sent", label: "Last study reached PACS", unit: "min ago", base: 1.2, noise: 0.8, period: 420, decimals: 0, min: 0, max: 120, warn: 10, alarm: 15, alarmValue: 20 },
    { key: "tube", label: "X-ray tube heat", unit: "%", base: 31, noise: 9, period: 420, decimals: 0, min: 0, max: 100, warn: 80, alarm: 90 },
    { key: "exams", label: "Exams this hour", unit: "", base: 7, noise: 2, period: 1800, decimals: 0, min: 0, max: 20 },
  ],
});

const magnet = (id, name, short, { he, keys }) => ({
  id,
  name,
  short,
  kind: "MRI scanner",
  zone: "Imaging",
  tab: "devices",
  record: id,
  keys,
  sensors: [
    { key: "he", label: "Helium level", unit: "%", base: he, noise: 0.15, period: 7200, decimals: 1, min: 0, max: 100, warn: 72, alarm: 60, alarmValue: 71 },
    { key: "boil", label: "Helium boil-off", unit: "%/h", base: 0, noise: 0.01, period: 600, decimals: 2, min: 0, max: 5, warn: 0.2, alarm: 0.4, alarmValue: 0.6 },
    { key: "chead", label: "Cold head, 2nd stage", unit: "K", base: 4.1, noise: 0.03, period: 900, decimals: 1, min: 3, max: 60, warn: 4.6, alarm: 5, alarmValue: 11.8 },
    { key: "psi", label: "Magnet pressure", unit: "psi", base: 1.1, noise: 0.03, period: 1200, decimals: 2, min: 0, max: 5, warn: 1.8, alarm: 2.2, alarmValue: 2.4 },
    { key: "water", label: "Cold head cooling water", unit: "°C", base: 14.5, noise: 0.3, period: 900, decimals: 1, min: 5, max: 40, warn: 18, alarm: 21, alarmValue: 27 },
  ],
});

const chilledRoom = (id, name, short, kind, zone, extra) => ({
  id,
  name,
  short,
  kind,
  zone,
  tab: "devices",
  record: id,
  keys: ["chilled-water-high"],
  sensors: [
    { key: "chw", label: "Chilled water supply", unit: "°C", base: 6.5, noise: 0.15, period: 900, decimals: 1, min: 3, max: 20, warn: 7.5, alarm: 8.5, alarmValue: 9 },
    { key: "room", label: "Equipment room", unit: "°C", base: 21.5, noise: 0.3, period: 1200, decimals: 1, min: 15, max: 35, warn: 24, alarm: 26, alarmValue: 24.6 },
    ...extra,
  ],
});

const steriliser = (id, cycles) => ({
  id,
  name: `Steam steriliser ${id}`,
  short: id,
  kind: "steriliser",
  zone: "Sterile services",
  tab: "devices",
  record: id,
  keys: null,
  sensors: [
    { key: "leak", label: "Vacuum leak rate", unit: "mbar/min", base: 0.4, noise: 0.08, period: 1800, decimals: 1, min: 0, max: 10, warn: 1, alarm: 1.3, alarmValue: 2.6 },
    { key: "temp", label: "Chamber temperature", unit: "°C", base: 134.2, noise: 0.3, period: 300, decimals: 1, min: 20, max: 140 },
    { key: "pres", label: "Chamber pressure", unit: "bar", base: 3.05, noise: 0.03, period: 300, decimals: 2, min: 0, max: 4 },
    { key: "cycles", label: "Cycles today", unit: "", base: cycles, noise: 1, period: 7200, decimals: 0, min: 0, max: 24 },
  ],
});

const coldChain = (id, name, short, zone, keys, sensors) => ({ id, name, short, kind: "cold chain", zone, tab: "devices", record: id, keys, sensors });

export default {
  id: "healthcare",
  title: "Al Thuraya Medical Centre · live hospital twin",
  subtitle: "220 beds · 6 ultraclean theatres · 2 MRI · 2 CT · 24/7 emergency · Doha",
  subjects: null,
  kpis: [
    { key: "occupancy", label: "Bed occupancy", unit: "%", base: 88, noise: 2.5, period: 5400, decimals: 0, min: 70, max: 99 },
    { key: "theatres", label: "Theatre utilisation", unit: "%", base: 91, noise: 3, period: 3600, decimals: 0, min: 70, max: 100 },
    { key: "edWait", label: "ED door to doctor", unit: "min", base: 18, noise: 4, period: 2400, decimals: 0, min: 6, max: 45 },
    { key: "coldChain", label: "Fridge-hours in range", unit: "%", base: 99.3, noise: 0.2, period: 7200, decimals: 1, min: 97, max: 100 },
    { key: "devices", label: "Connected devices live", unit: "", base: 6850, noise: 18, period: 900, decimals: 0, min: 6700, max: 6950 },
  ],
  assets: [
    // The OT suite (level 1): six ultraclean theatres, their anaesthesia machines and the suite's medical gas panel.
    theatre(1, { temp: 20.4, rh: 47, dp: 23, hepa: 240 }),
    theatre(2, { temp: 19.9, rh: 45, dp: 24, hepa: 262 }),
    theatre(3, { temp: 20.8, rh: 49, dp: 22, hepa: 251 }),
    theatre(4, { temp: 20.2, rh: 46, dp: 21, hepa: 335 }),
    theatre(5, { temp: 21.0, rh: 48, dp: 25, hepa: 228 }),
    theatre(6, { temp: 20.6, rh: 50, dp: 23, hepa: 244 }),
    ...["AN-T1", "AN-T6"].map((id) => ({
      id,
      name: `Anaesthesia machine ${id}`,
      short: id,
      kind: "anaesthesia machine",
      zone: "Operating theatres",
      tab: "devices",
      record: id,
      keys: null,
      sensors: [
        { key: "leak", label: "Leak at 30 cmH2O", unit: "mL/min", base: 62, noise: 6, period: 2400, decimals: 0, min: 0, max: 800, warn: 120, alarm: 150, alarmValue: 410 },
        { key: "o2", label: "O2 pipeline", unit: "bar", base: 4.1, noise: 0.04, period: 900, decimals: 1, min: 0, max: 6, warn: 3.7, alarm: 3.5 },
        { key: "fgf", label: "Fresh gas flow", unit: "L/min", base: 1.2, noise: 0.15, period: 600, decimals: 1, min: 0, max: 15 },
        { key: "sevo", label: "Sevoflurane", unit: "%", base: 2.1, noise: 0.15, period: 700, decimals: 1, min: 0, max: 8 },
      ],
    })),
    {
      id: "MGP-OT",
      name: "Theatre medical gas panel MGP-OT",
      short: "OT gas panel",
      kind: "medical gas alarm panel",
      zone: "Operating theatres",
      tab: "devices",
      record: "MGP-OT",
      keys: null,
      sensors: [
        { key: "o2", label: "Oxygen", unit: "bar", base: 4.1, noise: 0.04, period: 900, decimals: 1, min: 0, max: 6, warn: 3.8, alarm: 3.6 },
        { key: "air", label: "Medical air", unit: "bar", base: 4.0, noise: 0.04, period: 1100, decimals: 1, min: 0, max: 6, warn: 3.7, alarm: 3.5 },
        { key: "sair", label: "Surgical air", unit: "bar", base: 7.0, noise: 0.06, period: 1300, decimals: 1, min: 0, max: 10, warn: 6.5, alarm: 6.2 },
        { key: "vac", label: "Vacuum", unit: "kPa", base: -62, noise: 1, period: 800, decimals: 0, min: -90, max: 0, warn: -52, alarm: -47 },
      ],
    },

    // Imaging and the emergency department (ground floor).
    magnet("MRI-1", "MRI-1 (3 T) magnet", "MRI-1 · 3 T", { he: 79, keys: null }),
    magnet("MRI-2", "MRI-2 (1.5 T) magnet", "MRI-2 · 1.5 T", { he: 83, keys: ["mri-cold-head-stopped"] }),
    chilledRoom("CT-1", "CT-1 (128-slice) scanner", "CT-1 · 128-slice", "CT scanner", "Imaging", [
      { key: "tube", label: "X-ray tube heat", unit: "%", base: 34, noise: 9, period: 420, decimals: 0, min: 0, max: 100, warn: 80, alarm: 90 },
      { key: "exams", label: "Exams this hour", unit: "", base: 6, noise: 2, period: 1800, decimals: 0, min: 0, max: 20 },
    ]),
    pacsScanner("CT-2", "CT-2 (64-slice) emergency scanner", "CT-2 · ED", "Emergency department"),
    pacsScanner("XR-1", "X-ray room XR-1 (digital)", "XR-1 X-ray", "Imaging"),
    ventilator("V-ED-02", "Ventilator V-ED-02 (resus)", "Emergency department", ["ventilator-o2-cell"]),

    // Critical care and cardiac (level 1 and 2).
    ventilator("V-ICU-01", "Ventilator V-ICU-01", "Intensive care", null),
    ventilator("V-ICU-06", "Ventilator V-ICU-06", "Intensive care", ["ventilator-o2-cell"]),
    {
      id: "IP-ICU-14",
      name: "Infusion pump IP-ICU-14",
      short: "IP-ICU-14 pump",
      kind: "infusion pump",
      zone: "Intensive care",
      tab: "devices",
      record: "IP-ICU-14",
      keys: null,
      sensors: [
        { key: "batt", label: "Battery run time", unit: "min", base: 236, noise: 2, period: 3600, decimals: 0, min: 0, max: 300, warn: 150, alarm: 120, alarmValue: 38 },
        { key: "rate", label: "Infusion rate", unit: "mL/h", base: 42, noise: 0.5, period: 900, decimals: 0, min: 0, max: 999 },
        { key: "vtbi", label: "Volume to infuse", unit: "mL", base: 180, noise: 20, period: 1800, decimals: 0, min: 0, max: 1000 },
        { key: "line", label: "Line pressure", unit: "mmHg", base: 85, noise: 8, period: 300, decimals: 0, min: 0, max: 900, warn: 300, alarm: 500 },
      ],
    },
    chilledRoom("CATH-1", "Cath lab CATH-1", "Cath lab", "cath lab", "Cardiac & dialysis", [
      { key: "fluoro", label: "Fluoroscopy time today", unit: "min", base: 46, noise: 6, period: 3600, decimals: 0, min: 0, max: 300 },
      { key: "cases", label: "Cases today", unit: "", base: 5, noise: 1, period: 7200, decimals: 0, min: 0, max: 14 },
    ]),
    {
      id: "HD-07",
      name: "Haemodialysis machine HD-07",
      short: "HD-07 dialysis",
      kind: "dialysis machine",
      zone: "Cardiac & dialysis",
      tab: "devices",
      record: "HD-07",
      keys: null,
      sensors: [
        { key: "cond", label: "Dialysate conductivity", unit: "mS/cm", base: 14, noise: 0.06, period: 900, decimals: 1, min: 10, max: 18, warn: 14.4, alarm: 14.5, alarmValue: 14.9 },
        { key: "dtemp", label: "Dialysate temperature", unit: "°C", base: 36.8, noise: 0.1, period: 900, decimals: 1, min: 30, max: 40, warn: 37.5, alarm: 38 },
        { key: "qb", label: "Blood flow", unit: "mL/min", base: 300, noise: 5, period: 600, decimals: 0, min: 0, max: 500 },
        { key: "tmp", label: "Transmembrane pressure", unit: "mmHg", base: 120, noise: 8, period: 600, decimals: 0, min: 0, max: 500, warn: 250, alarm: 300 },
      ],
    },

    // Sterile services (level 1).
    steriliser("ST-03", 8),
    steriliser("ST-07", 6),

    // Laboratory, blood bank, pharmacy and the wards' cold chain.
    coldChain("BB-01", "Blood bank fridge BB-01 (2-6 °C)", "BB-01 blood fridge", "Laboratory & blood bank", ["blood-fridge-warm"], [
      { key: "temp", label: "Temperature", unit: "°C", base: 4, noise: 0.25, period: 900, decimals: 1, min: -5, max: 20, warn: 5.5, alarm: 6, alarmValue: 6.4 },
      { key: "duty", label: "Compressor duty", unit: "%", base: 64, noise: 4, period: 1200, decimals: 0, min: 0, max: 100, warn: 88, alarm: 95, alarmValue: 98 },
      { key: "units", label: "Red cell units", unit: "units", base: 64, noise: 2, period: 3600, decimals: 0, min: 0, max: 120 },
    ]),
    coldChain("BB-02", "Blood bank fridge BB-02 (2-6 °C)", "BB-02 blood fridge", "Laboratory & blood bank", ["blood-fridge-warm", "compressor-duty-high"], [
      // Each of its alarms at its own words: too warm at 6.4 °C on 98% duty, or still in range at 5.9 °C on 94% duty.
      { key: "temp", label: "Temperature", unit: "°C", base: 4.2, noise: 0.25, period: 900, decimals: 1, min: -5, max: 20, warn: 5.5, alarm: 6, alarmValues: { "blood-fridge-warm": 6.4, "compressor-duty-high": 5.9 } },
      { key: "duty", label: "Compressor duty", unit: "%", base: 81, noise: 3, period: 1200, decimals: 0, min: 0, max: 100, warn: 88, alarm: 95, alarmValues: { "blood-fridge-warm": 98, "compressor-duty-high": 94 } },
      { key: "units", label: "Red cell units", unit: "units", base: 58, noise: 2, period: 3600, decimals: 0, min: 0, max: 120 },
    ]),
    coldChain("CR-01", "Pharmacy cold room CR-01 (walk-in)", "CR-01 cold room", "Pharmacy & vaccines", ["compressor-duty-high"], [
      { key: "temp", label: "Temperature", unit: "°C", base: 4.6, noise: 0.25, period: 900, decimals: 1, min: -5, max: 20, warn: 7, alarm: 8, alarmValue: 5.9 },
      { key: "duty", label: "Compressor duty", unit: "%", base: 58, noise: 4, period: 1200, decimals: 0, min: 0, max: 100, warn: 85, alarm: 92, alarmValue: 94 },
      { key: "room", label: "Plant room", unit: "°C", base: 24, noise: 0.6, period: 1800, decimals: 0, min: 10, max: 45, warn: 28, alarm: 30, alarmValue: 31 },
    ]),
    coldChain("PH-03", "Medicine fridge PH-03", "PH-03 fridge", "Pharmacy & vaccines", ["probe-battery-low"], [
      { key: "temp", label: "Temperature", unit: "°C", base: 4.8, noise: 0.3, period: 900, decimals: 1, min: -5, max: 20, warn: 7.5, alarm: 8 },
      { key: "duty", label: "Compressor duty", unit: "%", base: 66, noise: 5, period: 1200, decimals: 0, min: 0, max: 100, warn: 85, alarm: 92 },
      { key: "probe", label: "Probe battery", unit: "%", base: 76, noise: 0.3, period: 7200, decimals: 0, min: 0, max: 100, warn: 20, alarm: 10, alarmValue: 8 },
    ]),
    coldChain("VF-06", "Vaccine fridge VF-06 (Paediatrics)", "VF-06 vaccines", "Pharmacy & vaccines", ["vaccine-fridge-warm"], [
      { key: "temp", label: "Temperature", unit: "°C", base: 4.9, noise: 0.35, period: 900, decimals: 1, min: -5, max: 20, warn: 7.5, alarm: 8, alarmValue: 9.1 },
      { key: "comp", label: "Compressor current", unit: "A", base: 1.3, noise: 0.08, period: 600, decimals: 1, min: 0, max: 5, warn: 0.6, alarm: 0.3, alarmValue: 0 },
      { key: "doses", label: "Doses stored", unit: "doses", base: 820, noise: 6, period: 3600, decimals: 0, min: 0, max: 2000 },
    ]),
    coldChain("WF-4B", "Ward medicine fridge WF-4B", "WF-4B ward fridge", "Wards", null, [
      { key: "temp", label: "Temperature", unit: "°C", base: 4.5, noise: 0.3, period: 900, decimals: 1, min: -5, max: 20, warn: 7, alarm: 8, alarmValue: 7.2 },
      { key: "door", label: "Door open", unit: "min", base: 0, noise: 0, period: 600, decimals: 0, min: 0, max: 60, warn: 2, alarm: 4, alarmValue: 6 },
      { key: "duty", label: "Compressor duty", unit: "%", base: 52, noise: 4, period: 1200, decimals: 0, min: 0, max: 100, warn: 85, alarm: 95 },
    ]),

    // Outside: the medical gas compound.
    {
      id: "GAS-O2-VIE",
      name: "Medical oxygen VIE tank",
      short: "Oxygen VIE tank",
      kind: "medical gas",
      zone: "Medical gases",
      tab: "devices",
      record: "GAS-O2-VIE",
      keys: null,
      sensors: [
        { key: "level", label: "Tank level", unit: "%", base: 58, noise: 0.3, period: 7200, decimals: 0, min: 0, max: 100, warn: 30, alarm: 20 },
        { key: "line", label: "Line pressure (ICU, Ward 6A)", unit: "bar", base: 4.1, noise: 0.04, period: 900, decimals: 1, min: 0, max: 6, warn: 3.8, alarm: 3.6, alarmValue: 3.4 },
        { key: "tank", label: "Tank pressure", unit: "bar", base: 10.6, noise: 0.15, period: 1200, decimals: 1, min: 0, max: 18, warn: 15, alarm: 16.5 },
        { key: "flow", label: "Oxygen flow", unit: "Nm³/h", base: 64, noise: 5, period: 1500, decimals: 0, min: 0, max: 200 },
      ],
    },
    {
      id: "GAS-AIR-2",
      name: "Medical air compressor MA-2",
      short: "Medical air MA-2",
      kind: "medical gas",
      zone: "Medical gases",
      tab: "devices",
      record: "GAS-AIR-2",
      keys: null,
      sensors: [
        { key: "dew", label: "Dryer dew point", unit: "°C", base: -52, noise: 0.8, period: 1800, decimals: 0, min: -80, max: 10, warn: -48, alarm: -46, alarmValue: -41 },
        { key: "line", label: "Line pressure", unit: "bar", base: 4.1, noise: 0.04, period: 900, decimals: 1, min: 0, max: 6, warn: 3.8, alarm: 3.6 },
        { key: "recv", label: "Receiver pressure", unit: "bar", base: 9.4, noise: 0.25, period: 600, decimals: 1, min: 0, max: 12 },
        { key: "load", label: "Compressor load", unit: "%", base: 46, noise: 6, period: 900, decimals: 0, min: 0, max: 100, warn: 90, alarm: 97 },
      ],
    },
  ],
};
