// QNBN's reason-for-outage (RFO) report and the damage claim against the contractor that cut a cable, built from a war
// room (server/noc/war-room.js) or, for a past major incident, from QNBN's records: client-ready, QNBN-branded HTML pages
// the browser prints or saves as PDF. Pure functions of plain data (no state, no I/O): the war room feeds them its view.
import { addWorkingDays, CLIENTS, H, hash, seeded, SLA, SLA_PROFILES } from "../qnbn-data.js";
import { NETWORK } from "../network-twin.js";
import { TELECOM } from "../industry-telecom.js";

const MIN = 60_000;
const TZ = "Asia/Qatar";
const PACK = Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c]));
const SPEC = Object.fromEntries((TELECOM.specialists ?? []).map((s) => [s.ref, s]));
const PEOPLE = {
  manager: { name: "Dr. Mariam Al-Sulaiti", title: PACK.c_noc_manager?.role ?? "Duty NOC Manager" },
  rania: { name: SPEC.rania?.name ?? "Rania", title: SPEC.rania?.title ?? "Major Incident Communications Agent" },
  yousef: { name: TELECOM.agents?.operations?.name ?? "Yousef", title: TELECOM.agents?.operations?.title ?? "NOC Incident Agent" },
  basel: { name: SPEC.basel?.name ?? "Basel", title: SPEC.basel?.title ?? "Permits & Third-Party Damage Agent" },
  accounts: { name: PACK.c_account_manager?.name ?? "Noor Al-Jaber", title: PACK.c_account_manager?.role ?? "Key Account Manager" },
  procurement: { name: PACK.c_procurement?.name ?? "Latifa Al-Mohannadi", title: PACK.c_procurement?.role ?? "Procurement & Contracts Manager" },
  ashghal: { name: PACK.c_ashghal_engineer?.name ?? "Eng. Saad Al-Naimi", title: PACK.c_ashghal_engineer?.role ?? "Roads Project Engineer" },
  aya: { name: SPEC.aya?.name ?? "Aya", title: SPEC.aya?.title ?? "Network Twin & AIOps Agent" },
};
const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const SEGMENT = Object.fromEntries(NETWORK.segments.map((s) => [s.id, s]));
const SITE = Object.fromEntries(NETWORK.sites.map((s) => [s.id, s]));

// ---------- helpers ----------
const toMs = (v) => (v == null || v === "" ? null : typeof v === "number" ? v : Date.parse(v));
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const num = (n, d = 0) => Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const clockOf = (v) => (v == null ? "–" : new Date(toMs(v)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ }));
const whenOf = (v) => (v == null ? "–" : new Date(toMs(v)).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: TZ }));
const dayOf = (v) => (v == null ? "–" : new Date(toMs(v)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: TZ }));
function lasted(minutes) {
  const m = Math.max(0, Math.round(minutes ?? 0));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

// ---------- the repair's schedule of rates (Gulf FiberWorks framework agreement; demonstration figures) ----------
const CABLE_PRICE = { 48: 18, 96: 26, 144: 34, 288: 52 };
const CLOSURE_PRICE = { 48: 1150, 96: 1450, 144: 1900, 288: 2650 };
export const RATES = {
  callOut: 4500,
  nightSurcharge: 0.25,
  engineerHour: 350,
  crewHour: 1150,
  excavationMetre: 1200,
  jointSetup: 650,
  splice: 35,
  otdr: 1800,
  trafficHour: 280,
  sectionM: 60,
  cablePerMetre: (fibres) => CABLE_PRICE[fibres] ?? 34,
  closure: (fibres) => CLOSURE_PRICE[fibres] ?? 1900,
};

// ---------- the OTDR trace ----------
/** An OTDR trace (server/noc/otdr.js traceFor) made small enough to keep and to draw: its shape, events and the fault. */
export function compactTrace(t, max = 300) {
  if (!t || !Array.isArray(t.points) || t.points.length < 2) return null;
  const valid = (p) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]));
  const shrink = (list) => {
    const pts = (list ?? []).filter(valid).map((p) => [Number(p[0]), Number(p[1])]);
    if (pts.length <= max) return pts;
    const out = [];
    const step = pts.length / Math.floor(max / 2);
    for (let i = 0; i < pts.length; i += step) {
      const bucket = pts.slice(Math.floor(i), Math.max(Math.floor(i) + 1, Math.floor(i + step)));
      out.push(bucket[0]);
      // Keep each bucket's biggest swing: a reflection or the break's spike survives the thinning.
      const peak = bucket.reduce((m, p) => (Math.abs(p[1] - bucket[0][1]) > Math.abs(m[1] - bucket[0][1]) ? p : m), bucket[0]);
      if (peak !== bucket[0]) out.push(peak);
    }
    if (out.at(-1) !== pts.at(-1)) out.push(pts.at(-1));
    return out.map(([x, y]) => [round(x, 4), round(y, 3)]);
  };
  const f = t.fault;
  return {
    segmentId: t.segmentId ?? null,
    name: t.name ?? null,
    wavelength: t.wavelength ?? 1550,
    fromName: t.fromName ?? null,
    toName: t.toName ?? null,
    opticalKm: Number.isFinite(Number(t.opticalKm)) ? Number(t.opticalKm) : null,
    status: t.status ?? null,
    points: shrink(t.points),
    baseline: shrink(t.baseline),
    events: (t.events ?? []).filter((e) => Number.isFinite(Number(e?.km))).slice(0, 80).map((e) => ({ km: Number(e.km), type: e.type ?? "event", lossDb: e.lossDb ?? null, reflectanceDb: e.reflectanceDb ?? null, manhole: e.manhole ?? null, closureId: e.closureId ?? null })),
    fault: f && Number.isFinite(Number(f.km)) ? { km: Number(f.km), type: f.type ?? "break", reflectanceDb: f.reflectanceDb ?? null, lossDb: f.lossDb ?? null, manhole: f.manhole ?? null, closureId: f.closureId ?? null } : null,
    summary: clip(t.summary, 320) || null,
    acquisition: t.acquisition ? { at: t.acquisition.at ?? null, rtu: t.acquisition.rtu ?? null, rtuSite: t.acquisition.rtuSite ?? null, port: t.acquisition.port ?? null, pulse: t.acquisition.pulse ?? null } : null,
    synthetic: Boolean(t.synthetic),
  };
}

/** A trace drawn from the route records when the fibre monitoring module is not installed: the slope, the splices, the break. */
export function syntheticTrace({ segment, km = null, broken = false, closures = [], seed = "trace" }) {
  if (!segment) return null;
  const rand = seeded(hash(`otdr:${segment.id}:${seed}`));
  const slack = 1.012;
  const length = segment.lengthKm * slack;
  const alpha = 0.205 + rand() * 0.02;
  const events = closures.map((c) => ({ km: round(c.km * slack, 4), type: "splice", lossDb: round(0.02 + rand() * 0.05, 3), reflectanceDb: null, manhole: c.manhole, closureId: c.id })).sort((a, b) => a.km - b.km);
  const draw = (end, noisy) => {
    const pts = [];
    let loss = 0;
    let k = 0;
    for (let i = 0; i <= 240; i++) {
      const x = (end * i) / 240;
      while (k < events.length && events[k].km <= x) loss += events[k++].lossDb;
      pts.push([round(x, 4), round(-alpha * x - loss + (i === 0 ? 3.5 : 0) + (noisy ? (rand() - 0.5) * 0.05 : 0), 3)]);
    }
    const y = pts.at(-1)[1];
    pts.push([round(end + 0.002, 4), round(y + (end < length ? 4.2 : 3), 3)]);
    for (let i = 1; i <= 24; i++) pts.push([round(end + 0.01 + i * 0.03, 4), round(-26 - (noisy ? rand() * 3 : 1.5), 3)]);
    return pts;
  };
  const breakKm = broken && km != null ? round(km * slack, 4) : null;
  const from = SITE[segment.from]?.name ?? segment.from;
  return {
    segmentId: segment.id,
    name: segment.name,
    wavelength: 1550,
    fromName: from,
    toName: SITE[segment.to]?.name ?? segment.to,
    opticalKm: round(length, 3),
    points: draw(breakKm ?? length, true),
    baseline: draw(length, false),
    events: [...events.filter((e) => breakKm == null || e.km < breakKm), ...(breakKm != null ? [{ km: breakKm, type: "break", lossDb: null, reflectanceDb: -14.2, manhole: null, closureId: null }] : [])],
    fault: breakKm != null ? { km: breakKm, type: "break", reflectanceDb: -14.2, lossDb: null, manhole: null, closureId: null } : null,
    summary: breakKm != null ? `Break at ${breakKm.toFixed(3)} km of fibre from ${from}: Fresnel reflection, no light beyond.` : `Normal: ${events.length} splices as on the reference.`,
    acquisition: null,
    synthetic: true,
  };
}

