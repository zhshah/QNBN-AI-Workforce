// QNBN's spare parts and where they are: warehouses (the central store, field stores, central office spares cages,
// engineers' van stock, a contractor's consignment), the parts catalogue with each minimum stock, on-hand and reserved
// quantities by bin, serial numbers, reservations against trouble tickets and work orders, issues to engineers,
// transfers between stores and purchase orders. Dynamics 365 holds the same stock live (the QNBN Network Operations
// app's Spare Parts, Parts Stores, Stock Levels and Stock Movements, written by server/qnbn-dynamics.js). Agents read it
// live (query_network view inventory) and act on it inside a process or a confirmed plan (record steps part.reserve,
// part.issue, part.transfer, part.reorder); people do the same from the CRM page's Inventory tab. Parts, quantities,
// bins and prices are demonstration data; the state is kept in data/qnbn-inventory.json once anything changes.
import { EventEmitter } from "node:events";
import path from "node:path";
import { createHash } from "node:crypto";
import { readJson, writeQueue } from "./store.js";

// QNBN_INVENTORY_FILE: a different file for the stock (the tests use a temporary one).
const FILE = process.env.QNBN_INVENTORY_FILE || path.join(import.meta.dirname, "..", "data", "qnbn-inventory.json");
const MAX_TRANSACTIONS = 300;

export const WAREHOUSES = [
  { id: "WH-RY", name: "Al Rayyan Central Store", kind: "Central store", site: "CO-RY", d365: "QNBN-CS-RY", hours: "24/7, duty storekeeper" },
  { id: "WH-LS", name: "Lusail Field Store", kind: "Field store", site: "CO-LS", d365: "QNBN-FS-LS", hours: "24/7, key with the duty engineer" },
  { id: "WH-WK", name: "Al Wakra Field Store", kind: "Field store", site: "CO-WK", d365: "QNBN-FS-WK", hours: "07:00-19:00, on call at night" },
  { id: "WH-WB", name: "West Bay CO spares cage", kind: "Site store", site: "CO-WB", d365: "QNBN-SC-WB", hours: "24/7, inside the central office" },
  { id: "WH-KH", name: "Al Khor CO spares cage", kind: "Site store", site: "CO-KH", d365: "QNBN-SC-KH", hours: "24/7, inside the central office" },
  { id: "VAN-KM", name: "Van stock · Khalid Al-Marri", kind: "Van stock", site: null, d365: "QNBN-VAN-07", hours: "with the duty field engineer" },
  { id: "CN-GFW", name: "Gulf FiberWorks consignment", kind: "Consignment", site: null, d365: "QNBN-CN-GFW", hours: "contractor's yard, Salwa Road" },
];
const WAREHOUSE = Object.fromEntries(WAREHOUSES.map((w) => [w.id, w]));
// Minutes by road from each store to each central office (a van at night), for "the nearest store that has it".
const DRIVE = {
  "WH-RY": { "CO-RY": 5, "CO-WB": 22, "CO-MS": 18, "CO-LS": 28, "CO-WK": 30, "CO-KH": 50 },
  "WH-LS": { "CO-LS": 4, "CO-WB": 16, "CO-MS": 20, "CO-RY": 28, "CO-WK": 38, "CO-KH": 30 },
  "WH-WK": { "CO-WK": 6, "CO-MS": 22, "CO-WB": 26, "CO-RY": 30, "CO-LS": 38, "CO-KH": 62 },
  "WH-WB": { "CO-WB": 0, "CO-MS": 9, "CO-LS": 16, "CO-RY": 22, "CO-WK": 26, "CO-KH": 44 },
  "WH-KH": { "CO-KH": 0, "CO-LS": 30, "CO-WB": 44, "CO-MS": 46, "CO-RY": 50, "CO-WK": 62 },
  "VAN-KM": { "CO-LS": 12, "CO-WB": 20, "CO-MS": 22, "CO-RY": 30, "CO-WK": 36, "CO-KH": 34 },
  "CN-GFW": { "CO-RY": 18, "CO-MS": 15, "CO-WB": 20, "CO-LS": 30, "CO-WK": 25, "CO-KH": 55 },
};

