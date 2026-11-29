import { EventEmitter } from "node:events";
import { config } from "./config.js";
import { chatJson } from "./azure.js";
import { hhmm, hotelClock } from "./clock.js";
import { crm, hotelToday } from "./crm.js";
import { nightOccupancy, TOTAL_ROOMS } from "./inventory.js";
import { workflows } from "./workflows.js";
import { DEFAULT_ASSETS } from "./facility-assets.js";

/**
 * Facility management for the digital twin: simulated IoT telemetry from the hotel's plant (generator, diesel, chillers,
 * water, lifts, Wi-Fi, solar, energy, pool, kitchen, air, fire), deterministic so every rehearsal tells the same story,
 * the AI's detections on top of it (predictive maintenance, resilience, energy), and an Azure OpenAI briefing.
 * Acting on a detection starts a predictive-maintenance mission; once the agents complete it, the sensors show the effect.
 */

const TICK_MS = 5000;
const HISTORY = 60; // five minutes of readings for the sparklines
export const TARIFF_QAR = 0.13; // per kWh, illustrative commercial tariff
export const GRID_KG_CO2 = 0.49; // per kWh, illustrative grid factor
export const DIESEL_CAPACITY = 10_000;
const DIESEL_POLICY_H = 24;
const ROOM_RATE_QAR = 1_250;

// ---- deterministic noise ----
export function hash01(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100_000) / 100_000;
}
/** Smooth noise in [-1, 1]: x in "steps" (one new random value per step). */
export function wobble(key, x) {
  const i = Math.floor(x);
  const f = x - i;
  const s = f * f * (3 - 2 * f);
  const a = hash01(`${key}|${i}`);
  const b = hash01(`${key}|${i + 1}`);
  return (a + (b - a) * s) * 2 - 1;
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, digits = 0) => Math.round(v * 10 ** digits) / 10 ** digits;
const ramp = (since, seconds) => (since == null ? 0 : clamp(since / seconds, 0, 1));
const between = (m, from, to) => m >= from && m < to;

// ---- the physics of the day ----
const outdoorAt = (m, t) => 30.5 + 4.5 * Math.cos((2 * Math.PI * (m - 840)) / 1440) + 0.25 * wobble("out", t / 90);
const solarFactor = (m) => (between(m, 360, 1080) ? Math.sin((Math.PI * (m - 360)) / 720) ** 1.15 : 0);
const kitchenKw = (m) => (between(m, 660, 840) || between(m, 1080, 1320) ? 160 : between(m, 360, 600) ? 90 : 40);
const ballroomEvent = (m) => between(m, 810, 1050); // 13:30-17:30: Gulf Hospitality Leaders lunch, 220 guests

/**
 * One sample of every sensor at real time `t` (seconds) and hotel minute `m`; `effects` are completed missions by detection.
 * `story` replaces today's slowly changing values for an earlier day (the history in Microsoft Fabric): chiller 2's bearing
 * wear, the diesel in the tank, the riser leak, lift 3's door and the Wi-Fi congestion on floor 8.
 */