function niceTicks(lo, hi, count) {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(round(v, 6));
  return out;
}
/** The trace as an inline SVG (printable): the as-built reference dashed, today's trace, the splices and the break. */
export function traceSvg(t, { width = 760, height = 250 } = {}) {
  if (!t?.points?.length) return "";
  const all = [...t.points, ...(t.baseline ?? [])];
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys) - 1, Math.max(...ys) + 1];
  const pad = { l: 48, r: 16, t: 16, b: 34 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const sx = (x) => pad.l + ((x - x0) / (x1 - x0 || 1)) * w;
  const sy = (y) => pad.t + (1 - (y - y0) / (y1 - y0 || 1)) * h;
  const path = (list) => list.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join("");
  const xt = niceTicks(x0, x1, 8);
  const yt = niceTicks(y0, y1, 5);
  const grid = [...xt.map((x) => `<line class="g" x1="${sx(x).toFixed(1)}" y1="${pad.t}" x2="${sx(x).toFixed(1)}" y2="${pad.t + h}"/><text class="ax" x="${sx(x).toFixed(1)}" y="${height - 14}" text-anchor="middle">${esc(num(x, x1 - x0 < 5 ? 1 : 0))}</text>`), ...yt.map((y) => `<line class="g" x1="${pad.l}" y1="${sy(y).toFixed(1)}" x2="${pad.l + w}" y2="${sy(y).toFixed(1)}"/><text class="ax" x="${pad.l - 6}" y="${(sy(y) + 3.5).toFixed(1)}" text-anchor="end">${esc(num(y, 0))}</text>`)].join("");
  const splices = (t.events ?? []).filter((e) => e.type === "splice" || e.type === "closure").map((e) => `<line class="ev" x1="${sx(e.km).toFixed(1)}" y1="${pad.t + h - 8}" x2="${sx(e.km).toFixed(1)}" y2="${pad.t + h}"><title>${esc(`${e.manhole ?? e.closureId ?? "Splice"} · ${num(e.km, 3)} km${e.lossDb != null ? ` · ${num(e.lossDb, 2)} dB` : ""}`)}</title></line>`).join("");
  const fault = t.fault ? (() => {
    const x = sx(t.fault.km);
    const label = `${t.fault.type === "break" ? "Break" : "Fault"} · ${num(t.fault.km, 3)} km`;
    return `<line class="brk" x1="${x.toFixed(1)}" y1="${pad.t}" x2="${x.toFixed(1)}" y2="${pad.t + h}"/><path class="brk-m" d="M${(x - 6).toFixed(1)},${pad.t}L${(x + 6).toFixed(1)},${pad.t}L${x.toFixed(1)},${pad.t + 9}Z"/><text class="brk-t" x="${(x + (x > width - 150 ? -8 : 8)).toFixed(1)}" y="${pad.t + 22}" text-anchor="${x > width - 150 ? "end" : "start"}">${esc(label)}</text>`;
  })() : "";
  return `<svg class="otdr" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(`OTDR trace of ${t.segmentId ?? "the cable"} at ${t.wavelength ?? 1550} nm${t.fault ? `: ${t.fault.type} at ${num(t.fault.km, 3)} km` : ""}`)}"><rect x="${pad.l}" y="${pad.t}" width="${w}" height="${h}" class="bg"/>${grid}${t.baseline?.length ? `<path class="ref" d="${path(t.baseline)}"/>` : ""}<path class="live" d="${path(t.points)}"/>${splices}${fault}<text class="ax" x="${pad.l + w / 2}" y="${height - 2}" text-anchor="middle">Distance from ${esc(t.fromName ?? "the CO")} (km of fibre)</text><text class="ax" transform="translate(12 ${pad.t + h / 2}) rotate(-90)" text-anchor="middle">dB</text></svg>`;
}
// ---------- the reason-for-outage report ----------
const CATEGORY = {
  cut: (f) => (f.permit ? "Third-party excavation (works under a dig permit)" : "Third-party excavation (works without a permit)"),
  power: () => "Power at a central office (mains and standby generator)",
  degrade: () => "Splice degradation (a stressed splice)",
  dig: () => "Third-party excavation next to a trunk (no damage)",
  water: () => "Water ingress in a splice closure",
};
function rootSummary(view) {
  const f = view.facts ?? {};
  const seg = view.segment;
  const mh = f.manhole;
  const km = view.locate?.routeKm ?? view.km;
  const at = `${km} km from ${seg?.fromName ?? ""}${mh ? `, ${mh.distanceM} m from manhole ${mh.manhole}` : ""}${view.road ? ` on ${view.road}` : ""}`;
  if (view.kind === "cut") return f.permit ? `Excavation by ${f.contractor}, working under Ashghal dig permit ${f.permit.id} (${f.permit.holder}), cut the ${seg.fibres}-fibre ${seg.tier} cable ${seg.id} ${at}.` : `Excavation by ${f.contractor} without a dig permit cut the ${seg.fibres}-fibre ${seg.tier} cable ${seg.id} ${at}; the works were reported to Ashghal and the police.`;
  if (view.kind === "power") return `The mains failed at ${view.site?.name} and the standby generator did not start (a fuel-solenoid fault); the site ran on its batteries until a portable generator was connected and Kahramaa restored the mains.`;
  if (view.kind === "dig") return `An excavator working ${f.permit ? `under permit ${f.permit.id} (${f.permit.holder})` : "without a permit"} came within 3 m of the cable ${seg?.id} ${at}; distributed acoustic sensing detected it and the works were stopped before any damage.`;
  if (view.kind === "water") return `Water entered splice closure ${view.closure?.id ?? mh?.closure} (${mh?.manhole ?? ""}) on ${seg?.id} through a failed cable-entry seal after rain.`;
  return `A tight bend at the splice tray of closure ${mh?.closure ?? ""} (${mh?.manhole ?? ""}) raised the loss on one tube of fibres of ${seg?.id}.`;
}
function evidenceOf(view) {
  const f = view.facts ?? {};
  const seg = view.segment;
  const mh = f.manhole;
  const out = [];
  if (seg) out.push(`RFTS ${view.kind === "dig" ? "DAS detection" : view.kind === "water" ? "closure sensors and OTDR step" : "loss-of-signal alarm"} at ${clockOf(view.openedAt)}, and the OTDR trace from ${seg.fromName} (${view.locate?.routeKm ?? view.km} km, ±${f.accuracyM ?? "–"} m)`);
  if (mh) out.push(`Route records (GIS): manhole ${mh.manhole}, splice closure ${mh.closure} at ${mh.km} km`);
  if (view.kind === "cut" || view.kind === "dig") out.push(f.permit ? `Ashghal dig permit ${f.permit.id} (${f.permit.holder})${f.permit.startsAt ? `, valid ${dayOf(f.permit.startsAt)} to ${dayOf(f.permit.endsAt)}` : ""}` : "Ashghal's permit register: no dig permit within 1 km of the break");
  if (f.refs?.stopWork && (view.kind === "cut" || view.kind === "dig")) out.push(`Stop-work notice ${f.refs.stopWork} issued through Ashghal to ${f.contractor}`);
  if (view.kind === "cut") out.push(`Site photographs and the GPS position (${num(view.lat, 5)}° N, ${num(view.lon, 5)}° E)`, `Ashghal emergency excavation permit ${f.refs.emergencyPermit}`, `Bidirectional OTDR acceptance after the repair at 1310 and 1550 nm (maximum splice loss ${f.loss?.max ?? "–"} dB)`);
  if (view.kind === "power") out.push("NMS power alarms, battery and hall-temperature records", "Gulf MEP Services' generator fault report");
  return out;
}
/** What QNBN did (corrective) and will do so it does not happen again (preventive), from the incident's facts. */
export function actionsFor(view) {
  const f = view.facts ?? {};
  const seg = view.segment;
  const unprotected = (view.impact?.circuits ?? []).filter((c) => c.wasDown && !c.protection).map((c) => c.id);
  const exposed = (view.impact?.circuits ?? []).filter((c) => c.wasDown && c.protection).map((c) => c.id);
  if (view.kind === "cut")
    return {
      corrective: [
        `Emergency excavation under Ashghal permit ${f.refs.emergencyPermit}: ${f.trenchM} m of trench to the duct at ${view.km} km.`,
        `A ${RATES.sectionM} m section of new ${seg.fibres}-fibre cable laid between two new joint closures; all ${seg.fibres} fibres spliced (${f.splice?.splices ?? seg.fibres * 2} splices), life-safety and critical government circuits first.`,
        `Bidirectional OTDR acceptance at 1310 and 1550 nm on every fibre: maximum splice loss ${f.loss?.max ?? "–"} dB, average ${f.loss?.avg ?? "–"} dB.`,
        `Works stopped${f.refs.stopWork ? ` (stop-work notice ${f.refs.stopWork})` : ""}; ${f.contractor} may resume only after a joint site meeting with QNBN and Ashghal.`,
        "Protected circuits reverted to their primary route; every trouble ticket closed with the client.",
      ],
      preventive: [
        `Replace the emergency joints with the permanent repair in a planned maintenance window (00:00–05:00), with at least 10 working days' notice to every client on ${seg.id}.`,
        `Marker posts and warning tape for 400 m either side of the break; distributed acoustic sensing (DAS) alerts tightened to 50 m around every active permit on ${seg.id} (${PEOPLE.aya.name}).`,
        f.permit ? `A joint site meeting with ${PEOPLE.ashghal.name} (Ashghal) and ${f.contractor} before the works resume: QNBN's route drawings on site and hand-dug trial holes within 3 m of QNBN ducts, as the permit requires.` : `The unauthorised works reported to Ashghal and the police; QNBN patrols on ${seg.id} while road works continue nearby.`,
        unprotected.length ? `Diverse routes proposed for the circuits that had none (${unprotected.join(", ")}) by ${PEOPLE.accounts.name}, ${PEOPLE.accounts.title}, within 10 working days.` : exposed.length ? `The diverse routes of ${exposed.join(", ")} shared this cable: re-route them on fully separate ducts.` : `Every circuit on ${seg.id} had a working diverse route: confirmed again at each client's next service review.`,
        "GIS as-built records and the RFTS reference trace updated with the new joints.",
      ],
    };
  if (view.kind === "power")
    return {
      corrective: ["Portable 500 kVA generator connected to the changeover panel by Gulf MEP Services.", "Standby generator's fuel solenoid replaced; the generator tested on load for 30 minutes.", "Batteries recharged and the hall's cooling checked back to normal."],
      preventive: ["Monthly on-load generator tests at every central office, with automatic start checks logged in the NMS.", "A second portable generator kept at the Msheireb CO store.", "Battery autonomy alarms raised at 3 hours instead of 2."],
    };
  if (view.kind === "dig")
    return {
      corrective: [`Stop-work notice ${f.refs.stopWork} issued through Ashghal; the excavator stopped before touching the duct.`, `Duct located by hand-dug trial holes and marked with posts and tape for 50 m.`, `${f.contractor} briefed on QNBN's route drawings and the permit conditions.`],
      preventive: [`QNBN watches the remaining works on site while the permit is active.`, `DAS alert zone around the permit tightened to 50 m.`, "The contractor added to QNBN's damage-prevention briefing list with Ashghal."],
    };
  if (view.kind === "water")
    return {
      corrective: ["Chamber pumped out, the closure dried and resealed with a new cable-entry seal.", `${f.splice?.total ?? 12} wet splices replaced and tested with OTDR.`],
      preventive: ["Closure humidity alarms lowered to 70% on this route.", "Drainage of the manhole checked with Baladiya before the next rain."],
    };
  return {
    corrective: [`${f.splice?.total ?? 12} fibres re-spliced in a new splice tray; loss back to the commissioning baseline.`],
    preventive: ["Every closure on the cable inspected in the next maintenance window.", "RFTS trend alarm kept at 0.5 dB on the cable for 30 days."],
  };
}