// The parts catalogue (Dynamics 365 Spare Parts): unit cost in QAR, minimum stock across the stores, lead time from the vendor.
export const PARTS = [
  { sku: "OLT-GPON-16", name: "GPON OLT line card, 16 ports (C+)", category: "Active equipment", unit: "card", unitCost: 38500, minimum: 5, criticality: "critical", vendor: "Nordline Access Systems", leadTimeDays: 35, serialised: true, fits: "OLT shelves at every central office" },
  { sku: "SFP-GPON-CP", name: "GPON C+ SFP optic", category: "Optics", unit: "optic", unitCost: 610, minimum: 60, criticality: "high", vendor: "Nordline Access Systems", leadTimeDays: 21, serialised: false, fits: "OLT line cards" },
  { sku: "SFP-10G-LR", name: "10G LR SFP+ optic", category: "Optics", unit: "optic", unitCost: 940, minimum: 40, criticality: "high", vendor: "Photon Gulf Trading", leadTimeDays: 18, serialised: false, fits: "Aggregation switches, client handoffs" },
  { sku: "RECT-48V-3K", name: "-48 V rectifier module, 3 kW", category: "Power", unit: "module", unitCost: 7200, minimum: 6, criticality: "critical", vendor: "Voltara Power", leadTimeDays: 28, serialised: true, fits: "CO DC power plants" },
  { sku: "BAT-VRLA-2V", name: "VRLA battery cell, 2 V 1,000 Ah", category: "Power", unit: "cell", unitCost: 2350, minimum: 48, criticality: "high", vendor: "Voltara Power", leadTimeDays: 30, serialised: false, fits: "CO battery strings (24 cells each)" },
  { sku: "GEN-AVR-500", name: "Generator AVR board, 500 kVA set", category: "Power", unit: "board", unitCost: 11800, minimum: 2, criticality: "critical", vendor: "Desert Power Services", leadTimeDays: 42, serialised: true, fits: "CO standby generators" },
  { sku: "CRAC-COMP-25", name: "CRAC scroll compressor, 25 kW", category: "Cooling", unit: "compressor", unitCost: 16400, minimum: 2, criticality: "high", vendor: "Coolgulf HVAC", leadTimeDays: 30, serialised: true, fits: "CO equipment hall cooling units" },
  { sku: "FC-288-SM", name: "Fibre cable, 288F single-mode (2 km drum)", category: "Cable", unit: "drum", unitCost: 52000, minimum: 4, criticality: "critical", vendor: "Gulf Cable Industries", leadTimeDays: 45, serialised: false, fits: "Trunk and ring routes" },
  { sku: "FC-144-SM", name: "Fibre cable, 144F single-mode (2 km drum)", category: "Cable", unit: "drum", unitCost: 31000, minimum: 6, criticality: "high", vendor: "Gulf Cable Industries", leadTimeDays: 40, serialised: false, fits: "Distribution routes" },
  { sku: "SC-288-IL", name: "Inline splice closure, 288F", category: "Passive", unit: "closure", unitCost: 3900, minimum: 12, criticality: "critical", vendor: "Gulf FiberWorks", leadTimeDays: 14, serialised: false, fits: "Trunk joints in manholes" },
  { sku: "SC-48-DOME", name: "Dome splice closure, 48F", category: "Passive", unit: "closure", unitCost: 1150, minimum: 30, criticality: "standard", vendor: "Gulf FiberWorks", leadTimeDays: 10, serialised: false, fits: "Access and drop joints" },
  { sku: "ODF-24-LC", name: "ODF patch panel, 24 LC", category: "Passive", unit: "panel", unitCost: 1450, minimum: 10, criticality: "standard", vendor: "Photon Gulf Trading", leadTimeDays: 14, serialised: false, fits: "Central office ODF racks" },
  { sku: "SPL-SLEEVE", name: "Splice protection sleeves (box of 100)", category: "Consumables", unit: "box", unitCost: 180, minimum: 40, criticality: "standard", vendor: "Gulf FiberWorks", leadTimeDays: 7, serialised: false, fits: "Every fusion splice" },
  { sku: "RFTS-OTDR-4", name: "RFTS OTDR probe module, 4 ports", category: "Monitoring", unit: "module", unitCost: 24800, minimum: 2, criticality: "high", vendor: "Lumen Test Systems", leadTimeDays: 50, serialised: true, fits: "Remote fibre test system racks" },
];
const PART = Object.fromEntries(PARTS.map((p) => [p.sku, p]));

