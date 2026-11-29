// The business digital twin of the Telecommunications edition: QNBN's West Bay core exchange (CO-WB) and the district it
// serves, live. The district: the client buildings (MWC Doha's venue among them), the trunks under the streets with
// their closures, the field depot. The exchange: the meet-me room with the operators' and clouds' cages, the equipment
// hall's four rack rows, the cooling and power plant, the NOC where people and AI agents work side by side. Every figure
// comes from QNBN's records (the 711 services and their clients), the network twin (cable states, OTDR and DAS) and a
// physical model of the plant (heat, cooling, batteries, generators, fuel) driven by the weather from Azure Maps.
// The twin also looks ahead (72 hours) and answers "what if": a sandbox the agents and people use before they act.
import { EventEmitter } from "node:events";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { agentAccess } from "./agent-access.js";
import { fieldView } from "./btwin-field.js";
import { hotelClock } from "./clock.js";
import { designer } from "./designer.js";
import { fleet } from "./fleet.js";
import { industry } from "./industry.js";
import { climate, mapsServices } from "./maps-services.js";
import { networkAlarms } from "./network-alarms.js";
import { NETWORK, networkAlong, networkRoute, networkTwin } from "./network-twin.js";
import { qnbn } from "./qnbn.js";
import { CLIENTS, serviceCredit, SLA_PROFILES } from "./qnbn-data.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { readJson, writeQueue } from "./store.js";
import { workflows } from "./workflows.js";

// BTWIN_FILE: a different file for the twin's state (the tests use a temporary one).
const FILE = process.env.BTWIN_FILE || path.join(import.meta.dirname, "..", "data", "business-twin.json");
const TICK_MS = 5000;
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const STEP_MS = 5 * MIN;
const HISTORY_MS = 24 * HOUR;
const FORECAST_H = 72;
export const SITE_ID = "CO-WB";
const SITE_AT = [25.323, 51.526];
const DEPOT_AT = [25.3171, 51.5199];
const MEP_AT = [25.2035, 51.4325];

/** Inlet temperature limits of the equipment hall (ASHRAE class A1). */
export const HALL = { setPointC: 22, recommendedC: 27, alarmC: 30, criticalC: 32, shutdownC: 35 };
const COOLING = { unitKw: 70, kp: 20, massKjPerK: 10_000, envelopeKwPerK: 0.4, solarKw: 4, miscKw: 6 };
const POWER = { batteryKwh: 240, genStartMs: 40_000, fuelCapacityL: 12_000, litresPerKwh: 0.27, upsLoss: 0.04, lightingKw: 4, tariffQar: 0.13, co2KgPerKwh: 0.44, policyH: 72, dieselQarPerL: 2.05 };
const FEED_GBPS = 100;
export const COOLING_RUNBOOK = "Central office cooling failure: hall temperature rising";
const RUNBOOK = {
  power: "Central office on batteries: mains and generator failure",
  cut: "Fibre cut on a trunk: locate, reroute and repair (network twin)",
  dig: "DAS: excavation next to a trunk, stopped before it cuts",
  surge: "MWC Doha: 72-hour capacity surge for the DECC",
  water: "Splice closure taking in water after rain (IoT)",
  degrade: "Fibre degrading before it breaks (predictive repair)",
};

// The equipment hall: four rows of eight racks. kw is a rack's design load; profile its daily shape.
const ROWS = [
  { row: "A", kind: "dwdm", label: "DWDM · ROADM core ring hub", kw: 6.5, ports: 80, unit: "wavelengths", profile: "flat" },
  { row: "B", kind: "ip", label: "IP/MPLS core · 5G mobile backhaul", kw: 9.5, ports: 48, unit: "100G ports", profile: "mobile" },
  { row: "C", kind: "olt", label: "OLT · GPON and XGS-PON access", kw: 4.2, ports: 64, unit: "PON ports", profile: "home" },
  { row: "D", kind: "odf", label: "ODF · fibre distribution and meet-me frames", kw: 0, ports: 576, unit: "fibre ports", profile: "passive" },
];
const RACKS = 8;
const ROW_OFFSET = { A: 0.3, B: 1.4, C: 0.1, D: -0.6 };
// The core ring hub's degrees: rack A01 terminates WB-MS-01, A02 LUS-WB-02 and so on.
const DEGREES = ["WB-MS-01", "LUS-WB-02", "RY-WB-01", "WB-KAT-01", "WB-PRL-01", "WB-DECC-01"];
const CRACS = [
  { id: "CRAC-1", side: "west", duty: true },
  { id: "CRAC-2", side: "west", duty: true },
  { id: "CRAC-3", side: "east", duty: true },
  { id: "CRAC-4", side: "east", duty: false },
];

// The district: the trunks leaving the exchange (real network segments) and the client buildings it serves.
export const TRUNKS = [
  { id: "WB-MS-01", toward: "Msheireb CO · GBI landing station", dir: "south" },
  { id: "LUS-WB-02", toward: "Lusail CO", dir: "north" },
  { id: "RY-WB-01", toward: "Al Rayyan CO", dir: "west" },
  { id: "WB-KAT-01", toward: "Katara POP", dir: "northwest" },
  { id: "WB-PRL-01", toward: "The Pearl POP", dir: "northeast" },
  { id: "WB-DECC-01", toward: "DECC (feed A)", dir: "decc" },
  { id: "MS-DECC-01", toward: "DECC (feed B, from Msheireb CO)", dir: "deccB" },
];
const TRUNK_IDS = TRUNKS.map((t) => t.id);
export const BUILDINGS = [
  { id: "B-DECC", name: "DECC · MWC Doha", kind: "venue", clients: ["ACC-GSMA", "ACC-QCHEH", "ACC-SC"], site: "SITE-DECC", feeds: ["WB-DECC-01", "MS-DECC-01"], contact: "c_mwc_venue", note: "Doha Exhibition & Convention Center: MWC Doha's halls, keynote theatre, broadcast compound and operator stands" },
  { id: "B-MOI", name: "Ministry of Interior", kind: "government", clients: ["ACC-MOI"], contact: "c_moi", note: "Critical UGN circuits, most of them protected on a diverse route" },
  { id: "B-OOREDOO", name: "Ooredoo Tower", kind: "tower", clients: ["ACC-OOREDOO"], contact: "c_ooredoo", note: "Qatar's largest operator: 5G backhaul for its cell sites, colocation and core links" },
  { id: "B-QE", name: "QatarEnergy headquarters", kind: "tower", clients: ["ACC-QE"], note: "Core links to Ras Laffan, Mesaieed and Dukhan" },
  { id: "B-QIIB", name: "QIIB tower", kind: "tower", clients: ["ACC-QIIB"], note: "Banking links and disaster recovery across two central offices" },
  { id: "B-DUKHAN", name: "Dukhan Bank tower", kind: "tower", clients: ["ACC-DUKHAN"], note: "Data-centre links in banking hours" },
  { id: "B-AKH", name: "Aspire Katara Hospitality", kind: "hotel", clients: ["ACC-AKH"], note: "Hotel links for the Katara and Pearl properties" },
  { id: "B-BEIN", name: "beIN Media Group", kind: "tower", clients: ["ACC-BEIN"], note: "Broadcast contribution links to the venues" },
  { id: "B-DIWAN", name: "Emiri Diwan", kind: "palace", clients: ["ACC-DIWAN"], note: "State links, change freezes during state events" },
  { id: "B-MOFA", name: "Ministry of Foreign Affairs", kind: "government", clients: ["ACC-MOFA"], note: "Diplomatic conference weeks freeze changes on its routes" },
  { id: "B-TOTAL", name: "TotalEnergies Doha office", kind: "tower", clients: ["ACC-TOTAL"], note: "Asking for a diverse second route" },
  { id: "B-CRA", name: "Communications Regulatory Authority", kind: "government", clients: ["ACC-CRA"], note: "The regulator: quarterly QoS submissions" },
];
// The meet-me room's cages: operators, clouds, the subsea carrier and the Government Network.
const CAGES = [
  ["ACC-OOREDOO", "Ooredoo"],
  ["ACC-VODAFONE", "Vodafone"],
  ["ACC-MSFT", "Microsoft"],
  ["ACC-GOOGLE", "Google"],
  ["ACC-GBI", "GBI subsea"],
  ["ACC-GN", "Government Network"],
];
// The people of the twin: where each works when nothing is happening.
const PEOPLE = [
  ["c_noc_manager", "noc"],
  ["c_co_facilities", "plant"],
  ["c_duty_engineer", "depot"],
  ["c_splicing_lead", "depot"],
  ["c_mwc_venue", "decc"],
  ["c_mep_contractor", "away"],
];

const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
/** A person of the edition by the pack's key (installed in the designer under its own key), or null. */
const contactOf = (key) => CONTACTS[industry.contactKey(key)] ?? CONTACTS[key] ?? industry.active().contacts?.find((c) => c.key === key) ?? null;
/** An agent's name: the live team's, else the edition pack's (its seven roles and its specialists). */
const agentNameOf = (key) => AGENTS[key]?.name ?? industry.active().specialists?.find((x) => `x_${x.ref}` === key)?.name ?? industry.active().agents?.[key]?.name ?? key;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const stableId = (prefix, text) => `${prefix}-${createHash("sha1").update(text).digest("hex").slice(0, 6).toUpperCase()}`;
const iso = (ms) => new Date(ms).toISOString();
const dohaHour = (ms) => ((((ms + 3 * HOUR) % DAY) + DAY) % DAY) / HOUR;
const dohaDay = (ms) => Math.floor((ms + 3 * HOUR) / DAY);
const dohaWeekday = (ms) => new Date(ms + 3 * HOUR).getUTCDay();
const hhmm = (ms) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
const whenText = (ms, now = Date.now()) => {
  const d = dohaDay(ms) - dohaDay(now);
  return `${d === 0 ? "today" : d === 1 ? "tomorrow" : d === -1 ? "yesterday" : new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", weekday: "long" }).format(new Date(ms))} ${hhmm(ms)}`;
};
const bell = (h, peak, width) => {
  const d = Math.min(Math.abs(h - peak), 24 - Math.abs(h - peak));
  return Math.exp(-(d * d) / (2 * width * width));
};
// A steady pseudo-random wobble in [-0.5, 0.5]: the same for every caller at the same moment.
const wobble = (x) => {
  const v = Math.sin(x * 12.9898) * 43758.5453;
  return v - Math.floor(v) - 0.5;
};
/** Cooling capacity left on a hot day: the dry coolers lose 1.5% for each degree above 35 °C. */
const derate = (outdoorC) => clamp(1 - Math.max(0, outdoorC - 35) * 0.015, 0.7, 1);
/** Cooling efficiency (kW of heat removed per kW of electricity) falls as the outside air warms. */
const cop = (outdoorC) => clamp(4.6 - 0.08 * (outdoorC - 20), 2.2, 4.6);

/** The MWC Doha week at the DECC on the demo calendar: yesterday the build-up, today and the next two days the show. */
export function showDayOf(ms, now = Date.now()) {
  const d = dohaDay(ms) - dohaDay(now);
  return d === -1 ? "build-up" : d >= 0 && d <= 2 ? `day ${d + 1}` : null;
}

/** Traffic at the DECC in Gbps before any surge: the halls fill from 09:00, peak after lunch and empty by 20:00. */
export function deccDemand(ms, now = Date.now()) {
  const day = showDayOf(ms, now);
  const h = dohaHour(ms);
  const base = 3 + 2 * bell(h, 14, 4);
  if (!day) return round(base + wobble(ms / 900_000) * 0.6, 1);
  const open = h >= 8 && h <= 20 ? 1 : 0.15;
  const scale = day === "build-up" ? 0.35 : 1;
  const keynote = day === "day 1" && h >= 9.75 && h <= 11 ? 26 : day === "day 2" && h >= 14 && h <= 15 ? 18 : 0;
  return round(Math.max(1, base + scale * (open * (16 + 140 * bell(h, 13.2, 2.9)) + keynote) + wobble(ms / 300_000) * 3), 1);
}

/** A rack row's load at a moment, as a share of its design load: mobile peaks in the evening, home broadband later. */
function rowLoad(profile, ms, now) {
  const h = dohaHour(ms);
  if (profile === "flat") return 0.86;
  if (profile === "mobile") return 0.74 + 0.14 * bell(h, 21, 3.5) + 0.05 * bell(h, 13, 3) + (showDayOf(ms, now)?.startsWith("day") ? 0.04 * bell(h, 13, 3) : 0);
  if (profile === "home") return 0.62 + 0.26 * bell(h, 21.5, 2.6);
  return 0;
}

/** The plant on a normal day: three cooling units on duty and one on standby, mains on, generators on standby. */
export function freshPlant(fuelL = 3480) {
  return { hallC: 22.1, cracs: { "CRAC-1": "running", "CRAC-2": "running", "CRAC-3": "running", "CRAC-4": "standby" }, standbyBlocked: false, mainsOn: true, gens: "standby", genFail: false, genAt: null, genTest: false, batteryPct: 100, fuelL, shedKw: 0, ventKwPerK: 0, surge: 1, wavelengths: 2, outage: null, outageAt: null, coolAt: null };
}

