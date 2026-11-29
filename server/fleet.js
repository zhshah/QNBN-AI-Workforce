import { EventEmitter } from "node:events";
import { hash01, wobble } from "./facility.js";
import { hotelToday } from "./crm.js";
import { dayOf, workflows } from "./workflows.js";
import { predict, stateOf } from "./predict.js";
import { industry } from "./industry.js";

/**
 * The rest of the hotel's plant for predictive maintenance: air handling units, pumps, cold rooms, UPS batteries, lifts,
 * laundry, boilers, kitchen equipment, fire pumps, EV chargers, solar inverters and the guest-room devices (fan coils,
 * door locks, minibars, room climate sensors). Simulated IoT, deterministic per hotel day so every demo tells the same
 * story: a few assets are wearing out right now (filters clogging, a bearing, a refrigerant leak, a battery string...)
 * and the AI's trend models predict when each will fail. A completed maintenance mission repairs the asset: its
 * readings return to normal from that moment.
 */

const DAY = 86_400_000;
const HISTORY_DAYS = 30;

// One key metric per class (the one the AI forecasts) and the context metrics shown beside it.
// [key, label, unit, base, noise, digits]
const CLASSES = {
  ahu: { label: "Air handling unit", system: "Cooling & ventilation", sensors: 14, metric: { key: "filterDp", label: "Filter pressure drop", unit: "Pa", base: 140, threshold: 350, noise: 5, digits: 0 }, extra: [["supplyC", "Supply air", "°C", 13.4, 0.25, 1], ["fanVib", "Fan vibration", "mm/s", 2.0, 0.12, 1], ["fanKw", "Fan power", "kW", 11.5, 0.5, 1]] },
  pump: { label: "Pump", system: "Cooling & water", sensors: 9, metric: { key: "vibration", label: "Vibration", unit: "mm/s", base: 2.1, threshold: 7.1, noise: 0.12, digits: 1 }, extra: [["bearingC", "Bearing", "°C", 47, 0.8, 0], ["flow", "Flow", "m³/h", 210, 5, 0], ["head", "Head", "kPa", 320, 6, 0]] },
  coldroom: { label: "Cold room", system: "Food safety", sensors: 7, metric: { key: "duty", label: "Compressor duty", unit: "%", base: 48, threshold: 96, noise: 2.2, digits: 0 }, extra: [["tempC", "Temperature", "°C", 2.8, 0.2, 1], ["superheat", "Superheat", "K", 7.5, 0.3, 1], ["doorMin", "Door open today", "min", 35, 4, 0]] },
  freezer: { label: "Freezer", system: "Food safety", sensors: 6, metric: { key: "duty", label: "Compressor duty", unit: "%", base: 55, threshold: 97, noise: 2.2, digits: 0 }, extra: [["tempC", "Temperature", "°C", -19.5, 0.3, 1], ["doorMin", "Door open today", "min", 22, 3, 0]] },
  ups: { label: "UPS", system: "Power", sensors: 16, metric: { key: "resistance", label: "Battery internal resistance", unit: "mΩ", base: 4.0, threshold: 6.4, noise: 0.03, digits: 2 }, extra: [["load", "Load", "%", 41, 1.5, 0], ["runtime", "Runtime at this load", "min", 36, 0.6, 0], ["roomC", "Battery room", "°C", 23, 0.3, 1]] },
  transformer: { label: "Transformer", system: "Power", sensors: 8, metric: { key: "oilC", label: "Top-oil temperature", unit: "°C", base: 58, threshold: 95, noise: 1, digits: 0 }, extra: [["load", "Load", "%", 62, 2, 0], ["hotspot", "Winding hot spot", "°C", 71, 1, 0]] },
  switchboard: { label: "Main switchboard", system: "Power", sensors: 24, metric: { key: "hotspot", label: "Hottest busbar joint", unit: "°C", base: 41, threshold: 85, noise: 0.8, digits: 0 }, extra: [["load", "Load", "%", 58, 2, 0]] },
  lift: { label: "Lift", system: "Vertical transport", sensors: 11, metric: { key: "levelling", label: "Levelling error", unit: "mm", base: 2.4, threshold: 10, noise: 0.3, digits: 1 }, extra: [["doorA", "Door motor peak", "A", 3.9, 0.08, 2], ["wait", "Average wait", "s", 21, 1.5, 0]] },
  washer: { label: "Washer extractor", system: "Laundry", sensors: 6, metric: { key: "vibration", label: "Drum vibration", unit: "mm/s", base: 3.0, threshold: 9, noise: 0.18, digits: 1 }, extra: [["drumC", "Drum bearing", "°C", 44, 0.8, 0], ["cycles", "Cycles today", "", 14, 0, 0]] },
  dryer: { label: "Tumble dryer", system: "Laundry", sensors: 5, metric: { key: "lintDp", label: "Lint filter pressure drop", unit: "Pa", base: 110, threshold: 300, noise: 5, digits: 0 }, extra: [["exhaustC", "Exhaust", "°C", 68, 1, 0]] },
  boiler: { label: "Hot water boiler", system: "Heating & hot water", sensors: 9, metric: { key: "flueC", label: "Flue gas temperature", unit: "°C", base: 165, threshold: 232, noise: 1.5, digits: 0 }, extra: [["efficiency", "Efficiency", "%", 92.5, 0.3, 1], ["hotWaterC", "Hot water", "°C", 61, 0.4, 1]] },
  icemaker: { label: "Ice machine", system: "Food & beverage", sensors: 4, metric: { key: "cycleMin", label: "Harvest cycle time", unit: "min", base: 14, threshold: 26, noise: 0.3, digits: 1 }, extra: [["iceKg", "Ice today", "kg", 180, 8, 0]] },
  dishwasher: { label: "Dishwasher", system: "Food & beverage", sensors: 5, metric: { key: "rinseC", label: "Final rinse", unit: "°C", base: 84, threshold: 74, noise: 0.35, digits: 1, lowerIsWorse: true }, extra: [["racks", "Racks today", "", 410, 10, 0]] },
  combi: { label: "Combi oven", system: "Food & beverage", sensors: 5, metric: { key: "heatup", label: "Heat-up time to 180 °C", unit: "min", base: 9, threshold: 16, noise: 0.25, digits: 1 }, extra: [["cavityC", "Cavity", "°C", 182, 2, 0]] },
  firepump: { label: "Fire pump", system: "Life safety", sensors: 8, metric: { key: "churn", label: "Weekly churn-test pressure", unit: "kPa", base: 820, threshold: 700, noise: 3, digits: 0, lowerIsWorse: true }, extra: [["startS", "Start time", "s", 6, 0.2, 1]] },
  evcharger: { label: "EV charger", system: "Energy", sensors: 4, metric: { key: "connectorC", label: "Connector temperature", unit: "°C", base: 38, threshold: 70, noise: 0.8, digits: 0 }, extra: [["kw", "Charging", "kW", 7.5, 1, 1]] },
  inverter: { label: "Solar inverter", system: "Energy", sensors: 6, metric: { key: "efficiency", label: "Conversion efficiency", unit: "%", base: 97.6, threshold: 94.5, noise: 0.05, digits: 1, lowerIsWorse: true }, extra: [["kw", "Output", "kW", 48, 3, 0]] },
  fcu: { label: "Fan coil units", system: "Guest rooms", sensors: 4, metric: { key: "drifting", label: "Units drifting off setpoint", unit: "units", base: 0.5, threshold: 6, noise: 0.25, digits: 0 }, extra: [["rooms", "Rooms served", "", 34, 0, 0]] },
  locks: { label: "Room door locks", system: "Guest rooms", sensors: 1, metric: { key: "lowBattery", label: "Locks under 20% battery", unit: "locks", base: 2, threshold: 20, noise: 0.4, digits: 0 }, extra: [["online", "Locks online", "", 300, 0, 0]] },
  minibars: { label: "Minibar fridges", system: "Guest rooms", sensors: 2, metric: { key: "warm", label: "Fridges above 6 °C", unit: "fridges", base: 1, threshold: 12, noise: 0.35, digits: 0 }, extra: [["online", "Fridges online", "", 300, 0, 0]] },
  climate: { label: "Room climate sensors", system: "Guest rooms", sensors: 3, metric: { key: "offSetpoint", label: "Rooms more than 2 °C off setpoint", unit: "rooms", base: 3, threshold: 24, noise: 0.8, digits: 0 }, extra: [["avgC", "Average room", "°C", 22.6, 0.15, 1]] },
  leaks: { label: "Leak detection", system: "Water", sensors: 1, metric: { key: "wet", label: "Sensors reporting moisture", unit: "", base: 0.1, threshold: 3, noise: 0.08, digits: 0 }, extra: [] },
  // The Telecommunications edition's network plant: the central office's cooling and power, and the fibre in the street.
  crac: { label: "CRAC unit", system: "Central office cooling", sensors: 12, metric: { key: "vibration", label: "Compressor vibration", unit: "mm/s", base: 1.9, threshold: 7.1, noise: 0.1, digits: 1 }, extra: [["supplyC", "Supply air", "°C", 18.5, 0.2, 1], ["returnC", "Return air", "°C", 27.5, 0.3, 1], ["bearingC", "Compressor bearing", "°C", 52, 0.8, 0]] },
  vrla: { label: "UPS battery string", system: "Central office power", sensors: 40, metric: { key: "resistance", label: "Internal resistance", unit: "mΩ", base: 3.6, threshold: 5.8, noise: 0.03, digits: 2 }, extra: [["stringC", "String temperature", "°C", 24, 0.3, 1], ["floatV", "Float voltage", "V", 545, 1, 0], ["runtime", "Runtime at this load", "min", 42, 0.6, 0]] },
  genset: { label: "Standby generator", system: "Central office power", sensors: 18, metric: { key: "crankV", label: "Start-battery crank voltage", unit: "V", base: 11.4, threshold: 9.6, noise: 0.05, digits: 2, lowerIsWorse: true }, extra: [["fuelPct", "Fuel", "%", 92, 0.4, 0], ["blockC", "Block heater", "°C", 41, 0.6, 0]] },
  rectifier: { label: "−48 V rectifier shelf", system: "Central office power", sensors: 10, metric: { key: "fanA", label: "Fan current", unit: "A", base: 0.82, threshold: 1.6, noise: 0.015, digits: 2 }, extra: [["outA", "Output", "A", 380, 6, 0], ["hotspot", "Module temperature", "°C", 39, 0.6, 0]] },
  splice: { label: "Fibre splice (OTDR event)", system: "Fibre plant", sensors: 2, metric: { key: "lossDb", label: "Splice loss", unit: "dB", base: 0.06, threshold: 0.5, noise: 0.004, digits: 2 }, extra: [["reflect", "Reflectance", "dB", -62, 0.5, 0]] },
  closure: { label: "Pressurised splice closure", system: "Fibre plant", sensors: 3, metric: { key: "pressure", label: "Internal air pressure", unit: "kPa", base: 35, threshold: 12, noise: 0.25, digits: 1, lowerIsWorse: true }, extra: [["tempC", "Temperature", "°C", 31, 0.4, 1], ["trayC", "Splice tray", "°C", 33, 0.4, 1]] },
};

