// QNBN's spare parts in Dynamics 365 (Customer Service, the QNBN Network Operations solution and app): the parts stores
// (central store, field stores, central office spares cages, an engineer's van, a contractor's consignment), the spare
// parts catalogue with each part's stock across the stores, the stock of each part in each store (bin, on hand,
// reserved, available, serial numbers) and every stock movement (a reservation against a ticket or work order, an issue
// to an engineer, a transfer between stores, a purchase order). server/qnbn-inventory.js keeps the stock;
// server/qnbn-dynamics.js writes it here as it changes (inventoryRows); scripts/qnbn-d365.js creates the tables, views and
// forms (--setup) and loads today's stock (--seed --only inventory).
import { odataString } from "./dataverse.js";
import { col } from "./qnbn-d365-schema.js";

const V = (i) => 736400000 + i;
const options = (list) => Object.fromEntries(list.map((item, i) => [item, { value: V(i), label: item }]));
export const INVENTORY_CHOICES = {
  storeKind: options(["Central store", "Field store", "Site store", "Van stock", "Consignment"]),
  criticality: options(["Critical", "High", "Standard"]),
  stockStatus: options(["In stock", "At minimum", "Below minimum", "Out of stock"]),
  movement: options(["Reserved", "Issued", "Transferred", "Ordered"]),
};
const CRITICALITY = { critical: "Critical", high: "High", standard: "Standard" };

const table = (schema, display, plural, description, primaryLabel, columns) => ({ schema, logical: schema.toLowerCase(), set: `${schema.toLowerCase()}s`, display, plural, description, primary: col("qnbn_Name", "String", primaryLabel, { maxLength: 40 }), columns: [col("qnbn_Title", "String", display, { maxLength: 200 }), ...columns] });
export const STORE = table("qnbn_PartsStore", "Parts Store", "Parts Stores", "A place QNBN keeps spare parts: the central store, a field store, a central office spares cage, an engineer's van or a contractor's consignment", "Store ID", [
  col("qnbn_StoreKind", "Picklist", "Kind of store", { options: INVENTORY_CHOICES.storeKind }),
  col("qnbn_StoreCode", "String", "Inventory site code", { maxLength: 20 }),
  col("qnbn_Site", "String", "Central office", { maxLength: 20 }),
  col("qnbn_Hours", "String", "Hours", { maxLength: 100 }),
  col("qnbn_PartsHeld", "Integer", "Parts held"),
  col("qnbn_UnitsOnHand", "Integer", "Units on hand"),
  col("qnbn_StockValue", "Money", "Stock value"),
  col("qnbn_StockUpdatedOn", "DateTime", "Stock updated on"),
]);
export const PART = table("qnbn_SparePart", "Spare Part", "Spare Parts", "A part in QNBN's spares catalogue (line cards, optics, rectifiers, batteries, cable, splice closures) with its minimum stock, vendor and lead time, and its stock across the stores", "Part number", [
  col("qnbn_Category", "String", "Category", { maxLength: 60 }),
  col("qnbn_Unit", "String", "Unit", { maxLength: 30 }),
  col("qnbn_UnitCost", "Money", "Unit cost"),
  col("qnbn_MinimumStock", "Integer", "Minimum stock"),
  col("qnbn_Criticality", "Picklist", "Criticality", { options: INVENTORY_CHOICES.criticality }),
  col("qnbn_Vendor", "String", "Vendor", { maxLength: 100 }),
  col("qnbn_LeadTimeDays", "Integer", "Lead time (days)"),
  col("qnbn_Serialised", "Boolean", "Serialised"),
  col("qnbn_Fits", "String", "Fits", { maxLength: 200 }),
  col("qnbn_OnHand", "Integer", "On hand"),
  col("qnbn_Reserved", "Integer", "Reserved"),
  col("qnbn_Available", "Integer", "Available"),
  col("qnbn_OnOrder", "Integer", "On order"),
  col("qnbn_StockValue", "Money", "Stock value"),
  col("qnbn_StockStatus", "Picklist", "Stock status", { options: INVENTORY_CHOICES.stockStatus }),
  col("qnbn_StockUpdatedOn", "DateTime", "Stock updated on"),
]);
export const STOCK = table("qnbn_StockLevel", "Stock Level", "Stock Levels", "One spare part in one store: its bin, on hand, reserved for open work, available, and the serial numbers of a serialised part", "Part @ store", [
  col("qnbn_Bin", "String", "Bin", { maxLength: 40 }),
  col("qnbn_OnHand", "Integer", "On hand"),
  col("qnbn_Reserved", "Integer", "Reserved"),
  col("qnbn_Available", "Integer", "Available"),
  col("qnbn_StockValue", "Money", "Stock value"),
  col("qnbn_Serials", "Memo", "Serial numbers", { maxLength: 2000 }),
  col("qnbn_StockUpdatedOn", "DateTime", "Stock updated on"),
]);
export const MOVE = table("qnbn_StockMovement", "Stock Movement", "Stock Movements", "A spare part reserved against a trouble ticket or work order, issued to an engineer, moved between stores or ordered from its vendor: who, what, how many and why", "Movement", [
  col("qnbn_MovementType", "Picklist", "Movement", { options: INVENTORY_CHOICES.movement }),
  col("qnbn_Reference", "String", "Reference", { maxLength: 20 }),
  col("qnbn_Quantity", "Integer", "Quantity"),
  col("qnbn_Value", "Money", "Value"),
  col("qnbn_Purpose", "String", "For", { maxLength: 200 }),
  col("qnbn_TicketNumber", "String", "Trouble ticket", { maxLength: 30 }),
  col("qnbn_IssuedTo", "String", "Issued to", { maxLength: 100 }),
  col("qnbn_Vendor", "String", "Vendor", { maxLength: 100 }),
  col("qnbn_Serials", "String", "Serial numbers", { maxLength: 400 }),
  col("qnbn_By", "String", "By", { maxLength: 100 }),
  col("qnbn_MovedOn", "DateTime", "When"),
  col("qnbn_DueOn", "Date", "Due on"),
]);
export const INVENTORY_TABLES = [STORE, PART, STOCK, MOVE];
// Lookups: [schema, referenced, referencing, label] (stores and parts before the rows that name them).
export const INVENTORY_LOOKUPS = [
  ["qnbn_SparePart", PART.logical, STOCK.logical, "Spare part"],
  ["qnbn_PartsStore", STORE.logical, STOCK.logical, "Store"],
  ["qnbn_SparePart", PART.logical, MOVE.logical, "Spare part"],
  ["qnbn_FromStore", STORE.logical, MOVE.logical, "From store"],
  ["qnbn_ToStore", STORE.logical, MOVE.logical, "To store"],
];
export const INVENTORY_KEYS = [
  [STORE.logical, "qnbn_name", "qnbn_StoreIdKey", "Store ID"],
  [PART.logical, "qnbn_name", "qnbn_PartNumberKey", "Part number"],
  [STOCK.logical, "qnbn_name", "qnbn_StockLevelKey", "Part @ store"],
  [MOVE.logical, "qnbn_name", "qnbn_MovementKey", "Movement"],
];
// The relationships the forms' grids follow (scripts/qnbn-d365.js names a lookup's relationship this way).
export const relationshipOf = ([schema, referenced, referencing]) => `qnbn_${referenced}_${referencing}_${schema.toLowerCase().replace("qnbn_", "")}`;