/** The report's summary paragraph from the rules (the AI's version, when there is one, has the same facts). */
export function rulesSummary(m) {
  const credits = m.totals.creditsQar ? `Service credits of ${qar(m.totals.creditsQar)} are due under the SLA annex and will be deducted from the affected clients' next invoices.` : "No service credits are due: every circuit was back within its repair target.";
  const when = `On ${dayOf(m.openedAt)} at ${clockOf(m.openedAt)}`;
  const restored = m.restoredAt ? `Service was restored at ${clockOf(m.restoredAt)}, ${lasted(m.durationMin)} after detection.` : `Restoration is under way${m.eta ? `, expected by ${clockOf(m.eta)}` : ""}.`;
  if (m.kind === "cut") {
    const opened = toMs(m.openedAt);
    const backs = m.clients.flatMap((c) => c.circuits).filter((x) => x.wasDown && toMs(x.backAt) != null).map((x) => toMs(x.backAt));
    const lastBack = backs.length ? Math.max(...backs) : null;
    const early = m.restoredAt && lastBack != null && lastBack < toMs(m.restoredAt) - MIN;
    const repaired = m.restoredAt ? `${early ? `Every circuit that went down was back in service by ${clockOf(lastBack)}, ${lasted((lastBack - opened) / MIN)} after detection, as its fibres were spliced; the` : "The"} cable was fully repaired and tested at ${clockOf(m.restoredAt)}, ${lasted(m.durationMin)} after detection.` : restored;
    return `${when}, QNBN's remote fibre test system detected a loss of signal on the ${m.cable.fibres}-fibre ${m.cable.tier} cable ${m.cable.id} (${m.cable.fromName} → ${m.cable.toName}). ${m.rootCause.summary} ${m.totals.rerouted ? `${plural(m.totals.rerouted, "protected circuit")} moved to their diverse route automatically; ` : ""}${m.totals.down ? `${plural(m.totals.down, "circuit")} without a working diverse route went down.` : "no circuit went down."} QNBN declared major incident ${m.ref} (P1), repaired the cable under an emergency excavation permit from Ashghal and spliced the fibres in criticality order. ${repaired} ${credits}`;
  }
  return `${when}, QNBN's monitoring raised a ${m.label.toLowerCase()} on ${m.cable?.id ?? m.site ?? "the network"}. ${m.rootCause.summary} ${restored} ${credits}`;
}

/** The report's content from a war room view: per client (or one client's own report with `client`). */
export function rfoModel(view, { client = null, summary = null, trace = null } = {}) {
  const f = view.facts ?? {};
  const restored = view.status !== "active";
  const opened = toMs(view.openedAt);
  const end = restored ? toMs(view.restoredAt) : (view.clock?.repNow ?? Date.now());
  const credits = new Map((view.credits?.circuits ?? []).map((c) => [c.id, c]));
  const groupOf = (key) => ({ "life-safety": "Life-safety & critical government", backhaul: "Operators' mobile backhaul", enterprise: "Enterprise & other clients" })[key] ?? key;
  const all = (view.impact?.clients ?? []).map((c) => {
    const circuits = view.impact.circuits
      .filter((x) => x.client === c.client)
      .map((x) => {
        const credit = credits.get(x.id);
        const wasDown = Boolean(x.wasDown);
        const backAt = wasDown ? (credit?.restoredAt ?? x.backAt ?? (restored ? view.restoredAt : null)) : restored ? view.restoredAt : null;
        const outageMin = wasDown ? Math.max(0, ((toMs(backAt) ?? end) - opened) / MIN) : 0;
        const part = credit ? (restored || credit.restoredAt ? credit.now : credit.atEta) : null;
        return { id: x.id, type: x.type, bandwidth: x.bandwidth, criticality: x.criticality, group: groupOf(x.group), sla: x.slaLabel, profile: x.sla, monthlyQar: x.monthlyQar, wasDown, state: x.state, backup: x.backup, protection: x.protection, outageMin: Math.round(outageMin), backAt, credit: part ? { targetH: credit.targetH, working: credit.working, hours: part.hours, hoursOver: part.hoursOver, share: part.share, amount: part.amount, final: Boolean(restored || credit.restoredAt) } : null };
      });
    return { client: c.client, id: c.id, short: c.short, sector: c.sector, ticket: c.ticket ?? null, circuits, downCircuits: circuits.filter((x) => x.wasDown).length, reroutedCircuits: circuits.filter((x) => !x.wasDown).length, outageMin: circuits.reduce((m, x) => Math.max(m, x.outageMin), 0), creditQar: circuits.reduce((s, x) => s + (x.credit?.amount ?? 0), 0) };
  });
  const mine = client ? (all.find((c) => [c.id, c.short, c.client].includes(client)) ?? null) : null;
  const shown = mine ? [mine] : all;
  const seg = view.segment;
  const model = {
    number: f.refs?.rfo ?? `RFO-${view.mi ?? view.id}`,
    ref: view.mi ?? view.id,
    war: view.id,
    kind: view.kind,
    label: view.label,
    severity: view.severity,
    title: view.title,
    status: view.rfo?.sentAt ? "sent" : restored ? "final" : "draft",
    openedAt: view.openedAt,
    restoredAt: view.restoredAt,
    eta: view.eta,
    durationMin: Math.round((end - opened) / MIN),
    ...serviceBack(all, opened),
    preparedAt: view.rfo?.preparedAt ?? null,
    sentAt: view.rfo?.sentAt ?? null,
    dueBy: view.restoredAt ? new Date(addWorkingDays(toMs(view.restoredAt), 5)).toISOString() : null,
    cable: seg ? { id: seg.id, name: seg.name, fibres: seg.fibres, tier: seg.tier, lengthKm: seg.lengthKm, fromName: seg.fromName, toName: seg.toName } : null,
    site: view.site?.name ?? null,
    audience: mine ? mine.client : "All affected clients",
    client: mine ? { id: mine.id, name: mine.client, short: mine.short, ticket: mine.ticket } : null,
    rootCause: { category: (CATEGORY[view.kind] ?? CATEGORY.cut)(f), summary: rootSummary(view), where: seg ? `${seg.id} (${seg.name}), ${view.locate?.routeKm ?? view.km} km from ${seg.fromName}` : (view.site?.name ?? view.target), otdr: seg ? { km: view.locate?.routeKm ?? view.km, accuracyM: f.accuracyM ?? null, from: seg.fromName, opticalKm: view.locate?.opticalKm ?? null, reflectanceDb: view.locate?.reflectanceDb ?? null, mapping: view.locate?.mapping ?? null } : null, manhole: f.manhole ?? null, road: view.road ?? null, point: [view.lat, view.lon], permit: f.permit ?? null, contractor: f.contractor ?? null, unauthorised: Boolean(f.unauthorised), likelyCause: view.locate?.likelyCause ?? null, evidence: evidenceOf(view) },
    timeline: (view.stages ?? []).filter((s) => s.at).map((s) => ({ key: s.key, label: s.label, at: s.at, owner: s.owner?.name ?? null, ownerTitle: s.owner?.title ?? null, by: s.by ?? null, durationMin: s.durationMin, targetMin: s.targetMin, late: s.late, dueMet: s.dueMet, note: s.note })),
    clients: shown,
    totals: { circuits: (view.impact?.circuits ?? []).length, down: all.reduce((s, c) => s + c.downCircuits, 0), rerouted: all.reduce((s, c) => s + c.reroutedCircuits, 0), clients: all.length, creditsQar: all.reduce((s, c) => s + c.creditQar, 0), shownCreditsQar: shown.reduce((s, c) => s + c.creditQar, 0), cellsOffAir: view.peak?.cellsOffAir ?? 0, cellsRerouted: view.peak?.cellsRerouted ?? 0, homes: view.peak?.homes ?? 0 },
    actions: actionsFor(view),
    trace: compactTrace(trace) ?? (seg ? syntheticTrace({ segment: SEGMENT[seg.id], km: view.km, broken: view.kind === "cut", closures: NETWORK.closures.filter((c) => c.segment === seg.id), seed: view.id }) : null),
    cra: view.comms?.cra?.[0]?.reference ?? f.refs?.cra ?? null,
    claim: view.claim?.id ?? null,
    signOff: { preparedBy: PEOPLE.rania.name, preparedTitle: PEOPLE.rania.title, reviewedBy: PEOPLE.yousef.name, reviewedTitle: PEOPLE.yousef.title, approver: PEOPLE.manager.name, approverTitle: PEOPLE.manager.title, approvedAt: view.rfo?.sentAt ?? null },
    rule: SLA.source,
    source: "war-room",
  };
  model.summary = summary ?? view.rfo?.summary ?? rulesSummary(model);
  return model;
}

