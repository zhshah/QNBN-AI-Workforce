// The alarm storm and its correlation, for the NOC's alarm console. When a fault hits QNBN's network, the systems that
// see it each send their own alarms in the first minutes: the RFTS (a break on every monitored fibre of the cable),
// the operators' NMS over A2A (loss of signal on every port of every circuit riding the cable, both ends), the
// protection switches (APS) of protected circuits, the 5G sites whose backhaul it carried, the DAS and the closures'
// IoT sensors near it, the central office's BMS and power plant. Hundreds of alarms, one fault: this module builds
// that stream from the twin's live incidents (deterministically, so every console sees the same), adds the believable
// trickle of a normal day, and correlates the stream by topology (what shares the cut cable or the site) into
// root-cause groups with the compression, the reasoning, the confidence and the sources. Demonstration data.
import { EventEmitter } from "node:events";
import { NETWORK, networkTwin } from "../network-twin.js";
import { rftsOf } from "./otdr.js";

// ---------- the network, by ID ----------
const SITE = new Map(NETWORK.sites.map((s) => [s.id, s]));
const SEGMENT = new Map(NETWORK.segments.map((s) => [s.id, s]));
const CIRCUIT = new Map(NETWORK.circuits.map((c) => [c.id, c]));
const CLOSURE = new Map(NETWORK.closures.map((c) => [c.id, c]));
const CELLS_OF = new Map();
for (const c of NETWORK.cells) if (c.circuit) (CELLS_OF.get(c.circuit) ?? CELLS_OF.set(c.circuit, []).get(c.circuit)).push(c);
const CO = NETWORK.sites.filter((s) => s.kind === "co");
const siteName = (id) => SITE.get(id)?.name ?? id;
const tagOf = (id) => String(id).replace(/^(CO|POP|SITE|DC)-/, "").replace(/^LS-/, "");

/** The systems that send alarms to QNBN's NOC. */
export const ALARM_SOURCES = {
  rfts: { label: "RFTS", system: "QNBN Remote Fibre Test System" },
  ooredoo: { label: "Ooredoo NMS · A2A", system: "Ooredoo transmission NOC, over A2A" },
  vodafone: { label: "Vodafone NMS · A2A", system: "Vodafone Qatar NOC, over A2A" },
  olp: { label: "Protection (APS)", system: "QNBN optical line protection" },
  ran: { label: "5G RAN", system: "The operators' RAN OSS, over A2A" },
  das: { label: "DAS", system: "Distributed acoustic sensing on the trunks" },
  iot: { label: "IoT closure", system: "Splice-closure IoT sensors" },
  bms: { label: "CO BMS / power", system: "Central-office BMS, power and cooling" },
};
export const SEVERITIES = ["critical", "major", "minor", "warning", "cleared"];
const RANK = { critical: 4, major: 3, minor: 2, warning: 1, cleared: 0 };