/**
 * One step of the plant's physics (pure apart from `p`, which it moves on): heat in from the racks, the walls and the sun;
 * heat out through the running cooling units (a controller holding 22 °C); the hall's thermal mass in between. Power:
 * mains or the generators run everything; without both the UPS batteries carry the IT load only (the cooling stops).
 */
export function plantStep(p, { outdoorC, itKw, daylight = false }, dtS, at) {
  if (!p.mainsOn && p.gens !== "running" && p.gens !== "failed" && !p.genFail && p.genAt != null && at >= p.genAt) p.gens = "running";
  const powered = p.mainsOn || p.gens === "running";
  const running = Object.values(p.cracs).filter((s) => s === "running").length;
  const capacityKw = powered ? running * COOLING.unitKw * derate(outdoorC) : 0;
  const load = p.outage ? 0 : Math.max(0, itKw - p.shedKw);
  const heatKw = load + COOLING.miscKw + Math.max(0, outdoorC - p.hallC) * COOLING.envelopeKwPerK + (daylight ? COOLING.solarKw : 0);
  const ventKw = p.ventKwPerK * Math.max(0, p.hallC - outdoorC);
  const coolingKw = Math.min(capacityKw, Math.max(0, heatKw + COOLING.kp * (p.hallC - HALL.setPointC)));
  p.hallC = clamp(p.hallC + ((heatKw - coolingKw - ventKw) * dtS) / COOLING.massKjPerK, 15, 48);
  if (!p.outage && p.hallC >= HALL.shutdownC) Object.assign(p, { outage: "thermal", outageAt: at });
  if (p.outage === "thermal" && !p.manualRestart) {
    if (p.hallC < HALL.recommendedC) {
      p.coolAt ??= at;
      if (at - p.coolAt >= 10 * MIN) Object.assign(p, { outage: null, outageAt: null, coolAt: null });
    } else p.coolAt = null;
  }
  const onBattery = !p.mainsOn && p.gens !== "running";
  if (onBattery) {
    p.batteryPct = Math.max(0, p.batteryPct - ((load * (1 + POWER.upsLoss) * dtS) / 3600 / POWER.batteryKwh) * 100);
    if (p.batteryPct <= 0 && !p.outage) Object.assign(p, { outage: "power", outageAt: at });
  } else {
    p.batteryPct = Math.min(100, p.batteryPct + (dtS / 3600) * 12);
    if (p.outage === "power") Object.assign(p, { outage: null, outageAt: null });
  }
  const coolingElecKw = coolingKw / cop(outdoorC);
  const totalKw = load * (1 + POWER.upsLoss) + (powered ? coolingElecKw + POWER.lightingKw : 0);
  if (p.gens === "running") p.fuelL = Math.max(0, p.fuelL - (totalKw * POWER.litresPerKwh * dtS) / 3600);
  else if (p.genTest) p.fuelL = Math.max(0, p.fuelL - (0.35 * totalKw * POWER.litresPerKwh * dtS) / 3600);
  if (p.gens === "running" && p.fuelL <= 0) p.gens = "failed";
  return { capacityKw, heatKw, coolingKw, itKw: load, totalKw, coolingElecKw, pue: load ? totalKw / load : null, marginPct: capacityKw ? ((capacityKw - heatKw) / capacityKw) * 100 : -100, onBattery };
}

let STRIKE_BANDS = null;
/** Foresight's calibration: each band of the permits' risk score with the strike rate it showed on past permits. */
export const calibrateStrikes = (bands) => {
  STRIKE_BANDS = Array.isArray(bands) && bands.length ? bands : null;
};
/** A permit's risk score as the chance its works strike the duct: the band's observed rate once calibrated. */
export const strikeChance = (risk) => {
  const r = Number(risk) || 0;
  const band = STRIKE_BANDS?.find((b) => r >= b.lo && r < b.hi);
  return band ? round(clamp(band.rate, 0.02, 0.6), 2) : round(clamp(0.04 + r * 0.35, 0.03, 0.4), 2);
};

/** Hours of generator running the tank holds at a load (kW). */
const autonomyH = (fuelL, totalKw) => (totalKw > 0 ? fuelL / (totalKw * POWER.litresPerKwh) : null);

const isGeneratorTest = (ms) => dohaWeekday(ms) === 4 && dohaHour(ms) >= 10 && dohaHour(ms) < 10.5;
// What a response does to the plant when it takes effect (a what-if's option run live).
const EFFECTS = {
  "start-standby": (p) => Object.assign(p, { standbyBlocked: false }, { cracs: { ...p.cracs, "CRAC-4": "running" } }),
  "repair-crac": (p, r) => {
    p.cracs = { ...p.cracs, [r.target]: "running" };
    if (Object.values(p.cracs).filter((s) => s === "running").length > 3) p.cracs["CRAC-4"] = "standby";
  },
  shed: (p) => Object.assign(p, { shedKw: 18 }),
  ventilate: (p) => Object.assign(p, { ventKwPerK: 6 }),
  "start-generator": (p) => Object.assign(p, { gens: "running", genFail: false }),
  "add-wavelength": (p) => Object.assign(p, { wavelengths: 3 }),
  "cap-wifi": (p) => Object.assign(p, { surge: Math.max(1, round(p.surge * 0.8, 2)) }),
  "surge-end": (p) => Object.assign(p, { surge: 1 }),
  // After a peak run ahead of time, the standby unit goes back to standby (if the duty units are all running).
  "return-standby": (p) => {
    if (["CRAC-1", "CRAC-2", "CRAC-3"].every((id) => p.cracs[id] === "running")) p.cracs = { ...p.cracs, "CRAC-4": "standby" };
  },
};

class BusinessTwin extends EventEmitter {
  #plant = freshPlant();
  #live = { energy: { day: null, kwh: 0, costQar: 0, co2Kg: 0 }, responses: [], runs: [], events: [], alarms: [], power: null };
  #history = [];
  #weather = { now: null, hourly: [], at: 0 };
  #timers = [];
  #last = null;
  #lastAt = 0;
  #savedAt = 0;
  #feeds = { A: true, B: true };
  #agg = { minute: -1, data: null };
  #sessions = new Map();
  #autonomy = null;
  #write = writeQueue(FILE, "business-twin");
  #ready = false;

  get enabled() {
    return industry.active().id === "telecom";
  }