/** When the last circuit that went down was back in service (null while one is still down; none down: no outage). */
function serviceBack(clients, opened) {
  const down = clients.flatMap((c) => c.circuits).filter((x) => x.wasDown);
  if (!down.length) return { serviceAt: null, serviceMin: 0 };
  const back = down.map((x) => toMs(x.backAt));
  if (back.some((x) => x == null)) return { serviceAt: null, serviceMin: null };
  const at = Math.max(...back);
  return { serviceAt: new Date(at).toISOString(), serviceMin: Math.round((at - opened) / MIN) };
}

/** A past major incident's report from QNBN's records: its tickets (one per client), field jobs and the permit. */
export function rfoFromRecords(mi, { tickets = [], jobs = [], permit = null, client = null, trace = null } = {}) {
  const seg = SEGMENT[mi.segment] ?? null;
  const from = seg ? (SITE[seg.from]?.name ?? seg.from) : null;
  const opened = toMs(mi.openedAt);
  const restoredAt = toMs(mi.restoredAt);
  const durationMin = restoredAt ? (restoredAt - opened) / MIN : 0;
  const km = tickets.find((t) => t.otdrKm != null)?.otdrKm ?? (seg ? round(seg.lengthKm * 0.45, 2) : null);
  const closure = tickets.find((t) => t.closure)?.closure ?? null;
  const all = tickets.map((t) => {
    const c = CLIENT[t.client];
    const ids = t.services?.length ? t.services : [t.service];
    const outageMin = t.outageMin ?? (t.restoredAt ? Math.round((toMs(t.restoredAt) - toMs(t.openedAt)) / MIN) : 0);
    const circuits = ids.map((id, i) => ({ id, type: i === 0 ? t.product : null, sla: SLA_PROFILES[t.slaProfile]?.label ?? null, profile: t.slaProfile, wasDown: Boolean(t.outage), state: "restored", backup: null, outageMin: t.outage ? outageMin : 0, backAt: t.restoredAt ?? null, credit: i === 0 ? { targetH: t.frtTargetHours, working: SLA_PROFILES[t.slaProfile]?.working ?? true, hours: t.frtHours, hoursOver: t.hoursOver ?? 0, share: t.creditShare ?? 0, amount: t.creditQar ?? 0, final: true } : null }));
    return { client: c?.name ?? t.clientName ?? t.client, id: t.client, short: c?.short ?? t.clientName ?? t.client, sector: c?.sector ?? null, ticket: t.id, circuits, downCircuits: t.outage ? ids.length : 0, reroutedCircuits: 0, outageMin: t.outage ? outageMin : 0, creditQar: t.creditQar ?? 0 };
  });
  const mine = client ? (all.find((c) => [c.id, c.short, c.client].includes(client)) ?? null) : null;
  const shown = mine ? [mine] : all;
  const job = [...jobs].sort((a, b) => toMs(a.dispatchedAt) - toMs(b.dispatchedAt))[0] ?? null;
  const timeline = [
    { key: "detected", label: "Detected", at: mi.openedAt, owner: "Remote fibre test system (RFTS)", ownerTitle: "Monitoring" },
    job?.dispatchedAt ? { key: "dispatched", label: "Crew dispatched", at: job.dispatchedAt, owner: job.crew, ownerTitle: job.contractor } : null,
    job?.arrivedAt ? { key: "onsite", label: "On site", at: job.arrivedAt, owner: job.crew, ownerTitle: `${job.travelMin} min travel` } : null,
    mi.restoredAt ? { key: "restored", label: "Restored", at: mi.restoredAt, owner: PEOPLE.yousef.name, ownerTitle: PEOPLE.yousef.title } : null,
    mi.rfoSentAt ? { key: "rfo", label: "RFO sent", at: mi.rfoSentAt, owner: PEOPLE.rania.name, ownerTitle: PEOPLE.rania.title } : null,
  ].filter(Boolean).map((s, i, list) => ({ ...s, durationMin: i ? Math.round((toMs(s.at) - toMs(list[i - 1].at)) / MIN) : 0, targetMin: null, late: false, dueMet: null, note: null }));
  const p = permit ?? (mi.permit ? { id: mi.permit, holder: mi.contractor ?? null } : null);
  const where = seg ? `${seg.id} (${seg.name}), ${km} km from ${from}` : (mi.site ?? "the network");
  const model = {
    number: `RFO-${String(mi.id).replace(/^MI-/, "")}`,
    ref: mi.id,
    war: null,
    kind: mi.kind ?? (mi.site ? "power" : "cut"),
    label: mi.site ? "Central office on batteries" : "Fibre cut",
    severity: "P1",
    title: mi.title,
    status: mi.rfoSentAt ? "sent" : "final",
    openedAt: mi.openedAt,
    restoredAt: mi.restoredAt,
    eta: null,
    durationMin: Math.round(durationMin),
    ...serviceBack(all, opened),
    preparedAt: mi.rfoSentAt ?? null,
    sentAt: mi.rfoSentAt ?? null,
    dueBy: mi.restoredAt ? new Date(addWorkingDays(restoredAt, 5)).toISOString() : null,
    cable: seg ? { id: seg.id, name: seg.name, fibres: seg.fibres, tier: seg.tier, lengthKm: seg.lengthKm, fromName: from, toName: SITE[seg.to]?.name ?? seg.to } : null,
    site: mi.site ? (SITE[mi.site]?.name ?? mi.site) : null,
    audience: mine ? mine.client : "All affected clients",
    client: mine ? { id: mine.id, name: mine.client, short: mine.short, ticket: mine.ticket } : null,
    rootCause: { category: mi.causeLabel ?? "Fibre cut", summary: `${mi.causeLabel ?? "A fault"}${p ? ` under dig permit ${p.id}${p.holder ? ` (${p.holder})` : ""}` : ""} on ${where}${closure ? `, near splice closure ${closure}` : ""}.`, where, otdr: seg ? { km, accuracyM: km != null ? Math.round(4 + km * 1.6) : null, from, opticalKm: null, reflectanceDb: null, mapping: null } : null, manhole: closure ? { closure, manhole: NETWORK.closures.find((c) => c.id === closure)?.manhole ?? null, distanceM: null } : null, road: seg ? (/\(([^)]+)\)/.exec(seg.name)?.[1] ?? null) : null, point: [mi.lat, mi.lon], permit: p, contractor: p?.holder ?? null, unauthorised: false, likelyCause: null, evidence: [`RFTS alarm and OTDR trace (${km ?? "–"} km from ${from ?? "the CO"})`, ...(p ? [`Dig permit ${p.id}${p.holder ? ` (${p.holder})` : ""}`] : []), `${plural(tickets.length, "trouble ticket")} (one per client)`, ...(job ? [`Field job ${job.id}: ${job.crew}`] : [])] },
    timeline,
    clients: shown,
    totals: { circuits: (mi.servicesDown ?? 0) + (mi.servicesRerouted ?? 0), down: mi.servicesDown ?? all.reduce((s, c) => s + c.downCircuits, 0), rerouted: mi.servicesRerouted ?? 0, clients: all.length, creditsQar: mi.creditsQar ?? all.reduce((s, c) => s + c.creditQar, 0), shownCreditsQar: shown.reduce((s, c) => s + c.creditQar, 0), cellsOffAir: mi.cellsAffected ?? 0, cellsRerouted: 0, homes: mi.homesAffected ?? 0 },
    actions: { corrective: [tickets.find((t) => t.resolution)?.resolution ?? "Fibre spliced and verified with a bidirectional OTDR test; services restored on their primary route."], preventive: [`Marker posts and DAS alerts around the works on ${seg?.id ?? "the route"}.`, "Route drawings shared with the permit holder before works resume.", "Diverse routes offered to the clients whose services went down."] },
    trace: compactTrace(trace) ?? (seg ? syntheticTrace({ segment: seg, km, broken: false, closures: NETWORK.closures.filter((c) => c.segment === seg.id), seed: mi.id }) : null),
    cra: null,
    claim: null,
    signOff: { preparedBy: PEOPLE.rania.name, preparedTitle: PEOPLE.rania.title, reviewedBy: PEOPLE.yousef.name, reviewedTitle: PEOPLE.yousef.title, approver: PEOPLE.manager.name, approverTitle: PEOPLE.manager.title, approvedAt: mi.rfoSentAt ?? null },
    rule: SLA.source,
    source: "records",
  };
  model.summary = rulesSummary(model);
  return model;
}
// ---------- the damage claim ----------
/**
 * The claim against the contractor that cut the cable: the repair's costs at the framework rates (crew hours from the
 * war room's timeline), the service credits QNBN pays its clients because of the damage and the investigation, with
 * the letter's facts and the record in QNBN's claims format (qnbn.claims()).
 */