const a = (id, cls, name, zone, extra = {}) => ({ id, cls, name, zone, ...extra });
export const FLEET = [
  ...["Lobby", "Ballroom", "Al Bahar grill", "All-day dining", "Spa", "Fitness centre", "Floors 4-9", "Floors 10-15", "Floors 16-21", "Floors 22-25", "Floors 26-28 & suites", "Back of house"].map((zone, i) => a(`ahu-${String(i + 1).padStart(2, "0")}`, "ahu", `AHU-${String(i + 1).padStart(2, "0")}`, zone)),
  a("pump-p1", "pump", "Chilled-water primary pump P-1", "Central plant"),
  a("pump-p2", "pump", "Chilled-water primary pump P-2", "Central plant"),
  a("pump-p3", "pump", "Chilled-water secondary pump P-3", "Central plant"),
  a("pump-p4", "pump", "Chilled-water secondary pump P-4", "Central plant"),
  a("pump-p5", "pump", "Condenser-water pump P-5", "Central plant"),
  a("pump-p6", "pump", "Condenser-water pump P-6", "Central plant"),
  a("pump-p7", "pump", "Domestic water booster P-7", "Plant yard"),
  a("pump-p8", "pump", "Domestic water booster P-8", "Plant yard"),
  a("cr-1", "coldroom", "Cold room CR-1 · meat & fish", "Main kitchen"),
  a("cr-2", "coldroom", "Cold room CR-2 · produce", "Main kitchen"),
  a("cr-3", "coldroom", "Cold room CR-3 · dairy & pastry", "Main kitchen"),
  a("cr-4", "coldroom", "Cold room CR-4 · banqueting", "Banqueting kitchen"),
  a("frz-1", "freezer", "Freezer F-1", "Main kitchen"),
  a("frz-2", "freezer", "Freezer F-2", "Banqueting kitchen"),
  a("ups-a", "ups", "UPS-A · server room & PMS", "Server room"),
  a("ups-b", "ups", "UPS-B · front office & emergency lighting", "Ground floor"),
  a("tx-1", "transformer", "Transformer TX-1 · 2,000 kVA", "Substation"),
  a("tx-2", "transformer", "Transformer TX-2 · 2,000 kVA", "Substation"),
  a("msb-1", "switchboard", "Main switchboard MSB-1", "Main switchroom"),
  ...[1, 2, 3, 4].map((n) => a(`lift-l${n}`, "lift", `Guest lift L${n}`, "Tower core")),
  a("lift-s1", "lift", "Service lift S-1", "Back of house"),
  a("lift-s2", "lift", "Service lift S-2", "Back of house"),
  ...[1, 2, 3, 4].map((n) => a(`washer-${n}`, "washer", `Washer extractor W-${n} · 60 kg`, "Laundry")),
  ...[1, 2, 3].map((n) => a(`dryer-${n}`, "dryer", `Tumble dryer D-${n}`, "Laundry")),
  a("boiler-1", "boiler", "Hot water boiler B-1", "Central plant"),
  a("boiler-2", "boiler", "Hot water boiler B-2", "Central plant"),
  ...[1, 2, 3].map((n) => a(`ice-${n}`, "icemaker", `Ice machine IM-${n}`, ["Main kitchen", "Pool bar", "Banqueting kitchen"][n - 1])),
  a("dish-1", "dishwasher", "Dishwasher DW-1 · flight type", "Main kitchen"),
  a("dish-2", "dishwasher", "Dishwasher DW-2", "Banqueting kitchen"),
  ...[1, 2, 3, 4].map((n) => a(`combi-${n}`, "combi", `Combi oven CO-${n}`, n <= 2 ? "Main kitchen" : "Banqueting kitchen")),
  a("fire-p1", "firepump", "Fire pump FP-1 · electric", "Fire pump room"),
  a("fire-p2", "firepump", "Fire pump FP-2 · diesel", "Fire pump room"),
  ...[1, 2, 3, 4, 5, 6].map((n) => a(`ev-${n}`, "evcharger", `EV charger EV-${n}`, "Car park")),
  ...[1, 2, 3, 4].map((n) => a(`inv-${n}`, "inverter", `Solar inverter INV-${n}`, "Car park canopy")),
  ...[["4-9", 72], ["10-15", 72], ["16-21", 72], ["22-25", 48], ["26-28", 36]].map(([floors, rooms]) => a(`fcu-${floors}`, "fcu", `Fan coil units · floors ${floors}`, `Floors ${floors}`, { units: rooms, sensors: rooms * 4 })),
  a("locks", "locks", "Room door locks", "All guest floors", { sensors: 300 }),
  a("minibars", "minibars", "Minibar fridges", "All guest floors", { sensors: 600 }),
  a("climate", "climate", "Room climate sensors", "All guest floors", { sensors: 900 }),
  a("leaks", "leaks", "Leak detection", "Risers & plant rooms", { sensors: 96 }),
];