export function sample(t, m, occ, effects, story = null) {
  const since = (id) => (effects[id] == null ? null : t - effects[id]);
  const outdoor = outdoorAt(m, t) + (story?.outdoorOffset ?? 0);
  const optimised = since("energy-setpoint") != null && since("energy-setpoint") >= 0;
  const cooling = clamp(32 + (outdoor - 26) * 4.2 + occ * 16 + 2 * wobble("cl", t / 45), 30, 97);
  const c3On = cooling > 62;
  const kwPerTr = (base, key) => base + 0.06 * (1 - cooling / 100) + 0.01 * wobble(key, t / 30) - (optimised ? 0.045 * ramp(since("energy-setpoint"), 40) : 0);
  const c2Worn = story?.c2Vibration ?? 4.9 + 1.3 * (m / 1440);
  const chillers = [
    { id: "chiller-1", load: clamp(cooling * 1.02, 0, 100), vib: (story?.c1Vibration ?? 2.1) + 0.12 * wobble("v1", t / 20), kwTr: kwPerTr(0.6, "k1"), supply: 6.7 + 0.08 * wobble("s1", t / 25) },
    { id: "chiller-2", load: clamp(cooling * 0.98, 0, 100), vib: c2Worn + 0.22 * wobble("v2", t / 12) + 0.18 * Math.max(0, wobble("v2s", t / 7)), kwTr: kwPerTr(story?.c2KwPerTr ?? 0.645, "k2"), supply: 6.9 + 0.12 * wobble("s2", t / 25) },
    { id: "chiller-3", load: c3On ? clamp((cooling - 55) * 2.1, 15, 95) : 0, vib: c3On ? 2.4 + 0.14 * wobble("v3", t / 20) : 0.2, kwTr: kwPerTr(0.61, "k3"), supply: c3On ? 6.8 + 0.08 * wobble("s3", t / 25) : null },
  ];
  for (const c of chillers) {
    c.kw = (c.load / 100) * 800 * c.kwTr;
    c.bearing = 56 + (c.vib - 2) * 3.4 + 0.4 * wobble(`b${c.id}`, t / 30);
  }
  const chillerKw = chillers.reduce((s, c) => s + c.kw, 0);
  const solarKw = 220 * 0.84 * solarFactor(m) * (1 - 0.05 * Math.abs(wobble("cloud", t / 40)));
  const evInUse = 2 + Math.floor(hash01(`ev|${Math.floor(t / 600)}`) * 3);
  const evKw = evInUse * 11 * (0.82 + 0.1 * wobble("evk", t / 30));
  const lobbyKw = occ * 120 + 25 * wobble("load", t / 20);
  const loadKw = 780 + chillerKw + kitchenKw(m) + lobbyKw + evKw;
  const fanPct = clamp(cooling * 0.95 + 3 * wobble("fan", t / 15), 20, 100);

  // Water: the roof tank empties by gravity and the transfer pump refills it every 20 minutes.
  const phase = (t % 1200) / 1200;
  const filling = phase >= 0.82;
  const roof = filling ? 58 + 30 * ((phase - 0.82) / 0.18) : 88 - 30 * (phase / 0.82);
  const peaks = (between(m, 420, 570) ? 9 : 0) + (between(m, 1140, 1320) ? 7 : 0);
  const leak = story?.leak ?? 0.9;
  const flow = 12 + occ * 9 + peaks + leak + 1.2 * wobble("flow", t / 20);

  // Diesel: the tanker's delivery fills the tank once the fuel mission is complete.
  const delivered = ramp(since("diesel-autonomy") == null ? null : since("diesel-autonomy") - 40, 110);
  const baseLitres = (story?.litres ?? 3_820 - 45 * (m / 1440)) + 2 * wobble("dl", t / 60);
  const litres = baseLitres + (9_620 - baseLitres) * delivered;
  // In an outage the generator carries the essential loads only (lifts, kitchens, guest floors, part of the cooling).
  const essentialKw = Math.min(1_200, 0.55 * loadKw);
  const burn = 0.25 * essentialKw;

  const wifiFixed = ramp(since("wifi-floor8"), 30);
  const congestion = story?.retries ?? 31;
  const retries = congestion + 3 * wobble("ret", t / 15) * (congestion / 31) - (congestion - 6) * wifiFixed;
  const clients = 380 + occ * 260 + 120 * solarFactor(m) + 18 * wobble("cli", t / 30);
  const ventilated = ramp(since("ballroom-air"), 120);
  const ballroomCo2 = (ballroomEvent(m) ? 1_085 + 45 * wobble("bco", t / 30) : 520 + 20 * wobble("bco", t / 30)) * (1 - 0.3 * ventilated);

  // Lifts: each car serves a new floor every 8-14 seconds (lobby-heavy, like a real hotel).
  const cars = [1, 2, 3, 4].map((n) => {
    let k = 0;
    const cycle = (j) => 8 + Math.floor(hash01(`lift${n}|len|${j}`) * 7);
    const epoch = Math.floor(t / 600);
    let rest = t - epoch * 600;
    while (rest >= cycle(`${epoch}.${k}`)) {
      rest -= cycle(`${epoch}.${k}`);
      k += 1;
    }
    const pick = (j) => (hash01(`lift${n}|f|${epoch}.${j}`) < 0.35 ? 0 : 4 + Math.floor(hash01(`lift${n}|g|${epoch}.${j}`) * 25));
    const floor = pick(k);
    const previous = k > 0 ? pick(k - 1) : 0;
    return { id: `L${n}`, floor, dir: floor > previous ? "up" : floor < previous ? "down" : "idle", load: Math.round(hash01(`lift${n}|load|${epoch}.${k}`) * 70) };
  });

  return {
    t,
    m,
    outdoor,
    cooling,
    occ,
    chillers,
    chillerKw,
    solarKw,
    loadKw,
    gridKw: Math.max(0, loadKw - solarKw),
    fanPct,
    towerWater: outdoor - 3.4 + 0.2 * wobble("tw", t / 30),
    roof,
    filling,
    reserve: 76 - 4 * (m / 1440) + 0.2 * wobble("res", t / 60),
    flow,
    litres,
    burn,
    essentialKw,
    autonomy: litres / burn,
    refuelling: delivered > 0 && delivered < 1,
    battery: 27.3 + 0.05 * wobble("bat", t / 30),
    coolant: 46 + 0.6 * wobble("cool", t / 40),
    retries,
    clients,
    latency: 14 + 2 * wobble("lat", t / 20),
    floor8Latency: 20 + (140 * (congestion - 5)) / 26 - (140 * (congestion - 5) * wifiFixed) / 26 + 15 * wobble("lat8", t / 15),
    cars,
    doorPeak: (story?.doorPeak ?? 5.0) + 0.25 * wobble("door", t / 8),
    doorClose: (story?.doorClose ?? 3.6) + 0.04 * wobble("dcl", t / 20),
    leak: leak + 0.015 * wobble("leak", t / 600),
    evInUse,
    evKw,
    pool: { temp: 28.4 + 0.1 * wobble("pt", t / 60), ph: 7.38 + 0.03 * wobble("ph", t / 40), chlorine: 1.6 + 0.06 * wobble("cl2", t / 40) },
    kitchen: { cr1: 2.9 + 0.2 * wobble("cr1", t / 25), cr2: 3.4 + 0.25 * wobble("cr2", t / 25), freezer: -19.6 + 0.3 * wobble("fz", t / 30) },
    lobbyCo2: 540 + occ * 90 + 25 * wobble("lco", t / 25),
    ballroomCo2,
    pm25: 9 + 1.2 * wobble("pm", t / 40),
    sprinkler: 7.2 + 0.05 * wobble("spr", t / 30),
  };
}