export function claimModel(view, { id = null, raisedAt = null, by = null, draft = false } = {}) {
  const f = view.facts ?? {};
  const seg = view.segment ?? { id: view.target, fibres: 96, name: view.target, fromName: "", toName: "" };
  const at = (key) => toMs((view.stages ?? []).find((s) => s.key === key)?.at);
  const dispatched = at("dispatched") ?? toMs(view.openedAt);
  const onsite = at("onsite") ?? dispatched;
  const released = at("tested") ?? toMs(view.restoredAt) ?? view.clock?.repNow ?? dispatched + 4 * H;
  const halfHours = (ms) => Math.max(1, Math.ceil((ms / H) * 2) / 2);
  const engineerH = halfHours(released - dispatched);
  const crewH = halfHours(released - onsite + (f.crew?.eta ?? 30) * MIN);
  const fibres = seg.fibres;
  const splices = f.splice?.splices ?? fibres * 2;
  const road = ["Doha", "Lusail & the north-east"].includes(f.region) || /road|expressway|corniche|ring/i.test(view.road ?? "");
  const lines = [
    { code: "CO-01", description: `Emergency call-out, Gulf FiberWorks (framework rate${f.night ? ", 25% night surcharge" : ""})`, quantity: 1, unit: "call-out", rate: RATES.callOut * (f.night ? 1 + RATES.nightSurcharge : 1) },
    { code: "LB-01", description: `Duty field engineer (QNBN), ${f.engineer?.name ?? ""}: travel, site lead and testing`, quantity: engineerH, unit: "hours", rate: RATES.engineerHour },
    { code: "LB-02", description: `${f.crew?.name ?? "Splicing crew"}: four technicians, splicing van and clean tent`, quantity: crewH, unit: "hours", rate: RATES.crewHour },
    { code: "CW-01", description: `Excavation, shoring and reinstatement to Ashghal's standard (${f.trenchM ?? 8} m × 1.2 m)`, quantity: f.trenchM ?? 8, unit: "m", rate: RATES.excavationMetre },
    ...(road ? [{ code: "CW-02", description: "Traffic management: lane closure, barriers and signage", quantity: crewH, unit: "hours", rate: RATES.trafficHour }] : []),
    { code: "MT-01", description: `Replacement cable, ${fibres}-fibre (${RATES.sectionM} m between the two new joints)`, quantity: RATES.sectionM, unit: "m", rate: RATES.cablePerMetre(fibres) },
    { code: "MT-02", description: `Joint closures for ${fibres} fibres`, quantity: 2, unit: "closures", rate: RATES.closure(fibres) },
    { code: "SP-01", description: "Jointing set-up, per joint", quantity: 2, unit: "joints", rate: RATES.jointSetup },
    { code: "SP-02", description: `Fusion splicing: ${fibres} fibres at two joints`, quantity: splices, unit: "splices", rate: RATES.splice },
    { code: "TS-01", description: "Bidirectional OTDR acceptance at 1310 and 1550 nm, and the GIS as-built update", quantity: 1, unit: "lot", rate: RATES.otdr },
  ].map((l) => ({ ...l, rate: Math.round(l.rate), amount: Math.round(l.quantity * l.rate) }));
  const repairQar = lines.reduce((s, l) => s + l.amount, 0);
  const credits = (view.credits?.byClient ?? []).filter((c) => (c.now ?? 0) > 0).map((c) => ({ client: c.client, short: c.short, circuits: c.circuits, amount: c.now }));
  const creditsQar = credits.reduce((s, c) => s + c.amount, 0);
  const investigationQar = Math.round((1500 + seeded(hash(`claim:${view.id}`))() * 2700) / 50) * 50;
  const claimQar = repairQar + creditsQar + investigationQar;
  const raised = toMs(raisedAt);
  const evidence = [
    `RFTS and OTDR traces: the break at ${view.locate?.routeKm ?? view.km} km from ${seg.fromName} (±${f.accuracyM ?? "–"} m)`,
    ...(f.permit ? [`Dig permit ${f.permit.id} (${f.permit.holder})`] : ["Ashghal's permit register: no dig permit at the break"]),
    ...(f.refs?.stopWork ? [`Stop-work notice ${f.refs.stopWork}`] : []),
    `Site photographs and the GPS position (${num(view.lat, 5)}° N, ${num(view.lon, 5)}° E)`,
    `Field timesheets and Gulf FiberWorks work order ${f.refs?.workOrder ?? "–"}`,
    `Reason-for-outage report ${f.refs?.rfo ?? "–"}, with the service credits per client`,
  ];
  const holder = f.permit?.holder ?? "No permit (unauthorised works)";
  return {
    id,
    draft: draft || !id,
    status: draft || !id ? "Draft" : "Raised",
    raisedAt,
    by,
    ref: view.mi ?? view.id,
    war: view.id,
    rfo: f.refs?.rfo ?? null,
    title: view.title,
    contractor: f.contractor,
    permit: f.permit ?? null,
    permitHolder: holder,
    unauthorised: Boolean(f.unauthorised),
    cable: { id: seg.id, name: seg.name, fibres, tier: seg.tier, fromName: seg.fromName, toName: seg.toName },
    km: view.km,
    road: view.road ?? null,
    manhole: f.manhole ?? null,
    point: [view.lat, view.lon],
    damageAt: view.openedAt,
    restoredAt: view.restoredAt,
    durationMin: view.elapsedMin,
    impact: { down: (view.impact?.circuits ?? []).filter((c) => c.wasDown).length, rerouted: (view.impact?.circuits ?? []).filter((c) => !c.wasDown).length, clients: view.impact?.totals?.clients ?? 0, downIds: (view.impact?.circuits ?? []).filter((c) => c.wasDown).map((c) => c.id) },
    lines,
    repairQar,
    credits,
    creditsQar,
    investigationQar,
    claimQar,
    payBy: raised ? new Date(raised + 30 * 86_400_000).toISOString() : null,
    disputeBy: raised ? new Date(addWorkingDays(raised, 10)).toISOString() : null,
    evidence,
    signOff: { signatory: PEOPLE.procurement.name, signatoryTitle: PEOPLE.procurement.title, preparedBy: PEOPLE.basel.name, preparedTitle: PEOPLE.basel.title, approver: PEOPLE.manager.name, approverTitle: PEOPLE.manager.title, copy: `${PEOPLE.ashghal.name}, ${PEOPLE.ashghal.title}, Public Works Authority (Ashghal)` },
    record: id ? { id, incident: view.mi ?? view.id, ticket: null, permit: f.permit?.id ?? null, permitHolder: holder, contractor: f.contractor, segment: seg.id, damageAt: view.openedAt, raisedAt, evidence, repairQar, creditsQar, investigationQar, claimQar, acknowledgedAt: null, negotiatingAt: null, closedAt: null, outcome: null, recoveredQar: 0, owner: "x_basel", status: "Raised", ownerName: PEOPLE.basel.name, live: true, warRoom: view.id } : null,
  };
}