  get ready() {
    return this.#ready;
  }

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) {
      if (data.plant) this.#plant = { ...freshPlant(), ...data.plant };
      if (data.live) this.#live = { ...this.#live, ...data.live, alarms: [] };
    }
    this.#backfill();
    this.#ready = true;
  }

  start() {
    if (this.#timers.length) return;
    this.#refreshWeather();
    this.#timers = [setInterval(() => this.#tick(), TICK_MS), setInterval(() => this.#refreshWeather(), 15 * MIN)];
    for (const t of this.#timers) t.unref?.();
  }

  stop() {
    for (const t of this.#timers) clearInterval(t);
    this.#timers = [];
  }

  #save() {
    this.#savedAt = Date.now();
    return this.#write(JSON.stringify({ version: 1, plant: this.#plant, live: { ...this.#live, alarms: [] } }, null, 1));
  }

  async #refreshWeather() {
    try {
      const [now, hourly] = await Promise.all([mapsServices.current(SITE_AT), mapsServices.hourly(SITE_AT, FORECAST_H)]);
      this.#weather = { now, hourly, at: Date.now() };
    } catch {
      // the climatology stands in
    }
  }

  /** The outdoor weather at a moment: now from the current conditions, ahead from the hourly forecast, else Doha's climate. */
  #weatherAt(ms) {
    const now = Date.now();
    const current = this.#weather.now;
    if (Math.abs(ms - now) < 20 * MIN && current?.temperatureC != null) return current;
    const list = this.#weather.hourly ?? [];
    if (ms > now && list.length && list[0].source === "azure-maps") {
      for (let i = 0; i < list.length - 1; i++) {
        const a = Date.parse(list[i].at);
        const b = Date.parse(list[i + 1].at);
        if (ms >= a && ms <= b) return { ...list[i], temperatureC: list[i].temperatureC + (list[i + 1].temperatureC - list[i].temperatureC) * ((ms - a) / (b - a)) };
      }
    }
    // Before the forecast starts (the last 24 hours) the climatology, pulled towards what Azure Maps measures now.
    const c = climate(ms);
    const bias = current?.source === "azure-maps" && current.temperatureC != null ? current.temperatureC - climate(now).temperatureC : 0;
    return { ...c, temperatureC: round(c.temperatureC + bias * Math.exp(-Math.abs(now - ms) / (6 * HOUR)), 1) };
  }

  /** The plant's inputs at a moment: the outdoor temperature and the IT load of the racks and the cages. */
  #inputs(ms, now = Date.now()) {
    const w = this.#weatherAt(ms);
    let itKw = this.#aggregates().cagesKw;
    for (const r of ROWS) itKw += r.kw * RACKS * rowLoad(r.profile, ms, now);
    const h = dohaHour(ms);
    return { outdoorC: w.temperatureC, humidity: w.humidity, itKw, daylight: h >= 6 && h < 17.5, weather: w };
  }

  #deccCapacity(p = this.#plant, feeds = this.#feeds) {
    return (feeds.A ? FEED_GBPS * Math.max(1, p.wavelengths - 1) : 0) + (feeds.B ? FEED_GBPS : 0);
  }

  #point(t, p, r, inp, now) {
    const gbps = deccDemand(t, now) * p.surge;
    const cap = this.#deccCapacity(p);
    return { t, hallC: round(p.hallC, 2), outdoorC: round(inp.outdoorC, 1), itKw: round(r.itKw, 1), coolingKw: round(r.coolingKw, 1), capacityKw: round(r.capacityKw, 1), marginPct: round(r.marginPct, 1), pue: round(r.pue, 2), batteryPct: round(p.batteryPct, 1), fuelPct: round((p.fuelL / POWER.fuelCapacityL) * 100, 1), deccGbps: round(gbps, 1), deccCapGbps: cap, deccUtilPct: cap ? round((gbps / cap) * 100, 0) : 100, outage: p.outage };
  }

  /** The last 24 hours, rebuilt from the model at startup: a cooling changeover yesterday afternoon is on the record. */
  #backfill() {
    const now = Date.now();
    const p = freshPlant(this.#plant.fuelL);
    const start = Math.floor((now - HISTORY_MS) / STEP_MS) * STEP_MS;
    const trip = (dohaDay(now) - 1) * DAY - 3 * HOUR + 15.67 * HOUR;
    this.#history = [];
    for (let t = start; t <= now; t += STEP_MS) {
      const tripped = t >= trip && t < trip + 95 * MIN;
      p.cracs = { "CRAC-1": "running", "CRAC-2": "running", "CRAC-3": tripped ? "failed" : "running", "CRAC-4": tripped && t >= trip + 5 * MIN ? "running" : "standby" };
      p.genTest = isGeneratorTest(t);
      const inp = this.#inputs(t, now);
      let r = null;
      for (let k = 0; k < 5; k++) r = plantStep(p, inp, 60, t + k * MIN);
      this.#history.push(this.#point(t, p, r, inp, now));
    }
    if (!this.#live.events.some((e) => e.kind === "changeover")) {
      this.#live.events = [
        { id: stableId("EV", `changeover:${dohaDay(trip)}`), kind: "changeover", at: iso(trip), title: "CRAC-3 tripped; standby CRAC-4 took over in 5 minutes", detail: "Compressor high-pressure fault. The hall peaked at 22.9 °C; Gulf MEP Services replaced a fan relay and CRAC-3 was back on duty 95 minutes later.", severity: "info" },
        ...this.#live.events,
      ].slice(0, 60);
    }
    if (this.#plant.hallC == null || !Number.isFinite(this.#plant.hallC)) this.#plant.hallC = p.hallC;
  }

  /** What QNBN's records say about the exchange: services, clients, cages, open tickets and orders (cached a minute). */
  #aggregates() {
    const minute = Math.floor(Date.now() / MIN);
    if (this.#agg.minute === minute && this.#agg.data) return this.#agg.data;
    const touches = (s, site) => s.aEnd === site || s.bEnd === site;
    let services = [];
    let tickets = [];
    let orders = [];
    let impact = null;
    try {
      services = qnbn.services({ limit: 100_000 }).items;
      tickets = qnbn.tickets({ status: "open", limit: 1000 }).items;
      orders = qnbn.orders({ status: "open", limit: 1000 }).items;
      impact = qnbn.impactOf(networkTwin.downSegments());
    } catch {
      services = [];
    }
    const live = services.filter((s) => ["active", "suspended", "pending"].includes(s.status));
    const here = live.filter((s) => touches(s, SITE_ID));
    const down = new Set(impact?.serviceIds ?? []);
    const ticketsBy = new Map();
    for (const t of tickets) ticketsBy.set(t.service, [...(ticketsBy.get(t.service) ?? []), t]);
    const sum = (list) => ({ services: list.length, mrcQar: Math.round(list.reduce((a, s) => a + (s.mrc ?? 0), 0)), critical: list.filter((s) => s.criticality === "critical").length, protected: list.filter((s) => s.protection?.length).length, down: list.filter((s) => down.has(s.id)).length, openTickets: list.reduce((a, s) => a + (ticketsBy.get(s.id)?.length ?? 0), 0) });
    const buildings = BUILDINGS.map((b) => {
      const mine = live.filter((s) => b.clients.includes(s.client) && (touches(s, SITE_ID) || (b.site && touches(s, b.site))));
      const products = {};
      for (const s of mine) products[s.product] = (products[s.product] ?? 0) + 1;
      return { id: b.id, ...sum(mine), products, serviceIds: mine.map((s) => s.id), tickets: mine.flatMap((s) => ticketsBy.get(s.id) ?? []).map((t) => ({ id: t.id, priority: t.priority, title: t.title, openedAt: t.openedAt })) };
    });
    const interconnect = new Set(["CO-CO", "COLO", "XC"]);
    const cages = CAGES.map(([id, short]) => {
      const mine = here.filter((s) => s.client === id && interconnect.has(s.product));
      const colo = mine.filter((s) => s.product === "COLO").length;
      const xc = mine.filter((s) => s.product === "XC").length;
      const coco = mine.filter((s) => s.product === "CO-CO").length;
      return { id: `CAGE-${short.split(" ")[0].toUpperCase()}`, client: id, short, name: CLIENT[id]?.name ?? short, racks: Math.max(1, colo), colo, crossConnects: xc, coreLinks: coco, mrcQar: Math.round(mine.reduce((a, s) => a + s.mrc, 0)), kw: round(2.5 + 3.5 * colo + 0.15 * (xc + coco), 1) };
    });
    const interconnects = here.filter((s) => interconnect.has(s.product));
    const recent = interconnects.filter((s) => s.activatedOn && Date.now() - Date.parse(s.activatedOn) < 90 * DAY).length;
    const pipeline = orders.filter((o) => (touches(o, SITE_ID) || o.aEnd === SITE_ID) && interconnect.has(o.product));
    const meetMe = { capacity: 2 * 576, used: Math.min(2 * 576, 960 + 2 * interconnects.length), pipelinePorts: 2 * pipeline.length, portsPerDay: round(Math.max(0.6, (2 * recent) / 90 + (2 * pipeline.length) / 30), 2) };
    const clients = [...new Set(here.map((s) => s.client))];
    const data = {
      ...sum(here),
      clients: clients.length,
      byClient: clients.map((id) => ({ id, name: CLIENT[id]?.name ?? id, short: CLIENT[id]?.short ?? id, sector: CLIENT[id]?.sector ?? null, ...sum(here.filter((s) => s.client === id)) })).sort((a, b) => b.mrcQar - a.mrcQar),
      buildings,
      cages,
      cagesKw: round(cages.reduce((a, c) => a + c.kw, 0), 1),
      meetMe,
      orders: orders.filter((o) => touches(o, SITE_ID)).map((o) => ({ id: o.id, client: o.client, clientName: o.clientName, product: o.product, title: o.title, stage: o.stage, committedAt: o.committedAt, atRisk: o.atRisk })),
      serviceIds: new Set(here.map((s) => s.id)),
      lite: here.map((s) => ({ id: s.id, mrc: s.mrc ?? 0, sla: s.sla, criticality: s.criticality })),
      downSet: down,
      impact,
    };
    this.#agg = { minute, data };
    return data;
  }

  #statesCache = { at: 0, value: null };
  /** The network twin's live state of the district's trunks, closures and sites (cached two seconds). */
  #states() {
    if (Date.now() - this.#statesCache.at < 2000 && this.#statesCache.value) return this.#statesCache.value;
    let value;
    try {
      value = networkTwin.states({ segments: TRUNK_IDS, sites: [SITE_ID, "SITE-DECC"], closures: DISTRICT_CLOSURES });
    } catch {
      value = { segments: {}, sites: {}, closures: {}, incidents: [] };
    }
    this.#statesCache = { at: Date.now(), value };
    return value;
  }

  #event(kind, title, detail = "", severity = "info", at = Date.now()) {
    const e = { id: newId("EV"), kind, at: iso(at), title, detail, severity };
    this.#live.events = [e, ...this.#live.events].slice(0, 60);
    this.emit("event", e);
    return e;
  }

  /** The network twin's power fault on West Bay CO is the plant's: mains lost and the generator failed to start. */
  #syncNetwork(now) {
    const st = this.#states();
    const site = st.sites[SITE_ID];
    const p = this.#plant;
    if (site?.status === "battery" && !this.#live.power) {
      this.#live.power = { since: iso(now), source: "network" };
      Object.assign(p, { mainsOn: false, gens: "failed", genFail: true, genAt: null });
      this.#event("power", "Mains lost and the generator did not start", "West Bay CO is on its UPS batteries: the IT load holds, the cooling has stopped.", "critical", now);
    } else if (site?.status !== "battery" && this.#live.power?.source === "network") {
      this.#live.power = null;
      Object.assign(p, { mainsOn: true, gens: "standby", genFail: false, genAt: null });
      this.#event("power", "Mains restored", "Kahramaa's feeder is back; the generators return to standby.", "info", now);
    }
    this.#feeds = { A: st.segments["WB-DECC-01"]?.status !== "cut", B: st.segments["MS-DECC-01"]?.status !== "cut" };
  }

  /** Responses chosen in a what-if take effect at their time (a standby unit started, a repair finished, a wavelength lit). */
  #applyResponses(now) {
    let changed = false;
    for (const r of this.#live.responses) {
      for (const fx of r.effects ?? []) {
        if (fx.done || Date.parse(fx.at) > now) continue;
        EFFECTS[fx.effect]?.(this.#plant, { target: r.target });
        fx.done = true;
        changed = true;
        this.#event("response", fx.title, `${r.optionTitle} · ${r.title}`, "info", now);
      }
      if (r.status === "running" && (r.effects ?? []).every((fx) => fx.done)) r.status = "done";
    }
    if (changed) this.#save();
  }

  /** Plant alarms: raised once when a threshold is crossed, cleared when it is back. */
  #checkAlarms(now) {
    const p = this.#plant;
    const last = this.#last ?? {};
    const want = [];
    if (p.hallC >= HALL.criticalC) want.push(["hall", "critical", `Equipment hall at ${round(p.hallC, 1)} °C: above the 32 °C allowable limit`]);
    else if (p.hallC >= HALL.alarmC) want.push(["hall", "alarm", `Equipment hall at ${round(p.hallC, 1)} °C and rising`]);
    else if (p.hallC >= HALL.recommendedC) want.push(["hall", "warning", `Equipment hall at ${round(p.hallC, 1)} °C: above the 27 °C recommended limit`]);
    for (const c of CRACS) if (p.cracs[c.id] === "failed") want.push([c.id, "alarm", `${c.id} failed${c.duty && p.cracs["CRAC-4"] !== "running" ? ": the standby unit has not taken over" : ""}`]);
    if (!p.mainsOn) want.push(["mains", p.gens === "running" ? "warning" : "critical", p.gens === "running" ? "On generator power: mains lost" : `On UPS batteries (${round(p.batteryPct, 0)}%): mains lost, generator not running`]);
    if (p.outage) want.push(["outage", "critical", p.outage === "thermal" ? "Thermal shutdown: the IP core switched itself off" : "Batteries exhausted: the exchange is dark"]);
    if (last.marginPct != null && last.marginPct < 5 && last.capacityKw > 0) want.push(["margin", "warning", `Cooling margin ${round(last.marginPct, 0)}%`]);
    const before = new Map(this.#live.alarms.map((x) => [x.key, x]));
    this.#live.alarms = want.map(([key, severity, text]) => before.get(key)?.text === text ? before.get(key) : { key, severity, text, since: before.get(key)?.since ?? iso(now) });
    for (const a of this.#live.alarms) if (!before.has(a.key)) this.#event("alarm", a.text, "", a.severity === "critical" ? "critical" : "warning", now);
  }

  #energy(now, r, dtS) {
    const day = dohaDay(now);
    const e = this.#live.energy;
    if (e.day !== day) Object.assign(e, { day, kwh: 0, costQar: 0, co2Kg: 0 });
    const kwh = (r.totalKw * dtS) / 3600;
    e.kwh += kwh;
    if (this.#plant.mainsOn) {
      e.costQar += kwh * POWER.tariffQar;
      e.co2Kg += kwh * POWER.co2KgPerKwh;
    }
  }

  #tick() {
    if (!this.#ready) return;
    const now = Date.now();
    const dtS = this.#lastAt ? clamp((now - this.#lastAt) / 1000, 0.5, 60) : TICK_MS / 1000;
    this.#lastAt = now;
    this.#syncNetwork(now);
    this.#applyResponses(now);
    this.#plant.genTest = isGeneratorTest(now);
    const inp = this.#inputs(now, now);
    const r = plantStep(this.#plant, inp, dtS, now);
    this.#last = { ...r, outdoorC: inp.outdoorC, weather: inp.weather };
    this.#energy(now, r, dtS);
    if (!this.#history.length || now - this.#history.at(-1).t >= STEP_MS) {
      this.#history.push(this.#point(now, this.#plant, r, inp, now));
      while (this.#history.length && now - this.#history[0].t > HISTORY_MS) this.#history.shift();
    }
    this.#checkAlarms(now);
    if (now - this.#savedAt > MIN) this.#save();
    this.emit("tick", this.live());
  }

  #lastStep() {
    if (this.#last) return this.#last;
    const now = Date.now();
    const inp = this.#inputs(now, now);
    const r = plantStep(structuredClone(this.#plant), inp, 0, now);
    return { ...r, outdoorC: inp.outdoorC, weather: inp.weather };
  }

  /** Every rack's inlet temperature, load, ports and alarms (a failed cooling unit warms its side of the hall first). */
  #racks(p = this.#plant, now = Date.now()) {
    const st = this.#states();
    const a = this.#aggregates();
    const failed = (id) => p.cracs[id] === "failed";
    const westDown = ["CRAC-1", "CRAC-2"].filter(failed).length;
    const eastDown = Math.max(0, ["CRAC-3"].filter(failed).length - (p.cracs["CRAC-4"] === "running" ? 1 : 0));
    const trunkFibres = [288, 288, 288, 336];
    const out = [];
    for (const r of ROWS) {
      for (let i = 0; i < RACKS; i++) {
        const id = `${r.row}${String(i + 1).padStart(2, "0")}`;
        const pos = i / (RACKS - 1);
        const seed = i * 3.1 + r.row.charCodeAt(0);
        const local = 1.7 * (westDown * (1 - pos) + eastDown * pos) - (p.cracs["CRAC-4"] === "running" && !failed("CRAC-3") ? 0.4 * pos : 0);
        const mid = 0.6 * (1 - Math.abs(i - 3.5) / 3.5);
        const inletC = r.kind === "odf" ? null : round(p.hallC + ROW_OFFSET[r.row] + mid + local + wobble(now / 30_000 + seed) * 0.25, 1);
        const kw = r.kw ? round(r.kw * rowLoad(r.profile, now, now) * (1 + wobble(seed) * 0.08) * (p.outage ? 0 : 1), 2) : 0;
        const degree = r.row === "A" ? (DEGREES[i] ?? null) : null;
        const seg = degree ? st.segments[degree] : null;
        let used;
        if (r.row === "A") used = Math.round(r.ports * clamp(degree ? 0.3 + (seg?.traffic ?? 50) / 180 : 0.28, 0.15, 0.92));
        else if (r.row === "D") used = i < 4 ? trunkFibres[i] : i < 6 ? Math.round(r.ports * (0.8 + 0.06 * (i - 4))) : Math.round(a.meetMe.used / 2 + (i === 7 ? 6 : -6));
        else used = Math.round(r.ports * (r.row === "B" ? 0.58 + 0.28 * (wobble(seed + 1) + 0.5) : 0.46 + 0.34 * (wobble(seed + 2) + 0.5)));
        used = clamp(used, 0, r.ports);
        const alarms = [];
        if (p.outage && r.kind !== "odf") alarms.push({ severity: "critical", text: p.outage === "thermal" ? "Thermal shutdown" : "No power" });
        if (seg?.status === "cut") alarms.push({ severity: "critical", text: `Loss of signal on degree ${i + 1} (${degree})` });
        else if (seg?.status === "degraded") alarms.push({ severity: "warning", text: `Optical power falling on ${degree}` });
        if (inletC != null) {
          if (inletC >= HALL.criticalC) alarms.push({ severity: "critical", text: `Inlet ${inletC} °C (allowable limit 32 °C)` });
          else if (inletC >= HALL.alarmC) alarms.push({ severity: "alarm", text: `Inlet ${inletC} °C` });
          else if (inletC >= HALL.recommendedC) alarms.push({ severity: "warning", text: `Inlet ${inletC} °C (recommended limit 27 °C)` });
        }
        if (r.row === "D" && i >= 6 && used / r.ports > 0.92) alarms.push({ severity: "warning", text: `Meet-me frame ${Math.round((used / r.ports) * 100)}% full` });
        const rank = { critical: 3, alarm: 2, warning: 1 };
        const worst = alarms.reduce((w, x) => (rank[x.severity] > (rank[w] ?? 0) ? x.severity : w), null);
        out.push({ id, row: r.row, kind: r.kind, label: r.label, index: i, inletC, kw, ports: r.ports, used, unit: r.unit, utilPct: Math.round((used / r.ports) * 100), degree, status: worst ?? "ok", alarms });
      }
    }
    return out;
  }

  /** The people of the twin and what they are doing now (a response in flight sends someone somewhere). */
  #people() {
    const st = this.#states();
    const cut = st.incidents.find((i) => i.kind === "cut" || i.kind === "dig");
    const mep = this.#live.responses.find((r) => r.status === "running" && r.people?.includes("c_mep_contractor"));
    return PEOPLE.map(([key, place]) => {
      const c = contactOf(key);
      if (!c) return null;
      let where = place;
      let doing = { noc: "On duty in the NOC", plant: "Checking the plant rounds", depot: "At the field depot", decc: "In the DECC's network room", away: "At the workshop in the Industrial Area" }[place];
      if (cut && (key === "c_duty_engineer" || key === "c_splicing_lead")) [where, doing] = ["field", `On the way to ${cut.target}${cut.km != null ? ` at ${cut.km} km` : ""}`];
      if (mep && key === "c_mep_contractor") [where, doing] = [Date.now() >= Date.parse(mep.arriveAt ?? 0) ? "plant" : "road", Date.now() >= Date.parse(mep.arriveAt ?? 0) ? "Repairing the cooling unit" : `On the way, arriving ${hhmm(Date.parse(mep.arriveAt))}`];
      return { key, name: c.name, role: c.role, organisation: c.organisation ?? null, where, doing };
    }).filter(Boolean);
  }

  /** The compact live values (every five seconds). */
  live() {
    const now = Date.now();
    const p = this.#plant;
    const r = this.#lastStep();
    const cap = this.#deccCapacity(p);
    const gbps = round(deccDemand(now, now) * p.surge, 1);
    return { at: iso(now), clock: hotelClock.hhmm(), hallC: round(p.hallC, 2), outdoorC: round(r.outdoorC, 1), itKw: round(r.itKw, 1), coolingKw: round(r.coolingKw, 1), capacityKw: round(r.capacityKw, 1), marginPct: round(r.marginPct, 1), pue: round(r.pue, 2), batteryPct: round(p.batteryPct, 1), fuelPct: round((p.fuelL / POWER.fuelCapacityL) * 100, 1), mainsOn: p.mainsOn, gens: p.gens, cracs: p.cracs, outage: p.outage, decc: { gbps, capacityGbps: cap, utilPct: cap ? round((gbps / cap) * 100, 0) : 100 } };
  }

  /** The whole twin for the 3D view: the district, the exchange, the plant, the people, live figures and what is happening. */
  view() {
    const now = Date.now();
    const a = this.#aggregates();
    const st = this.#states();
    const p = this.#plant;
    const r = this.#lastStep();
    const fullKw = r.itKw * (1 + POWER.upsLoss) + r.itKw / cop(r.outdoorC) + POWER.lightingKw;
    const cap = this.#deccCapacity(p);
    const gbps = round(deccDemand(now, now) * p.surge, 1);
    const permits = this.#permits(now);
    const buildings = BUILDINGS.map((b) => {
      const g = a.buildings.find((x) => x.id === b.id);
      const feedDown = b.feeds ? b.feeds.filter((f) => st.segments[f]?.status === "cut") : [];
      const health = p.outage || (b.feeds && feedDown.length === b.feeds.length) || g.down > 0 ? "down" : feedDown.length || g.openTickets ? "watch" : "ok";
      return { ...b, clientNames: b.clients.map((id) => CLIENT[id]?.short ?? id), services: g.services, mrcQar: g.mrcQar, critical: g.critical, protected: g.protected, down: p.outage ? g.services : g.down, openTickets: g.openTickets, tickets: g.tickets.slice(0, 4), products: g.products, feedsDown: feedDown, health };
    });
    const trunks = TRUNKS.map((t) => ({ ...t, ...(st.segments[t.id] ?? {}) }));
    const closures = DISTRICT_CLOSURES.map((id) => st.closures[id]).filter(Boolean);
    const people = this.#people();
    const sensors = 32 * 3 + CRACS.length * 4 + 2 * 6 + 14;
    const energy = { itKw: round(r.itKw, 1), totalKw: round(r.totalKw, 1), coolingElecKw: round(r.coolingElecKw, 1), pue: round(r.pue, 2), todayKwh: Math.round(this.#live.energy.kwh), costTodayQar: Math.round(this.#live.energy.costQar), co2TodayKg: Math.round(this.#live.energy.co2Kg) };
    let peak = null;
    for (let t = Math.ceil(now / HOUR) * HOUR + 30 * MIN; t < now + FORECAST_H * HOUR; t += HOUR) {
      const g = deccDemand(t, now) * p.surge;
      if (!peak || g > peak.g) peak = { t, g };
    }
    const field = fieldView({
      now,
      weather: r.weather ?? climate(now),
      plant: { mainsOn: p.mainsOn, gens: p.gens, batteryPct: p.batteryPct, outage: p.outage },
      energy,
      history: this.#history.slice(-16),
      segments: st.segments,
      trunks,
      closures,
      incidents: st.incidents,
      permits,
      people,
      buildings,
      exchangeSensors: sensors,
      plantAlarms: this.#live.alarms.length,
      deccLoad: (ms) => (deccDemand(ms, now) * p.surge) / 200,
      nextPeak: peak && peak.g > 60 ? peak.t : null,
    });
    return {
      enabled: this.enabled,
      at: iso(now),
      clock: hotelClock.hhmm(),
      site: { id: SITE_ID, name: "West Bay central office", short: "West Bay CO", detail: "Doha core ring hub · DWDM · 3 x 288-fibre trunks · meet-me room for the operators and clouds", latlon: SITE_AT },
      weather: { ...(r.weather ?? climate(now)), source: r.weather?.source ?? "climatology" },
      business: { services: a.services, mrcQar: a.mrcQar, clients: a.clients, critical: a.critical, protected: a.protected, down: p.outage ? a.services : a.down, openTickets: a.openTickets, topClients: a.byClient.slice(0, 10).map(({ serviceIds, ...c }) => c), orders: a.orders.slice(0, 12), ordersInFlight: a.orders.length },
      district: {
        buildings,
        trunks,
        closures,
        permits,
        depot: { at: DEPOT_AT, vans: 6, out: people.filter((x) => x.where === "field").length ? 2 : 0 },
      },
      exchange: {
        rows: ROWS.map(({ row, kind, label, unit }) => ({ row, kind, label, unit })),
        racks: this.#racks(p, now),
        cracs: CRACS.map((c) => ({ ...c, state: p.cracs[c.id], capacityKw: round(COOLING.unitKw * derate(r.outdoorC), 1) })),
        cages: a.cages,
        meetMe: { ...a.meetMe, freePorts: a.meetMe.capacity - a.meetMe.used, daysToFull: round((a.meetMe.capacity - a.meetMe.used - a.meetMe.pipelinePorts) / a.meetMe.portsPerDay, 0) },
        hall: { tempC: round(p.hallC, 2), ...HALL, capacityKw: round(r.capacityKw, 1), heatKw: round(r.heatKw, 1), coolingKw: round(r.coolingKw, 1), marginPct: round(r.marginPct, 1), standbyBlocked: p.standbyBlocked, shedKw: p.shedKw },
        power: { mainsOn: p.mainsOn, feeder: "Kahramaa 11 kV ring (two incomers)", ups: [{ id: "UPS-A", kva: 500 }, { id: "UPS-B", kva: 500 }], batteryPct: round(p.batteryPct, 1), batteryMin: Math.round((((POWER.batteryKwh * p.batteryPct) / 100) / Math.max(1, r.itKw * (1 + POWER.upsLoss))) * 60), gens: p.gens, genTest: p.genTest, fuelL: Math.round(p.fuelL), fuelPct: round((p.fuelL / POWER.fuelCapacityL) * 100, 1), autonomyH: round(autonomyH(p.fuelL, fullKw), 0), policyH: POWER.policyH, outage: p.outage },
        energy,
        sensors: field.sensors.total,
      },
      mwc: { name: "MWC Doha", venue: "DECC", showDay: showDayOf(now, now), gbps, capacityGbps: cap, utilPct: cap ? round((gbps / cap) * 100, 0) : 100, surge: p.surge, wavelengths: p.wavelengths, feeds: this.#feeds },
      incidents: st.incidents.map((i) => ({ id: i.id, kind: i.kind, label: i.label, target: i.target, title: i.title, at: i.at, km: i.km ?? null, missionId: i.missionId ?? null, runbook: i.runbook ?? null })),
      alarms: this.#live.alarms,
      responses: this.#live.responses.slice(0, 8),
      events: this.#live.events.slice(0, 14),
      people,
      field,
      pdm: this.#pdm(),
    };
  }

  /** The autonomy policy (given by the server at start: autonomy's own imports reach back to the twin). */
  useAutonomy(autonomy) {
    this.#autonomy = autonomy;
  }

  /** A person (or Foresight's autopilot) sends the agents to fix what the AI predicts will fail: one mission per asset. */
  async maintain(signalId) {
    if (!this.#autonomy) throw Object.assign(new Error("Autonomous operations are not running"), { status: 503 });
    const d = await this.#autonomy.actNow(signalId);
    return { missionId: d?.missionId ?? null, statusText: d?.statusText ?? (d?.missionId ? "Mission started" : "Started") };
  }

  /**
   * The network plant's predictive maintenance: what the AI sees wearing out days ahead in the central office's cooling
   * and power and in the fibre, what the policy does about it and the agents' missions.
   */
  #pdm() {
    let assets;
    let insights;
    try {
      assets = fleet.view().assets.filter((x) => x.network);
      insights = new Map(fleet.insights().filter((i) => i.network).map((i) => [i.assetId, i]));
    } catch (error) {
      console.warn("[btwin] predictive maintenance unavailable:", error.message);
      return null;
    }
    if (!assets.length) return null;
    const policy = this.#autonomy?.policy ?? null;
    const items = assets
      .filter((x) => insights.has(x.id) || x.repaired || x.mission)
      .map((x) => {
        // A fixed asset's prediction is gone from the models: its mission keeps what the job cost and what it saved.
        const i = insights.get(x.id) ?? (x.repaired ? workflows.get(x.repaired.missionId)?.data?.insight : null);
        return {
          id: x.id,
          signalId: `pm-${x.id}`,
          name: x.name,
          classLabel: x.classLabel,
          system: x.system,
          zone: x.zone,
          entity: x.entity,
          sensors: x.sensors,
          state: x.state,
          metric: x.metric,
          history: x.history.slice(-14),
          forecast: (x.forecast ?? []).slice(0, 12).map(({ day, value, low, high }) => ({ day, value, low, high })),
          rulDays: x.rulDays,
          failureProb: x.failureProb,
          confidence: x.confidence,
          health: x.health,
          trendPerDay: x.trendPerDay,
          title: x.repaired ? x.name : (i?.title ?? x.story?.title ?? x.name),
          recommendation: i?.recommendation ?? null,
          window: i?.action.window ?? null,
          vendor: i?.action.vendor ?? null,
          engineer: i ? (CONTACTS[i.contact]?.name ?? null) : null,
          costQar: i?.action.costQar ?? null,
          valueQar: i?.valueQar ?? null,
          severity: i?.severity ?? null,
          mission: x.mission,
          repaired: x.repaired,
          decision: this.#autonomy?.decisionFor(`pm-${x.id}`) ?? null,
        };
      })
      .sort((p, q) => Number(Boolean(p.repaired)) - Number(Boolean(q.repaired)) || (p.rulDays ?? 99) - (q.rulDays ?? 99));
    const open = items.filter((x) => !x.repaired);
    return {
      assets: assets.length,
      sensors: assets.reduce((s, x) => s + x.sensors, 0),
      healthy: assets.filter((x) => x.state === "ok").length,
      atRisk: open.length,
      valueAtStakeQar: open.filter((x) => !x.mission).reduce((s, x) => s + (x.valueQar ?? 0), 0),
      items,
      others: assets.filter((x) => !items.some((y) => y.id === x.id)).map((x) => ({ id: x.id, name: x.name, classLabel: x.classLabel, health: x.health, metric: { label: x.metric.label, value: x.metric.value, unit: x.metric.unit, digits: x.metric.digits } })),
      policy: policy ? { enabled: policy.enabled, spendLimitQar: policy.spendLimitQar, minConfidence: policy.minConfidence, predictive: policy.sources?.predictive !== false } : null,
    };
  }

  /** Dig permits on the district's trunks that are active or start within three days. */
  #permits(now = Date.now()) {
    let list = [];
    try {
      list = qnbn.permits();
    } catch {
      list = [];
    }
    const fixed = (NETWORK.permits ?? []).filter((x) => TRUNK_IDS.includes(x.segment));
    const live = list.filter((x) => TRUNK_IDS.includes(x.segment) && Date.parse(x.endsAt) > now && Date.parse(x.startsAt) < now + 3 * DAY);
    const seen = new Set();
    return [...live, ...fixed]
      .filter((x) => !seen.has(x.id) && seen.add(x.id))
      .slice(0, 8)
      .map((x) => ({ id: x.id, holder: x.holder, segment: x.segment, km: x.km ?? null, risk: x.risk ?? null, startsAt: x.startsAt ?? null, endsAt: x.endsAt ?? null, state: x.state ?? "active" }));
  }

  #fc = null;
  /** The next 72 hours, hour by hour, from the plant's state now: the hall, the cooling margin, the DECC's traffic, fuel. */
  forecast() {
    const now = Date.now();
    if (this.#fc && now - this.#fc.at < 60_000) return this.#fc.value;
    const p = structuredClone(this.#plant);
    const pending = this.#live.responses.flatMap((r) => (r.effects ?? []).filter((fx) => !fx.done).map((fx) => ({ at: Date.parse(fx.at), effect: fx.effect, target: r.target, done: false })));
    const points = [];
    let t = now;
    let r = null;
    for (let h = 1; h <= FORECAST_H; h++) {
      const end = now + h * HOUR;
      while (t < end) {
        for (const fx of pending) {
          if (fx.done || fx.at > t) continue;
          EFFECTS[fx.effect]?.(p, fx);
          fx.done = true;
        }
        const dt = Math.min(5 * MIN, end - t);
        p.genTest = isGeneratorTest(t);
        r = plantStep(p, this.#inputs(t, now), dt / 1000, t);
        t += dt;
      }
      const inp = this.#inputs(end, now);
      const pt = this.#point(end, p, r, inp, now);
      const k = h / FORECAST_H;
      points.push({ ...pt, hallLo: round(pt.hallC - (0.15 + 0.6 * k), 2), hallHi: round(pt.hallC + (0.15 + 0.6 * k), 2), outdoorLo: round(pt.outdoorC - (0.8 + 1.6 * k), 1), outdoorHi: round(pt.outdoorC + (0.8 + 1.6 * k), 1), marginLo: round(pt.marginPct - (2 + 6 * k), 1), deccLo: round(pt.deccGbps * (0.92 - 0.06 * k), 1), deccHi: round(pt.deccGbps * (1.08 + 0.1 * k), 1), weather: inp.weather?.source ?? "climatology", showDay: showDayOf(end, now) });
    }
    const value = { from: iso(now), hours: FORECAST_H, weatherSource: points[0]?.weather ?? "climatology", points };
    this.#fc = { at: now, value };
    return value;
  }

  /** The time machine: the last 24 hours as recorded, the next 72 as forecast, and the events on both sides of now. */
  timeline() {
    const f = this.forecast();
    return { now: iso(Date.now()), history: this.#history.map((x) => ({ ...x, t: iso(x.t) })), forecast: f.points.map((x) => ({ ...x, t: iso(x.t) })), weatherSource: f.weatherSource, events: this.#live.events.slice(0, 40), predictions: this.predictions(), limits: HALL, policyH: POWER.policyH };
  }

  /**
   * What the twin expects in the next 72 hours, each with its likelihood, its drivers, what is at stake and the next best
   * action (a runbook, a what-if to rehearse first, or a request for the AI Orchestrator).
   */
  predictions() {
    if (!this.enabled || !this.#ready) return [];
    const now = Date.now();
    const f = this.forecast().points;
    const a = this.#aggregates();
    const st = this.#states();
    const p = this.#plant;
    const r = this.#lastStep();
    const out = [];
    const add = (x) => out.push({ source: "3D Digital Twin", site: SITE_ID, ...x, id: stableId("FX", `${x.kind}:${x.entity?.id ?? ""}:${dohaDay(Date.parse(x.at))}`) });
    const atStake = (hours) => Math.round(a.mrcQar * (hours / 730));

    // 1. Cooling margin over the next three days (weather and load ahead).
    const worst = f.reduce((w, x) => (x.marginLo < w.marginLo ? x : w), f[0]);
    if (worst && worst.marginLo < 18) {
      const spare = Math.round(worst.capacityKw - worst.itKw - COOLING.miscKw);
      add({
        kind: "cooling-margin",
        severity: worst.marginLo < 5 ? "critical" : worst.marginLo < 12 ? "warning" : "watch",
        at: iso(worst.t),
        title: `Cooling margin down to ${Math.max(0, Math.round(worst.marginLo))}% ${whenText(worst.t, now)}`,
        detail: `${worst.outdoorC} °C outside (${worst.weather === "azure-maps" ? "Azure Maps forecast" : "Doha's climate"}) and ${worst.itKw} kW of IT load leave about ${spare} kW of spare cooling. If a duty unit trips then, the hall passes 27 °C in under an hour.`,
        probability: round(clamp((18 - worst.marginLo) / 20 + 0.25, 0.2, 0.92), 2),
        confidence: worst.weather === "azure-maps" ? 0.82 : 0.64,
        impact: { services: a.services, clients: a.clients, mrcQar: a.mrcQar, valueQar: atStake(3) },
        drivers: [
          { label: `Outside air ${worst.outdoorC} °C`, effect: "+", weight: round(clamp((worst.outdoorC - 28) / 14, 0.1, 1), 2) },
          { label: `IT load ${worst.itKw} kW${worst.showDay?.startsWith("day") ? " (MWC traffic)" : ""}`, effect: "+", weight: 0.45 },
          { label: p.cracs["CRAC-4"] === "standby" ? "CRAC-4 on standby (N+1)" : "No standby unit", effect: p.cracs["CRAC-4"] === "standby" ? "-" : "+", weight: 0.3 },
        ],
        owner: "operations",
        nba: { title: "Rehearse a cooling-unit trip at the peak, then pre-cool the hall and put CRAC-4 on duty", kind: "whatif", scenario: { scenario: "cooling", target: "CRAC-2" }, runbook: COOLING_RUNBOOK },
        entity: { kind: "plant", id: "cooling" },
      });
    }

    // 2. MWC Doha: the DECC's feeds at the peak of each show day.
    const peaks = new Map();
    for (const x of f) {
      if (!x.showDay?.startsWith("day")) continue;
      const d = dohaDay(x.t);
      if (!peaks.has(d) || x.deccUtilPct > peaks.get(d).deccUtilPct) peaks.set(d, x);
    }
    const decc = a.buildings.find((b) => b.id === "B-DECC");
    for (const x of peaks.values()) {
      if (x.deccUtilPct < 72) continue;
      add({
        kind: "decc-capacity",
        severity: x.deccUtilPct >= 95 ? "critical" : x.deccUtilPct >= 82 ? "warning" : "watch",
        at: iso(x.t),
        title: `MWC Doha ${x.showDay}: the DECC's feeds reach ${x.deccUtilPct}% ${whenText(x.t, now)}`,
        detail: `${x.deccGbps} Gbps forecast at the peak (up to ${x.deccHi} Gbps) on ${x.deccCapGbps} Gbps lit across feed A (West Bay CO) and feed B (Msheireb CO). A keynote surge of 40% would congest the venue.`,
        probability: round(clamp((x.deccUtilPct - 60) / 45, 0.25, 0.9), 2),
        confidence: 0.74,
        impact: { services: decc?.services ?? 0, clients: 3, mrcQar: decc?.mrcQar ?? 0, valueQar: 38_000 },
        drivers: [
          { label: `Show ${x.showDay}: halls full from 09:00, peak after lunch`, effect: "+", weight: 0.6 },
          { label: x.showDay === "day 2" ? "Keynote at 14:00 (8K streams)" : x.showDay === "day 1" ? "Opening keynote 09:45-11:00" : "Exhibition traffic", effect: "+", weight: 0.35 },
          { label: `${p.wavelengths} x 100G lit on two diverse feeds`, effect: "-", weight: 0.4 },
        ],
        owner: "x_lina",
        nba: { title: "Light a second 100G wavelength on feed A tonight (Lina agrees it with GSMA, Ziad books the night crew)", kind: "whatif", scenario: { scenario: "surge", target: "B-DECC" }, runbook: RUNBOOK.surge },
        entity: { kind: "building", id: "B-DECC" },
      });
    }

    // 3. Generator fuel against the 72-hour policy.
    const fullKw = r.itKw * (1 + POWER.upsLoss) + r.itKw / cop(r.outdoorC) + POWER.lightingKw;
    const hours = autonomyH(p.fuelL, fullKw);
    if (hours != null && hours < POWER.policyH + 12) {
      add({
        kind: "fuel",
        severity: hours < POWER.policyH ? "warning" : "watch",
        at: iso(now + 10 * MIN),
        title: hours < POWER.policyH ? `Generator fuel covers ${Math.round(hours)} hours: under the ${POWER.policyH}-hour policy` : `Generator fuel close to the ${POWER.policyH}-hour policy (${Math.round(hours)} hours)`,
        detail: `${Math.round(p.fuelL).toLocaleString("en-US")} litres in the 12,000-litre tank. At the full exchange load with cooling (${Math.round(fullKw)} kW) the generators burn about ${Math.round(fullKw * POWER.litresPerKwh)} litres an hour.`,
        probability: 0.97,
        confidence: 0.95,
        impact: { services: a.services, clients: a.clients, mrcQar: a.mrcQar, valueQar: Math.round(4000 * POWER.dieselQarPerL) },
        drivers: [
          { label: `Tank at ${round((p.fuelL / POWER.fuelCapacityL) * 100, 0)}%`, effect: "+", weight: 0.7 },
          { label: "Weekly generator test on Thursday 10:00", effect: "+", weight: 0.15 },
          { label: `Full load ${Math.round(fullKw)} kW (hot afternoons need more cooling)`, effect: "+", weight: 0.25 },
        ],
        owner: "x_ziad",
        nba: { title: "Order 4,000 litres of diesel for delivery today", kind: "orchestrator", request: `Ziad: order 4,000 litres of diesel for West Bay CO's generator tank (it is at ${round((p.fuelL / POWER.fuelCapacityL) * 100, 0)}%, ${Math.round(hours)} hours of autonomy against our ${POWER.policyH}-hour policy) for delivery today before 18:00. Get the duty NOC manager's approval if it is above your limit, and tell the central office facilities manager when it is booked.` },
        entity: { kind: "plant", id: "fuel" },
      });
    }

    // 4. The meet-me room's frames filling up with cross-connect orders.
    const mm = a.meetMe;
    const days = (mm.capacity - mm.used - mm.pipelinePorts) / mm.portsPerDay;
    if (days < 120) {
      add({
        kind: "meet-me",
        severity: days < 30 ? "warning" : "watch",
        at: iso(now + Math.max(1, days) * DAY),
        title: `Meet-me frames full in about ${Math.max(1, Math.round(days))} days`,
        detail: `${mm.used} of ${mm.capacity} ports used and ${mm.pipelinePorts} more booked by open orders; operators and clouds add about ${mm.portsPerDay} ports a day. A 144-port extension takes about three weeks to deliver and fit.`,
        probability: round(clamp(1 - days / 150, 0.3, 0.9), 2),
        confidence: 0.71,
        impact: { services: 0, clients: CAGES.length, mrcQar: a.cages.reduce((s, c) => s + c.mrcQar, 0), valueQar: 64_000 },
        drivers: [
          { label: `${mm.pipelinePorts / 2} interconnect orders open`, effect: "+", weight: 0.45 },
          { label: `${mm.portsPerDay} ports a day over 90 days`, effect: "+", weight: 0.4 },
          { label: "Three-week lead time for an extension", effect: "+", weight: 0.3 },
        ],
        owner: "frontoffice",
        nba: { title: "Order a 144-port meet-me ODF extension now", kind: "orchestrator", request: "Ziad: order a 144-port ODF extension for West Bay CO's meet-me room (frames D07 and D08 are nearly full) and book the installation for three weeks' time. Reem: check the committed dates of the open cross-connect orders against it and tell me which clients to warn." },
        entity: { kind: "rack", id: "D07" },
      });
    }

    // 5. Excavations on the district's trunks in the next three days (the two riskiest).
    for (const permit of this.#permits(now).filter((x) => x.startsAt && x.risk != null).sort((x, y) => y.risk - x.risk).slice(0, 2)) {
      const starts = Date.parse(permit.startsAt);
      if (starts > now + 3 * DAY || Date.parse(permit.endsAt) < now) continue;
      const seg = st.segments[permit.segment];
      add({
        kind: "dig",
        severity: strikeChance(permit.risk) >= 0.25 ? "warning" : "watch",
        at: iso(Math.max(now + 5 * MIN, starts)),
        title: `${permit.holder} digging on ${permit.segment} ${starts > now ? whenText(starts, now) : "now"}: ${Math.round(strikeChance(permit.risk) * 100)}% chance of a strike`,
        detail: `Permit ${permit.id}${permit.km != null ? ` at ${permit.km} km` : ""}; ${seg?.circuits ?? "several"} circuits ride ${permit.segment} (${seg?.critical ?? 0} critical). DAS listens along the duct.`,
        probability: strikeChance(permit.risk),
        confidence: 0.68,
        impact: { services: seg?.circuits ?? 0, clients: null, mrcQar: null, valueQar: 120_000 },
        drivers: [
          { label: `Works ${permit.km != null ? `${permit.km} km out` : "on the route"}`, effect: "+", weight: round(permit.risk, 2) },
          { label: `${permit.segment}: ${seg?.fibres ?? "?"} fibres`, effect: "+", weight: 0.3 },
          { label: "DAS monitoring on the duct", effect: "-", weight: 0.35 },
        ],
        owner: "x_basel",
        nba: { title: "Mark the duct with the contractor before the works start", kind: "whatif", scenario: { scenario: "dig", target: permit.segment }, runbook: RUNBOOK.dig },
        entity: { kind: "trunk", id: permit.segment },
      });
    }

    // 6. Cables already degrading, and closures taking in water.
    for (const seg of Object.values(st.segments).filter((s) => s.status === "degraded")) {
      add({ kind: "degrade", severity: "warning", at: iso(now + 36 * HOUR), title: `${seg.id} likely to fail in about 36 hours`, detail: `Loss at ${seg.lossDbPerKm} dB/km and rising: a stressed splice or a crushed duct.`, probability: 0.7, confidence: 0.7, impact: { services: seg.circuits, clients: null, mrcQar: null, valueQar: 90_000 }, drivers: [{ label: "OTDR loss trend", effect: "+", weight: 0.8 }], owner: "operations", nba: { title: "Book the overnight re-splice", kind: "runbook", runbook: RUNBOOK.degrade, text: `WARNING · OTDR trend: loss on ${seg.id} rising (${seg.lossDbPerKm} dB/km). Fibre degrading: re-splice before it breaks.` }, entity: { kind: "trunk", id: seg.id } });
    }
    const rain = f.find((x) => x.weather === "azure-maps" && (this.#weather.hourly ?? []).some((w) => w.precipitationProbability >= 40));
    for (const c of Object.values(st.closures).filter((x) => x.status === "water" || (rain && x.humidity > 55))) {
      add({ kind: "water", severity: c.status === "water" ? "warning" : "watch", at: iso(c.status === "water" ? now + 6 * HOUR : Date.parse(rain?.t ? iso(rain.t) : iso(now + DAY))), title: `Splice closure ${c.id} at risk of water`, detail: `Humidity ${c.humidity}% in ${c.manhole} on ${c.segment}${rain ? "; rain is forecast" : ""}.`, probability: c.status === "water" ? 0.8 : 0.3, confidence: 0.6, impact: { services: null, clients: null, mrcQar: null, valueQar: 25_000 }, drivers: [{ label: `Humidity ${c.humidity}%`, effect: "+", weight: 0.6 }], owner: "x_ziad", nba: { title: "Book a crew to reseal the closure tonight", kind: "runbook", runbook: RUNBOOK.water, text: `MINOR ALERT · IoT: humidity ${c.humidity}% in splice closure ${c.id} (${c.manhole}). Re-enter and reseal before the fibres fail.` }, entity: { kind: "closure", id: c.id } });
    }
    const rank = { critical: 0, warning: 1, watch: 2 };
    return out.sort((x, y) => rank[x.severity] - rank[y.severity] || Date.parse(x.at) - Date.parse(y.at));
  }

  /** The what-ifs the twin can rehearse, with the targets each accepts. */
  scenarios() {
    const trunks = TRUNKS.filter((t) => t.id !== "MS-DECC-01").map((t) => ({ id: t.id, label: `${t.id} · ${t.toward}` }));
    return [
      { id: "cooling", title: "A cooling unit trips and the standby does not start", targets: CRACS.filter((c) => c.duty).map((c) => ({ id: c.id, label: `${c.id} (${c.side} side of the hall)` })), default: "CRAC-2" },
      { id: "power", title: "Mains lost and the generator fails to start", targets: [{ id: SITE_ID, label: "West Bay CO" }], default: SITE_ID },
      { id: "cut", title: "A trunk is cut next to the exchange", targets: trunks, default: "WB-MS-01" },
      { id: "surge", title: "MWC Doha keynote surge at the DECC", targets: [{ id: "B-DECC", label: "DECC · MWC Doha" }], default: "B-DECC" },
      { id: "dig", title: "An excavator digs next to a trunk", targets: trunks, default: "WB-MS-01" },
    ];
  }

  /** The plant run forward in a sandbox: the live plant copied, `setup` applied, effects at their minutes. */
  #runPlant({ setup, effects = [], minutes, stepS = 30 }) {
    const start = Date.now();
    const p = structuredClone(this.#plant);
    setup(p);
    p.manualRestart = true;
    const queue = effects.map((e) => ({ ...e, at: start + e.afterMin * MIN })).sort((x, y) => x.at - y.at);
    const series = [];
    const marks = {};
    let peakC = p.hallC;
    let outageMin = 0;
    let minBattery = p.batteryPct;
    for (let t = start, i = 0; t <= start + minutes * MIN; t += stepS * 1000, i++) {
      while (queue.length && queue[0].at <= t) {
        const e = queue.shift();
        EFFECTS[e.effect]?.(p, e);
      }
      const r = plantStep(p, this.#inputs(t), stepS, t);
      peakC = Math.max(peakC, p.hallC);
      minBattery = Math.min(minBattery, p.batteryPct);
      if (p.outage) outageMin += stepS / 60;
      for (const [k, limit] of [["27", HALL.recommendedC], ["30", HALL.alarmC], ["32", HALL.criticalC], ["35", HALL.shutdownC]]) if (marks[k] == null && p.hallC >= limit) marks[k] = Math.round((t - start) / MIN);
      if (i % Math.max(1, Math.round(120 / stepS)) === 0) series.push({ min: Math.round((t - start) / MIN), hallC: round(p.hallC, 2), capacityKw: round(r.capacityKw, 0), heatKw: round(r.heatKw, 0), batteryPct: round(p.batteryPct, 1), outage: p.outage });
    }
    return { series, marks, peakC: round(peakC, 1), outageMin: Math.round(outageMin), minBattery: round(minBattery, 0) };
  }

  /** What the exchange going dark for `minutes` costs: revenue for the time and the SLA credits it triggers. */
  #darkCost(minutes) {
    const a = this.#aggregates();
    if (!minutes) return { services: 0, critical: 0, clients: 0, revenueQar: 0, creditsQar: 0, totalQar: 0 };
    const hours = minutes / 60;
    const creditsQar = a.lite.reduce((s, x) => s + serviceCredit(x.mrc, Math.max(0, hours - (SLA_PROFILES[x.sla]?.frtHours ?? 24))).amount, 0);
    const revenueQar = Math.round(a.mrcQar * (hours / 730));
    return { services: a.services, critical: a.critical, clients: a.clients, revenueQar, creditsQar, totalQar: revenueQar + creditsQar };
  }

  /** The spend's approval: Ziad (procurement) within his own limit, otherwise a person in Microsoft Teams. */
  #approval(_owner, amount, agent = "x_ziad") {
    if (!amount) return { needed: false, text: "No spend" };
    let d;
    try {
      d = agentAccess.decide(agent, "po.approve", { amount });
    } catch {
      d = { mode: "ask", reason: null };
    }
    const name = agentNameOf(agent);
    return d.mode === "allow" ? { needed: false, text: `Within ${name}'s approval limit` } : { needed: true, text: d.mode === "ask" ? `${qar(amount)} needs a person's approval in Microsoft Teams (${d.reason ?? "above the agent's limit"})` : `${name} may not approve it: a manager must` };
  }

  #option(base, fields) {
    const cost = fields.costQar ?? 0;
    const downtime = fields.downtimeQar ?? 0;
    return { ...fields, owner: fields.owner, ownerName: agentNameOf(fields.owner), costQar: cost, downtimeQar: downtime, totalQar: cost + downtime, avoidedQar: Math.max(0, base - downtime - cost), approval: this.#approval(fields.owner, cost) };
  }

  async #cooling(target) {
    const a = this.#aggregates();
    const setup = (p) => Object.assign(p, { cracs: { ...p.cracs, [target]: "failed" }, standbyBlocked: true });
    const eta = await mapsServices.route(MEP_AT, SITE_AT);
    const repairAt = eta.minutes + 90;
    const run = (effects) => this.#runPlant({ setup, effects, minutes: 240 });
    const baseline = run([]);
    const baseCost = this.#darkCost(baseline.outageMin).totalQar;
    const make = (id, title, owner, effects, extra) => {
      const r = run(effects);
      return this.#option(baseCost, { id, title, owner, ...extra, effects, outcome: { peakC: r.peakC, marks: r.marks, outageMin: r.outageMin, servicesDown: r.outageMin ? a.services : 0 }, downtimeQar: this.#darkCost(r.outageMin).totalQar, series: r.series });
    };
    const options = [
      make("standby", "Start the standby unit CRAC-4 from the building management system", "operations", [{ effect: "start-standby", afterMin: 3, title: "CRAC-4 started from the BMS" }], { steps: ["Yousef forces the changeover from the BMS (3 minutes)", `Gulf MEP Services repairs ${target} later today`], people: [] }),
      make("shed", "Put the lab and test racks to sleep (18 kW) and wait for the repair", "operations", [{ effect: "shed", afterMin: 6, title: "Lab and test racks asleep (18 kW off)" }, { effect: "repair-crac", afterMin: repairAt, title: `${target} repaired by Gulf MEP Services` }], { steps: ["The duty NOC manager approves which racks sleep", `Gulf MEP Services on site in ${eta.minutes} min (Azure Maps, live traffic), repaired 90 min later`], people: ["c_noc_manager", "c_mep_contractor"], arriveAt: eta.minutes }),
      make("repair", `Call Gulf MEP Services to repair ${target}`, "transport", [{ effect: "repair-crac", afterMin: repairAt, title: `${target} repaired by Gulf MEP Services` }], { costQar: 4800, steps: [`Karim calls the 24/7 desk: an engineer on site in ${eta.minutes} min (Azure Maps, live traffic)`, "Fan relay or compressor replaced in about 90 minutes"], people: ["c_mep_contractor"], arriveAt: eta.minutes }),
      make("plan", "Start CRAC-4 now and have Gulf MEP Services repair the tripped unit", "operations", [{ effect: "start-standby", afterMin: 3, title: "CRAC-4 started from the BMS" }, { effect: "repair-crac", afterMin: repairAt, title: `${target} repaired: N+1 restored` }], { costQar: 4800, steps: ["Yousef starts CRAC-4 from the BMS in 3 minutes", `Karim gets Gulf MEP Services on site in ${eta.minutes} min to repair ${target}`, "Colocated clients told only if the hall passes 27 °C"], people: ["c_mep_contractor"], arriveAt: eta.minutes }),
    ];
    options.find((o) => o.id === "plan").recommended = true;
    return { title: `${target} trips and the standby unit does not start`, unit: "°C", horizonMin: 240, route: eta, baseline: { title: "Nobody acts", outcome: { peakC: baseline.peakC, marks: baseline.marks, outageMin: baseline.outageMin, servicesDown: baseline.outageMin ? a.services : 0 }, totalQar: baseCost, series: baseline.series }, options, runbook: COOLING_RUNBOOK };
  }

  async #power() {
    const a = this.#aggregates();
    const setup = (p) => Object.assign(p, { mainsOn: false, gens: "failed", genFail: true, genAt: null });
    const eta = await mapsServices.route(DEPOT_AT, SITE_AT);
    const mep = await mapsServices.route(MEP_AT, SITE_AT);
    const handStart = eta.minutes + 6;
    const run = (effects) => this.#runPlant({ setup, effects, minutes: 120, stepS: 15 });
    const baseline = run([]);
    const baseCost = this.#darkCost(baseline.outageMin).totalQar;
    const make = (id, title, owner, effects, extra) => {
      const r = run(effects);
      return this.#option(baseCost, { id, title, owner, ...extra, effects, outcome: { peakC: r.peakC, marks: r.marks, outageMin: r.outageMin, minBattery: r.minBattery, servicesDown: r.outageMin ? a.services : 0 }, downtimeQar: this.#darkCost(r.outageMin).totalQar, series: r.series });
    };
    const options = [
      make("hand-start", "Khalid starts generator G2 by hand", "transport", [{ effect: "start-generator", afterMin: handStart, title: "Generator G2 started by hand" }], { steps: [`Karim calls Khalid at the depot: on site in ${eta.minutes} min`, "Fuel filter bypassed and G2 started in about 6 minutes"], people: ["c_duty_engineer"], arriveAt: eta.minutes }),
      make("shed", "Shed non-critical load and open the emergency ventilation", "operations", [{ effect: "shed", afterMin: 3, title: "Non-critical racks shed" }, { effect: "ventilate", afterMin: 4, title: "Emergency ventilation open" }], { steps: ["The duty NOC manager approves load shedding", "Lab racks and office loads off; the hall's louvres open"], people: ["c_noc_manager"] }),
      make("mobile", "Bring a 500 kVA mobile generator from Gulf MEP Services", "transport", [{ effect: "start-generator", afterMin: mep.minutes + 30, title: "Mobile generator connected" }], { costQar: 9500, steps: [`On site in ${mep.minutes} min (Azure Maps, live traffic), connected 30 minutes later`], people: ["c_mep_contractor"], arriveAt: mep.minutes }),
      make("plan", "Shed load now and have Khalid start G2 by hand; the mobile generator as backup", "operations", [{ effect: "shed", afterMin: 3, title: "Non-critical racks shed" }, { effect: "ventilate", afterMin: 4, title: "Emergency ventilation open" }, { effect: "start-generator", afterMin: handStart, title: "Generator G2 started by hand" }], { steps: ["Yousef sheds the lab racks within 3 minutes (the NOC manager approves)", `Khalid on site in ${eta.minutes} min and G2 running ${handStart} minutes in`, "Gulf MEP's mobile generator on standby"], people: ["c_duty_engineer", "c_noc_manager"], arriveAt: eta.minutes }),
    ];
    options.find((o) => o.id === "plan").recommended = true;
    return { title: "Kahramaa's mains lost and the generator fails to start", unit: "°C", horizonMin: 120, route: eta, baseline: { title: "Nobody acts", outcome: { peakC: baseline.peakC, marks: baseline.marks, outageMin: baseline.outageMin, minBattery: baseline.minBattery, servicesDown: baseline.outageMin ? a.services : 0 }, totalQar: baseCost, series: baseline.series }, options, runbook: RUNBOOK.power };
  }

  /** A trunk cut: the services that go down (the protected ones switch to their diverse route) and when each comes back. */
  async #cut(segId) {
    const seg = NETWORK.segments.find((s) => s.id === segId);
    if (!seg) throw Object.assign(new Error("Choose a trunk of the district"), { status: 400 });
    const down = [...new Set([...networkTwin.downSegments(), segId])];
    const impact = qnbn.impactOf(down);
    const services = impact.serviceIds.map((id) => qnbn.service(id)).filter(Boolean);
    const faultKm = round(Math.min(seg.lengthKm - 0.05, Math.max(0.05, seg.lengthKm * 0.42)), 2);
    const point = networkAlong(seg.points, faultKm).point;
    const eta = await mapsServices.route(DEPOT_AT, point);
    const splice = seg.fibres >= 288 ? 300 : seg.fibres >= 144 ? 200 : 120;
    const downSet = new Set(down);
    const hasAlt = (s) => Boolean(s.aEnd && s.bEnd && networkRoute(s.aEnd, s.bEnd, downSet));
    const fastMin = eta.minutes + 10 + Math.round(splice * 0.55);
    const repatchOrder = new Map(services.filter(hasAlt).sort((x, y) => (y.criticality === "critical") - (x.criticality === "critical") || y.mrc - x.mrc).map((s, i) => [s.id, 20 + 2 * i]));
    const restore = {
      baseline: () => 30 + eta.minutes + 30 + splice,
      fast: () => fastMin,
      overlay: (s) => (s.criticality === "critical" ? eta.minutes + 100 : 30 + eta.minutes + 30 + splice),
      repatch: (s) => Math.min(repatchOrder.get(s.id) ?? fastMin, fastMin),
    };
    const costOf = (fn) => {
      let credits = 0;
      let revenue = 0;
      let critMin = 0;
      let maxMin = 0;
      for (const s of services) {
        const m = fn(s);
        maxMin = Math.max(maxMin, m);
        if (s.criticality === "critical") critMin = Math.max(critMin, m);
        credits += serviceCredit(s.mrc, Math.max(0, m / 60 - (SLA_PROFILES[s.sla]?.frtHours ?? 24))).amount;
        revenue += s.mrc * (m / 60 / 730);
      }
      return { totalQar: Math.round(credits + revenue), creditsQar: Math.round(credits), revenueQar: Math.round(revenue), restoredInMin: maxMin, criticalBackInMin: critMin };
    };
    const base = costOf(restore.baseline);
    const outcome = (c) => ({ servicesDown: services.length, rerouted: impact.services.rerouted, critical: impact.services.critical, restoredInMin: c.restoredInMin, criticalBackInMin: c.criticalBackInMin, creditsQar: c.creditsQar });
    const alt = services.filter(hasAlt).length;
    const make = (id, title, owner, fn, extra) => {
      const c = costOf(fn);
      return this.#option(base.totalQar, { id, title, owner, ...extra, effects: [], outcome: outcome(c), downtimeQar: c.totalQar });
    };
    const options = [
      make("fast", "Two crews at once: the RFTS gives the break to the metre", "transport", restore.fast, { costQar: 6500, steps: [`OTDR break at ${faultKm} km; Khalid on site in ${eta.minutes} min (Azure Maps, live traffic)`, "Gulf FiberWorks' second crew splices from the other end"], people: ["c_duty_engineer", "c_splicing_lead"], arriveAt: eta.minutes }),
      make("overlay", "Temporary overlay cable for the critical circuits first", "transport", restore.overlay, { costQar: 3200, steps: [`A 48-fibre overlay laid for the ${impact.services.critical} critical services in about ${eta.minutes + 100} minutes`, "Permanent splice by one crew"], people: ["c_duty_engineer"], arriveAt: eta.minutes }),
      make("repatch", `Re-patch the critical services onto another route at the ODF while two crews splice`, "frontoffice", restore.repatch, { costQar: 6500, steps: [`Reem's two technicians re-patch about 30 circuits an hour in the meet-me room, critical first (${alt} of ${services.length} have another route)`, `Gulf FiberWorks' two crews restore the cable in about ${Math.round(fastMin / 60 * 10) / 10} hours`], people: ["c_noc_manager", "c_splicing_lead"], arriveAt: eta.minutes }),
    ];
    const best = options.reduce((b, o) => (o.totalQar < b.totalQar ? o : b), options[0]);
    best.recommended = true;
    return { title: `${segId} cut at ${faultKm} km (${seg.name})`, unit: "services", horizonMin: Math.max(base.restoredInMin, 60), faultKm, route: eta, impact: { down: services.length, rerouted: impact.services.rerouted, critical: impact.services.critical, clients: impact.clients.slice(0, 8), mrcAffectedQar: impact.mrcAffectedQar }, baseline: { title: "The usual way: confirm, send one crew, splice", outcome: outcome(base), totalQar: base.totalQar }, options, runbook: RUNBOOK.cut };
  }

  /** The next show day's peak with a keynote surge (40% more traffic for four hours): the venue's feeds against it. */
  #surge() {
    const now = Date.now();
    let day = dohaDay(now);
    if (dohaHour(now) >= 17 || !showDayOf(now, now)?.startsWith("day")) day += 1;
    const dayStart = day * DAY - 3 * HOUR;
    if (!showDayOf(dayStart + 12 * HOUR, now)?.startsWith("day")) throw Object.assign(new Error("MWC Doha is not on in the next days"), { status: 409 });
    const start = Math.max(now, dayStart + 9 * HOUR);
    const end = dayStart + 18 * HOUR;
    const surgeOn = (t) => dohaHour(t) >= 11 && dohaHour(t) < 15;
    const decc = this.#aggregates().buildings.find((b) => b.id === "B-DECC");
    const run = ({ capacity, factor = 1 }) => {
      const series = [];
      let congested = 0;
      let peak = 0;
      for (let t = start; t <= end; t += 15 * MIN) {
        const gbps = deccDemand(t, now) * (surgeOn(t) ? 1.4 : 1) * factor;
        const util = (gbps / capacity) * 100;
        peak = Math.max(peak, util);
        if (util >= 95) congested += 15;
        series.push({ t: iso(t), gbps: round(gbps, 1), capacityGbps: capacity, utilPct: round(util, 0) });
      }
      return { series, congestedMin: congested, peakUtilPct: Math.round(peak) };
    };
    const cap = this.#deccCapacity();
    const baseline = run({ capacity: cap });
    const lost = (min) => Math.round((min / 60) * 9500);
    const baseCost = lost(baseline.congestedMin);
    const make = (id, title, owner, r, extra) => this.#option(baseCost, { id, title, owner, ...extra, outcome: { congestedMin: r.congestedMin, peakUtilPct: r.peakUtilPct, servicesAffected: r.congestedMin ? (decc?.services ?? 0) : 0 }, downtimeQar: lost(r.congestedMin), series: r.series });
    const tonight = Math.max(5, Math.round((Math.max(now, dayStart - 2 * HOUR) - now) / MIN));
    const options = [
      make("wavelength", "Light a second 100G wavelength on feed A tonight", "x_lina", run({ capacity: cap + FEED_GBPS }), { costQar: 6500, revenueQar: 38_000, effects: [{ effect: "add-wavelength", afterMin: tonight, title: "Second 100G wavelength lit on feed A" }], steps: ["Lina agrees a temporary capacity uplift with GSMA (QAR 38,000)", "Ziad books Gulf FiberWorks' night crew to patch the DWDM shelf in hall 4's meet-me room", "Aya re-checks the feeds on the twin at 07:00"], people: ["c_mwc_venue", "c_splicing_lead"] }),
      make("cap-wifi", "Cap the public Wi-Fi uplink in the keynote hours", "x_lina", run({ capacity: cap, factor: 0.85 }), { effects: [], steps: ["Elena caps the visitors' Wi-Fi at the venue's controller", "Broadcast and operator stands keep their full bandwidth"], people: ["c_mwc_venue"] }),
      make("balance", "Rebalance traffic evenly across feeds A and B", "operations", run({ capacity: Math.round(cap * 1.06) }), { effects: [], steps: ["Yousef shifts the venue's LAG weights 50/50"], people: [] }),
    ];
    for (const o of options) o.avoidedQar += o.revenueQar ?? 0;
    const best = options.reduce((b, o) => (o.avoidedQar > b.avoidedQar ? o : b), options[0]);
    best.recommended = true;
    return { title: `MWC Doha ${showDayOf(start, now)}: a keynote surge of 40% from 11:00 to 15:00`, unit: "Gbps", window: { from: iso(start), to: iso(end) }, baseline: { title: "Nothing changes", outcome: { congestedMin: baseline.congestedMin, peakUtilPct: baseline.peakUtilPct, servicesAffected: baseline.congestedMin ? (decc?.services ?? 0) : 0 }, totalQar: baseCost, series: baseline.series }, options, runbook: RUNBOOK.surge };
  }

  /** An excavator next to a trunk: the chance it strikes the duct, and what that would cost. */
  async #dig(segId) {
    const permit = this.#permits().find((x) => x.segment === segId && x.risk != null);
    const p0 = permit ? strikeChance(permit.risk) : 0.38;
    const cut = await this.#cut(segId);
    const strike = cut.baseline.totalQar;
    const base = Math.round(p0 * strike);
    const make = (id, title, owner, prob, extra) => this.#option(base, { id, title, owner, ...extra, effects: [], outcome: { strikeProbability: prob, servicesAtRisk: cut.impact.down }, downtimeQar: Math.round(prob * strike) });
    const options = [
      make("stop", "Stop the works and mark the duct with the contractor", "x_basel", 0.03, { costQar: 0, steps: ["Basel calls the site supervisor to stop the excavator", "Karim sends Khalid to mark the duct with paint and pins"], people: ["c_civil_contractor", "c_duty_engineer"] }),
      make("watch", "Let the works go on under DAS watch with an engineer on site", "x_basel", 0.12, { costQar: 900, steps: ["DAS alerts within 2 seconds of a strike", "An engineer stands by at the trench"], people: ["c_duty_engineer"] }),
    ];
    options[0].recommended = true;
    return { title: `An excavator ${permit ? `(${permit.holder}, permit ${permit.id})` : ""} next to ${segId}`.replace("  ", " "), unit: "probability", horizonMin: 240, permit: permit ?? null, impact: cut.impact, baseline: { title: `Works go on unwatched: ${Math.round(p0 * 100)}% chance of a strike`, outcome: { strikeProbability: p0, servicesAtRisk: cut.impact.down }, totalQar: base }, options, runbook: RUNBOOK.dig };
  }

  /** Rehearse a what-if in the sandbox: the baseline and every option, nothing changes live. */
  async whatIf({ scenario, target = null } = {}) {
    if (!this.enabled) throw Object.assign(new Error("The business twin runs in the Telecommunications edition"), { status: 409 });
    const spec = this.scenarios().find((s) => s.id === scenario);
    if (!spec) throw Object.assign(new Error("Choose a what-if: cooling, power, cut, surge or dig"), { status: 400 });
    const tgt = target ?? spec.default;
    if (!spec.targets.some((t) => t.id === tgt)) throw Object.assign(new Error(`${spec.title}: choose ${spec.targets.map((t) => t.id).join(", ")}`), { status: 400 });
    const result = scenario === "cooling" ? await this.#cooling(tgt) : scenario === "power" ? await this.#power() : scenario === "cut" ? await this.#cut(tgt) : scenario === "surge" ? this.#surge() : await this.#dig(tgt);
    if (!result.options.some((o) => o.recommended)) result.options.reduce((b, o) => (o.totalQar < b.totalQar ? o : b), result.options[0]).recommended = true;
    const session = { id: newId("WI"), scenario, target: tgt, at: iso(Date.now()), ...result };
    this.#sessions.set(session.id, session);
    while (this.#sessions.size > 20) this.#sessions.delete(this.#sessions.keys().next().value);
    return session;
  }

  /** Start an edition runbook: through the alarm path when it starts on a signal, as a mission otherwise. */
  async #startRunbook(name, text, by) {
    const scenario = designer.editionScenarios().find((s) => s.name === name);
    if (!scenario) return { missionId: null, scenarioName: null, statusText: `The runbook “${name}” is not installed in this edition` };
    try {
      if (scenario.trigger?.type === "signal") {
        const alarm = await networkAlarms.raise({ text, channel: "twin", from: by, scenarioId: scenario.id });
        return { missionId: alarm.missionId ?? null, scenarioName: scenario.name, statusText: alarm.statusText ?? null };
      }
      const w = await workflows.start("custom", { scenario, guest: null, trigger: "alarm", alarm: { id: null, text, channel: "twin", from: by } });
      return { missionId: w?.id ?? null, scenarioName: scenario.name, statusText: w?.id ? `Mission ${w.id} started` : "Started" };
    } catch (error) {
      return { missionId: null, scenarioName: scenario.name, statusText: `The runbook did not start: ${String(error.message ?? error).slice(0, 160)}` };
    }
  }

  /** Run a what-if live with the chosen response: the fault happens, its runbook starts and the response takes effect. */
  async runWhatIf(id, optionId = null, { by = null } = {}) {
    const s = this.#sessions.get(id);
    if (!s) throw Object.assign(new Error("That what-if has expired: run it again"), { status: 404 });
    const option = s.options.find((o) => o.id === optionId) ?? s.options.find((o) => o.recommended);
    if (this.#live.responses.some((r) => r.status === "running" && r.scenario === s.scenario)) throw Object.assign(new Error("This what-if is already running live: restore first"), { status: 409 });
    const now = Date.now();
    let started = { missionId: null, scenarioName: null, statusText: null };
    let networkTarget = null;
    if (s.scenario === "cooling") {
      Object.assign(this.#plant, { cracs: { ...this.#plant.cracs, [s.target]: "failed" }, standbyBlocked: true });
      this.#event("fault", `${s.target} tripped and standby CRAC-4 did not start`, "A live what-if from the 3D Digital Twin", "critical", now);
      started = await this.#startRunbook(COOLING_RUNBOOK, `MAJOR ALARM · West Bay CO (CO-WB) building management: ${s.target} tripped (compressor high-pressure fault) and the standby unit CRAC-4 did not start (changeover fault). Equipment hall at ${round(this.#plant.hallC, 1)} °C and rising; the twin forecasts 27 °C in about ${s.baseline.outcome.marks["27"] ?? "?"} minutes without action.`, by);
    } else if (s.scenario === "surge") {
      this.#plant.surge = 1.4;
      this.#event("fault", "Keynote surge at the DECC: 40% more traffic", "A live what-if from the 3D Digital Twin", "warning", now);
      started = await this.#startRunbook(RUNBOOK.surge, "MWC Doha: a keynote surge of 40% at the DECC; the venue's two feeds are forecast to congest from 11:00. Capacity needed on the DECC feeds.", by);
    } else {
      networkTarget = s.scenario === "power" ? SITE_ID : s.target;
      const incident = await networkTwin.simulate({ kind: s.scenario === "power" ? "power" : s.scenario, target: networkTarget, at: s.faultKm ?? null, by });
      started = { missionId: incident.missionId ?? null, scenarioName: incident.runbook ?? null, statusText: incident.runbookStatus ?? null };
    }
    const effects = (option?.effects ?? []).map((fx) => ({ effect: fx.effect, title: fx.title, at: iso(now + fx.afterMin * MIN), done: false }));
    if (s.scenario === "surge") effects.push({ effect: "surge-end", title: "Keynote surge over", at: iso(now + 4 * HOUR), done: false });
    const response = { id: newId("RS"), scenario: s.scenario, target: s.target, title: s.title, optionId: option?.id ?? null, optionTitle: option?.title ?? "No response", owner: option?.owner ?? null, by, at: iso(now), status: "running", missionId: started.missionId, runbook: started.scenarioName, runbookStatus: started.statusText, people: option?.people ?? [], arriveAt: option?.arriveAt != null ? iso(now + option.arriveAt * MIN) : null, effects, networkTarget };
    this.#live.responses = [response, ...this.#live.responses].slice(0, 20);
    this.#fc = null;
    this.#statesCache.at = 0;
    await this.#save();
    this.emit("response", response);
    return response;
  }

  /** Start an edition runbook (Foresight's actions use it too). */
  startRunbook(name, text, by = null) {
    return this.#startRunbook(name, text, by);
  }

  /** Act ahead of a prediction on the plant itself: a standby unit on duty through the afternoon peak, then back. */
  async preempt(effect, { title, by = null, why = "" } = {}) {
    if (!EFFECTS[effect]) throw Object.assign(new Error("Unknown action on the plant"), { status: 400 });
    const now = Date.now();
    EFFECTS[effect](this.#plant, {});
    const effects = [{ effect, title, at: iso(now), done: true }];
    if (effect === "start-standby") effects.push({ effect: "return-standby", title: "CRAC-4 back on standby after the peak", at: iso(now + 8 * HOUR), done: false });
    const response = { id: newId("RS"), scenario: "foresight", target: null, title: why || title, optionId: effect, optionTitle: title, owner: null, by, at: iso(now), status: effects.every((x) => x.done) ? "done" : "running", missionId: null, runbook: null, runbookStatus: null, people: [], arriveAt: null, effects, networkTarget: null };
    this.#live.responses = [response, ...this.#live.responses].slice(0, 20);
    this.#event("foresight", title, why ? `Ahead of: ${why}` : "", "info", now);
    this.#fc = null;
    await this.#save();
    this.emit("response", response);
    return { missionId: null, statusText: title };
  }

  /** Back to normal after a live what-if: the plant's faults and responses cleared, the network twin's faults restored. */
  async restore({ by = null } = {}) {
    const p = this.#plant;
    Object.assign(p, { cracs: freshPlant().cracs, standbyBlocked: false, shedKw: 0, ventKwPerK: 0, surge: 1, wavelengths: 2, outage: null, outageAt: null, coolAt: null });
    const restored = [];
    for (const r of this.#live.responses.filter((x) => x.status !== "restored")) {
      if (r.networkTarget && !restored.includes(r.networkTarget)) {
        try {
          await networkTwin.restore(r.networkTarget);
          restored.push(r.networkTarget);
        } catch {
          // already restored in Live Operations
        }
      }
      r.status = "restored";
    }
    if (!this.#live.power) Object.assign(p, { mainsOn: true, gens: "standby", genFail: false, genAt: null });
    this.#event("restore", "Back to normal", by ? `Restored by ${by}` : "", "info");
    this.#fc = null;
    this.#statesCache.at = 0;
    await this.#save();
    return { ok: true, restored };
  }

  /** Act on one of the twin's predictions: start its runbook (the other kinds open in the console). */
  async act(predictionId, { by = null } = {}) {
    const x = this.predictions().find((p) => p.id === predictionId);
    if (!x) throw Object.assign(new Error("That prediction is no longer current"), { status: 404 });
    if (x.nba.kind !== "runbook" && !x.nba.runbook) return { opened: x.nba.kind, prediction: x };
    const text = x.nba.text ?? `FORESIGHT · ${x.title}. ${x.detail}`;
    const started = await this.#startRunbook(x.nba.runbook, text, by);
    this.#event("foresight", `Agents acting on: ${x.title}`, started.statusText ?? "", "info");
    return { started, prediction: x };
  }

  /** Back to a normal day (the demo's reset): the plant as designed, no responses or events, the history rebuilt. */
  async reset() {
    this.#plant = freshPlant();
    this.#live = { ...this.#live, responses: [], runs: [], events: [], alarms: [], power: null };
    this.#sessions.clear();
    this.#backfill();
    this.#fc = null;
    this.#statesCache.at = 0;
    await this.#save();
  }

  /** One thing in the twin with its records: a building, a trunk, a closure, a rack, a cage, a cooling unit or the plant. */
  entity(id) {
    const key = String(id ?? "");
    const v = this.view();
    const services = (pred, limit = 12) => {
      let list = [];
      try {
        list = qnbn.services({ limit: 100_000 }).items.filter(pred);
      } catch {
        list = [];
      }
      return { total: list.length, items: list.sort((x, y) => y.mrc - x.mrc).slice(0, limit).map((s) => ({ id: s.id, name: s.name, product: s.product, bandwidth: s.bandwidth ?? null, mrc: s.mrc, criticality: s.criticality, protected: Boolean(s.protection?.length), status: s.status })) };
    };
    const b = v.district.buildings.find((x) => x.id === key);
    if (b) return { kind: "building", ...b, contact: b.contact && contactOf(b.contact) ? { name: contactOf(b.contact).name, role: contactOf(b.contact).role, organisation: contactOf(b.contact).organisation ?? null } : null, serviceList: services((s) => b.clients.includes(s.client) && (s.aEnd === SITE_ID || s.bEnd === SITE_ID || (b.site && (s.aEnd === b.site || s.bEnd === b.site)))) };
    const t = v.district.trunks.find((x) => x.id === key);
    if (t) return { kind: "trunk", ...t, closures: v.district.closures.filter((c) => c.segment === key), permits: v.district.permits.filter((p) => p.segment === key), incidents: v.incidents.filter((i) => i.target === key), serviceList: services((s) => s.path?.includes(key) || s.protection?.includes(key)) };
    const c = v.district.closures.find((x) => x.id === key);
    if (c) return { kind: "closure", ...c, incidents: v.incidents.filter((i) => i.target === key) };
    const rack = v.exchange.racks.find((x) => x.id === key);
    if (rack) return { kind: "rack", ...rack, trunk: rack.degree ? v.district.trunks.find((x) => x.id === rack.degree) : null, hall: v.exchange.hall };
    const cage = v.exchange.cages.find((x) => x.id === key);
    if (cage) return { kind: "cage", ...cage, serviceList: services((s) => s.client === cage.client && (s.aEnd === SITE_ID || s.bEnd === SITE_ID) && ["CO-CO", "COLO", "XC"].includes(s.product)) };
    const crac = v.exchange.cracs.find((x) => x.id === key);
    if (crac) return { kind: "crac", ...crac, hall: v.exchange.hall };
    if (["power", "fuel", "cooling", "hall", "energy"].includes(key)) return { kind: "plant", id: key, hall: v.exchange.hall, power: v.exchange.power, energy: v.exchange.energy, cracs: v.exchange.cracs, weather: v.weather };
    if (key === SITE_ID || key === "site") return { kind: "site", ...v.site, business: v.business, hall: v.exchange.hall, power: v.exchange.power, energy: v.exchange.energy };
    return null;
  }
}

// The district's splice closures: the two nearest the exchange (or the venue) on each trunk.
const DISTRICT_CLOSURES = TRUNKS.flatMap((t) => {
  const seg = NETWORK.segments.find((s) => s.id === t.id);
  if (!seg) return [];
  const near = seg.from === SITE_ID || seg.from === "SITE-DECC" ? (c) => c.km : (c) => seg.lengthKm - c.km;
  return NETWORK.closures
    .filter((c) => c.segment === t.id)
    .sort((x, y) => near(x) - near(y))
    .slice(0, 2)
    .map((c) => c.id);
});

export const businessTwin = new BusinessTwin();