// Opening stock: [warehouse, on hand, bin] per part (reserved starts at nothing but the open jobs below).
const OPENING = {
  "OLT-GPON-16": [["WH-RY", 3, "RY-A-03-02"], ["WH-LS", 1, "LS-B-01-04"], ["WH-WB", 1, "WB-C-02-01"]],
  "SFP-GPON-CP": [["WH-RY", 44, "RY-A-05-01"], ["WH-LS", 16, "LS-B-02-03"], ["WH-WB", 12, "WB-C-01-02"], ["VAN-KM", 4, "VAN-07-TRAY-2"]],
  "SFP-10G-LR": [["WH-RY", 36, "RY-A-05-02"], ["WH-WB", 10, "WB-C-01-03"], ["WH-LS", 6, "LS-B-02-04"]],
  "RECT-48V-3K": [["WH-RY", 4, "RY-D-01-01"], ["WH-WB", 1, "WB-D-01-01"], ["WH-KH", 1, "KH-D-01-01"]],
  "BAT-VRLA-2V": [["WH-RY", 36, "RY-D-03-00"], ["WH-WK", 12, "WK-D-01-00"]],
  "GEN-AVR-500": [["WH-RY", 1, "RY-D-02-04"], ["CN-GFW", 0, "GFW-YARD-AVR"]],
  "CRAC-COMP-25": [["WH-RY", 2, "RY-E-01-01"]],
  "FC-288-SM": [["WH-RY", 3, "RY-YARD-04"], ["CN-GFW", 2, "GFW-YARD-D1"]],
  "FC-144-SM": [["WH-RY", 5, "RY-YARD-05"], ["CN-GFW", 3, "GFW-YARD-D2"]],
  "SC-288-IL": [["WH-RY", 9, "RY-B-02-01"], ["WH-LS", 3, "LS-A-01-02"], ["CN-GFW", 6, "GFW-SH-12"], ["VAN-KM", 1, "VAN-07-TRAY-1"]],
  "SC-48-DOME": [["WH-RY", 26, "RY-B-03-02"], ["WH-LS", 8, "LS-A-01-03"], ["WH-WK", 6, "WK-A-01-01"]],
  "ODF-24-LC": [["WH-RY", 14, "RY-C-01-01"], ["WH-WB", 3, "WB-C-03-01"]],
  "SPL-SLEEVE": [["WH-RY", 48, "RY-B-04-01"], ["WH-LS", 9, "LS-A-02-01"], ["VAN-KM", 3, "VAN-07-TRAY-1"]],
  "RFTS-OTDR-4": [["WH-RY", 1, "RY-C-04-02"]],
};
// Jobs already holding stock when the demo starts (so the reserved column tells a story).
const OPEN_RESERVATIONS = [
  { sku: "RECT-48V-3K", qty: 2, warehouse: "WH-RY", for: "Preventive: CO-MS rectifier refresh (PW-26-0412)" },
  { sku: "SFP-GPON-CP", qty: 8, warehouse: "WH-RY", for: "SO-26-1187 · Lusail Marina GPON extension" },
  { sku: "SC-288-IL", qty: 2, warehouse: "WH-RY", for: "Planned re-splice SC-WBMS-03 (PW-26-0417)" },
  { sku: "BAT-VRLA-2V", qty: 24, warehouse: "WH-RY", for: "UPS-B string replacement, West Bay CO" },
];