// QNBN's network plant (the Telecommunications edition's whole fleet): the West Bay central office's cooling and power,
// and the splices and closures on the district's trunks (the twin's own closures and manholes).
const NETWORK_FLEET = [
  ...[1, 2, 3, 4].map((n) => a(`crac-wb-${n}`, "crac", `CRAC-${n} · West Bay CO hall`, "West Bay central office", { at: { kind: "crac", id: `CRAC-${n}` } })),
  a("ups-wb-a", "vrla", "UPS-A battery string 1 · West Bay CO", "West Bay central office", { at: { kind: "plant", id: "UPS-A" } }),
  a("ups-wb-b", "vrla", "UPS-B battery string 2 · West Bay CO", "West Bay central office", { at: { kind: "plant", id: "UPS-B" } }),
  a("gen-wb-1", "genset", "Generator G-1 · 1,250 kVA", "West Bay central office", { at: { kind: "plant", id: "G-1" } }),
  a("gen-wb-2", "genset", "Generator G-2 · 1,250 kVA", "West Bay central office", { at: { kind: "plant", id: "G-2" } }),
  ...[1, 2, 3].map((n) => a(`rect-wb-${n}`, "rectifier", `Rectifier shelf R-${n} · −48 V`, "West Bay central office", { at: { kind: "plant", id: `R-${n}` } })),
  a("spl-wbms-01", "splice", "Splices in SC-WBMS-01 · WB-MS-01 km 2.12", "West Bay – Msheireb trunk", { at: { kind: "closure", id: "SC-WBMS-01" } }),
  a("spl-luswb-03", "splice", "Splices in SC-LUSWB-03 · LUS-WB-02 km 7.78", "Lusail – West Bay trunk", { at: { kind: "closure", id: "SC-LUSWB-03" } }),
  a("cl-luswb-02", "closure", "Closure SC-LUSWB-02 · manhole MH-LUSWB-152", "Lusail – West Bay trunk", { at: { kind: "closure", id: "SC-LUSWB-02" } }),
  a("cl-wbprl-01", "closure", "Closure SC-WBPRL-01 · manhole MH-WBPRL-117", "West Bay – Pearl trunk", { at: { kind: "closure", id: "SC-WBPRL-01" } }),
];
const telecom = () => industry.active().id === "telecom";
// A network operator has no guest floors or kitchens: the Telecommunications edition watches its own plant only.
const fleetNow = () => (telecom() ? NETWORK_FLEET : FLEET);
const NETWORK_IDS = new Set(NETWORK_FLEET.map((x) => x.id));