// ---------- the documents ----------
const CSS = `
:root{--ink:#0f172a;--ink2:#334155;--ink3:#64748b;--line:#e2e8f0;--brand:#0b2a5b;--accent:#0b5cad;--teal:#0d9488;--warn:#b45309;--ok:#047857;--bad:#b91c1c}
*{box-sizing:border-box}body{margin:0;background:#eef2f7;color:var(--ink);font:13px/1.5 "Segoe UI",system-ui,sans-serif}
.toolbar{position:sticky;top:0;z-index:2;display:flex;justify-content:flex-end;align-items:center;gap:10px;padding:10px 24px;background:rgb(238 242 247 / .92);backdrop-filter:blur(6px);color:var(--ink3);font-size:12px}
.toolbar button{border:0;border-radius:8px;padding:8px 14px;background:var(--accent);color:#fff;font:600 13px "Segoe UI",sans-serif;cursor:pointer}
.sheet{position:relative;max-width:1000px;margin:0 auto 32px;padding:0 0 24px;background:#fff;box-shadow:0 10px 40px -20px rgb(15 23 42 / .35);overflow:hidden}
.band{display:flex;align-items:center;gap:24px;padding:24px 36px;border-bottom:4px solid var(--accent);background:linear-gradient(120deg,#fff 0%,#f4f8fd 100%)}
.band img{height:46px}.band .eyebrow{color:var(--accent);font:700 11px/1 "Segoe UI",sans-serif;letter-spacing:.16em;text-transform:uppercase}
.band h1{margin:6px 0 4px;font:650 22px/1.25 "Segoe UI",sans-serif}.band p{margin:0;color:var(--ink3)}
.band .stamp{margin-left:auto;text-align:right;white-space:nowrap}.stamp b{display:block;font:700 15px "Segoe UI",sans-serif;color:var(--brand)}
.pill{display:inline-block;margin-top:6px;padding:3px 10px;border-radius:999px;font:700 11px "Segoe UI",sans-serif;letter-spacing:.06em;text-transform:uppercase}
.pill.sent{background:#ecfdf3;color:var(--ok)}.pill.final{background:#eef4ff;color:var(--accent)}.pill.draft{background:#fff7e6;color:var(--warn)}.pill.raised{background:#fef2f2;color:var(--bad)}
section{padding:16px 36px 2px}h2{margin:0 0 10px;color:var(--brand);font:650 15px/1.3 "Segoe UI",sans-serif;border-bottom:1px solid var(--line);padding-bottom:6px}
h3{margin:12px 0 6px;font:650 13px "Segoe UI",sans-serif;color:var(--ink2)}
.parties{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.parties div{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.parties b{display:block;color:var(--ink3);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase}
.kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:10px}.kpi{border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:#f8fafc}.kpi span{display:block;color:var(--ink3);font-size:10.5px;letter-spacing:.06em;text-transform:uppercase}.kpi strong{display:block;margin-top:4px;font:650 17px/1.2 "Segoe UI",sans-serif}.kpi small{color:var(--ink3)}
.kpi.bad strong{color:var(--bad)}.kpi.ok strong{color:var(--ok)}
.lead{font-size:14px;line-height:1.6;color:var(--ink2)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:24px}
dl{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;margin:0}dt{color:var(--ink3);font-size:12px}dd{margin:0;font-weight:600}
ul{margin:0;padding-left:18px}li{margin:0 0 5px}
table{width:100%;border-collapse:collapse;font-size:12.5px}th{padding:7px 8px;border-bottom:1px solid var(--line);color:var(--ink3);font-size:10.5px;letter-spacing:.06em;text-align:left;text-transform:uppercase}td{padding:7px 8px;border-bottom:1px solid #f1f5f9;vertical-align:top}td.n,th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
tr.total td{border-top:2px solid var(--ink);font-weight:700}tr.client td{background:#f8fafc;font-weight:650;color:var(--brand)}
.tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:650;white-space:nowrap}.tag.down{background:#fef2f2;color:var(--bad)}.tag.rerouted{background:#eef4ff;color:var(--accent)}.tag.ok{background:#ecfdf3;color:var(--ok)}.tag.late{background:#fff7e6;color:var(--warn)}
.note{color:var(--ink3);font-size:12px}
svg.otdr{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:12px;background:#fbfdff}
svg.otdr .bg{fill:#fbfdff}svg.otdr .g{stroke:#e8eef6;stroke-width:1}svg.otdr .ax{fill:#64748b;font:10px "Segoe UI",sans-serif}
svg.otdr .ref{fill:none;stroke:#94a3b8;stroke-width:1.2;stroke-dasharray:5 4}svg.otdr .live{fill:none;stroke:#0b5cad;stroke-width:1.6}
svg.otdr .ev{stroke:#0d9488;stroke-width:2}svg.otdr .brk{stroke:#dc2626;stroke-width:1.2;stroke-dasharray:3 3}svg.otdr .brk-m{fill:#dc2626}svg.otdr .brk-t{fill:#b91c1c;font:700 11px "Segoe UI",sans-serif}
.signoff{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.signoff div{border-top:2px solid var(--brand);padding-top:8px}.signoff b{display:block}.signoff span{color:var(--ink3);font-size:12px}
.letter p{margin:0 0 10px;line-height:1.6}.address{display:grid;grid-template-columns:1fr 1fr;gap:18px}.subject{font-size:14px}
footer{margin:18px 36px 0;padding-top:10px;border-top:1px solid var(--line);color:var(--ink3);font-size:11px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
.watermark{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;font:800 120px "Segoe UI",sans-serif;color:rgb(180 83 9 / .07);transform:rotate(-24deg)}
@media (max-width:820px){.kpis{grid-template-columns:repeat(3,1fr)}.two,.parties,.address,.signoff{grid-template-columns:1fr}}
@page{size:A4;margin:12mm}
@media print{body{background:#fff}.toolbar{display:none}.sheet{max-width:none;margin:0;box-shadow:none}section{break-inside:avoid}table{break-inside:auto}tr{break-inside:avoid}}
`;
const head = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><link rel="icon" href="/brand/qnbn-favicon.png"><style>${CSS}</style></head><body><div class="toolbar"><span>QNBN · Network Operations Centre</span><button type="button" onclick="window.print()">Print or save as PDF</button></div>`;
const foot = (text) => `<footer><span>Qatar National Broadband Network · Service desk 800 7626 (24/7) · info@qnbn.qa · TT web portal</span><span>${esc(text)}</span></footer></main></body></html>`;
const pct = (share) => (share ? `${Math.round(share * 100)}%` : "–");
const hoursText = (h) => (h == null ? "–" : `${num(h, h < 10 ? 1 : 0)} h`);
const STATE_TAG = { down: ["down", "Down"], restored: ["ok", "Back in service"], rerouted: ["rerouted", "Diverse route"], spliced: ["rerouted", "Diverse route · spliced"], reverted: ["ok", "Primary route"] };
const kpi = (label, value, note, tone = "") => `<div class="kpi ${tone}"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note ?? "")}</small></div>`;
const RESTORE_TARGET_MIN = { P1: 240, P2: 480, P3: 1440 };
const worstMoment = (t) => {
  const parts = [t.cellsOffAir ? `${plural(t.cellsOffAir, "5G site")} ${t.cellsOffAir === 1 ? "was" : "were"} off air` : null, t.homes ? `${plural(t.homes, "home")} ${t.homes === 1 ? "was" : "were"} cut off` : null].filter(Boolean);
  return parts.length ? `<p class="note">${esc(`At the worst moment ${parts.join(" and ")}.`)}</p>` : "";
};

/** The report's headline figures: when it started, when service was back against the priority's target, the repair. */
function kpis(m, { shownDown, shownRerouted }) {
  const target = RESTORE_TARGET_MIN[m.severity] ?? 240;
  const targetText = `the ${lasted(target)} ${m.severity} target`;
  const done = Boolean(m.restoredAt);
  const sb = m.client ? serviceBack(m.clients, toMs(m.openedAt)) : { serviceAt: m.serviceAt, serviceMin: m.serviceMin };
  const service =
    sb.serviceMin === 0
      ? kpi("Service", "No outage", `${m.client ? "your circuits" : "every circuit"} on ${m.client ? "their" : "its"} diverse route`, "ok")
      : sb.serviceAt
        ? kpi("Service back", clockOf(sb.serviceAt), `${lasted(sb.serviceMin)} · ${sb.serviceMin > target ? "over" : "within"} ${targetText}`, sb.serviceMin > target ? "bad" : "ok")
        : kpi("Service back", "In progress", m.eta ? `expected ${clockOf(m.eta)}` : targetText, "bad");
  const repaired = m.kind === "cut" ? "Cable repaired" : m.kind === "dig" ? "Cleared" : "Restored";
  const down = m.client ? shownDown : m.totals.down;
  const credits = m.client ? m.totals.shownCreditsQar : m.totals.creditsQar;
  return [
    kpi("Detected", clockOf(m.openedAt), dayOf(m.openedAt)),
    service,
    kpi(repaired, done ? clockOf(m.restoredAt) : "In progress", done ? `${lasted(m.durationMin)} after detection` : m.eta ? `expected ${clockOf(m.eta)}` : ""),
    kpi("Circuits down", num(down), `${num(m.client ? shownRerouted : m.totals.rerouted)} on their diverse route`, down ? "bad" : "ok"),
    kpi(m.client ? "Your services" : "Clients", num(m.client ? shownDown + shownRerouted : m.totals.clients), m.client ? "affected" : `${num(m.totals.cellsOffAir)} 5G sites off air`),
    kpi("Service credits", qar(credits), "SLA annex", credits ? "bad" : "ok"),
  ].join("");
}

/** The reason-for-outage report as a standalone, printable page. */
export function rfoHtml(m) {
  const docName = m.kind === "cut" || m.kind === "power" ? "Reason for outage" : "Incident report";
  const statusText = m.status === "sent" ? `sent ${whenOf(m.sentAt)}` : m.status === "final" ? `ready for sign-off · due by ${dayOf(m.dueBy)}` : "draft: the incident is still open";
  const shownDown = m.clients.reduce((s, c) => s + c.downCircuits, 0);
  const shownRerouted = m.clients.reduce((s, c) => s + c.reroutedCircuits, 0);
  const timeline = m.timeline.map((s) => `<tr><td>${esc(s.label)}</td><td>${esc(whenOf(s.at))}</td><td>${esc(s.owner ?? "–")}${s.ownerTitle ? `<br><span class="note">${esc(s.ownerTitle)}</span>` : ""}</td><td class="n">${s.durationMin != null ? esc(lasted(s.durationMin)) : "–"}</td><td class="n">${s.targetMin != null ? esc(lasted(s.targetMin)) : "–"}</td><td>${s.late ? '<span class="tag late">Over target</span>' : s.dueMet === false ? '<span class="tag late">Late</span>' : s.targetMin != null ? '<span class="tag ok">On target</span>' : ""}</td></tr>`).join("");
  const rc = m.rootCause;
  const facts = [
    ["Cause", rc.category],
    ["Where", rc.where],
    rc.otdr ? ["OTDR", `${num(rc.otdr.km, 2)} km from ${rc.otdr.from}${rc.otdr.accuracyM ? ` (±${rc.otdr.accuracyM} m)` : ""}${rc.otdr.reflectanceDb != null ? ` · reflection ${rc.otdr.reflectanceDb} dB` : ""}`] : null,
    rc.manhole?.manhole ? ["Nearest manhole", `${rc.manhole.manhole}${rc.manhole.closure ? ` · closure ${rc.manhole.closure}` : ""}${rc.manhole.distanceM != null ? ` · ${rc.manhole.distanceM} m from the break` : ""}`] : null,
    rc.road ? ["Road", rc.road] : null,
    ["Dig permit", rc.permit ? `${rc.permit.id} · ${rc.permit.holder}${rc.permit.distanceM != null ? ` · ${rc.permit.distanceM} m away` : ""}` : m.kind === "cut" ? "None on file: unauthorised works" : "–"],
    rc.contractor ? ["Contractor", rc.contractor] : null,
    Number.isFinite(rc.point?.[0]) ? ["Position", `${num(rc.point[0], 5)}° N, ${num(rc.point[1], 5)}° E`] : null,
  ].filter(Boolean).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  const impactRows = m.clients.map((c) => `<tr class="client"><td colspan="5">${esc(c.client)}${c.ticket ? ` · trouble ticket ${esc(c.ticket)}` : ""}</td></tr>${c.circuits.map((x) => {
    const [tone, text] = x.wasDown ? (x.backAt ? STATE_TAG.restored : STATE_TAG.down) : (STATE_TAG[x.state] ?? STATE_TAG.rerouted);
    return `<tr><td>${esc(x.id)}</td><td>${esc([x.type, x.bandwidth].filter(Boolean).join(" · ") || "–")}${x.group ? `<br><span class="note">${esc(x.group)}</span>` : ""}</td><td><span class="tag ${x.wasDown ? "down" : "rerouted"}">${x.wasDown ? "Outage" : "Diverse route"}</span></td><td class="n">${x.wasDown ? esc(lasted(x.outageMin)) : "0 min"}</td><td><span class="tag ${tone}">${esc(text)}</span>${x.backAt ? ` <span class="note">${esc(clockOf(x.backAt))}</span>` : ""}</td></tr>`;
  }).join("")}`).join("");
  const creditRows = m.clients.flatMap((c) => c.circuits.filter((x) => x.wasDown && x.credit).map((x) => `<tr><td>${esc(c.short ?? c.client)}</td><td>${esc(x.id)}</td><td class="n">${esc(qar(x.monthlyQar ?? 0))}</td><td>${esc(x.sla ?? "–")}</td><td class="n">${esc(hoursText(x.credit.hours))}</td><td class="n">${esc(x.credit.targetH ? `${x.credit.targetH} h${x.credit.working ? " (working)" : ""}` : "–")}</td><td class="n">${esc(hoursText(x.credit.hoursOver))}</td><td class="n">${esc(pct(x.credit.share))}</td><td class="n">${esc(qar(x.credit.amount))}</td></tr>`)).join("");
  const creditTotal = m.clients.reduce((s, c) => s + c.creditQar, 0);
  const trace = m.trace ? traceSvg(m.trace) : "";
  return `${head(`${m.number} · ${docName} · ${m.ref}`)}<main class="sheet">${m.status === "draft" ? '<div class="watermark" aria-hidden="true">DRAFT</div>' : ""}
