// Azure Maps as live data for the agents, not only as the map: the weather where the network is (now and the next 72
// hours: cooling margins, dust, rain on splice closures) and drive times with live traffic (when a crew can be on site).
// Keyless: the app's managed identity (Azure Maps Data Reader on the account) gets a Microsoft Entra token and sends it
// with the account's client ID. Every answer is cached. When Azure Maps is not configured or does not answer, a Doha
// climatology model and road-distance estimates stand in, marked as such, so the twin and Foresight always have figures.
import { getToken } from "./azure.js";
import { config } from "./config.js";

const ATLAS = "https://atlas.microsoft.com";
const SCOPE = "https://atlas.microsoft.com/.default";
const WEATHER_TTL = 30 * 60_000;
const ROUTE_TTL = 10 * 60_000;
const RETRY_AFTER = 5 * 60_000;
const TIMEOUT_MS = 8000;
const HOUR = 3_600_000;

const round = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const toRad = (d) => (d * Math.PI) / 180;

/** Great-circle distance in km between two [lat, lon] points. */
export function haversineKm([lat1, lon1], [lat2, lon2]) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

// Doha's climate normals by month: [mean daily maximum °C, mean daily minimum °C, mean relative humidity %, days with rain].
const DOHA_NORMALS = [
  [22, 14, 74, 2],
  [23, 15, 70, 2],
  [27, 18, 63, 2],
  [32, 22, 53, 1],
  [38, 27, 44, 0],
  [41, 29, 48, 0],
  [41, 31, 55, 0],
  [40, 31, 63, 0],
  [38, 29, 64, 0],
  [35, 25, 62, 0],
  [29, 20, 66, 1],
  [24, 16, 73, 2],
];
const dohaParts = (ms) => {
  const d = new Date(ms + 3 * HOUR);
  return { month: d.getUTCMonth(), hour: d.getUTCHours() + d.getUTCMinutes() / 60, day: Math.floor((ms + 3 * HOUR) / 86_400_000) };
};
// A steady day-to-day wobble (the same for every caller): one day a little warmer, the next a little cooler.
const wobble = (day, salt) => Math.sin(day * 12.9898 + salt * 78.233) * 0.5 + Math.sin(day * 0.37 + salt) * 0.5;

/**
 * The weather Doha's climate gives for a moment: the coolest hour just before sunrise, the warmest at 14:00, humidity
 * the other way round, a sea breeze in the afternoon. Not a forecast: the stand-in when Azure Maps does not answer.
 */
export function climate(atMs = Date.now()) {
  const { month, hour, day } = dohaParts(atMs);
  const [max, min, rh, rainDays] = DOHA_NORMALS[month];
  const shift = wobble(day, 1) * 1.6;
  // Cosine between 05:00 (minimum) and 14:00 (maximum), then back down overnight.
  const phase = hour >= 5 && hour <= 14 ? (hour - 5) / 9 : hour > 14 ? 1 - (hour - 14) / 15 : 1 - (hour + 10) / 15;
  const warmth = (1 - Math.cos(Math.PI * clamp(phase, 0, 1))) / 2;
  const temperatureC = round(min + (max - min) * warmth + shift, 1);
  const humidity = Math.round(clamp(rh + (0.5 - warmth) * 34 + wobble(day, 2) * 6, 18, 96));
  const windKph = round(clamp(11 + warmth * 9 + wobble(day, 3) * 5, 3, 40), 0);
  const rainChance = rainDays ? clamp(Math.round((rainDays / 30) * 100 + wobble(day, 4) * 6), 0, 35) : 0;
  const dust = month >= 3 && month <= 7 && windKph > 22;
  const phrase = rainChance > 20 ? "Chance of showers" : dust ? "Hazy, blowing dust" : warmth > 0.6 ? (max >= 38 ? "Hot and sunny" : "Sunny") : hour < 6 || hour > 18 ? "Clear" : "Mostly sunny";
  return { at: new Date(atMs).toISOString(), temperatureC, feelsC: round(temperatureC + (humidity > 60 ? (humidity - 60) / 8 : 0), 1), humidity, windKph, gustKph: round(windKph * 1.45, 0), precipitationProbability: rainChance, rainMm: 0, visibilityKm: dust ? 4 : 10, phrase, source: "climatology" };
}

