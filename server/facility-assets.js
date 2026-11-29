// The hotel's plant as the facility twin simulates it. Seeded into the Azure SQL asset registry (dbo.FacilityAssets), whose
// rows then name and describe each asset; ids and kinds stay fixed because the telemetry and the 3D model are built per asset.
export const DEFAULT_ASSETS = [
  { id: "generator", name: "Standby generator G1", kind: "generator", zone: "Energy yard", system: "Power", spec: "1,500 kVA diesel · starts in 10 s", sensors: 18 },
  { id: "diesel", name: "Diesel bulk tank", kind: "diesel", zone: "Energy yard", system: "Power", spec: "10,000 L · feeds G1", sensors: 4 },
  { id: "chiller-1", name: "Chiller 1", kind: "chiller", zone: "Central plant", system: "Cooling", spec: "800 TR centrifugal", sensors: 26 },
  { id: "chiller-2", name: "Chiller 2", kind: "chiller", zone: "Central plant", system: "Cooling", spec: "800 TR centrifugal", sensors: 26 },
  { id: "chiller-3", name: "Chiller 3", kind: "chiller", zone: "Central plant", system: "Cooling", spec: "800 TR centrifugal · lead/lag", sensors: 26 },
  { id: "towers", name: "Cooling towers CT1-CT2", kind: "towers", zone: "Central plant", system: "Cooling", spec: "2 cells · variable-speed fans", sensors: 12 },
  { id: "water-roof", name: "Roof water tank", kind: "water", zone: "Roof · level 29", system: "Water", spec: "120 m³ potable · gravity feed", sensors: 6 },
  { id: "water-reserve", name: "Water reserve tank", kind: "water", zone: "Plant yard", system: "Water", spec: "400 m³ · covers a city-water outage", sensors: 6 },
  { id: "lifts", name: "Guest lifts L1-L4", kind: "lifts", zone: "Tower core", system: "Vertical transport", spec: "4 scenic cars · 29 stops", sensors: 48 },
  { id: "wifi", name: "Wi-Fi network", kind: "wifi", zone: "Floors 1-28", system: "IT", spec: "50 access points · 2 controllers", sensors: 50 },
  { id: "solar", name: "Solar canopy", kind: "solar", zone: "Car park", system: "Energy", spec: "220 kWp · 412 panels", sensors: 36 },
  { id: "energy", name: "Main energy meter", kind: "energy", zone: "Main switchroom", system: "Energy", spec: "11 kV intake · 24 sub-meters", sensors: 24 },
  { id: "ev", name: "EV chargers", kind: "ev", zone: "Car park", system: "Energy", spec: "6 × 11 kW", sensors: 6 },
  { id: "pool", name: "Pool plant", kind: "pool", zone: "Pool deck", system: "Leisure", spec: "Main pool 620 m³", sensors: 8 },
  { id: "kitchen", name: "Kitchen cold rooms", kind: "kitchen", zone: "Back of house", system: "Food safety", spec: "2 cold rooms · 1 freezer · HACCP", sensors: 12 },
  { id: "air", name: "Indoor air quality", kind: "air", zone: "Lobby & ballroom", system: "Cooling", spec: "64 CO₂ and particle sensors", sensors: 64 },
  { id: "fire", name: "Fire & life safety", kind: "fire", zone: "Whole building", system: "Life safety", spec: "1,248 detectors · sprinklers", sensors: 1248 },
];
export const ASSET_IDS = new Set(DEFAULT_ASSETS.map((a) => a.id));
