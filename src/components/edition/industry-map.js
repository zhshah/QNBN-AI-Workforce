// Helpers for an edition's live map (IndustryTwin.jsx): the colours of routes and vehicles, the vehicles' icons (drawn
// from above, nose up, turned on the map to their heading) and where something is along a route at a moment.

export const STATUS_COLOR = { critical: "#ff3b5c", major: "#ff7a1a", minor: "#ffb020", warning: "#ffd166", restored: "#3dff9a" };
export const RESPONDER = { out: "#ff7a1a", back: "#3dff9a" };
export const QATAR = [50.74, 24.45, 51.68, 26.2];

// A route's colour from what it carries (its kind is free text: "subsea pipeline", "shipping lane", "220 kV line").
const ROUTE_COLORS = [
  [/subsea/i, "#4f7dff"],
  [/pipe|gas|oil|condensate|crude|ngl|lng line|product line/i, "#ff9f43"],
  [/ship|sea|lane|vessel|marine|tanker|berth/i, "#2ee6ff"],
  [/flight|air|approach|departure|helicopter|runway|taxi/i, "#c4a7ff"],
  [/power|kv|transmission|grid|feeder|overhead/i, "#ffe066"],
  [/cash/i, "#3dffa0"],
  [/fibre|fiber|broadcast|link|satellite|uplink|microwave|signal/i, "#ff8fd0"],
  [/conveyor|rail|metro|tram/i, "#9fe8ff"],
  [/ambulance|emergency|blue light/i, "#ff6b81"],
  [/road|truck|delivery|haul|logistics|supply|van|cold chain|drive/i, "#ffd166"],
];
const PALETTE = ["#2ee6ff", "#ffd166", "#ff8fd0", "#9fe8ff", "#c4a7ff", "#7ee0c3"];
export function routeColor(kind = "") {
  for (const [pattern, color] of ROUTE_COLORS) if (pattern.test(kind)) return color;
  let h = 0;
  for (const ch of String(kind)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/** The icon a moving thing gets, from its kind ("lng-carrier", "tanker-truck", "aircraft", "cash-van"). */
export function vehicleOf(kind = "") {
  const k = String(kind).toLowerCase();
  if (/heli/.test(k)) return "heli";
  if (/air|plane|jet|flight|a3\d\d|b7\d\d|freighter/.test(k)) return "plane";
  if (/truck|lorry|bowser|mixer|trailer|tipper|dump|loader|excavator|crane|pump/.test(k)) return "truck";
  if (/lng|carrier|tanker|vessel|ship|boat|barge|tug|ferry|dhow|yacht|dredger|launch/.test(k)) return "ship";
  if (/ambul/.test(k)) return "ambulance";
  return "van";
}
export const VEHICLE_COLOR = { plane: "#ffffff", heli: "#ffd166", ship: "#7ee0ff", truck: "#ffb020", van: "#3dffa0", ambulance: "#ffffff" };
export const VEHICLE_LABEL = { plane: "Aircraft", heli: "Helicopters", ship: "Vessels", truck: "Trucks", van: "Vans", ambulance: "Ambulances" };

const OUTLINE = "#05101f";
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">${body}</svg>`;
const SHAPES = {
  plane: (c) => svg(`<path d="M24 3c1.6 0 2.6 1.6 2.6 3.6v11.2l15.4 9v3.6l-15.4-4.6v9.4l4.4 3.4v3l-7-2-7 2v-3l4.4-3.4v-9.4L6 30.4v-3.6l15.4-9V6.6C21.4 4.6 22.4 3 24 3z" fill="${c}" stroke="${OUTLINE}" stroke-width="1.6" stroke-linejoin="round"/>`),
  heli: (c) => svg(`<g stroke="${OUTLINE}" stroke-width="1.4"><ellipse cx="24" cy="20" rx="6.5" ry="9" fill="${c}"/><rect x="22.6" y="27" width="2.8" height="16" rx="1.2" fill="${c}"/><rect x="17" y="40" width="14" height="3.4" rx="1.2" fill="${c}"/></g><g stroke="${c}" stroke-width="2.4" stroke-linecap="round"><line x1="7" y1="4" x2="41" y2="36"/><line x1="41" y1="4" x2="7" y2="36"/></g>`),
  ship: (c) => svg(`<path d="M24 2c4 5 7.5 10 7.5 16v24c0 2-1.5 3.6-3.5 3.6h-8c-2 0-3.5-1.6-3.5-3.6V18c0-6 3.5-11 7.5-16z" fill="${c}" stroke="${OUTLINE}" stroke-width="1.6"/><rect x="19.5" y="25" width="9" height="11" rx="1.5" fill="${OUTLINE}" opacity=".45"/>`),
  truck: (c) => svg(`<rect x="15.5" y="15" width="17" height="30" rx="2" fill="${c}" stroke="${OUTLINE}" stroke-width="1.6"/><rect x="16.5" y="4" width="15" height="11" rx="3" fill="${c}" stroke="${OUTLINE}" stroke-width="1.6"/><rect x="19" y="6" width="10" height="4.5" rx="1" fill="${OUTLINE}" opacity=".55"/>`),
  van: (c) => svg(`<rect x="16" y="7" width="16" height="34" rx="5" fill="${c}" stroke="${OUTLINE}" stroke-width="1.6"/><rect x="18.5" y="10" width="11" height="6.5" rx="1.5" fill="${OUTLINE}" opacity=".55"/>`),
  ambulance: (c) => svg(`<rect x="16" y="7" width="16" height="34" rx="5" fill="${c}" stroke="${OUTLINE}" stroke-width="1.6"/><rect x="18.5" y="10" width="11" height="6.5" rx="1.5" fill="${OUTLINE}" opacity=".55"/><path d="M22.4 22h3.2v3.4H29v3.2h-3.4V32h-3.2v-3.4H19v-3.2h3.4z" fill="#ff3b5c"/>`),
};

/** Every icon the map uses, as [id, svg]: the vehicles in their colours, and the responders out (orange) and back (green). */
export function icons() {
  const out = Object.entries(SHAPES).map(([id, draw]) => [`v-${id}`, draw(VEHICLE_COLOR[id])]);
  for (const v of ["van", "heli"]) {
    out.push([`out-${v}`, SHAPES[v](RESPONDER.out)]);
    out.push([`back-${v}`, SHAPES[v](RESPONDER.back)]);
  }
  return out;
}

/** A path measured once, so things move along it at an even speed. */
export function measure(path) {
  const lengths = [];
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const [x1, y1] = path[i - 1];
    const [x2, y2] = path[i];
    const l = Math.hypot((x2 - x1) * Math.cos((y1 * Math.PI) / 180), y2 - y1);
    lengths.push(l);
    total += l;
  }
  return { path, lengths, total };
}

/** Where along a measured path fraction `t` (0-1) is: [lon, lat] and the heading there (degrees from north). */
export function along(m, t) {
  const { path, lengths, total } = m;
  if (path.length < 2 || !total) return { at: path[0], heading: 0 };
  let left = Math.max(0, Math.min(1, t)) * total;
  for (let i = 1; i < path.length; i++) {
    const l = lengths[i - 1];
    if (left <= l || i === path.length - 1) {
      const f = l ? Math.min(1, left / l) : 0;
      const [x1, y1] = path[i - 1];
      const [x2, y2] = path[i];
      const heading = (Math.atan2((x2 - x1) * Math.cos((y1 * Math.PI) / 180), y2 - y1) * 180) / Math.PI;
      return { at: [x1 + (x2 - x1) * f, y1 + (y2 - y1) * f], heading };
    }
    left -= l;
  }
  return { at: path.at(-1), heading: 0 };
}

/** Where a mover is at `now` (ms): round and round its route, or there and back (`back`), `minutes` a pass. */
export function moverAt(mover, measured, now) {
  const pass = mover.minutes * 60_000;
  if (mover.back) {
    const u = (now / pass + mover.offset * 2) % 2;
    const out = u <= 1;
    const p = along(measured, out ? u : 2 - u);
    return { at: p.at, heading: out ? p.heading : p.heading + 180 };
  }
  return along(measured, (now / pass + mover.offset) % 1);
}

/** Where a responder is at `now`: at its depot while getting ready, on the way, on site, or on its way back. */
export function tripAt(trip, measured, now) {
  const depart = Date.parse(trip.departAt);
  const arrive = Date.parse(trip.arriveAt);
  const f = Math.max(0, Math.min(1, (now - depart) / Math.max(1, arrive - depart)));
  if (trip.state === "returning") {
    const p = along(measured, 1 - f);
    return { at: p.at, heading: p.heading + 180, moving: f < 1 };
  }
  const p = along(measured, trip.state === "on_site" ? 1 : trip.state === "preparing" ? 0 : f);
  return { at: p.at, heading: p.heading, moving: trip.state === "en_route" && f < 1 };
}

/** A circle of `metres` around a place, as a polygon ring of [lon, lat]. */
export function circle(lat, lon, metres, sides = 20) {
  const dLat = metres / 110_574;
  const dLon = metres / (111_320 * Math.cos((lat * Math.PI) / 180));
  const ring = [];
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * 2 * Math.PI;
    ring.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return [ring];
}

/** "14:32" in Doha time. */
export const clockOf = (iso) => (iso ? new Date(Date.parse(iso) + 3 * 3_600_000).toISOString().slice(11, 16) : "");