const metric = (key, label, value, unit, digits = 0, state = "ok") => ({ key, label, value: round(value, digits), unit, digits, state });
const level = (value, watch, alert, higherIsWorse = true) => (higherIsWorse ? (value >= alert ? "alert" : value >= watch ? "watch" : "ok") : value <= alert ? "alert" : value <= watch ? "watch" : "ok");

/** The asset cards' metrics (the first metric is the one the twin shows on the asset). */
export function readings(s) {
  const chiller = (c) => [
    metric("vibration", "Vibration", c.vib, "mm/s", 1, level(c.vib, 4.5, 7.1)),
    metric("load", "Load", c.load, "%"),
    metric("bearing", "Bearing temp", c.bearing, "°C", 0, level(c.bearing, 66, 78)),
    metric("efficiency", "Efficiency", c.kwTr, "kW/TR", 3, level(c.kwTr, 0.68, 0.75)),
    metric("supply", "Supply water", c.supply ?? 0, "°C", 1),
  ];
  const [c1, c2, c3] = s.chillers;
  return {
    generator: [metric("state", "Ready to start", 100, "%"), metric("battery", "Start battery", s.battery, "V", 2), metric("coolant", "Coolant heater", s.coolant, "°C", 1), metric("hours", "Hours to service", 158, "h")],
    diesel: [
      metric("level", "Fuel level", (s.litres / DIESEL_CAPACITY) * 100, "%", 0, level(s.litres / DIESEL_CAPACITY, 0.5, 0.35, false)),
      metric("litres", "Diesel", s.litres, "L"),
      metric("autonomy", "Autonomy at this load", s.autonomy, "h", 1, level(s.autonomy, DIESEL_POLICY_H, 12, false)),
      metric("burn", "Burn rate if the grid fails", s.burn, "L/h"),
    ],
    "chiller-1": chiller(c1),
    "chiller-2": chiller(c2),
    "chiller-3": chiller(c3),
    towers: [metric("fan", "Fan speed", s.fanPct, "%"), metric("water", "Basin water", s.towerWater, "°C", 1), metric("outdoor", "Outdoor air", s.outdoor, "°C", 1)],
    "water-roof": [metric("level", "Level", s.roof, "%", 0, level(s.roof, 40, 25, false)), metric("flow", "Building demand", s.flow, "m³/h", 1), metric("pump", "Transfer pump", s.filling ? 100 : 0, "%"), metric("night", "Riser R2 night flow", s.leak, "m³/h", 2, level(s.leak, 0.3, 1.2))],
    "water-reserve": [metric("level", "Level", s.reserve, "%", 0, level(s.reserve, 50, 30, false)), metric("hours", "Supply if the city water stops", ((s.reserve / 100) * 400 + (s.roof / 100) * 120) / s.flow, "h", 1)],
    lifts: [metric("trips", "Trips today", 410 + s.m * 0.9, ""), metric("door", "L3 door motor peak", s.doorPeak, "A", 2, level(s.doorPeak, 4.6, 5.6)), metric("close", "L3 door close time", s.doorClose, "s", 1, level(s.doorClose, 3.3, 4)), metric("wait", "Average wait", 22 + 3 * wobble("wait", s.t / 30), "s")],
    wifi: [metric("clients", "Connected devices", s.clients, ""), metric("retries", "AP-08-02 retries", s.retries, "%", 0, level(s.retries, 15, 25)), metric("latency", "Average latency", s.latency, "ms"), metric("floor8", "Floor 8 latency", s.floor8Latency, "ms", 0, level(s.floor8Latency, 60, 120))],
    solar: [metric("kw", "Generating", s.solarKw, "kW"), metric("share", "Share of the hotel's load", (s.solarKw / s.loadKw) * 100, "%", 1)],
    energy: [metric("load", "Hotel load", s.loadKw, "kW"), metric("grid", "From the grid", s.gridKw, "kW"), metric("chillers", "Chiller plant", s.chillerKw, "kW"), metric("cost", "Cost per hour", s.gridKw * TARIFF_QAR, "QAR")],
    ev: [metric("kw", "Charging", s.evKw, "kW", 1), metric("inUse", "Chargers in use", s.evInUse, "of 6")],
    pool: [metric("temp", "Water", s.pool.temp, "°C", 1), metric("ph", "pH", s.pool.ph, "", 2), metric("chlorine", "Free chlorine", s.pool.chlorine, "ppm", 2)],
    kitchen: [metric("cr1", "Cold room 1", s.kitchen.cr1, "°C", 1, level(s.kitchen.cr1, 4.5, 5)), metric("cr2", "Cold room 2", s.kitchen.cr2, "°C", 1, level(s.kitchen.cr2, 4.5, 5)), metric("freezer", "Freezer", s.kitchen.freezer, "°C", 1, level(s.kitchen.freezer, -17, -15))],
    air: [metric("ballroom", "Ballroom CO₂", s.ballroomCo2, "ppm", 0, level(s.ballroomCo2, 1000, 1400)), metric("lobby", "Lobby CO₂", s.lobbyCo2, "ppm"), metric("pm25", "PM2.5 indoors", s.pm25, "µg/m³", 1)],
    fire: [metric("detectors", "Detectors online", 1248, "of 1,248"), metric("faults", "Faults", 0, ""), metric("sprinkler", "Sprinkler pressure", s.sprinkler, "bar", 2)],
  };
}