const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const nowIso = () => new Date().toISOString();
// The date in Doha: the stock starts afresh each day (a demo runs the line card runbook many times a day).
const dohaDay = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const serial = (sku, i) => `${sku.split("-")[0]}${createHash("sha256").update(`${sku}:${i}`).digest("hex").slice(0, 7).toUpperCase()}`;

function opening() {
  const stock = {};
  for (const p of PARTS) {
    stock[p.sku] = {};
    let n = 0;
    for (const [wh, onHand, bin] of OPENING[p.sku] ?? []) {
      stock[p.sku][wh] = { onHand, reserved: 0, bin, ...(p.serialised ? { serials: Array.from({ length: onHand }, () => serial(p.sku, n++)) } : {}) };
    }
  }
  const reservations = [];
  let i = 0;
  for (const r of OPEN_RESERVATIONS) {
    stock[r.sku][r.warehouse].reserved += r.qty;
    reservations.push({ id: `RSV-26-${String(7400 + i++).padStart(4, "0")}`, sku: r.sku, qty: r.qty, warehouse: r.warehouse, bin: stock[r.sku][r.warehouse].bin, for: r.for, by: "Supply chain (planned work)", at: new Date(Date.now() - (i + 2) * 86_400_000).toISOString(), status: "Reserved" });
  }
  return { version: 1, day: dohaDay(), stock, reservations, transactions: [], orders: [], seq: { rsv: 7500, iss: 3100, trf: 1200, po: 8800 } };
}

class QnbnInventory extends EventEmitter {
  #state = opening();
  #write = writeQueue(FILE, "qnbn-inventory");

  async load() {
    const data = await readJson(FILE);
    // Yesterday's stock is not carried over: the day starts from the opening stock.
    if (!(data?.version === 1 && data.stock && data.day === dohaDay())) {
      this.#state = opening();
      return;
    }
    this.#state = { ...opening(), ...data };
    // A part added to the catalogue since the file was written starts with its opening stock.
    const fresh = opening();
    for (const p of PARTS) this.#state.stock[p.sku] ??= fresh.stock[p.sku];
  }

  /** A new day in Doha: back to the opening stock (saved in the background). */
  #today() {
    if (this.#state.day === dohaDay()) return;
    this.#state = opening();
    this.#save();
  }