/**
 * What is wearing out today. `since`: days the degradation has been building; `rul`: days left at midnight before the
 * threshold is reached. The AI's models estimate both from the readings alone; these only drive the simulation.
 */
const STORIES = {
  "ahu-09": { since: 11, rul: 3.2, title: "AHU-09 filters are clogging (floors 16-21)", why: "Filter pressure drop is climbing every day: the fan works harder and 72 rooms will run warm", recommendation: "Replace the G4 and F7 filter bank tonight 01:00-03:00 while the floors are asleep", trade: "HVAC", window: "Tonight 01:00-03:00", parts: "G4 + F7 filter bank (24 filters)", vendor: "Gulf HVAC Services (maintenance contract)", costQar: 1_350, failureQar: 11_800, failure: "fan motor overload and 72 rooms too warm by the weekend", agent: "operations", contact: "duty_engineer", team: "engineering_team" },
  "pump-p2": { since: 14, rul: 6.5, title: "Chilled-water pump P-2 bearing is wearing", why: "Vibration up from 2.1 to almost 5 mm/s in two weeks with a rising bearing temperature", recommendation: "Replace both bearings and re-align the coupling 02:00-05:00 on P-1 standby", trade: "HVAC mechanical", window: "Tomorrow 02:00-05:00", parts: "Bearing kit SKF 6313 + coupling alignment", vendor: "Gulf Chiller Services (maintenance contract)", costQar: 4_600, failureQar: 46_000, failure: "a pump seizure that trips a chiller on a 36 °C afternoon", agent: "operations", contact: "duty_engineer", team: "engineering_team" },
  "cr-3": { since: 6, rul: 2.1, title: "Cold room CR-3 is losing refrigerant", why: "The compressor runs longer every day for the same temperature: the classic signature of a slow refrigerant leak", recommendation: "Leak-test, repair and re-gas this afternoon; move the dairy stock to CR-4 first", trade: "Refrigeration", window: "Today 15:00-17:00", parts: "Leak repair + 4 kg R-404A", vendor: "Coolserv Refrigeration (framework contract)", costQar: 2_250, failureQar: 28_500, failure: "the cold room warming above 5 °C: dairy and pastry stock lost and a HACCP non-conformance", agent: "operations", contact: "duty_engineer", team: "engineering_team" },
  // The network plant (contacts are the Telecommunications pack's own: its installed keys are looked up when it runs).
  "crac-wb-2": { since: 12, rul: 5.5, title: "CRAC-2 compressor bearing is wearing (West Bay CO)", why: "Compressor vibration rose from 1.9 to over 4 mm/s in twelve days with the bearing running warmer: a bearing on its way out", recommendation: "Replace the compressor bearings tonight 01:00-04:00 with CRAC-4 on duty", trade: "Central office cooling", window: "Tonight 01:00-04:00", parts: "Compressor bearing kit + oil change", vendor: "Gulf MEP Services (maintenance contract)", costQar: 5_800, failureQar: 96_000, failure: "a cooling unit trip on a hot afternoon: the hall past 27 °C and racks throttling for the exchange's 2,286 services", agent: "operations", contact: "c_mep_contractor", team: "c_co_facilities", network: true },
  "ups-wb-b": { since: 28, rul: 10, title: "UPS-B string 2 is ageing (West Bay CO)", why: "Internal resistance of string 2 rose 38% in four weeks: the runtime on battery is falling", recommendation: "Replace the 40 cells of string 2 in Sunday's window, then a runtime test", trade: "Central office power", window: "Sunday 02:00-05:00", parts: "40 × 2 V 500 Ah VRLA cells", vendor: "Gulf MEP Services (maintenance contract)", costQar: 38_000, failureQar: 410_000, failure: "the exchange dropping to generator without a battery bridge at the next grid dip", agent: "operations", contact: "c_mep_contractor", team: "c_co_facilities", network: true },
  "gen-wb-2": { since: 9, rul: 8, title: "Generator G-2's start battery is weakening", why: "The weekly test's crank voltage fell from 11.4 V towards 10.5 V: a cold start may soon fail", recommendation: "Replace the start batteries and run a load test on Thursday morning", trade: "Generators", window: "Thursday 09:00-11:00", parts: "2 × 12 V start batteries + load test", vendor: "Gulf MEP Services (maintenance contract)", costQar: 2_400, failureQar: 185_000, failure: "G-2 failing to start in a mains outage, leaving one generator for the whole exchange", agent: "operations", contact: "c_mep_contractor", team: "c_co_facilities", network: true },
  "rect-wb-3": { since: 7, rul: 3.5, title: "Rectifier shelf R-3's fan is failing", why: "Fan current up 60% in a week while the modules run warmer: a fan bearing dragging", recommendation: "Swap the R-3 fan tray (hot-swappable) this afternoon", trade: "Central office power", window: "Today 15:00-16:00", parts: "R-3 fan tray (hot-swappable)", vendor: null, costQar: 900, failureQar: 24_000, failure: "R-3's modules shutting down on temperature and the −48 V plant losing its N+1", agent: "operations", contact: "c_duty_engineer", team: "c_co_facilities", network: true },
  "spl-wbms-01": { since: 16, rul: 7.5, title: "A splice in SC-WBMS-01 on WB-MS-01 is drifting", why: "The OTDR traces show its loss at km 2.12 creeping up about 0.02 dB a day: the fibre is under stress in the closure's tray", recommendation: "Re-splice the two fibres and re-dress the tray in SC-WBMS-01 (manhole MH-WBMS-121) in tonight's window", trade: "Fibre splicing", window: "Tonight 00:00-04:00", parts: "Re-splice 2 fibres + new splice tray", vendor: "Gulf FiberWorks (maintenance contract)", costQar: 3_200, failureQar: 72_000, failure: "a hard fault on the trunk to Msheireb and the GBI landing station: services rerouted and SLA credits for the unprotected ones", agent: "operations", contact: "c_splicing_lead", team: "c_noc_manager", network: true },
  "cl-luswb-02": { since: 10, rul: 6, title: "Closure SC-LUSWB-02 is losing pressure", why: "Its internal air pressure fell from 35 to under 25 kPa in ten days: the gasket no longer seals and the next rain gets in", recommendation: "Pump out manhole MH-LUSWB-152, re-gasket and re-pressurise the closure tomorrow morning", trade: "Fibre splicing", window: "Tomorrow 07:00-10:00", parts: "Closure gasket kit + desiccant + pressure test", vendor: "Gulf FiberWorks (maintenance contract)", costQar: 1_600, failureQar: 54_000, failure: "water reaching the splice trays at the next rain: fibre faults on the Lusail – West Bay trunk", agent: "operations", contact: "c_splicing_lead", team: "c_noc_manager", network: true },
  "ups-b": { since: 30, rul: 11, title: "UPS-B battery string 2 is ageing", why: "Internal resistance of string 2 rose 45% in a month: runtime on battery is falling", recommendation: "Replace the 8 cells of string 2 next maintenance window; runtime test afterwards", trade: "Electrical (UPS)", window: "Sunday 03:00-05:00", parts: "8 × 12 V 100 Ah VRLA cells", vendor: "PowerSafe Gulf (service contract)", costQar: 6_900, failureQar: 128_000, failure: "the front office, PMS and emergency lighting dropping at the next grid dip", agent: "it", contact: "it_oncall", team: "it_servicedesk" },
  "lift-s2": { since: 9, rul: 8, title: "Service lift S-2 is drifting out of level", why: "The car stops further from the floor every day: a tripping risk for staff with trolleys", recommendation: "Recalibrate the levelling sensors and adjust the brake tonight 23:00-01:00", trade: "Lifts (service contract)", window: "Tonight 23:00-01:00", parts: "Levelling recalibration + brake adjustment", vendor: "Lift service contractor", costQar: 1_700, failureQar: 9_200, failure: "the service lift out of service for room-service and housekeeping trolleys", agent: "operations", contact: "duty_engineer", team: "engineering_team" },
  "washer-3": { since: 7, rul: 4.5, title: "Washer W-3 drum bearing is failing", why: "Drum vibration at spin is rising fast with a warmer drum bearing", recommendation: "Replace the drum bearing and seal tomorrow morning between loads", trade: "Laundry equipment", window: "Tomorrow 07:00-10:00", parts: "Drum bearing + seal kit", vendor: "Electrolux Professional service", costQar: 3_100, failureQar: 14_400, failure: "a washer down for five days and linen sent out to a commercial laundry", agent: "operations", contact: "duty_engineer", team: "engineering_team" },
  locks: { since: 20, rul: 5, title: "18 room door locks will run flat this week", why: "Lock batteries are draining faster on floors 9-18 (more key-card use): 18 are on track to fail within 5 days", recommendation: "Swap the batteries during this evening's turndown: one housekeeper, 40 minutes", trade: "Housekeeping engineering", window: "Today 18:00-21:00 (turndown)", parts: "36 × AA lithium cells", vendor: null, costQar: 420, failureQar: 6_800, failure: "guests locked out of their rooms and emergency key call-outs", agent: "operations", contact: "housekeeping_supervisor", team: "engineering_team" },
  "boiler-1": { since: 25, rul: 18, title: "Boiler B-1 is scaling up", why: "Flue gas temperature is creeping up and efficiency down: limescale on the heat exchanger", recommendation: "Descale the heat exchanger next week; tune the burner", trade: "Heating", window: "Next week", parts: "Descaling + burner service", vendor: "Gulf HVAC Services (maintenance contract)", costQar: 1_900, failureQar: 5_300, failure: "about QAR 3,400 a month of extra gas and a burner lock-out risk", agent: "operations", contact: "duty_engineer", team: "engineering_team" },
  minibars: { since: 12, rul: 9, title: "7 minibar fridges are warming up", why: "Fridges on floors 19-23 take longer to pull down after restocking: their compressors are wearing", recommendation: "Replace 3 compressors and re-seal 4 doors during tomorrow's restock", trade: "Housekeeping engineering", window: "Tomorrow 10:00-14:00", parts: "3 compressors + 4 door seals", vendor: "Dometic Hospitality service", costQar: 1_250, failureQar: 4_800, failure: "spoiled minibar stock and complaints from in-house guests", agent: "operations", contact: "housekeeping_supervisor", team: "engineering_team" },
};