// ---------- small helpers ----------
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const hash = (text) => [...String(text)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
function mix(a, b) {
  let h = (a ^ Math.imul((b + 0x9e3779b9) | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
// A seed from a name, well mixed (similar names get unrelated numbers), and a short ID from one.
const rng = (text) => seeded(mix(hash(text), 0x2c1b3c6d));
const hex = (text) => mix(hash(text), 0x51ed270b).toString(16).toUpperCase().padStart(8, "0").slice(-6);
const pick = (rand, list) => list[Math.floor(rand() * list.length) % list.length];
const between = (rand, a, b) => a + rand() * (b - a);
const liveState = () => networkTwin.view();
const operatorOf = (client) => (/^ooredoo/i.test(client ?? "") ? "ooredoo" : /^vodafone/i.test(client ?? "") ? "vodafone" : null);
const opShort = { ooredoo: "OOR", vodafone: "VFQ" };

/** How many line ports a circuit has on its terminal equipment ("14 x 10G" → 14; dark fibre → 0). */
function portsOf(bandwidth) {
  const text = String(bandwidth ?? "");
  if (/fibre/i.test(text) && !/\d+\s*G/i.test(text)) return 0;
  const times = text.match(/(\d+)\s*x\s*\d+\s*G/i);
  if (times) return Number(times[1]);
  const big = text.match(/(\d+)\s*G/i);
  return big && Number(big[1]) >= 40 && !/100G/i.test(text) ? Math.round(Number(big[1]) / 10) : 1;
}
const lineRate = (bandwidth) => (/100G/i.test(bandwidth) ? "100GE" : /10G/i.test(bandwidth) || /40G/i.test(bandwidth) ? "10GE" : "1GE");

/** A circuit's two terminal sites, from its path's cables in order. */
function endsOf(path) {
  const segs = path.map((id) => SEGMENT.get(id)).filter(Boolean);
  if (!segs.length) return [null, null];
  if (segs.length === 1) return [segs[0].from, segs[0].to];
  const first = [segs[0].from, segs[0].to].find((x) => x !== segs[1].from && x !== segs[1].to) ?? segs[0].from;
  const last = [segs.at(-1).from, segs.at(-1).to].find((x) => x !== segs.at(-2).from && x !== segs.at(-2).to) ?? segs.at(-1).to;
  return [first, last];
}
const routerOf = (op, site, n = 1) => `${opShort[op] ?? "QN"}-${tagOf(site)}-${op === "vodafone" ? "PE" : "AGG"}${String(n).padStart(2, "0")}`;

// ---------- the storm of one incident ----------

/**
 * Every alarm the systems send for one twin incident, in the order they arrive: offsets from the incident's time (a few
 * DAS warnings come before a cut: the excavator was heard). Each alarm carries its topology (the cables or site it
 * depends on) and whether it observes the plant directly (RFTS, DAS, IoT, BMS), which the correlation weighs.
 */
export function stormOf(inc, state = null) {
  const t0 = Date.parse(inc?.at);
  if (!Number.isFinite(t0)) return [];
  const rand = rng(`storm:${inc.id}`);
  const out = [];
  const add = (offsetS, source, severity, fields) => out.push({ offset: offsetS, source, severity, ...fields });
  const cellState = new Map((state?.cells ?? []).map((c) => [c.id, c.status]));
  if (inc.kind === "cut") cutStorm(inc, rand, add, cellState, state);
  else if (inc.kind === "degrade") degradeStorm(inc, rand, add);
  else if (inc.kind === "dig") digStorm(inc, rand, add);
  else if (inc.kind === "water") waterStorm(inc, rand, add);
  else if (inc.kind === "power") powerStorm(inc, rand, add, state);
  return out
    .sort((a, b) => a.offset - b.offset)
    .map((a, i) => ({
      id: `AL-${hex(`${inc.id}:${i}`)}`,
      at: new Date(t0 + Math.round(a.offset * 1000)).toISOString(),
      severity: a.severity,
      source: a.source,
      sourceLabel: ALARM_SOURCES[a.source].label,
      system: a.system ?? ALARM_SOURCES[a.source].system,
      object: a.object,
      text: a.text,
      incident: inc.id,
      topo: a.topo ?? [],
      evidence: Boolean(a.evidence),
      kind: a.kind ?? null,
      segment: a.segment ?? null,
      site: a.site ?? null,
      circuit: a.circuit ?? null,
      cell: a.cell ?? null,
      state: a.severity === "cleared" ? "cleared" : "active",
    }));
}

function cutStorm(inc, rand, add, cellState, state) {
  const s = SEGMENT.get(inc.target);
  if (!s) return;
  const km = Number.isFinite(inc.km) ? inc.km : s.lengthKm / 2;
  const seg = [`segment:${s.id}`];
  const rf = rftsOf(s.id, km);
  const closures = NETWORK.closures.filter((c) => c.segment === s.id);
  const near = [...closures].sort((a, b) => Math.abs(a.km - km) - Math.abs(b.km - km))[0];
  const permit = NETWORK.permits.find((p) => p.segment === s.id && Math.abs(p.km - km) < 1.2);
  // The DAS heard the excavator before it cut: two or three detections in the last minutes.
  for (const [offset, severity] of [[-between(rand, 120, 170), "minor"], [-between(rand, 55, 90), "minor"], [-between(rand, 6, 16), "major"]]) {
    add(offset, "das", severity, { kind: "das", object: `${s.id} · km ${(km + (rand() - 0.5) * 0.04).toFixed(2)}`, system: `DAS interrogator DAS-${tagOf(s.from)}-0${1 + (hash(s.id) % 3)}`, text: `Mechanical excavation signature at route km ${(km + (rand() - 0.5) * 0.04).toFixed(2)} on ${s.id} (vibration ${Math.round(between(rand, 66, 82))} dB, classifier ${between(rand, 0.86, 0.97).toFixed(2)})${permit ? `; permit ${permit.id} active nearby` : "; no dig permit on file"}`, topo: seg, evidence: true, segment: s.id });
  }
  if (near && Math.abs(near.km - km) < 0.9) add(between(rand, 0.4, 3), "iot", "minor", { kind: "shock", object: `${near.id} · ${near.manhole}`, system: `IoT gateway ${near.manhole}`, text: `Shock ${between(rand, 1.6, 3.2).toFixed(1)} g and cable-tension alarm in ${near.id} (${near.manhole}), ${Math.round(Math.abs(near.km - km) * 1000)} m from the excavation`, topo: seg, evidence: true, segment: s.id });
  // The RFTS: a break on every monitored fibre at the same distance, then its own cable-cut verdict.
  for (const fibre of rf.fibres) add(between(rand, 3, 16), "rfts", "critical", { kind: "break", object: `${s.id} · ${fibre}`, system: `${rf.rtu} port ${rf.port}`, text: `Fibre break on ${s.id} ${fibre}: Fresnel reflection at ${rf.faultOpticalKm.toFixed(3)} km from ${siteName(s.from)}, no backscatter beyond (reference end ${rf.opticalKm.toFixed(3)} km)`, topo: seg, evidence: true, segment: s.id });
  add(between(rand, 18, 26), "rfts", "critical", { kind: "cable-cut", object: s.id, system: rf.rtu, text: `Cable cut on ${s.id}: all ${rf.fibres.length} monitored fibres broken at ${rf.faultOpticalKm.toFixed(3)} km (route km ${km.toFixed(2)}${near ? `, near ${near.manhole}` : ""}); trouble ticket opened for the clients`, topo: seg, evidence: true, segment: s.id });
  // Every circuit riding the cable, as each owner's systems see it.
  const down = new Set(inc.impact?.down ?? []);
  const moved = new Set(inc.impact?.rerouted ?? []);
  const circuitState = new Map((state?.circuits ?? []).map((c) => [c.id, c.status]));
  for (const c of NETWORK.circuits.filter((x) => x.path.includes(s.id))) {
    const status = down.has(c.id) ? "down" : moved.has(c.id) ? "rerouted" : (circuitState.get(c.id) ?? (c.protection ? "rerouted" : "down"));
    const topo = c.path.map((id) => `segment:${id}`);
    const op = operatorOf(c.client);
    const [a, b] = endsOf(c.path);
    if (op) {
      const ports = Math.max(1, portsOf(c.bandwidth));
      const rate = lineRate(c.bandwidth);
      for (let p = 1; p <= ports; p++) {
        for (const [end, endOffset] of [[a, between(rand, 1.2, 5)], [b, between(rand, 1.8, 6.5)]]) {
          if (!end) continue;
          const severity = status === "down" ? "critical" : "major";
          const object = `${c.id} · ${tagOf(end)} P${p}`;
          const text = `LOS on ${c.id} ${rate} port 1/${p} at ${siteName(end)}: loss of signal, Rx below −40 dBm`;
          add(endOffset, op, severity, { kind: "los", object, system: routerOf(op, end), text, topo, circuit: c.id, site: end });
          // A fibre torn by an excavator does not die cleanly: some ports flap before they go dark.
          if (rand() < 0.22) {
            const clear = endOffset + between(rand, 0.8, 2.5);
            add(clear, op, "cleared", { kind: "los", object, system: routerOf(op, end), text: `LOS cleared on ${c.id} port 1/${p} at ${siteName(end)} (flapping)`, topo, circuit: c.id, site: end });
            add(clear + between(rand, 0.6, 3.5), op, severity, { kind: "los", object, system: routerOf(op, end), text: `${text} (raised again: flapping)`, topo, circuit: c.id, site: end });
          }
        }
        if (status === "rerouted") add(between(rand, 2.4, 8), op, "major", { kind: "aps", object: `${c.id} · P${p}`, system: routerOf(op, a ?? s.from), text: `APS on ${c.id} port 1/${p}: traffic switched to the protection path ${(c.protection ?? []).join(" → ")} in ${Math.round(between(rand, 28, 46))} ms`, topo, circuit: c.id });
      }
      for (const end of [a, b].filter(Boolean)) add(between(rand, 6, 38), op, "minor", { kind: "igp", object: `${routerOf(op, end)} ↔ ${routerOf(op, end === a ? b : a)}`, system: routerOf(op, end), text: `IS-IS adjacency down on ${c.id}: ${routerOf(op, end)} lost its neighbour ${routerOf(op, end === a ? b : a)}`, topo, circuit: c.id, site: end });
      if (status === "down") add(between(rand, 9, 18), op, "critical", { kind: "service", object: c.id, system: ALARM_SOURCES[op].system, text: `Service down on ${c.id}: ${c.type} unavailable${CELLS_OF.get(c.id)?.length ? `, ${CELLS_OF.get(c.id).length} sites isolated` : ""} (no protection path)`, topo, circuit: c.id });
    } else if (status === "rerouted") {
      const olp = `OLP-${tagOf(a ?? s.from)}-${String(1 + (hash(c.id) % 24)).padStart(2, "0")}`;
      add(between(rand, 0.3, 1.5), "olp", "major", { kind: "olp-los", object: `${c.id} · working`, system: olp, text: `Working path LOS on ${c.id} (${c.client}): Rx −40.0 dBm on ${s.id}`, topo, circuit: c.id });
      add(between(rand, 0.4, 2), "olp", "major", { kind: "aps", object: `${c.id} · protection`, system: olp, text: `${olp} switched ${c.id} (${c.client}) to the protection path ${(c.protection ?? []).join(" → ")} in ${Math.round(between(rand, 12, 24))} ms`, topo, circuit: c.id });
    }
    // The 5G sites the circuit backhauls: off air when it is down, on their diverse route when it is protected.
    for (const cell of CELLS_OF.get(c.id) ?? []) {
      const cs = cellState.get(cell.id) ?? (status === "down" ? "down" : "rerouted");
      const ran = operatorOf(cell.operator) ?? "ooredoo";
      const gnb = `gNB ${cell.id}`;
      if (cs === "down") {
        add(between(rand, 11, 45), "ran", "critical", { kind: "ng-down", object: cell.id, system: `${ALARM_SOURCES[ran].label.split(" ")[0]} RAN OSS`, text: `${cell.operator} ${gnb} (${cell.cluster}): NG link to the core down, backhaul ${c.id} lost`, topo, cell: cell.id, circuit: c.id });
        for (let sector = 1; sector <= 3; sector++) add(between(rand, 14, 75), "ran", "major", { kind: "cell-down", object: `${cell.id} · S${sector}`, system: `${ALARM_SOURCES[ran].label.split(" ")[0]} RAN OSS`, text: `${gnb} sector ${sector} (n78, 100 MHz): cell unavailable`, topo, cell: cell.id, circuit: c.id });
      } else {
        add(between(rand, 6, 24), "ran", "warning", { kind: "transport", object: cell.id, system: `${ALARM_SOURCES[ran].label.split(" ")[0]} RAN OSS`, text: `${gnb} (${cell.cluster}): transport path switched with ${c.id}, latency +${between(rand, 0.2, 0.7).toFixed(1)} ms`, topo, cell: cell.id, circuit: c.id });
      }
    }
  }
  // 5G sites with no named backhaul whose hub the cut has cut off: they go off air with it.
  const isolated = new Set((state?.sites ?? []).filter((x) => x.isolated).map((x) => x.id));
  for (const cell of NETWORK.cells.filter((c) => !c.circuit && isolated.has(c.hub) && (c.hub === s.from || c.hub === s.to)).slice(0, 40)) {
    const ran = operatorOf(cell.operator) ?? "ooredoo";
    const system = `${ALARM_SOURCES[ran].label.split(" ")[0]} RAN OSS`;
    add(between(rand, 12, 50), "ran", "critical", { kind: "ng-down", object: cell.id, system, text: `${cell.operator} gNB ${cell.id} (${cell.cluster}): NG link down, hub ${siteName(cell.hub)} cut off`, topo: seg, cell: cell.id, site: cell.hub });
    for (let sector = 1; sector <= 3; sector++) add(between(rand, 15, 80), "ran", "major", { kind: "cell-down", object: `${cell.id} · S${sector}`, system, text: `gNB ${cell.id} sector ${sector}: cell unavailable`, topo: seg, cell: cell.id, site: cell.hub });
  }
}

/** Minutes for a degrading fibre's loss step (0.8 dB at first, towards 2.5 dB) to reach `db` (otdr.js grows it the same way). */
const minutesTo = (db) => -12 * Math.log(1 - (Math.min(2.49, db) - 0.8) / 1.7);

function degradeStorm(inc, rand, add) {
  const s = SEGMENT.get(inc.target);
  if (!s) return;
  const km = Number.isFinite(inc.km) ? inc.km : s.lengthKm / 2;
  const seg = [`segment:${s.id}`];
  const rf = rftsOf(s.id, km);
  // The RFTS raises each monitored fibre as the loss step crosses its thresholds: 0.5 dB minor, 1.5 major, 2.2 critical.
  for (const fibre of rf.fibres) {
    for (const [db, severity] of [[0.8, "minor"], [1.5, "major"], [2.2, "critical"]]) {
      add(minutesTo(db) * 60 + between(rand, 3, 40), "rfts", severity, { kind: "loss", object: `${s.id} · ${fibre}`, system: `${rf.rtu} port ${rf.port}`, text: `Loss increase ${db.toFixed(1)} dB at ${rf.faultOpticalKm.toFixed(3)} km on ${s.id} ${fibre} (threshold ${severity === "minor" ? "0.5" : severity === "major" ? "1.5" : "2.2"} dB): fibre degrading, larger at 1550 nm`, topo: seg, evidence: true, segment: s.id });
    }
  }
  for (const c of NETWORK.circuits.filter((x) => x.path.includes(s.id))) {
    const topo = c.path.map((id) => `segment:${id}`);
    const op = operatorOf(c.client);
    const [a] = endsOf(c.path);
    if (op) {
      const ports = Math.min(6, Math.max(1, portsOf(c.bandwidth)));
      for (let p = 1; p <= ports; p++) add(between(rand, 40, 420), op, "warning", { kind: "rx-low", object: `${c.id} · P${p}`, system: routerOf(op, a ?? s.from), text: `Rx power on ${c.id} port 1/${p} ${between(rand, 1.2, 2.6).toFixed(1)} dB below its baseline (margin ${between(rand, 4, 7).toFixed(1)} dB left)`, topo, circuit: c.id });
      add(between(rand, 200, 700), op, "minor", { kind: "fec", object: c.id, system: routerOf(op, a ?? s.from), text: `Pre-FEC BER rising on ${c.id}: ${between(rand, 1.1, 4.8).toFixed(1)}E-6, corrected without errors`, topo, circuit: c.id });
      const cell = (CELLS_OF.get(c.id) ?? [])[0];
      if (cell) for (let k = 0; k < 2; k++) {
        const t = between(rand, 300, 900);
        add(t, "ran", "minor", { kind: "flap", object: cell.id, system: "RAN OSS", text: `gNB ${cell.id}: NG link errored seconds (backhaul ${c.id})`, topo, cell: cell.id, circuit: c.id });
        add(t + between(rand, 20, 60), "ran", "cleared", { kind: "flap", object: cell.id, system: "RAN OSS", text: `gNB ${cell.id}: NG link errors cleared`, topo, cell: cell.id, circuit: c.id });
      }
    } else if (c.protection) {
      add(between(rand, 60, 480), "olp", "minor", { kind: "rx-low", object: `${c.id} · working`, system: `OLP-${tagOf(a ?? s.from)}-${String(1 + (hash(c.id) % 24)).padStart(2, "0")}`, text: `Working path Rx power on ${c.id} (${c.client}) ${between(rand, 1.0, 2.4).toFixed(1)} dB down: protection armed, no switch yet`, topo, circuit: c.id });
    }
  }
}

function digStorm(inc, rand, add) {
  const s = SEGMENT.get(inc.target);
  if (!s) return;
  const km = Number.isFinite(inc.km) ? inc.km : s.lengthKm / 2;
  const seg = [`segment:${s.id}`];
  const permit = NETWORK.permits.find((p) => p.segment === s.id && Math.abs(p.km - km) < 1.2);
  const system = `DAS interrogator DAS-${tagOf(s.from)}-0${1 + (hash(s.id) % 3)}`;
  let t = between(rand, 0, 3);
  add(t, "das", "critical", { kind: "das", object: `${s.id} · km ${km.toFixed(2)}`, system, text: `Mechanical excavation 3 m from ${s.id} at route km ${km.toFixed(2)} (vibration ${Math.round(between(rand, 78, 86))} dB, classifier ${between(rand, 0.93, 0.98).toFixed(2)})${permit ? `; permit ${permit.id} (${permit.holder}) nearby` : "; no dig permit on file within 50 m"}`, topo: seg, evidence: true, segment: s.id });
  for (let k = 0; k < 11; k++) {
    t += between(rand, 14, 38);
    const at = km + (rand() - 0.5) * 0.012;
    add(t, "das", k % 4 === 3 ? "critical" : "major", { kind: "das", object: `${s.id} · km ${at.toFixed(2)}`, system, text: k % 4 === 3 ? `Excavation moving towards the duct on ${s.id}: strikes at route km ${at.toFixed(3)}, ${Math.round(between(rand, 1, 3))} m from the cable` : `Excavation continuing at route km ${at.toFixed(3)} on ${s.id} (${Math.round(between(rand, 70, 84))} dB, bucket strikes every ${Math.round(between(rand, 6, 14))} s)`, topo: seg, evidence: true, segment: s.id });
  }
  const near = NETWORK.closures.filter((c) => c.segment === s.id).sort((a, b) => Math.abs(a.km - km) - Math.abs(b.km - km))[0];
  if (near && Math.abs(near.km - km) < 0.7) for (const o of [between(rand, 20, 60), between(rand, 120, 200)]) add(o, "iot", "minor", { kind: "vibration", object: `${near.id} · ${near.manhole}`, system: `IoT gateway ${near.manhole}`, text: `Vibration ${between(rand, 0.4, 1.2).toFixed(1)} g in ${near.id} (${near.manhole}), ${Math.round(Math.abs(near.km - km) * 1000)} m from the digging`, topo: seg, evidence: true, segment: s.id });
  const rf = rftsOf(s.id, km);
  add(between(rand, 30, 50), "rfts", "warning", { kind: "watch", object: s.id, system: rf.rtu, text: `RFTS on watch for ${s.id}: tested every 20 s while the DAS hears digging; no optical change so far`, topo: seg, evidence: true, segment: s.id });
}

function waterStorm(inc, rand, add) {
  const c = CLOSURE.get(inc.target);
  if (!c) return;
  const s = SEGMENT.get(c.segment);
  const seg = [`segment:${c.segment}`];
  const system = `IoT gateway ${c.manhole}`;
  const object = `${c.id} · ${c.manhole}`;
  add(between(rand, 0, 4), "iot", "warning", { kind: "humidity", object, system, text: `Humidity ${Math.round(between(rand, 80, 84))}% in ${c.id} (${c.manhole}), threshold 75%, rising after rain`, topo: seg, evidence: true, segment: c.segment });
  add(between(rand, 35, 60), "iot", "major", { kind: "humidity", object, system, text: `Humidity 88% in ${c.id} and rising ${between(rand, 0.4, 0.9).toFixed(1)}% a minute`, topo: seg, evidence: true, segment: c.segment });
  add(between(rand, 80, 120), "iot", "critical", { kind: "water", object, system, text: `Water sensor wet in ${c.id} (${c.manhole}): water inside the closure`, topo: seg, evidence: true, segment: c.segment });
  add(between(rand, 120, 170), "iot", "minor", { kind: "temperature", object, system, text: `Temperature in ${c.id} down ${between(rand, 2.2, 3.6).toFixed(1)} °C in 10 minutes (water ingress)`, topo: seg, evidence: true, segment: c.segment });
  const rf = rftsOf(c.segment, c.km);
  for (const fibre of rf.fibres) {
    add(between(rand, 140, 240), "rfts", "minor", { kind: "loss", object: `${c.segment} · ${fibre}`, system: `${rf.rtu} port ${rf.port}`, text: `Splice loss up ${between(rand, 0.8, 1.1).toFixed(1)} dB at ${rf.faultOpticalKm.toFixed(3)} km on ${c.segment} ${fibre} (closure ${c.id})`, topo: seg, evidence: true, segment: c.segment });
    add(minutesTo(1.5) * 60 + between(rand, 10, 60), "rfts", "major", { kind: "loss", object: `${c.segment} · ${fibre}`, system: `${rf.rtu} port ${rf.port}`, text: `Splice loss up 1.5 dB at closure ${c.id} on ${c.segment} ${fibre} and growing`, topo: seg, evidence: true, segment: c.segment });
  }
  if (s && NETWORK.circuits.some((x) => x.path.includes(s.id) && operatorOf(x.client))) {
    const circuit = NETWORK.circuits.find((x) => x.path.includes(s.id) && operatorOf(x.client));
    const op = operatorOf(circuit.client);
    add(between(rand, 300, 600), op, "warning", { kind: "rx-low", object: circuit.id, system: routerOf(op, s.from), text: `Rx power on ${circuit.id} ${between(rand, 0.6, 1.4).toFixed(1)} dB below its baseline`, topo: circuit.path.map((id) => `segment:${id}`), circuit: circuit.id });
  }
}

function powerStorm(inc, rand, add, state) {
  const site = SITE.get(inc.target);
  if (!site) return;
  const where = [`site:${site.id}`];
  const bms = `BMS ${tagOf(site.id)} · ${site.name}`;
  const fields = (kind, object, text, extra = {}) => ({ kind, object, system: bms, text, topo: where, evidence: true, site: site.id, ...extra });
  add(0, "bms", "critical", fields("mains", `${site.id} · LV board`, `Mains failure at ${site.name}: Kahramaa 11 kV feeder lost, LV board dead`));
  add(between(rand, 1.5, 4), "bms", "major", fields("ats", `${site.id} · ATS`, `ATS did not transfer to the generator at ${site.name}`));
  add(between(rand, 2, 6), "bms", "major", fields("rectifier", `${site.id} · DC plant`, `Rectifiers on battery at ${site.name}: −48 V bus at ${between(rand, 51.8, 52.6).toFixed(1)} V, load ${Math.round(between(rand, 38, 64))} A`));
  [between(rand, 10, 16), between(rand, 26, 34), between(rand, 42, 52)].forEach((t, i) => add(t, "bms", i < 2 ? "major" : "critical", fields("generator", `${site.id} · G1`, i < 2 ? `Generator G1 failed to start at ${site.name} (attempt ${i + 1} of 3)` : `Generator G1 locked out after 3 failed starts at ${site.name}: site on batteries`)));
  add(between(rand, 6, 12), "bms", "major", fields("cooling", `${site.id} · CRAC-2`, `CRAC-2 stopped at ${site.name} (no mains): cooling on CRAC-1 on UPS`));
  for (const [t, pctLeft] of [[60, 96], [300, 94], [600, 91], [900, 88]]) add(t + between(rand, 0, 20), "bms", pctLeft < 90 ? "major" : "warning", fields("battery", `${site.id} · battery`, `Batteries at ${pctLeft}% at ${site.name}: about ${Math.round((pctLeft / 100) * 190)} minutes left at this load`));
  add(between(rand, 240, 300), "bms", "minor", fields("temperature", `${site.id} · hall`, `Equipment hall at ${between(rand, 25.6, 26.4).toFixed(1)} °C and rising at ${site.name} (threshold 26 °C)`));
  add(between(rand, 4, 9), "rfts", "warning", { kind: "rtu-power", object: rtuName(site.id), system: rtuName(site.id), text: `${rtuName(site.id)} at ${site.name} on UPS battery: fibre tests continue`, topo: where, evidence: true, site: site.id });
  for (const op of ["ooredoo", "vodafone"]) add(between(rand, 18, 55), op, "major", { kind: "colo-power", object: `${site.id} · ${op === "ooredoo" ? "R-12" : "R-07"}`, system: ALARM_SOURCES[op].system, text: `Colocation at ${site.name}: ${op === "ooredoo" ? "Ooredoo" : "Vodafone Qatar"} racks on −48 V battery (QNBN mains failure)`, topo: where, site: site.id });
  // The 5G sites whose backhaul equipment sits in the CO: on its batteries (warning only: still on air).
  const onBattery = new Set((state?.cells ?? []).filter((c) => c.status === "battery" && c.hub === site.id).map((c) => c.id));
  const cells = NETWORK.cells.filter((c) => c.hub === site.id && (onBattery.size ? onBattery.has(c.id) : !c.circuit)).slice(0, 60);
  for (const cell of cells) add(between(rand, 25, 200), "ran", "warning", { kind: "hub-power", object: cell.id, system: `${(operatorOf(cell.operator) === "vodafone" ? "Vodafone" : "Ooredoo")} RAN OSS`, text: `gNB ${cell.id} (${cell.cluster}): backhaul node at ${site.name} on battery`, topo: where, cell: cell.id, site: site.id });
}
const rtuName = (siteId) => `RTU-${tagOf(siteId)}-01`;

// ---------- a normal day: the trickle ----------
const WINDOW_MS = 4 * 60_000;
const TRICKLE = [
  ["drift", 0.26],
  ["hall", 0.18],
  ["humidity", 0.16],
  ["traffic", 0.12],
  ["door", 0.1],
  ["rectifier", 0.09],
  ["battery", 0.09],
];
function weighted(rand, pairs) {
  let r = rand() * pairs.reduce((sum, [, w]) => sum + w, 0);
  for (const [value, w] of pairs) if ((r -= w) <= 0) return value;
  return pairs.at(-1)[0];
}

/**
 * The minor and warning alarms of an ordinary day (loss drift within tolerance, a warm hall, humidity in a closure, a
 * lorry over a trunk, a door held open, a flapping 5G site whose fibre is clean), the same for every console: each
 * four-minute window and each hour has its own seed. Faulty cables and sites are left out (their storm speaks for them).
 */
export function trickleOf(from, to, state = null) {
  const segState = new Map((state?.segments ?? []).map((s) => [s.id, s.status]));
  const busySites = new Set((state?.sites ?? []).filter((s) => s.status && s.status !== "ok").map((s) => s.id));
  const quiet = NETWORK.segments.filter((s) => (segState.get(s.id) ?? "ok") === "ok");
  const quietClosures = NETWORK.closures.filter((c) => (segState.get(c.segment) ?? "ok") === "ok" && !(state?.closures ?? []).some((x) => x.id === c.id && x.status !== "ok"));
  const cos = CO.filter((s) => !busySites.has(s.id));
  const out = [];
  const push = (id, at, source, severity, fields) => {
    if (at >= from && at <= to) out.push({ id, at: new Date(at).toISOString(), severity, source, sourceLabel: ALARM_SOURCES[source].label, system: fields.system ?? ALARM_SOURCES[source].system, incident: null, evidence: Boolean(fields.evidence), segment: null, site: null, circuit: null, cell: null, state: severity === "cleared" ? "cleared" : "active", ...fields });
  };
  for (let k = Math.floor(from / WINDOW_MS); k * WINDOW_MS <= to; k++) {
    const rand = rng(`noc-trickle:${k}`);
    const n = rand() < 0.2 ? 0 : rand() < 0.62 ? 1 : 2;
    for (let j = 0; j < n; j++) {
      const at = k * WINDOW_MS + Math.floor(rand() * WINDOW_MS);
      const type = weighted(rand, TRICKLE);
      const id = `AL-${hex(`trk:${k}:${j}`)}`;
      if (type === "drift" && quiet.length) {
        const s = pick(rand, quiet);
        const rf = rftsOf(s.id);
        const fibre = pick(rand, rf.fibres);
        push(id, at, "rfts", "warning", { kind: "drift", object: `${s.id} · ${fibre}`, system: `${rf.rtu} port ${rf.port}`, text: `Loss drift +${between(rand, 0.04, 0.13).toFixed(2)} dB against the reference on ${s.id} ${fibre} at 1550 nm (threshold 0.5 dB): within tolerance, trending`, topo: [`segment:${s.id}`], evidence: true, segment: s.id });
      } else if (type === "hall" && cos.length) {
        const co = pick(rand, cos);
        push(id, at, "bms", rand() < 0.4 ? "minor" : "warning", { kind: "temperature", object: `${co.id} · hall ${1 + Math.floor(rand() * 3)}`, system: `BMS ${tagOf(co.id)} · ${co.name}`, text: `Equipment hall at ${co.name} at ${between(rand, 26.1, 26.9).toFixed(1)} °C (threshold 26 °C): CRAC-${1 + Math.floor(rand() * 3)} cycling`, topo: [`cooling:${co.id}`], evidence: true, site: co.id });
      } else if (type === "humidity" && quietClosures.length) {
        const c = pick(rand, quietClosures);
        push(id, at, "iot", "warning", { kind: "humidity", object: `${c.id} · ${c.manhole}`, system: `IoT gateway ${c.manhole}`, text: `Humidity ${Math.round(between(rand, 63, 71))}% in ${c.id} (${c.manhole}), threshold 75%: rising after irrigation nearby`, topo: [`closure:${c.id}`], evidence: true, segment: c.segment });
      } else if (type === "traffic" && quiet.some((x) => x.tier === "trunk" || x.tier === "long-haul")) {
        const s = pick(rand, quiet.filter((x) => x.tier === "trunk" || x.tier === "long-haul"));
        const km = between(rand, 0.3, s.lengthKm - 0.3);
        push(id, at, "das", "warning", { kind: "traffic", object: `${s.id} · km ${km.toFixed(2)}`, system: `DAS interrogator DAS-${tagOf(s.from)}-0${1 + (hash(s.id) % 3)}`, text: `Vibration at route km ${km.toFixed(2)} on ${s.id}: heavy vehicle, classified as road traffic (${between(rand, 0.82, 0.96).toFixed(2)}); no action`, topo: [`segment:${s.id}`], evidence: true, segment: s.id });
      } else if (type === "door" && cos.length) {
        const co = pick(rand, cos);
        push(id, at, "bms", "minor", { kind: "door", object: `${co.id} · hall door`, system: `BMS ${tagOf(co.id)} · ${co.name}`, text: `Door held open ${3 + Math.floor(rand() * 4)} min at ${co.name} equipment hall: escorted visit CA-${String(2600 + Math.floor(rand() * 400))}`, topo: [`access:${co.id}`], evidence: true, site: co.id });
      } else if (type === "rectifier" && cos.length) {
        const co = pick(rand, cos);
        push(id, at, "bms", "warning", { kind: "rectifier", object: `${co.id} · rectifier R${1 + Math.floor(rand() * 8)}`, system: `BMS ${tagOf(co.id)} · ${co.name}`, text: `Rectifier module fan speed low at ${co.name}: redundant (N+1 kept), module swap planned`, topo: [`dcpower:${co.id}`], evidence: true, site: co.id });
      } else if (cos.length) {
        const co = pick(rand, cos);
        push(id, at, "bms", "warning", { kind: "battery", object: `${co.id} · string B${1 + Math.floor(rand() * 4)}`, system: `BMS ${tagOf(co.id)} · ${co.name}`, text: `Battery cell ${1 + Math.floor(rand() * 24)} at ${co.name} ${between(rand, 0.04, 0.09).toFixed(2)} V below its string's average: monitor`, topo: [`dcpower:${co.id}`], evidence: true, site: co.id });
      }
    }
  }
  // Within each hour, one operator's 5G site may flap on its own: its backhaul fibre tests clean.
  const okHubs = new Set(NETWORK.sites.filter((s) => !busySites.has(s.id)).map((s) => s.id));
  const pool = NETWORK.cells.filter((c) => !c.circuit && okHubs.has(c.hub));
  for (let h = Math.floor(from / 3_600_000); h * 3_600_000 <= to; h++) {
    const rand = rng(`noc-flap:${h}`);
    if (rand() > 0.8 || !pool.length) continue;
    const cell = pick(rand, pool);
    let t = h * 3_600_000 + Math.floor(rand() * 42) * 60_000;
    const cycles = 4 + Math.floor(rand() * 3);
    for (let i = 0; i < cycles; i++) {
      const system = `${operatorOf(cell.operator) === "vodafone" ? "Vodafone" : "Ooredoo"} RAN OSS`;
      const fields = { kind: "flap", object: cell.id, system, topo: [`cell:${cell.id}`], cell: cell.id, site: cell.hub };
      push(`AL-${hex(`flap:${h}:${i}:d`)}`, t, "ran", "minor", { ...fields, text: `NG link down on gNB ${cell.id} (${cell.operator}, ${cell.cluster}): flapping, ${i + 1} of ${cycles} in ${cycles * 2} minutes` });
      t += Math.floor(between(rand, 6, 18) * 1000);
      push(`AL-${hex(`flap:${h}:${i}:u`)}`, t, "ran", "cleared", { ...fields, text: `NG link up on gNB ${cell.id} after ${Math.round(between(rand, 6, 18))} s` });
      t += Math.floor(between(rand, 70, 150) * 1000);
    }
  }
  return out;
}

// ---------- correlation by topology ----------
const KIND_OF_KEY = { segment: "cable", site: "site", cell: "5G site", closure: "closure", cooling: "cooling plant", access: "access control", dcpower: "DC power plant" };

/**
 * Root-cause groups from a stream of alarms: each alarm names the cables or site it depends on; the key that explains
 * the most alarms (three times the weight where a system observes the plant there: RFTS, DAS, IoT, BMS) takes them,
 * then the next, until every alarm belongs to one group.
 */
export function correlate(alarms, state = null) {
  const evidence = new Set();
  for (const a of alarms) if (a.evidence) for (const k of a.topo ?? []) evidence.add(k);
  const topoOf = (a) => (a.topo?.length ? a.topo : [`alarm:${a.object ?? a.id}`]);
  const left = new Set(alarms.keys());
  const groups = [];
  while (left.size) {
    const score = new Map();
    for (const i of left) for (const k of topoOf(alarms[i])) score.set(k, (score.get(k) ?? 0) + 1);
    let best = null;
    for (const [k, n] of score) {
      const value = n * (evidence.has(k) ? 3 : 1);
      if (!best || value > best.value || (value === best.value && k < best.key)) best = { key: k, value };
    }
    const members = [...left].filter((i) => topoOf(alarms[i]).includes(best.key));
    for (const i of members) left.delete(i);
    groups.push({ ...summarise(best.key, members.map((i) => alarms[i]), state), alarmIds: members.map((i) => alarms[i].id) });
  }
  const status = (g) => (g.status === "active" ? 0 : 1);
  return groups.sort((a, b) => status(a) - status(b) || Number(Boolean(b.incident)) - Number(Boolean(a.incident)) || RANK[b.severity] - RANK[a.severity] || b.count - a.count || Date.parse(b.lastAt) - Date.parse(a.lastAt));
}

function summarise(key, list, state) {
  const [type, target] = key.split(/:(.*)/s);
  const count = list.length;
  const times = list.map((a) => Date.parse(a.at)).sort((x, y) => x - y);
  const tally = (field) => list.reduce((m, a) => m.set(field(a), (m.get(field(a)) ?? 0) + 1), new Map());
  const sources = [...tally((a) => a.source)].map(([source, n]) => ({ source, label: ALARM_SOURCES[source]?.label ?? source, count: n })).sort((a, b) => b.count - a.count);
  const bySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, list.filter((a) => a.severity === s).length]));
  const severity = list.filter((a) => a.state !== "cleared").reduce((m, a) => (RANK[a.severity] > RANK[m] ? a.severity : m), "cleared");
  const incidentId = [...tally((a) => a.incident)].filter(([id]) => id).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const inc = incidentId ? ((state?.incidents ?? []).find((i) => i.id === incidentId) ?? null) : null;
  const uniq = (field) => new Set(list.map((a) => a[field]).filter(Boolean)).size;
  const kinds = tally((a) => a.kind);
  const n = (kind) => kinds.get(kind) ?? 0;
  const resolved = inc ? inc.status === "resolved" : list.every((a) => a.state === "cleared" || a.severity === "cleared");
  const name = SITE.has(target) ? siteName(target) : target;
  let title;
  let reasoning;
  let confidence;
  if (inc?.kind === "cut") {
    const operators = [...new Set(list.filter((a) => a.source === "ooredoo" || a.source === "vodafone").map((a) => (a.source === "ooredoo" ? "Ooredoo" : "Vodafone")))];
    title = inc.title;
    reasoning = `All ${count} alarms share ${target}: ${n("break")} RFTS breaks at the same distance on every monitored fibre, LOS and protection switches on ${uniq("circuit")} circuits riding it${operators.length ? ` (${operators.join(" and ")} over A2A)` : ""}${uniq("cell") ? ` and ${uniq("cell")} 5G sites behind them` : ""}: one fibre cut.`;
    confidence = n("break") ? 0.98 : 0.82;
  } else if (inc?.kind === "degrade") {
    title = inc.title;
    reasoning = `${n("loss")} RFTS loss alarms at the same point of ${target} and Rx-power warnings on the ${uniq("circuit")} circuit${uniq("circuit") === 1 ? "" : "s"} riding it: one degrading fibre, not ${count} faults; repair it before it breaks.`;
    confidence = 0.93;
  } else if (inc?.kind === "dig") {
    title = inc.title;
    reasoning = `${n("das")} DAS detections at the same place on ${target} within minutes and no optical change on the RFTS: one excavator working next to the duct.`;
    confidence = 0.9;
  } else if (inc?.kind === "water") {
    title = inc.title;
    reasoning = `Humidity, water-sensor and temperature alarms in ${inc.target} and the RFTS loss step at the same closure on ${target}: one closure taking water.`;
    confidence = 0.91;
  } else if (inc?.kind === "power") {
    title = inc.title;
    reasoning = `Every alarm comes from ${siteName(inc.target)} or equipment powered from it: mains and generator failure, the operators' colocated racks${uniq("cell") ? ` and ${uniq("cell")} 5G sites' backhaul` : ""} on battery: one power incident.`;
    confidence = 0.96;
  } else if (n("flap")) {
    const cell = NETWORK.cells.find((c) => c.id === target);
    title = `NG link flapping on ${target}${cell ? ` (${cell.operator})` : ""}`;
    reasoning = `${n("flap")} link down and up events on ${target} while the RFTS sees its backhaul fibre clean: the operator's radio or transport card, not QNBN's fibre; told to ${cell?.operator ?? "the operator"} over A2A.`;
    confidence = 0.86;
  } else {
    const first = list[0];
    const what = { drift: "Loss drift within tolerance", temperature: "Warm equipment hall", humidity: "Humidity rising in a closure", traffic: "Road traffic over the duct", door: "Hall door held open", rectifier: "Rectifier fan low (redundant)", battery: "Battery cell below its string" }[first.kind] ?? "Alarm";
    title = `${what} · ${name}`;
    reasoning = count === 1 ? `A single ${first.sourceLabel} ${first.severity} on ${first.object}; nothing else on the same ${KIND_OF_KEY[type] ?? "element"}: logged and watched, no incident.` : `${count} ${first.sourceLabel} alarms on the same ${KIND_OF_KEY[type] ?? "element"} (${name}): one condition to watch, no incident.`;
    confidence = count === 1 ? 0.64 : 0.74;
  }
  return {
    id: `RC-${hex(`${key}:${incidentId ?? list[0].id}`)}`,
    key,
    type: KIND_OF_KEY[type] ?? "element",
    target,
    title,
    status: resolved ? "cleared" : "active",
    severity: resolved ? "cleared" : severity,
    count,
    compression: `${count} alarm${count === 1 ? "" : "s"} → 1 ${inc ? "incident" : "condition"}`,
    noiseRemovedPct: round(((count - 1) / count) * 100, 1),
    reasoning,
    confidence,
    sources,
    bySeverity,
    objects: uniq("object"),
    circuits: uniq("circuit"),
    cells: uniq("cell"),
    firstAt: new Date(times[0]).toISOString(),
    lastAt: new Date(times.at(-1)).toISOString(),
    incident: inc ? { id: inc.id, kind: inc.kind, title: inc.title, status: inc.status, at: inc.at, missionId: inc.missionId ?? null, runbook: inc.runbook ?? null, target: inc.target } : null,
    sample: [...list].sort((a, b) => RANK[b.severity] - RANK[a.severity] || Date.parse(a.at) - Date.parse(b.at)).slice(0, 3).map((a) => ({ id: a.id, at: a.at, severity: a.severity, sourceLabel: a.sourceLabel, text: a.text })),
  };
}

// ---------- the console's view ----------

/**
 * The alarm console: the raw alarms of the last `minutes` (newest first, at most 300; an active incident's alarms stay
 * until it is cleared, with the clears when it is), their root-cause groups and the figures (compression, sources,
 * severities). `state` is the twin's view (default: live).
 */
export function alarmView({ minutes = 60, state = liveState(), now = Date.now() } = {}) {
  const span = Math.min(24 * 60, Math.max(5, Math.round(Number(minutes) || 60)));
  const from = now - span * 60_000;
  const all = [];
  for (const inc of state?.incidents ?? []) {
    const active = inc.status !== "resolved";
    const cleared = inc.resolvedAt ? Date.parse(inc.resolvedAt) : null;
    if (!active && (!cleared || cleared < from)) continue;
    const storm = stormOf(inc, state);
    const rand = rng(`clear:${inc.id}`);
    for (const a of storm) {
      const at = Date.parse(a.at);
      if (at > now || (!active && cleared && at > cleared)) continue;
      if (active || at >= from) all.push({ ...a, state: active ? a.state : "cleared", standing: at < from });
      if (!active && cleared) {
        const clearAt = cleared + Math.round(between(rand, 1, 90) * 1000);
        if (a.severity !== "cleared" && clearAt <= now && clearAt >= from) all.push({ ...a, id: `${a.id}-C`, at: new Date(clearAt).toISOString(), severity: "cleared", state: "cleared", text: `Cleared · ${a.text}` });
      }
    }
  }
  all.push(...trickleOf(from, now, state));
  all.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
  const groups = correlate(all, state);
  const groupOf = new Map();
  for (const g of groups) for (const id of g.alarmIds) groupOf.set(id, g.id);
  const bySource = Object.fromEntries(Object.keys(ALARM_SOURCES).map((k) => [k, all.filter((a) => a.source === k).length]));
  const bySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, all.filter((a) => a.severity === s).length]));
  const incidents = groups.filter((g) => g.incident);
  return {
    at: new Date(now).toISOString(),
    minutes: span,
    raw: all.slice(0, 300).map(({ topo, evidence, ...a }) => ({ ...a, group: groupOf.get(a.id) ?? null })),
    groups: groups.map(({ alarmIds, ...g }) => g),
    stats: {
      raw: all.length,
      groups: groups.length,
      incidents: incidents.length,
      activeIncidents: incidents.filter((g) => g.status === "active").length,
      noiseRemovedPct: all.length ? round(((all.length - groups.length) / all.length) * 100, 1) : 0,
      active: all.filter((a) => a.state === "active").length,
      bySource,
      bySeverity,
      sources: ALARM_SOURCES,
    },
  };
}