  #save() {
    this.#state.transactions = this.#state.transactions.slice(0, MAX_TRANSACTIONS);
    this.emit("change");
    return this.#write(JSON.stringify(this.#state, null, 1));
  }

  /** Back to the opening stock (a demo reset). */
  async reset() {
    this.#state = opening();
    await this.#save();
  }

  #next(kind, prefix) {
    this.#state.seq[kind] = (this.#state.seq[kind] ?? 1000) + 1;
    return `${prefix}-26-${String(this.#state.seq[kind]).padStart(4, "0")}`;
  }

  #log(entry) {
    this.#state.transactions.unshift({ at: nowIso(), ...entry });
  }

  /** One part with its stock in every store (available = on hand - reserved). */
  #itemOf(p) {
    const rows = Object.entries(this.#state.stock[p.sku] ?? {}).map(([wh, s]) => ({ warehouse: wh, warehouseName: WAREHOUSE[wh]?.name ?? wh, kind: WAREHOUSE[wh]?.kind ?? "Store", bin: s.bin, onHand: s.onHand, reserved: s.reserved, available: Math.max(0, s.onHand - s.reserved), serials: s.serials ? [...s.serials] : null }));
    const onHand = rows.reduce((s, r) => s + r.onHand, 0);
    const reserved = rows.reduce((s, r) => s + r.reserved, 0);
    const available = rows.reduce((s, r) => s + r.available, 0);
    const ordered = this.#state.orders.filter((o) => o.sku === p.sku && o.status !== "Received").reduce((s, o) => s + o.qty, 0);
    const status = available === 0 ? "Out of stock" : available < p.minimum ? "Below minimum" : available === p.minimum ? "At minimum" : "In stock";
    return { ...p, onHand, reserved, available, ordered, valueQar: onHand * p.unitCost, status, stores: rows.sort((a, b) => b.available - a.available) };
  }

  /** The Inventory tab and the agents' view: every part (filtered), the stores, open reservations, orders and the latest moves. */
  view({ q = "", warehouse = "", status = "" } = {}) {
    this.#today();
    const words = clip(q, 60).toLowerCase().split(/\s+/).filter(Boolean);
    let items = PARTS.map((p) => this.#itemOf(p));
    if (warehouse && WAREHOUSE[warehouse]) items = items.filter((x) => x.stores.some((s) => s.warehouse === warehouse && s.onHand > 0));
    if (status === "low") items = items.filter((x) => x.available < x.minimum);
    if (words.length) items = items.filter((x) => words.every((w) => `${x.sku} ${x.name} ${x.category} ${x.vendor} ${x.fits} ${x.stores.map((s) => `${s.warehouseName} ${s.bin}`).join(" ")}`.toLowerCase().includes(w)));
    const all = PARTS.map((p) => this.#itemOf(p));
    return {
      d365: { app: "Dynamics 365 · QNBN Network Operations", tables: ["Spare Parts", "Stock Levels", "Stock Movements", "Parts Stores"] },
      summary: { parts: all.length, units: all.reduce((s, x) => s + x.onHand, 0), valueQar: all.reduce((s, x) => s + x.valueQar, 0), belowMinimum: all.filter((x) => x.available < x.minimum).length, openReservations: this.#state.reservations.filter((r) => r.status === "Reserved").length, openOrders: this.#state.orders.filter((o) => o.status !== "Received").length },
      warehouses: WAREHOUSES.map((w) => ({ ...w, parts: all.filter((x) => x.stores.some((s) => s.warehouse === w.id && s.onHand > 0)).length, valueQar: all.reduce((s, x) => s + (x.stores.find((r) => r.warehouse === w.id)?.onHand ?? 0) * x.unitCost, 0) })),
      items,
      reservations: this.#state.reservations.filter((r) => r.status === "Reserved").slice(0, 30).map((r) => ({ ...r, name: PART[r.sku]?.name ?? r.sku, warehouseName: WAREHOUSE[r.warehouse]?.name ?? r.warehouse })),
      orders: this.#state.orders.slice(0, 20),
      transactions: this.#state.transactions.slice(0, 25),
    };
  }

  item(sku) {
    this.#today();
    const p = PART[String(sku ?? "").toUpperCase()];
    if (!p) return null;
    return { ...this.#itemOf(p), reservations: this.#state.reservations.filter((r) => r.sku === p.sku).slice(0, 20), transactions: this.#state.transactions.filter((t) => t.sku === p.sku).slice(0, 20), orders: this.#state.orders.filter((o) => o.sku === p.sku) };
  }

  /** Everything as it stands, unfiltered, for Dynamics 365 (server/qnbn-d365-inventory.js inventoryRows): newest moves first. */
  snapshot() {
    this.#today();
    const items = PARTS.map((p) => this.#itemOf(p));
    return {
      day: this.#state.day,
      items,
      warehouses: WAREHOUSES.map((w) => ({ ...w, parts: items.filter((x) => x.stores.some((s) => s.warehouse === w.id && s.onHand > 0)).length, valueQar: items.reduce((s, x) => s + (x.stores.find((r) => r.warehouse === w.id)?.onHand ?? 0) * x.unitCost, 0) })),
      transactions: this.#state.transactions.map((t) => ({ ...t })),
      orders: this.#state.orders.map((o) => ({ ...o })),
    };
  }

  /** A part by its SKU, or by words in its name ("OLT line card", "rectifier"). */
  find(text) {
    const t = clip(text, 80).toUpperCase();
    if (PART[t]) return PART[t];
    const words = t.toLowerCase().split(/[^a-z0-9+]+/).filter((w) => w.length > 1);
    let best = null;
    for (const p of PARTS) {
      const hay = `${p.sku} ${p.name} ${p.category}`.toLowerCase();
      const score = words.filter((w) => hay.includes(w)).length;
      if (score && (!best || score > best.score)) best = { p, score };
    }
    return best?.p ?? null;
  }

  /** The store that should give the part: the one asked for, else the nearest to `near` (a central office) with enough available. */
  #source(p, qty, warehouse, near) {
    const stock = this.#state.stock[p.sku] ?? {};
    const free = (wh) => Math.max(0, (stock[wh]?.onHand ?? 0) - (stock[wh]?.reserved ?? 0));
    if (warehouse) {
      if (!WAREHOUSE[warehouse]) throw fail(`${warehouse} is not one of QNBN's stores (${WAREHOUSES.map((w) => w.id).join(", ")})`);
      if (free(warehouse) >= qty) return warehouse;
    }
    const candidates = Object.keys(stock).filter((wh) => free(wh) >= qty);
    if (!candidates.length) {
      const total = Object.keys(stock).reduce((s, wh) => s + free(wh), 0);
      throw fail(`Not enough ${p.name} available: ${total} free across the stores, ${qty} needed. Reorder it (${p.vendor}, ${p.leadTimeDays} days) or take it from the consignment.`, 409, { available: total });
    }
    const site = /^CO-[A-Z]{2}$/.test(near ?? "") ? near : "CO-WB";
    return candidates.sort((a, b) => (DRIVE[a]?.[site] ?? 99) - (DRIVE[b]?.[site] ?? 99))[0];
  }

  /** Reserves a part against a ticket or work order: from the store asked for, else the nearest one to `near` that has it. */
  async reserve({ sku, qty = 1, warehouse = null, near = null, for: purpose = null, by = null }) {
    this.#today();
    const p = PART[String(sku ?? "").toUpperCase()] ?? this.find(sku);
    if (!p) throw fail(`No part matches “${clip(sku, 40)}” in QNBN's catalogue`, 404);
    const n = Math.max(1, Math.min(500, Math.round(Number(qty) || 1)));
    const wh = this.#source(p, n, warehouse, near);
    const s = this.#state.stock[p.sku][wh];
    s.reserved += n;
    const r = { id: this.#next("rsv", "RSV"), sku: p.sku, qty: n, warehouse: wh, bin: s.bin, for: clip(purpose, 120) || "Ad hoc", by: clip(by, 80) || null, at: nowIso(), status: "Reserved", driveMinutes: near ? (DRIVE[wh]?.[near] ?? null) : null };
    this.#state.reservations.unshift(r);
    this.#log({ type: "Reserved", sku: p.sku, qty: n, warehouse: wh, ref: r.id, for: r.for, by: r.by });
    await this.#save();
    return { ...r, name: p.name, warehouseName: WAREHOUSE[wh].name, availableAfter: Math.max(0, s.onHand - s.reserved), summary: `${r.id}: ${n} × ${p.name} reserved at ${WAREHOUSE[wh].name}, bin ${s.bin}${r.driveMinutes != null ? ` (${r.driveMinutes} min from ${near})` : ""}, for ${r.for}` };
  }

  /** Issues a reservation (or a part straight from a store) to an engineer: it leaves the stock. `id` may be a captured
   * reservation ("RSV-26-7501 · Lusail Field Store, bin …"): its number is read from it. */
  async issue({ id = null, sku = null, warehouse = null, qty = 1, engineer = null, by = null }) {
    this.#today();
    const number = id ? (String(id).toUpperCase().match(/RSV-\d{2}-\d{4}/)?.[0] ?? String(id).trim().toUpperCase()) : null;
    let r = number ? this.#state.reservations.find((x) => x.id === number) : null;
    if (number && !r) throw fail(`No reservation ${clip(id, 40)}`, 404);
    if (r && r.status !== "Reserved") throw fail(`${r.id} is already ${r.status.toLowerCase()}`, 409);
    // Straight from a store: reserved first, then issued (the stored reservation, not reserve()'s copy of it).
    if (!r) {
      const made = await this.reserve({ sku, qty, warehouse, for: "Issued at the counter", by });
      r = this.#state.reservations.find((x) => x.id === made.id);
    }
    const p = PART[r.sku];
    const s = this.#state.stock[r.sku][r.warehouse];
    s.onHand = Math.max(0, s.onHand - r.qty);
    s.reserved = Math.max(0, s.reserved - r.qty);
    const handed = s.serials ? s.serials.splice(0, r.qty) : null;
    const issueId = this.#next("iss", "ISS");
    Object.assign(r, { status: "Issued", issuedAt: nowIso(), issueId, engineer: clip(engineer, 80) || null, serials: handed });
    this.#log({ type: "Issued", sku: r.sku, qty: r.qty, warehouse: r.warehouse, ref: issueId, for: r.for, to: r.engineer, serials: handed, by: clip(by, 80) || null });
    await this.#save();
    const after = this.#itemOf(p);
    return { id: issueId, reservation: r.id, sku: r.sku, name: p.name, qty: r.qty, warehouse: r.warehouse, warehouseName: WAREHOUSE[r.warehouse].name, engineer: r.engineer, serials: handed, availableAfter: after.available, belowMinimum: after.available < p.minimum, summary: `${issueId}: ${r.qty} × ${p.name} issued from ${WAREHOUSE[r.warehouse].name}${r.engineer ? ` to ${r.engineer}` : ""}${handed?.length ? ` (serial ${handed.join(", ")})` : ""}; ${after.available} left across the stores${after.available < p.minimum ? `, below the minimum of ${p.minimum}` : ""}` };
  }

  /** Moves stock between two stores (a van topped up, a field store refilled). */
  async transfer({ sku, from, to, qty = 1, by = null }) {
    this.#today();
    const p = PART[String(sku ?? "").toUpperCase()] ?? this.find(sku);
    if (!p) throw fail(`No part matches “${clip(sku, 40)}”`, 404);
    if (!WAREHOUSE[from] || !WAREHOUSE[to] || from === to) throw fail("Choose two different stores");
    const n = Math.max(1, Math.min(500, Math.round(Number(qty) || 1)));
    const src = this.#state.stock[p.sku][from];
    if (!src || src.onHand - src.reserved < n) throw fail(`${WAREHOUSE[from].name} has ${src ? src.onHand - src.reserved : 0} ${p.name} free`, 409);
    const dst = (this.#state.stock[p.sku][to] ??= { onHand: 0, reserved: 0, bin: `${to}-IN`, ...(p.serialised ? { serials: [] } : {}) });
    src.onHand -= n;
    dst.onHand += n;
    if (src.serials) dst.serials = [...(dst.serials ?? []), ...src.serials.splice(0, n)];
    const id = this.#next("trf", "TRF");
    this.#log({ type: "Transferred", sku: p.sku, qty: n, warehouse: from, to, ref: id, by: clip(by, 80) || null });
    await this.#save();
    return { id, summary: `${id}: ${n} × ${p.name} from ${WAREHOUSE[from].name} to ${WAREHOUSE[to].name}` };
  }

  /** Raises a purchase order with the part's vendor (the delivery date from its lead time). */
  async reorder({ sku, qty = null, by = null }) {
    this.#today();
    const p = PART[String(sku ?? "").toUpperCase()] ?? this.find(sku);
    if (!p) throw fail(`No part matches “${clip(sku, 40)}”`, 404);
    const item = this.#itemOf(p);
    const n = Math.max(1, Math.min(500, Math.round(Number(qty) || Math.max(p.minimum * 2 - item.available, p.minimum))));
    const id = this.#next("po", "PO");
    const order = { id, sku: p.sku, name: p.name, qty: n, vendor: p.vendor, valueQar: n * p.unitCost, at: nowIso(), dueAt: new Date(Date.now() + p.leadTimeDays * 86_400_000).toISOString(), status: "Ordered", by: clip(by, 80) || null };
    this.#state.orders.unshift(order);
    this.#log({ type: "Ordered", sku: p.sku, qty: n, ref: id, to: p.vendor, by: order.by });
    await this.#save();
    return { ...order, summary: `${id}: ${n} × ${p.name} ordered from ${p.vendor} (${qar(order.valueQar)}), due ${order.dueAt.slice(0, 10)}` };
  }
}

export const qnbnInventory = new QnbnInventory();