<header class="band"><img src="/brand/qnbn-wordmark.png" alt="Qatar National Broadband Network"><div><span class="eyebrow">${esc(docName)} · ${esc(m.severity)} ${m.severity === "P1" ? "major incident" : "incident"}</span><h1>${esc(m.title)}</h1><p>${esc(m.number)} · incident ${esc(m.ref)} · ${esc(statusText)}</p></div><div class="stamp"><b>${esc(m.number)}</b><span class="pill ${esc(m.status)}">${esc(m.status === "sent" ? "Sent" : m.status === "final" ? "Final" : "Draft")}</span></div></header>
<section class="parties"><div><b>Prepared for</b>${esc(m.audience)}${m.client?.ticket ? `<br><span class="note">Trouble ticket ${esc(m.client.ticket)}</span>` : ""}</div><div><b>Incident</b>${esc(m.ref)} · ${esc(m.label)}<br><span class="note">${esc(m.cable ? `${m.cable.id} · ${m.cable.fibres}-fibre ${m.cable.tier} cable` : (m.site ?? ""))}</span></div><div><b>Prepared by</b>QNBN Network Operations Centre<br><span class="note">${esc(`${m.signOff.preparedBy}, ${m.signOff.preparedTitle}`)}</span></div></section>
<section class="kpis">${kpis(m, { shownDown, shownRerouted })}</section>
<section><h2>Summary</h2><p class="lead">${esc(m.summary)}</p></section>
<section><h2>Timeline (Doha time)</h2><table><thead><tr><th>Stage</th><th>Time</th><th>Owner</th><th class="n">Took</th><th class="n">Target</th><th></th></tr></thead><tbody>${timeline}</tbody></table></section>
<section class="two"><div><h2>Root cause</h2><dl>${facts}</dl><p class="note" style="margin-top:10px">${esc(rc.summary)}${rc.likelyCause ? ` ${esc(rc.likelyCause)}.` : ""}</p></div><div><h2>Evidence</h2><ul>${rc.evidence.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div></section>
${trace ? `<section><h2>OTDR trace${m.trace?.fault ? " at the break" : ""} (${esc(m.trace.wavelength ?? 1550)} nm)</h2>${trace}<p class="note">${esc(m.trace.summary ?? "")}${m.trace.acquisition?.rtu ? ` Measured by ${esc(m.trace.acquisition.rtu)}${m.trace.acquisition.port ? ` port ${esc(m.trace.acquisition.port)}` : ""}${m.trace.acquisition.pulse ? `, ${esc(m.trace.acquisition.pulse)} pulse` : ""}.` : m.trace.synthetic ? " Drawn from the RFTS record and the route's splice closures." : ""} Dashed: the as-built reference trace.</p></section>` : ""}
<section><h2>Impact by client</h2><table><thead><tr><th>Circuit</th><th>Service</th><th>Effect</th><th class="n">Outage</th><th>Now</th></tr></thead><tbody>${impactRows || '<tr><td colspan="5" class="note">No client service was affected.</td></tr>'}</tbody></table>${m.client ? "" : worstMoment(m.totals)}</section>
<section><h2>Service credits (SLA annex)</h2>${creditRows ? `<table><thead><tr><th>Client</th><th>Circuit</th><th class="n">Monthly charge</th><th>SLA</th><th class="n">Repair</th><th class="n">Target</th><th class="n">Late by</th><th class="n">Credit</th><th class="n">QAR</th></tr></thead><tbody>${creditRows}<tr class="total"><td colspan="8">Total service credits</td><td class="n">${esc(qar(creditTotal))}</td></tr></tbody></table>` : '<p class="note">No circuit went down for this client, so no service credit applies.</p>'}<p class="note">${esc("Service credits are 5%, 10%, 15% or 20% of the affected connection's monthly charge when its repair is up to 2, 4, 8 or more hours late against its repair target (24 working hours under the licence SLA; 12 or 6 calendar hours under Enhanced and Critical sub-frame agreements), deducted from the next invoice.")} ${esc(m.rule)}.</p></section>
<section class="two"><div><h2>Corrective actions</h2><ul>${m.actions.corrective.map((a) => `<li>${esc(a)}</li>`).join("")}</ul></div><div><h2>Preventive actions</h2><ul>${m.actions.preventive.map((a) => `<li>${esc(a)}</li>`).join("")}</ul></div></section>
<section><h2>Sign-off</h2><div class="signoff"><div><b>${esc(m.signOff.preparedBy)}</b><span>${esc(m.signOff.preparedTitle)} · prepared</span></div><div><b>${esc(m.signOff.reviewedBy)}</b><span>${esc(m.signOff.reviewedTitle)} · reviewed the timeline and the OTDR</span></div><div><b>${esc(m.signOff.approver)}</b><span>${esc(m.signOff.approverTitle)} · ${esc(m.signOff.approvedAt ? `approved ${whenOf(m.signOff.approvedAt)}` : "approval pending")}</span></div></div>${m.cra ? `<p class="note" style="margin-top:12px">Notified to the Communications Regulatory Authority (reference ${esc(m.cra)}).${m.claim ? ` Damage claim ${esc(m.claim)} raised against the party responsible.` : ""}</p>` : ""}</section>
${foot(`${m.number} · ${m.client ? `prepared for ${m.client.name}` : "all affected clients"} · confidential`)}`;
}

/** The damage claim letter to the contractor, with the cost schedule. */
export function claimHtml(c) {
  const rows = c.lines.map((l) => `<tr><td>${esc(l.code)}</td><td>${esc(l.description)}</td><td class="n">${esc(num(l.quantity, Number.isInteger(l.quantity) ? 0 : 1))} ${esc(l.unit)}</td><td class="n">${esc(qar(l.rate))}</td><td class="n">${esc(qar(l.amount))}</td></tr>`).join("");
  const creditRows = c.credits.map((x) => `<tr><td>SC</td><td>Service credits paid to ${esc(x.client)} under the SLA annex (${esc(plural(x.circuits, "circuit"))})</td><td></td><td></td><td class="n">${esc(qar(x.amount))}</td></tr>`).join("");
  const where = `${c.km} km from ${c.cable.fromName}${c.manhole ? `, near manhole ${c.manhole.manhole}` : ""}${c.road ? ` on ${c.road}` : ""}`;
  return `${head(`${c.id ?? "Draft claim"} · Damage claim · ${c.cable.id}`)}<main class="sheet letter">${c.draft ? '<div class="watermark" aria-hidden="true">DRAFT</div>' : ""}
<header class="band"><img src="/brand/qnbn-wordmark.png" alt="Qatar National Broadband Network"><div><span class="eyebrow">Third-party damage · cost recovery</span><h1>Claim for damage to QNBN's fibre network</h1><p>${esc(c.id ?? "Draft")} · incident ${esc(c.ref)}${c.raisedAt ? ` · ${esc(dayOf(c.raisedAt))}` : ""}</p></div><div class="stamp"><b>${esc(qar(c.claimQar))}</b><span class="pill ${c.draft ? "draft" : "raised"}">${esc(c.status)}</span></div></header>
<section class="address"><div><b>To</b><br>${esc(c.contractor)}<br>Attention: Contracts Manager<br>Doha, State of Qatar</div><div><b>Our references</b><br>Claim ${esc(c.id ?? "(to be issued)")} · incident ${esc(c.ref)}<br>Reason-for-outage report ${esc(c.rfo ?? "–")}<br>${c.permit ? `Dig permit ${esc(c.permit.id)} (${esc(c.permit.holder)})` : "No dig permit on file"}<br><span class="note">Copy: ${esc(c.signOff.copy)}</span></div></section>
<section><p>Dear Sir or Madam,</p><h2 class="subject">Damage to QNBN's ${esc(c.cable.fibres)}-fibre cable ${esc(c.cable.id)} on ${esc(dayOf(c.damageAt))}: claim for ${esc(qar(c.claimQar))}</h2>
<p>On ${esc(whenOf(c.damageAt))}, excavation by ${esc(c.contractor)}${c.permit ? ` under dig permit ${esc(c.permit.id)} (${esc(c.permit.holder)})` : ", carried out without a dig permit,"} cut QNBN's ${esc(c.cable.fibres)}-fibre ${esc(c.cable.tier ?? "")} cable ${esc(c.cable.id)} (${esc(c.cable.fromName)} → ${esc(c.cable.toName)}) ${esc(where)}, at ${esc(num(c.point[0], 5))}° N, ${esc(num(c.point[1], 5))}° E. QNBN's remote fibre test system located the break within minutes; ${esc(plural(c.impact.down, "client circuit"))} went down and ${esc(plural(c.impact.rerouted, "circuit"))} ran on their diverse routes until QNBN restored the service${c.restoredAt ? ` at ${esc(whenOf(c.restoredAt))}` : ""}.</p>
<p>${c.permit ? `The conditions of permit ${esc(c.permit.id)} require the permit holder and its contractor to locate existing utilities before excavating and to make good any damage they cause.` : "Excavating without a permit and without locating the existing utilities is a breach of the road-works regulations, and the party responsible must make good the damage it causes."} QNBN therefore claims the cost of the emergency repair, the service credits it paid its clients because of the damage, and the cost of the investigation, as itemised below at the rates of QNBN's framework agreement with its maintenance contractor.</p>
<table><thead><tr><th>Code</th><th>Item</th><th class="n">Quantity</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>${rows}<tr class="total"><td></td><td>Emergency repair</td><td></td><td></td><td class="n">${esc(qar(c.repairQar))}</td></tr>${creditRows}<tr><td>IN-01</td><td>Investigation and administration: permit search, RFTS, DAS and OTDR records, site photographs</td><td></td><td></td><td class="n">${esc(qar(c.investigationQar))}</td></tr><tr class="total"><td></td><td>Total claimed</td><td></td><td></td><td class="n">${esc(qar(c.claimQar))}</td></tr></tbody></table>
<p style="margin-top:12px">Please pay ${esc(qar(c.claimQar))} within 30 days of this letter${c.payBy ? ` (by ${esc(dayOf(c.payBy))})` : ""}, quoting claim ${esc(c.id ?? "")}, or tell us within 10 working days${c.disputeBy ? ` (by ${esc(dayOf(c.disputeBy))})` : ""} which items you dispute and why. The evidence below is available for a joint review at QNBN's Network Operations Centre.</p>
<h3>Evidence</h3><ul>${c.evidence.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>
<p style="margin-top:16px">Yours faithfully,</p></section>
<section><div class="signoff"><div><b>${esc(c.signOff.signatory)}</b><span>${esc(c.signOff.signatoryTitle)}, for and on behalf of QNBN</span></div><div><b>${esc(c.signOff.preparedBy)}</b><span>${esc(c.signOff.preparedTitle)} · prepared the file</span></div><div><b>${esc(c.signOff.approver)}</b><span>${esc(c.signOff.approverTitle)} · approved the emergency works</span></div></div></section>
${foot(`${c.id ?? "Draft claim"} · ${c.contractor}`)}`;
}