const clip = (text, max) => (text == null || text === "" ? null : String(text).replace(/\s+/g, " ").trim().slice(0, max));
const iso = (v) => (v == null ? null : new Date(v).toISOString());
// Movement numbers start again with each Doha day's opening stock: the day keeps each one's row its own.
const dohaDayOf = (when) => new Date(Date.parse(when) + 3 * 3_600_000).toISOString().slice(0, 10);
export const storeRef = (id) => `/${STORE.set}(qnbn_name=${odataString(id)})`;
export const partRef = (sku) => `/${PART.set}(qnbn_name=${odataString(sku)})`;
export const stockName = (sku, store) => `${sku} @ ${store}`;
export const movementName = (m) => `${m.ref} · ${dohaDayOf(m.at)}`;

export function storeBody(w, { units = 0, now = Date.now(), currency = {} } = {}) {
  return { qnbn_title: clip(w.name, 200), qnbn_storekind: INVENTORY_CHOICES.storeKind[w.kind]?.value ?? null, qnbn_storecode: clip(w.d365, 20), qnbn_site: clip(w.site, 20), qnbn_hours: clip(w.hours, 100), qnbn_partsheld: w.parts ?? 0, qnbn_unitsonhand: units, qnbn_stockvalue: w.valueQar ?? 0, qnbn_stockupdatedon: iso(now), ...currency };
}