/** Drive time estimate without Azure Maps: road distance about 1.35 times the straight line, city speeds. */
export function estimateRoute(from, to) {
  const straight = haversineKm(from, to);
  const km = straight * 1.35;
  const kph = km < 8 ? 32 : km < 30 ? 55 : 85;
  return { km: round(km, 1), minutes: Math.max(4, Math.round((km / kph) * 60 + 3)), trafficDelayMin: 0, points: [from, to], source: "estimate" };
}

class MapsServices {
  #cache = new Map();
  #failedAt = { weather: 0, route: 0 };
  #stats = { weather: { calls: 0, ok: 0, failed: 0, lastOkAt: null, lastError: null, lastMs: null }, route: { calls: 0, ok: 0, failed: 0, lastOkAt: null, lastError: null, lastMs: null } };

  /** Whether the server can call Azure Maps (an account client ID is configured). */
  get configured() {
    return Boolean(config.maps?.clientId);
  }

  status() {
    return { configured: this.configured, weather: { ...this.#stats.weather, live: this.#live("weather") }, route: { ...this.#stats.route, live: this.#live("route") } };
  }

  #live(kind) {
    return this.configured && Date.now() - this.#failedAt[kind] > RETRY_AFTER && this.#stats[kind].ok > 0;
  }

  async #get(kind, pathAndQuery) {
    if (!this.configured) throw new Error("Azure Maps is not configured (AZURE_MAPS_CLIENT_ID)");
    if (Date.now() - this.#failedAt[kind] < RETRY_AFTER) throw new Error(this.#stats[kind].lastError ?? "Azure Maps did not answer a moment ago");
    const s = this.#stats[kind];
    s.calls++;
    const started = Date.now();
    try {
      const token = await Promise.race([getToken(SCOPE), new Promise((_, reject) => setTimeout(() => reject(new Error("No Azure Maps token in time")), TIMEOUT_MS).unref?.())]);
      const response = await fetch(`${ATLAS}${pathAndQuery}`, { headers: { Authorization: `Bearer ${token}`, "x-ms-client-id": config.maps.clientId, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(`Azure Maps ${kind} returned HTTP ${response.status}: ${(await response.text()).slice(0, 160)}`);
      const body = await response.json();
      Object.assign(s, { ok: s.ok + 1, lastOkAt: new Date().toISOString(), lastError: null, lastMs: Date.now() - started });
      return body;
    } catch (error) {
      this.#failedAt[kind] = Date.now();
      Object.assign(s, { failed: s.failed + 1, lastError: String(error.message ?? error).slice(0, 200), lastMs: Date.now() - started });
      throw error;
    }
  }

  async #cached(key, ttl, load) {
    const hit = this.#cache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    if (hit?.pending) return hit.pending;
    const pending = load().then(
      (value) => {
        this.#cache.set(key, { at: Date.now(), value });
        return value;
      },
      (error) => {
        this.#cache.delete(key);
        throw error;
      },
    );
    this.#cache.set(key, { at: 0, pending, value: hit?.value });
    return pending;
  }

  /** The weather now at a place (Azure Maps current conditions, or the climatology stand-in). */
  async current([lat, lon]) {
    const key = `cur:${lat.toFixed(2)},${lon.toFixed(2)}`;
    try {
      return await this.#cached(key, WEATHER_TTL, async () => {
        const body = await this.#get("weather", `/weather/currentConditions/json?api-version=1.1&query=${lat},${lon}&unit=metric&language=en-GB`);
        const r = body?.results?.[0];
        if (!r) throw new Error("Azure Maps gave no current conditions");
        return {
          at: r.dateTime ?? new Date().toISOString(),
          temperatureC: round(r.temperature?.value, 1),
          feelsC: round(r.realFeelTemperature?.value, 1),
          humidity: r.relativeHumidity ?? null,
          windKph: round(r.wind?.speed?.value, 0),
          gustKph: round(r.windGust?.speed?.value, 0),
          precipitationProbability: r.hasPrecipitation ? 100 : 0,
          rainMm: round(r.precipitationSummary?.pastHour?.value ?? 0, 1),
          visibilityKm: round(r.visibility?.value, 0),
          phrase: r.phrase ?? "",
          iconCode: r.iconCode ?? null,
          source: "azure-maps",
        };
      });
    } catch {
      return climate();
    }
  }

  /** The next `hours` (at most 72) of hourly weather at a place: Azure Maps' hourly forecast, or the climatology. */
  async hourly([lat, lon], hours = 72) {
    const span = Math.min(72, Math.max(1, hours));
    const key = `hr:${lat.toFixed(2)},${lon.toFixed(2)}`;
    let list = null;
    try {
      list = await this.#cached(key, WEATHER_TTL, async () => {
        const body = await this.#get("weather", `/weather/forecast/hourly/json?api-version=1.1&query=${lat},${lon}&duration=72&unit=metric&language=en-GB`);
        const rows = (body?.forecasts ?? []).map((f) => ({
          at: new Date(Date.parse(f.date)).toISOString(),
          temperatureC: round(f.temperature?.value, 1),
          feelsC: round(f.realFeelTemperature?.value, 1),
          humidity: f.relativeHumidity ?? null,
          windKph: round(f.wind?.speed?.value, 0),
          gustKph: round(f.windGust?.speed?.value, 0),
          precipitationProbability: f.precipitationProbability ?? 0,
          rainMm: round(f.totalLiquid?.value ?? f.rain?.value ?? 0, 1),
          visibilityKm: round(f.visibility?.value, 0),
          phrase: f.iconPhrase ?? "",
          iconCode: f.iconCode ?? null,
          source: "azure-maps",
        }));
        if (!rows.length) throw new Error("Azure Maps gave no hourly forecast");
        return rows;
      });
    } catch {
      list = null;
    }
    if (list?.length) return list.filter((f) => Date.parse(f.at) >= Date.now() - HOUR).slice(0, span);
    const start = Math.floor(Date.now() / HOUR) * HOUR + HOUR;
    return Array.from({ length: span }, (_, i) => climate(start + i * HOUR));
  }

  /** The weather at `atMs` from the hourly forecast (or the climatology beyond it). */
  async at([lat, lon], atMs) {
    if (atMs <= Date.now() + 30 * 60_000) return this.current([lat, lon]);
    const list = await this.hourly([lat, lon], 72);
    const hit = list.reduce((best, f) => (Math.abs(Date.parse(f.at) - atMs) < Math.abs(Date.parse(best.at) - atMs) ? f : best), list[0]);
    return hit && Math.abs(Date.parse(hit.at) - atMs) <= 90 * 60_000 ? hit : climate(atMs);
  }

  /** Drive time with live traffic between two [lat, lon] points (Azure Maps Route Directions, or an estimate). */
  async route(from, to) {
    const key = `rt:${from.map((v) => v.toFixed(3)).join(",")}:${to.map((v) => v.toFixed(3)).join(",")}`;
    try {
      return await this.#cached(key, ROUTE_TTL, async () => {
        const body = await this.#get("route", `/route/directions/json?api-version=1.0&query=${from[0]},${from[1]}:${to[0]},${to[1]}&traffic=true&travelMode=car&routeType=fastest`);
        const r = body?.routes?.[0];
        if (!r?.summary) throw new Error("Azure Maps found no route");
        const pts = (r.legs ?? []).flatMap((l) => l.points ?? []).map((p) => [round(p.latitude, 5), round(p.longitude, 5)]);
        const step = Math.max(1, Math.ceil(pts.length / 60));
        return {
          km: round(r.summary.lengthInMeters / 1000, 1),
          minutes: Math.max(1, Math.round(r.summary.travelTimeInSeconds / 60)),
          trafficDelayMin: Math.round((r.summary.trafficDelayInSeconds ?? 0) / 60),
          points: pts.filter((_, i) => i % step === 0 || i === pts.length - 1),
          source: "azure-maps",
        };
      });
    } catch {
      return estimateRoute(from, to);
    }
  }
}

export const mapsServices = new MapsServices();