const sev = { high: 3, medium: 2, low: 1 };

/** The AI's detections over the readings: predictive maintenance, resilience, water, energy and comfort. */
export function detect(s, m) {
  const c2 = s.chillers[1];
  const list = [];
  list.push({
    id: "chiller-2-bearing",
    assetId: "chiller-2",
    category: "Predictive maintenance",
    severity: c2.vib >= 5.5 ? "high" : "medium",
    title: "Chiller 2 bearing is wearing out",
    evidence: [`Vibration ${round(c2.vib, 1)} mm/s: ISO 10816 zone C (limit 4.5), up ${Math.round((c2.vib / 2.4 - 1) * 100)}% in 7 days`, `Drive-end bearing ${round(c2.bearing)} °C, ${round(c2.bearing - s.chillers[0].bearing)} °C hotter than chiller 1`, `Uses ${round((c2.kwTr / s.chillers[0].kwTr - 1) * 100)}% more power per ton of cooling than chiller 1`],
    prediction: "Bearing failure likely in 9-14 days; losing chiller 2 on a 35 °C afternoon takes a third of the hotel's cooling.",
    recommendation: "Replace the drive-end bearing tonight 02:00-05:00, when cooling load falls to about 45% and chillers 1 and 3 carry the hotel.",
    valueQar: 45_200,
    valueText: "QAR 52,000 emergency repair and guest compensation avoided, for a planned QAR 6,800 job",
    confidence: 0.91,
    agent: "operations",
    contact: "duty_engineer",
    team: "engineering_team",
    action: { kind: "service", label: "Raise the work order and call the duty engineer", trade: "HVAC mechanical", window: "Tonight 02:00-05:00", costQar: 6_800, vendor: "Gulf Chiller Services (maintenance contract)", parts: "Drive-end bearing kit SKF 6322 + alignment", effect: "scheduled" },
    trend: { label: "Vibration, last 7 days", unit: "mm/s", points: [2.4, 2.5, 2.7, 3.2, 3.9, 4.8, round(c2.vib, 1)] },
  });
  const autonomy = s.autonomy;
  list.push({
    id: "diesel-autonomy",
    assetId: "diesel",
    category: "Resilience",
    severity: autonomy < 16 ? "high" : "medium",
    title: "Diesel reserve is below the 24-hour policy",
    evidence: [`Tank at ${round((s.litres / DIESEL_CAPACITY) * 100)}%: ${Math.round(s.litres).toLocaleString("en-US")} L of 10,000 L`, `If the grid fails, G1 carries ${Math.round(s.essentialKw).toLocaleString("en-US")} kW of essential load at ${Math.round(s.burn)} L/h: ${round(autonomy, 1)} h of power`, "Policy 24 h; the supplier does not deliver on Friday and Saturday"],
    prediction: `If the grid fails during the weekend the hotel could run out of power before fuel can arrive: ${TOTAL_ROOMS} rooms, the kitchens and the lifts.`,
    recommendation: "Order 6,000 L on the supplier's same-day slot before the weekend; the duty engineer receives the tanker and checks the tank.",
    valueQar: 9_600,
    valueText: `Protects about QAR ${(TOTAL_ROOMS * ROOM_RATE_QAR).toLocaleString("en-US")} of room revenue a day from an outage; avoids a QAR 9,600 weekend emergency delivery`,
    confidence: 0.97,
    agent: "operations",
    contact: "duty_engineer",
    team: "engineering_team",
    action: { kind: "fuel", label: "Order fuel and brief the duty engineer", trade: "Fuel delivery", window: "Today, same-day slot", costQar: 12_480, vendor: "Gulf Fuel Supply (framework contract)", parts: "6,000 L diesel EN 590 at QAR 2.08/L", effect: "refuel" },
    trend: { label: "Tank level, last 7 days", unit: "%", points: [71, 66, 61, 55, 49, 43, round((s.litres / DIESEL_CAPACITY) * 100)] },
  });
  list.push({
    id: "riser-leak",
    assetId: "water-roof",
    category: "Water",
    severity: "medium",
    title: "Probable leak on water riser R2 (floors 12-17)",
    evidence: ["Night-time minimum flow 0.9 m³/h between 02:00 and 04:00, normally under 0.2", "The roof tank refills 14% faster than last week", "No change in occupancy on floors 12-17"],
    prediction: "About 650 m³ a month lost, and water damage to ceilings in the rooms below if it grows.",
    recommendation: "Send a plumber with the acoustic leak detector to the riser R2 shaft on floor 14 this afternoon.",
    valueQar: 15_900,
    valueText: "QAR 3,900 a month of water, plus about QAR 12,000 of ceiling repairs and rooms out of order avoided",
    confidence: 0.84,
    agent: "operations",
    contact: "duty_engineer",
    team: "engineering_team",
    action: { kind: "service", label: "Raise the work order and call the duty engineer", trade: "Plumbing", window: "Today 16:00-17:00", costQar: 0, parts: "In-house plumber · acoustic leak detector", effect: "scheduled" },
    trend: { label: "Night minimum flow, last 7 days", unit: "m³/h", points: [0.15, 0.18, 0.16, 0.42, 0.71, 0.86, 0.9] },
  });
  list.push({
    id: "lift-3-door",
    assetId: "lifts",
    category: "Predictive maintenance",
    severity: "medium",
    title: "Lift 3 door operator is degrading",
    evidence: [`Door motor current peaks ${round(s.doorPeak, 2)} A, 22% above baseline on 31 of the last 200 cycles`, "Door close time up from 2.9 s to 3.6 s this week", "1,140 door cycles a day; busiest 18:00-21:00"],
    prediction: "A door fault is likely within 2-3 weeks: a lift out of service at the evening peak and a risk of a guest being trapped.",
    recommendation: "Adjust the door operator and replace the roller set tonight 23:00-01:00, when lift traffic is lowest.",
    valueQar: 8_500,
    valueText: "QAR 8,500 emergency call-out and downtime avoided",
    confidence: 0.82,
    agent: "operations",
    contact: "duty_engineer",
    team: "engineering_team",
    action: { kind: "service", label: "Raise the work order and call the duty engineer", trade: "Lifts (service contract)", window: "Tonight 23:00-01:00", costQar: 1_450, vendor: "Lift service contractor", parts: "Door roller set + operator adjustment", effect: "scheduled" },
    trend: { label: "Door close time, last 7 days", unit: "s", points: [2.9, 3.0, 3.0, 3.2, 3.3, 3.5, 3.6] },
  });
  list.push({
    id: "wifi-floor8",
    assetId: "wifi",
    category: "Guest experience",
    severity: s.retries > 25 ? "medium" : "low",
    title: "Wi-Fi congestion on floor 8",
    evidence: [`AP-08-02: ${round(s.retries)}% retries on 2.4 GHz channel 6, 64 devices`, `Floor 8 averages ${round(s.floor8Latency)} ms against ${round(s.latency)} ms elsewhere`, "Conference delegates on floor 8 for the forum this afternoon"],
    prediction: "Complaints from conference guests within the hour; slow check-out of mobile keys on that floor.",
    recommendation: "Re-plan the channels on the wireless controller now and push AP firmware 17.12 to six access points tonight.",
    valueQar: 4_200,
    valueText: "QAR 4,200 of guest compensation and conference credits avoided",
    confidence: 0.88,
    agent: "it",
    contact: "it_oncall",
    team: "it_servicedesk",
    action: { kind: "service", label: "Open the incident and call the network engineer", trade: "Network", window: "Remote now · firmware at 01:00", costQar: 0, parts: "Channel re-plan + firmware 17.12", effect: "fix" },
    trend: { label: "AP-08-02 retries, last 7 days", unit: "%", points: [5, 6, 5, 9, 14, 22, round(s.retries)] },
  });
  if (s.solarKw > 20 || between(m, 600, 1080)) {
    list.push({
      id: "energy-setpoint",
      assetId: "energy",
      category: "Energy",
      severity: "low",
      title: "Cut chiller energy 7% this afternoon",
      evidence: [`Chilled water leaves at ${round(s.chillers[0].supply, 1)} °C while the warmest zone only needs 7.8 °C`, `Solar is covering ${round((s.solarKw / s.loadKw) * 100, 1)}% of the load now`, `Outdoor ${round(s.outdoor, 1)} °C, cooling load ${round(s.cooling)}%`],
      prediction: "No comfort impact: every zone stays at its setpoint with 0.4 °C margin.",
      recommendation: "Raise the chilled-water setpoint to 7.5 °C from 14:00 to 17:00 and pre-cool the ballroom 30 minutes earlier on solar power.",
      valueQar: 2_050,
      valueText: "About 410 kWh a day: QAR 2,050 a month and 6 t of CO₂ a month",
      confidence: 0.86,
      agent: "operations",
      contact: null,
      team: "engineering_team",
      action: { kind: "optimize", label: "Apply it in the building management system", trade: "Energy", window: "Now", costQar: 0, parts: "BMS setpoint change", effect: "optimize" },
      trend: { label: "Plant efficiency, last 7 days", unit: "kW/TR", points: [0.66, 0.65, 0.67, 0.66, 0.68, 0.67, round(s.chillers[0].kwTr, 3)] },
    });
  }
  if (ballroomEvent(m)) {
    list.push({
      id: "ballroom-air",
      assetId: "air",
      category: "Comfort",
      severity: "low",
      title: "Ballroom CO₂ is rising during the lunch",
      evidence: [`Ballroom CO₂ ${round(s.ballroomCo2)} ppm (comfort limit 1,000)`, "220 guests at the Gulf Hospitality Leaders lunch until 17:30", "Fresh-air dampers on AHU-B2 at 35%"],
      prediction: "Over 1,200 ppm by 16:00: drowsy guests in the afternoon sessions.",
      recommendation: "Open the AHU-B2 fresh-air dampers to 60% for the event; CO₂ back under 800 ppm in about 15 minutes.",
      valueQar: 0,
      valueText: "Comfort and alertness for 220 event guests (a key corporate account)",
      confidence: 0.9,
      agent: "operations",
      contact: null,
      team: "engineering_team",
      action: { kind: "optimize", label: "Apply it in the building management system", trade: "Air quality", window: "Now", costQar: 0, parts: "BMS damper change", effect: "optimize" },
      trend: { label: "Ballroom CO₂ today", unit: "ppm", points: [520, 540, 610, 820, 960, 1040, round(s.ballroomCo2)] },
    });
  }
  return list;
}