export function partBody(p, { now = Date.now(), currency = {} } = {}) {
  return { qnbn_title: clip(p.name, 200), qnbn_category: clip(p.category, 60), qnbn_unit: clip(p.unit, 30), qnbn_unitcost: p.unitCost ?? 0, qnbn_minimumstock: p.minimum ?? 0, qnbn_criticality: INVENTORY_CHOICES.criticality[CRITICALITY[p.criticality]]?.value ?? null, qnbn_vendor: clip(p.vendor, 100), qnbn_leadtimedays: p.leadTimeDays ?? null, qnbn_serialised: Boolean(p.serialised), qnbn_fits: clip(p.fits, 200), qnbn_onhand: p.onHand ?? 0, qnbn_reserved: p.reserved ?? 0, qnbn_available: p.available ?? 0, qnbn_onorder: p.ordered ?? 0, qnbn_stockvalue: p.valueQar ?? 0, qnbn_stockstatus: INVENTORY_CHOICES.stockStatus[p.status]?.value ?? null, qnbn_stockupdatedon: iso(now), ...currency };
}

export function stockBody(p, s, { now = Date.now(), currency = {} } = {}) {
  return { qnbn_title: clip(`${p.name} · ${s.warehouseName}`, 200), "qnbn_SparePart@odata.bind": partRef(p.sku), "qnbn_PartsStore@odata.bind": storeRef(s.warehouse), qnbn_bin: clip(s.bin, 40), qnbn_onhand: s.onHand ?? 0, qnbn_reserved: s.reserved ?? 0, qnbn_available: s.available ?? 0, qnbn_stockvalue: (s.onHand ?? 0) * (p.unitCost ?? 0), qnbn_serials: s.serials?.length ? clip(s.serials.join(", "), 2000) : null, qnbn_stockupdatedon: iso(now), ...currency };
}

export function movementBody(m, p, { currency = {} } = {}) {
  const transfer = m.type === "Transferred";
  return {
    qnbn_title: clip(`${m.type}: ${m.qty} × ${p?.name ?? m.sku}${m.for ? ` for ${m.for}` : transfer ? ` to ${m.to}` : m.type === "Ordered" && m.to ? ` from ${m.to}` : ""}`, 200),
    qnbn_movementtype: INVENTORY_CHOICES.movement[m.type]?.value ?? null,
    qnbn_reference: clip(m.ref, 20),
    qnbn_quantity: m.qty ?? 0,
    qnbn_value: (m.qty ?? 0) * (p?.unitCost ?? 0),
    qnbn_purpose: clip(m.for, 200),
    qnbn_ticketnumber: String(m.for ?? "").match(/\bTT-\d{2}-\d{4,6}\b/)?.[0] ?? null,
    qnbn_issuedto: m.type === "Issued" ? clip(m.to, 100) : null,
    qnbn_vendor: m.type === "Ordered" ? clip(m.to, 100) : null,
    qnbn_serials: m.serials?.length ? clip(m.serials.join(", "), 400) : null,
    qnbn_by: clip(m.by, 100),
    qnbn_movedon: iso(m.at),
    qnbn_dueon: m.dueAt ? dohaDayOf(m.dueAt) : null,
    "qnbn_SparePart@odata.bind": partRef(m.sku),
    ...(m.warehouse ? { "qnbn_FromStore@odata.bind": storeRef(m.warehouse) } : {}),
    ...(transfer && m.to ? { "qnbn_ToStore@odata.bind": storeRef(m.to) } : {}),
    ...currency,
  };
}

/**
 * Every Dynamics 365 row for the stock as server/qnbn-inventory.js's snapshot() holds it, in the order they can be
 * written (the stores and parts before the stock levels and movements that name them): { table, name, body }.
 */
export function inventoryRows(snap, { now = Date.now(), currency = {} } = {}) {
  const units = (id) => snap.items.reduce((sum, p) => sum + (p.stores.find((s) => s.warehouse === id)?.onHand ?? 0), 0);
  const part = Object.fromEntries(snap.items.map((p) => [p.sku, p]));
  const due = Object.fromEntries((snap.orders ?? []).map((o) => [o.id, o.dueAt]));
  return [
    ...snap.warehouses.map((w) => ({ table: STORE, name: w.id, body: storeBody(w, { units: units(w.id), now, currency }) })),
    ...snap.items.map((p) => ({ table: PART, name: p.sku, body: partBody(p, { now, currency }) })),
    ...snap.items.flatMap((p) => p.stores.map((s) => ({ table: STOCK, name: stockName(p.sku, s.warehouse), body: stockBody(p, s, { now, currency }) }))),
    ...[...(snap.transactions ?? [])].reverse().map((m) => ({ table: MOVE, name: movementName(m), body: movementBody({ ...m, dueAt: due[m.ref] ?? null }, part[m.sku], { currency }) })),
  ];
}