const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const classOf = (asset) => CLASSES[asset.cls];
export const fleetSensors = () => fleetNow().reduce((sum, x) => sum + (x.sensors ?? classOf(x).sensors), 0);

/** The key metric of an asset at `d` days from now (negative = the past). `repairedAt`: days from now it was fixed. */
function keyValue(asset, d, { repairedAt = null, live = false } = {}) {
  const m = classOf(asset).metric;
  const story = STORIES[asset.id];
  const span = m.threshold - m.base;
  // Every asset sits at its own healthy level (a little above or below the class base) and wanders gently.
  const own = m.base + span * 0.06 * (hash01(`${asset.id}|own`) - 0.35);
  const slow = m.noise * 0.8 * wobble(`${asset.id}|slow`, d * 1.5);
  const fast = live ? m.noise * wobble(`${asset.id}|fast`, (Date.now() / 1000) / 20) : 0;
  let worn = 0;
  if (story && (repairedAt == null || d < repairedAt)) {
    const p = clamp((story.since + d) / (story.since + story.rul), 0, 1.25);
    worn = span * (0.05 + 0.95 * p ** 1.7) * (p > 0 ? 1 : 0);
  }
  const value = own + slow + fast + worn;
  return m.lowerIsWorse ? Math.min(value, m.base + m.noise * 3) : Math.max(value, m.base - m.noise * 3);
}