const briefingSystem = () => `You are the AI facility analyst in the digital twin of ${config.hotel.name}, a five-star hotel in Doha, Qatar. You receive live IoT telemetry from the hotel's plant and the anomaly detections already raised. Write a short briefing for the chief engineer and the general manager.

Return JSON only:
{"headline": "max 12 words", "summary": "2-3 sentences with the key numbers", "risk": "low" | "medium" | "high", "priorities": [{"title": "max 8 words", "why": "one sentence with numbers from the data", "action": "one sentence", "when": "time window", "valueQar": number, "detection": "id of the detection it is about, or null"}], "savings": {"monthlyQar": number, "note": "one sentence"}, "outlook": "one sentence about the next 24 hours", "insight": "one non-obvious connection between two systems in the data"}

Rules: at most 4 priorities, most important first. Use only the assets, readings and detections given; never invent sensors. Amounts in QAR. Be specific and practical.

When "history" is given, it is the hotel's last 90 days from its Microsoft Fabric Eventhouse: 30-day sensor baselines (daily averages, a week ago, yesterday), past incidents the agents fixed, and the last 30 days of energy and maintenance. Compare today with it where it matters (how fast a reading changed against its baseline, a similar past incident and what fixing it saved) and say so plainly, e.g. "2.3x its 30-day average".`;