// ---------- the service: tells the consoles when the stream moves ----------
// The root cause's context in the AI workforce's view (server/noc/noc-playbooks.js noc.triage): its incident (the same
// context as its war room), else its place in the topology (a cable, a closure, a site, a 5G site).
export const groupContext = (g) => {
  const label = `Triage: ${String(g.title ?? "").slice(0, 110)}`;
  return g.incident?.id ? { kind: "incident", id: g.incident.id, label } : { kind: "alarm-group", id: g.key, label };
};

/**
 * The console's view with, on each root cause, its context and the AI workforce's missions on it (newest first): the
 * triage the duty manager handed over and the incident's runbook, so the console shows them beside the root cause.
 * `state` is the twin's view (tests); the live twin's otherwise.
 */
export async function alarmConsole({ minutes = 60, now = Date.now(), state = null } = {}) {
  const v = alarmView(state ? { minutes, now, state } : { minutes, now });
  let list = [];
  try {
    list = (await import("../workflows.js")).workflows.list();
  } catch {
    list = [];
  }
  const byContext = new Map();
  for (const w of list) {
    const c = w.data?.context;
    if (!c?.kind || !c?.id) continue;
    const key = `${c.kind}|${c.id}`;
    (byContext.get(key) ?? byContext.set(key, []).get(key)).push({ id: w.id, status: w.status, statusText: w.statusText ?? null, playbook: c.playbook ?? null });
  }
  return {
    ...v,
    groups: v.groups.map((g) => {
      const context = groupContext(g);
      const missions = (byContext.get(`${context.kind}|${context.id}`) ?? []).slice(0, 3);
      return { ...g, context, missions, triage: missions.find((m) => m.playbook === "noc.triage") ?? null };
    }),
  };
}

const alarmEvents = new EventEmitter();
let started = false;
let pending = null;
const changed = () => {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    alarmEvents.emit("change");
  }, 300);
  pending.unref?.();
};
/** Nothing kept on disk: the stream is built from the twin's incidents and the clock. */
export async function load() {}
/** Follows the twin's incidents (and the storm arriving over the first minutes) and the trickle, once a minute. */
export function start() {
  if (started) return;
  started = true;
  networkTwin.on("incident", (e) => {
    changed();
    if (e?.type !== "opened") return;
    for (const s of [5, 15, 30, 60, 120, 240, 420]) setTimeout(changed, s * 1000).unref?.();
  });
  setInterval(changed, 60_000).unref?.();
}
export async function reset() {
  changed();
}
export const alarmService = { name: "alarms", load, start, reset, events: alarmEvents };