function extraValues(asset, keyRatio, live) {
  const t = Date.now() / 1000;
  return classOf(asset).extra.map(([key, label, unit, base, noise, digits]) => {
    let value = base + noise * wobble(`${asset.id}|${key}`, live ? t / 25 : 0);
    // Context metrics follow the wear a little (a clogged filter makes the fan draw more, a worn bearing runs hotter).
    if (["fanKw", "bearingC", "drumC", "hotspot", "exhaustC", "superheat"].includes(key)) value += base * 0.25 * keyRatio;
    if (key === "runtime") value -= base * 0.45 * keyRatio;
    if (key === "efficiency" && asset.cls === "boiler") value -= 4 * keyRatio;
    if (key === "rooms") value = asset.units ?? base;
    return { key, label, unit, value: round(value, digits) };
  });
}

class Fleet extends EventEmitter {
  #cache = null;

  /** Missions that repaired an asset today: completed predictive-maintenance missions by asset id, with when. */
  #repairs() {
    const byAsset = {};
    const today = hotelToday();
    for (const w of workflows.list()) {
      // Every hotel day tells the plant's story again: only today's missions repair an asset.
      if (w.type !== "facility_maintenance" || !w.data?.insight?.fleet || dayOf(w.createdAt) !== today) continue;
      const assetId = w.data.insight.assetId;
      if (w.status === "completed") byAsset[assetId] ??= { at: Date.parse(w.updatedAt), missionId: w.id, status: "completed" };
      else if (!["cancelled", "rejected"].includes(w.status) && !byAsset[assetId]) byAsset[assetId] = { at: null, missionId: w.id, status: w.status, statusText: w.statusText };
    }
    return byAsset;
  }

  /** Every asset with its live readings, 30-day history and the AI's prediction. Cached for a few seconds. */
  view() {
    // The edition decides the fleet: a switch never serves the other edition's assets from the cache.
    const edition = industry.active().id;
    if (this.#cache && this.#cache.edition === edition && Date.now() - this.#cache.at < 4000) return this.#cache.value;
    const now = Date.now();
    const midday = (i) => -i + 0.5 - ((now / DAY) % 1);
    const repairs = this.#repairs();
    const assets = fleetNow().map((asset) => {
      const cls = classOf(asset);
      const m = cls.metric;
      const repair = repairs[asset.id];
      const repairedAt = repair?.at ? (repair.at - now) / DAY : null;
      const daily = Array.from({ length: HISTORY_DAYS }, (_, k) => round(keyValue(asset, midday(HISTORY_DAYS - k), { repairedAt }), m.digits + 1));
      const current = round(keyValue(asset, 0, { repairedAt, live: true }), m.digits);
      const p = predict({ daily, current, base: m.base, threshold: m.threshold, lowerIsWorse: m.lowerIsWorse });
      const ratio = clamp((current - m.base) / (m.threshold - m.base), 0, 1.2);
      const story = STORIES[asset.id];
      const state = stateOf(p);
      return {
        id: asset.id,
        name: asset.name,
        cls: asset.cls,
        classLabel: cls.label,
        system: cls.system,
        zone: asset.zone,
        network: NETWORK_IDS.has(asset.id),
        entity: asset.at ?? null,
        sensors: asset.sensors ?? cls.sensors,
        metric: { key: m.key, label: m.label, unit: m.unit, value: current, base: m.base, threshold: m.threshold, digits: m.digits, lowerIsWorse: Boolean(m.lowerIsWorse) },
        extra: extraValues(asset, ratio, true),
        history: daily,
        ...p,
        state,
        repaired: repair?.status === "completed" ? { at: new Date(repair.at).toISOString(), missionId: repair.missionId } : null,
        mission: repair && repair.status !== "completed" ? { id: repair.missionId, status: repair.status, statusText: repair.statusText } : repair?.status === "completed" ? { id: repair.missionId, status: "completed" } : null,
        story: story && state !== "ok" && !(repair?.status === "completed") ? { title: story.title, costQar: story.costQar, failureQar: story.failureQar } : null,
      };
    });
    const bySystem = {};
    for (const x of assets) (bySystem[x.system] ??= []).push(x.id);
    const value = {
      at: new Date(now).toISOString(),
      assets,
      systems: Object.entries(bySystem).map(([name, ids]) => ({ name, assets: ids.length })),
      summary: {
        assets: assets.length,
        sensors: fleetSensors(),
        health: Math.round(assets.reduce((s, x) => s + x.health, 0) / assets.length),
        alert: assets.filter((x) => x.state === "alert").length,
        watch: assets.filter((x) => x.state === "watch").length,
        predictedFailures14d: assets.filter((x) => x.rulDays != null && x.rulDays <= 14 && !x.repaired).length,
        repairedToday: assets.filter((x) => x.repaired).length,
      },
    };
    this.#cache = { at: now, edition, value };
    return value;
  }

  invalidate() {
    this.#cache = null;
  }

  /**
   * The AI's predictions as maintenance insights the agents can act on (the facility_maintenance mission takes them as
   * they are): evidence from the readings, the forecast, the recommended job and what acting saves.
   */
  insights() {
    return this.view()
      .assets.filter((x) => x.state !== "ok" && STORIES[x.id] && !x.repaired)
      .map((x) => {
        const s = STORIES[x.id];
        const m = x.metric;
        const fmt = (v) => `${round(v, m.digits)}${m.unit ? ` ${m.unit}` : ""}`;
        const rul = x.rulDays == null ? null : x.rulDays;
        const days = rul == null ? "beyond the next weeks" : rul < 1 ? "within a day" : `in about ${Math.round(rul)} day${Math.round(rul) === 1 ? "" : "s"}`;
        const weekAgo = x.history[x.history.length - 7];
        // A trend model is never certain: shown at most 99%, and beyond 12 standard deviations "more than 12".
        const prob = Math.min(99, Math.round(x.failureProb * 100));
        return {
          id: `pm-${x.id}`,
          fleet: true,
          assetId: x.id,
          asset: x.name,
          category: "Predictive maintenance",
          severity: rul != null && rul <= 5 ? "high" : x.state === "alert" || (rul != null && rul <= 10) ? "medium" : "low",
          title: s.title,
          evidence: [
            `${m.label} ${fmt(m.value)} against a healthy ${fmt(m.base)} and a limit of ${fmt(m.threshold)}`,
            `${weekAgo != null ? `${fmt(weekAgo)} a week ago: ` : ""}${x.trendPerDay > 0 === !m.lowerIsWorse ? "rising" : "falling"} ${fmt(Math.abs(x.trendPerDay))} a day${x.z != null ? ` (${x.z > 12 ? "more than 12" : x.z} standard deviations from its own baseline)` : ""}`,
            s.why,
          ],
          prediction: `Reaches its limit ${days} (${prob}% chance within 14 days): ${s.failure}.`,
          recommendation: s.recommendation,
          valueQar: Math.max(0, s.failureQar - s.costQar),
          valueText: `QAR ${s.failureQar.toLocaleString("en-US")} of failure cost avoided for a planned QAR ${s.costQar.toLocaleString("en-US")} job`,
          confidence: x.confidence,
          rulDays: rul,
          failureProb: x.failureProb,
          health: x.health,
          agent: s.agent,
          // A network story names the Telecommunications pack's people: their installed keys in the directory.
          contact: s.network ? industry.contactKey(s.contact) : s.contact,
          team: s.network ? industry.contactKey(s.team) : s.team,
          network: Boolean(s.network),
          entity: x.entity,
          action: { kind: "service", label: "Raise the work order and agree the window", trade: s.trade, window: s.window, costQar: s.costQar, vendor: s.vendor, parts: s.parts, effect: "fix" },
          trend: { label: `${m.label}, last 7 days`, unit: m.unit, points: [...x.history.slice(-6), m.value].map((v) => round(v, m.digits + 1)) },
        };
      })
      .sort((p, q) => (p.rulDays ?? 99) - (q.rulDays ?? 99));
  }
}

export const fleet = new Fleet();
workflows.on("workflow", (w) => {
  if (w.type === "facility_maintenance" && w.data?.insight?.fleet) fleet.invalidate();
});
workflows.on("reset", () => fleet.invalidate());