const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

class Facility extends EventEmitter {
  #timer = null;
  #briefing = null;
  #pending = null;
  #soon = null;
  #assets = DEFAULT_ASSETS;
  #registry = { source: "defaults", database: null, loadedAt: null };
  #trends = {};
  #trendSource = null;
  #history = null;

  /** The detections' 7-day trends from Microsoft Fabric (daily averages by detection id), replacing the built-in ones. */
  useTrends(trends, { source, database } = {}) {
    this.#trends = trends ?? {};
    this.#trendSource = Object.keys(this.#trends).length ? { source, database } : null;
  }

  /** Where the AI analyst gets the hotel's history (Microsoft Fabric): an async function returning compact facts. */
  useHistory(load) {
    this.#history = load;
  }

  /** The asset registry (Azure SQL, or its local copy): names, zones, specs and sensor counts by asset id. */
  useRegistry({ rows, source, database, loadedAt }) {
    const byId = new Map((rows ?? []).map((r) => [r.id, r]));
    this.#assets = DEFAULT_ASSETS.map((a) => (byId.has(a.id) ? { ...a, ...byId.get(a.id), id: a.id, kind: a.kind } : a));
    this.#registry = byId.size ? { source, database, loadedAt } : { source: "defaults", database: null, loadedAt: null };
  }

  start() {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.emit("tick", this.view(false)), TICK_MS);
    this.#timer.unref();
    // A mission's progress changes the detections: tell the twins straight away.
    workflows.on("workflow", (w) => {
      if (w.type !== "facility_maintenance") return;
      clearTimeout(this.#soon);
      this.#soon = setTimeout(() => this.emit("tick", this.view(false)), 300);
    });
    workflows.on("reset", () => (this.#briefing = null));
  }

  #occupancy() {
    return nightOccupancy(crm.list(), hotelToday()).occupancy / 100;
  }

  /** Facility missions by detection: the latest that was not cancelled, and when it completed. */
  #missions() {
    const byInsight = {};
    for (const w of workflows.list()) {
      // Missions on the wider fleet (predictive maintenance on other assets) belong to the Autonomous operations view.
      if (w.type !== "facility_maintenance" || w.status === "cancelled" || w.data.insight?.fleet || byInsight[w.data.insightId]) continue;
      byInsight[w.data.insightId] = w;
    }
    return byInsight;
  }

  view(withHistory = true) {
    const nowMs = Date.now();
    const t = nowMs / 1000;
    const m = hotelClock.exact();
    const occ = this.#occupancy();
    const missions = this.#missions();
    const effects = {};
    for (const [id, w] of Object.entries(missions)) if (w.status === "completed") effects[id] = Date.parse(w.updatedAt) / 1000;
    const s = sample(t, m, occ, effects);
    const now = readings(s);
    let history = null;
    if (withHistory) {
      history = {};
      for (let i = HISTORY - 1; i >= 1; i--) {
        const back = (i * TICK_MS) / 1000;
        const past = readings(sample(t - back, m - back / 60, occ, effects));
        for (const [assetId, metrics] of Object.entries(past)) for (const x of metrics) (history[`${assetId}.${x.key}`] ??= []).push(x.value);
      }
    }
    const detections = detect(s, m).map((d) => {
      const w = missions[d.id];
      const state = !w ? "open" : w.status === "completed" ? (d.action.effect === "scheduled" ? "scheduled" : "resolved") : "in_progress";
      const fromFabric = this.#trends[d.id];
      const current = fromFabric && now[fromFabric.asset]?.find((x) => x.key === fromFabric.metric)?.value;
      const trend = fromFabric && current != null ? { ...d.trend, points: [...fromFabric.points, current], source: this.#trendSource } : d.trend;
      return { ...d, trend, state, mission: w ? { id: w.id, status: w.status, statusText: w.statusText, completedAt: w.status === "completed" ? w.updatedAt : null } : null };
    });
    // A completed mission keeps its detection on the list (resolved or scheduled), even when the condition has gone.
    for (const [id, w] of Object.entries(missions)) {
      if (!detections.some((d) => d.id === id) && w.data.insight) detections.push({ ...w.data.insight, state: w.status === "completed" ? "resolved" : "in_progress", mission: { id: w.id, status: w.status, statusText: w.statusText, completedAt: w.status === "completed" ? w.updatedAt : null } });
    }
    detections.sort((a, b) => (b.state === "open") - (a.state === "open") || sev[b.severity] - sev[a.severity] || b.valueQar - a.valueQar);
    const statusOf = (assetId) => {
      const open = detections.filter((d) => d.assetId === assetId && d.state !== "resolved");
      if (open.some((d) => d.state === "open" && d.severity === "high")) return "alert";
      if (open.some((d) => d.state === "open" && d.severity === "medium")) return "watch";
      if (open.some((d) => d.state === "open")) return "opportunity";
      if (open.some((d) => d.state === "in_progress" || d.state === "scheduled")) return "scheduled";
      return "ok";
    };
    const assets = this.#assets.map((a) => ({
      ...a,
      status: statusOf(a.id),
      metrics: now[a.id].map((x) => (history ? { ...x, history: [...(history[`${a.id}.${x.key}`] ?? []), x.value] } : x)),
      ...(a.id === "lifts" ? { cars: s.cars } : {}),
      ...(a.id === "diesel" ? { litres: Math.round(s.litres), capacity: DIESEL_CAPACITY, autonomyH: round(s.autonomy, 1), refuelling: s.refuelling, fill: round(s.litres / DIESEL_CAPACITY, 3) } : {}),
      ...(a.id === "water-roof" ? { fill: round(s.roof / 100, 3), pump: s.filling } : {}),
      ...(a.id === "water-reserve" ? { fill: round(s.reserve / 100, 3) } : {}),
      ...(a.id === "towers" ? { fan: round(s.fanPct / 100, 2) } : {}),
      ...(a.id.startsWith("chiller-") ? { running: s.chillers.find((c) => c.id === a.id).load > 0, load: round(s.chillers.find((c) => c.id === a.id).load) } : {}),
      ...(a.id === "ev" ? { inUse: s.evInUse } : {}),
    }));
    // Energy so far today: a coarse integral of the day's curves (15-minute steps).
    let loadKwh = 0;
    let solarKwh = 0;
    for (let x = 0; x < m; x += 15) {
      const span = Math.min(15, m - x) / 60;
      const past = sample(t - (m - x) * 60, x, occ, effects);
      loadKwh += past.loadKw * span;
      solarKwh += past.solarKw * span;
    }
    const gridKwh = Math.max(0, loadKwh - solarKwh);
    const open = detections.filter((d) => d.state === "open");
    const done = detections.filter((d) => d.state !== "open" && d.mission?.status === "completed");
    const sensors = assets.reduce((sum, a) => sum + a.sensors, 0);
    return {
      at: new Date(nowMs).toISOString(),
      clock: hhmm(m),
      tickMs: TICK_MS,
      sensors,
      readingsPerMinute: sensors * (60_000 / TICK_MS),
      registry: { ...this.#registry, assets: assets.length },
      weather: { outdoorC: round(s.outdoor, 1), coolingLoad: round(s.cooling) },
      occupancy: round(occ * 100, 1),
      energy: {
        loadKw: Math.round(s.loadKw),
        solarKw: Math.round(s.solarKw),
        gridKw: Math.round(s.gridKw),
        chillerKw: Math.round(s.chillerKw),
        todayKwh: Math.round(loadKwh),
        solarTodayKwh: Math.round(solarKwh),
        costTodayQar: Math.round(gridKwh * TARIFF_QAR),
        solarSavedQar: Math.round(solarKwh * TARIFF_QAR),
        co2TodayKg: Math.round(gridKwh * GRID_KG_CO2),
        co2AvoidedKg: Math.round(solarKwh * GRID_KG_CO2),
      },
      summary: {
        assets: assets.length,
        ok: assets.filter((a) => a.status === "ok").length,
        watch: assets.filter((a) => a.status === "watch").length,
        alert: assets.filter((a) => a.status === "alert").length,
        opportunity: assets.filter((a) => a.status === "opportunity").length,
        scheduled: assets.filter((a) => a.status === "scheduled").length,
        open: open.length,
        atStakeQar: open.reduce((sum, d) => sum + d.valueQar, 0),
        capturedQar: done.reduce((sum, d) => sum + d.valueQar, 0),
      },
      assets,
      insights: detections,
      briefing: this.#briefing,
    };
  }

  /** Starts the predictive-maintenance mission for a detection (once: while one is open, it is returned). */
  async act(id, { trigger = "iot" } = {}) {
    const insight = this.view(false).insights.find((d) => d.id === id);
    if (!insight) throw Object.assign(new Error("That detection is no longer active"), { status: 404 });
    if (insight.mission) return { workflow: workflows.get(insight.mission.id), existing: true };
    const { mission, state, ...snapshot } = insight;
    return { workflow: await workflows.start("facility_maintenance", { insight: snapshot, trigger }), existing: false };
  }

  /** The AI facility analyst (Azure OpenAI over the live telemetry); one at a time, reused for 45 seconds. */
  async briefing() {
    if (!config.chat?.endpoint || !config.chat?.deployment) throw Object.assign(new Error("No Azure OpenAI chat model is configured"), { status: 503 });
    if (this.#briefing && Date.now() - Date.parse(this.#briefing.at) < 45_000) return this.#briefing;
    this.#pending ??= this.#ask().finally(() => (this.#pending = null));
    return this.#pending;
  }

  async #ask() {
    const v = this.view(false);
    // The hotel's history from Microsoft Fabric; the briefing still works on the live data alone when it cannot be read.
    const history = this.#history ? await this.#history().catch((error) => (console.error("[facility] Fabric history unavailable:", error.message), null)) : null;
    const facts = {
      hotel: { name: config.hotel.name, time: v.clock, occupancy: `${v.occupancy}%`, rooms: TOTAL_ROOMS, outdoor: `${v.weather.outdoorC} °C` },
      energy: v.energy,
      assets: v.assets.map((a) => ({ name: a.name, zone: a.zone, status: a.status, readings: Object.fromEntries(a.metrics.map((x) => [x.label, `${x.value}${x.unit ? ` ${x.unit}` : ""}`])) })),
      detections: v.insights.map((d) => ({ id: d.id, state: d.state, severity: d.severity, category: d.category, title: d.title, evidence: d.evidence, prediction: d.prediction, recommendation: d.recommendation, valueQar: d.valueQar, confidence: d.confidence })),
      ...(history ? { history: { sensors30d: history.sensors30d, pastIncidents: history.pastIncidents, last30Days: history.last30Days } } : {}),
    };
    const started = Date.now();
    const result = await chatJson(
      [
        { role: "system", content: briefingSystem() },
        { role: "user", content: JSON.stringify(facts) },
      ],
      { maxTokens: 4000 },
    );
    const ids = new Set(v.insights.map((d) => d.id));
    const priorities = (Array.isArray(result.priorities) ? result.priorities : []).slice(0, 4).map((p) => ({
      title: text(p?.title, 80),
      why: text(p?.why, 300),
      action: text(p?.action, 300),
      when: text(p?.when, 60),
      valueQar: Math.max(0, Math.min(10_000_000, Math.round(Number(p?.valueQar) || 0))),
      detection: ids.has(p?.detection) ? p.detection : null,
    }));
    this.#briefing = {
      at: new Date().toISOString(),
      clock: v.clock,
      model: config.chat.deployment,
      seconds: round((Date.now() - started) / 1000, 1),
      readings: v.sensors,
      headline: text(result.headline, 120),
      summary: text(result.summary, 600),
      risk: ["low", "medium", "high"].includes(result.risk) ? result.risk : "medium",
      priorities: priorities.filter((p) => p.title),
      savings: { monthlyQar: Math.max(0, Math.round(Number(result.savings?.monthlyQar) || 0)), note: text(result.savings?.note, 240) },
      outlook: text(result.outlook, 300),
      insight: text(result.insight, 300),
      grounding: history ? { source: history.source, rows: history.rows, days: history.days } : null,
    };
    this.emit("briefing", this.#briefing);
    this.emit("tick", this.view(false));
    return this.#briefing;
  }
}

export const facility = new Facility();
