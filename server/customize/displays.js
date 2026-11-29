import { settings } from "../settings.js";

/**
 * What the 3D Digital Twin and Live Operations show everyone (Admin › Displays): the layers and which start on, the key
 * figures, panels and buttons, the simulations and what-ifs offered, where the camera starts, the rendering and how often
 * a display refreshes. Each display reads its group (src/components/displays/useDisplay.js) and keeps the same defaults
 * until it has (src/components/displays/defaults.js; test/displays.test.mjs keeps the two in step with the displays' own
 * lists). The defaults are what the displays showed before anyone set them. Hidden means not drawn at all: no layer,
 * panel or button. What people may do is still their permissions'; simulated faults and real alarms are demo tools as
 * well, refused by the server while those are off (Admin › Platform), whatever a display offers.
 */

const AREA = "Displays";
// The industry editions with their own Live Operations map (src/components/shell/nav.js).
export const MAP_EDITIONS = ["banking", "oilgas", "energy", "aviation", "manufacturing", "construction", "media", "retail", "healthcare"];

const choices = (list) => list.map(([value, label]) => ({ value, label }));
const every = (list) => list.map(([value]) => value);
const named = (list, ids) => ids.map((id) => list.find(([value]) => value === id)?.[1] ?? id).join(", ");
const tags = (key, label, list, help, value = every(list)) => ({ key, label, help, type: "tags", options: choices(list), max: list.length, default: value });
const pick = (key, label, list, help, value = list[0][0]) => ({ key, label, help, type: "select", options: choices(list), default: value });
const toggle = (key, label, help, value = true) => ({ key, label, help, type: "toggle", default: value });
const seconds = (key, label, help, value, min, max, step = 1) => ({ key, label, help, type: "number", min, max, unit: "s", ...(step === 1 ? { integer: true } : { step }), default: value });

/** An error when something chosen is not among what is offered. */
function among(chosen, offered, list, field, where) {
  const out = chosen.filter((id) => !offered.includes(id));
  return out.length ? [`${field}: ${named(list, out)} ${out.length === 1 ? "is" : "are"} not among ${where}`] : [];
}

const MAP_STYLES = [
  ["satellite", "Satellite"],
  ["satellite_road_labels", "Hybrid"],
  ["night", "Night"],
  ["grayscale_dark", "Dark"],
];

// ---------------- Live Operations ----------------

const NETWORK = {
  layers: [
    ["coverage", "Fibre coverage 3D"],
    ["cells", "5G sites"],
    ["city", "3D city"],
    ["closures", "Closures & permits"],
  ],
  styles: [...MAP_STYLES, ["road", "Road"], ["schematic", "Schematic"]],
  views: [
    ["qatar", "Qatar"],
    ["doha", "Doha"],
    ["westbay", "West Bay 3D"],
    ["lusail", "Lusail 3D"],
    ["north", "North"],
  ],
  kpis: [
    ["routeKm", "Route km"],
    ["cables", "Cables"],
    ["circuits", "Circuits"],
    ["cells", "5G sites on air"],
    ["homes", "Homes passed"],
    ["availability", "Availability"],
    ["incidents", "Open incidents"],
    ["down", "Down / rerouted"],
    ["sensors", "Live sensors"],
  ],
  panels: [
    ["incidents", "Incidents"],
    ["impact", "Impact now"],
    ["details", "The card of what is selected"],
    ["legend", "Legend"],
  ],
  faults: [
    ["cut:LUS-WB-02", "Lusail trunk cut"],
    ["dig:WB-MS-01", "Excavator on the Corniche"],
    ["cut:WB-MS-01", "Corniche trunk cut"],
    ["cut:LUS-KH-01", "Al Shamal Road cut"],
    ["cut:SH-DK-01", "Dukhan route cut"],
    ["water:MS-RY-01", "Water in a splice closure"],
    ["power:CO-RY", "Al Rayyan CO on batteries"],
    ["degrade:KH-RL-01", "Ras Laffan route degrading"],
  ],
};

export const networkDisplay = settings.define({
  id: "display.network",
  title: "Live Operations: the national network",
  area: AREA,
  description: "QNBN's map of the fibre and 5G network across Qatar: the layers and which are on when the page opens, the map styles and views, the key figures and panels, and the faults it offers to simulate. People still switch layers, styles and views themselves while the switches are shown; each person's choice is remembered until you change where it starts.",
  editions: ["telecom"],
  fields: [
    tags("layers", "Layers people may see", NETWORK.layers, "A layer left out is never drawn and has no switch."),
    tags("layersOn", "Layers on when the page opens", NETWORK.layers, "Among the layers people may see."),
    toggle("layerSwitches", "People may switch the layers", "Off: no Layers switches; the layers stay as set here."),
    toggle("labels", "Place names", "Qatar's towns and the network's sites written on the map."),
    toggle("animation", "Live animation", "Traffic pulsing along the cables, incidents rippling, 5G alarms breathing and reroutes marching. Off: a still map, lighter on the graphics card."),
    pick("style", "Map style when the page opens", NETWORK.styles, "The schematic draws the network without Azure Maps."),
    pick("startView", "Where the camera starts", NETWORK.views, "Qatar: the whole country, tilted."),
    tags("styles", "Map styles offered", NETWORK.styles, "The schematic is still shown whenever Azure Maps can't be reached. One style alone: no style buttons."),
    tags("views", "Fly-to views offered", NETWORK.views, "None: no Fly to buttons."),
    tags("kpis", "Key figures along the top", NETWORK.kpis, "None: no figures, only the title."),
    tags("panels", "Panels", NETWORK.panels, "Without the card, selecting a cable or a site only outlines it."),
    tags("faults", "Faults offered to simulate", NETWORK.faults, "The Simulate a fault card (none: no card). Simulated faults are a demo tool as well: while the demo tools are off (Admin › Platform) the server refuses them, whatever is offered here."),
    toggle("faultButtons", "Fault buttons on what is selected", "Cut, dig near, degrade or flood the selected cable or closure, or take a site's power away (a demo tool as well)."),
    toggle("analysis", "AI analysis on what is selected", "Aya's analysis and Ask the AI Orchestrator, in the selected cable's or site's card."),
    toggle("industryTour", "Industry tour button", "Flies through every industry edition's live map in turn, for the big screen."),
  ],
  validate(v) {
    const errors = [...among(v.layersOn, v.layers, NETWORK.layers, "Layers on when the page opens", "the layers people may see"), ...among([v.style], v.styles, NETWORK.styles, "Map style when the page opens", "the map styles offered")];
    const unseen = v.layers.filter((id) => !v.layersOn.includes(id));
    if (!v.layerSwitches && unseen.length) errors.push(`With the layer switches off, ${named(NETWORK.layers, unseen)} could never be seen: put ${unseen.length === 1 ? "it" : "them"} on when the page opens, or out of the layers people may see`);
    return errors;
  },
});

const INDUSTRY = {
  layers: [
    ["zones", "Areas"],
    ["routes", "Routes"],
    ["flow", "Product flowing along the routes"],
    ["vehicles", "Vehicles on the move"],
    ["responders", "Responders on their way"],
    ["beams", "Light pillars over the main sites"],
    ["models", "3D models of the sites"],
    ["labels", "Names"],
  ],
  styles: [...MAP_STYLES, ["schematic", "Schematic"]],
  start: [
    ["first", "The edition's first view"],
    ["qatar", "All of Qatar"],
  ],
  kpis: [
    ["sites", "Sites live"],
    ["active", "Active alarms"],
    ["alarmed", "On the map now"],
    ["responders", "Responders out"],
    ["moving", "Moving now"],
    ["waiting", "Waiting for a person"],
    ["cleared", "Cleared by agents today"],
  ],
  panels: [
    ["alarms", "Live alarms"],
    ["responders", "Responders"],
    ["feed", "Happening now"],
    ["details", "The card of what is selected"],
    ["legend", "Legend"],
  ],
  actions: [
    ["record", "Open in Dynamics 365"],
    ["twin", "Open 3D digital twin"],
    ["ask", "Ask the AI Orchestrator"],
  ],
};

export const industryMapDisplay = settings.define({
  id: "display.industry-map",
  title: "Live Operations: the industry map",
  area: AREA,
  description: "An industry edition's live map of its whole operation across Qatar: what is drawn, the map styles and where the camera starts, the key figures, panels and buttons, the industry tour and how often the map refreshes. The tour shown from QNBN's Live Operations follows it too.",
  editions: MAP_EDITIONS,
  fields: [
    tags("layers", "What the map shows", INDUSTRY.layers, "The sites and their alarms are always drawn."),
    pick("style", "Map style when the page opens", INDUSTRY.styles, "The schematic draws the map without Azure Maps."),
    pick("startView", "Where the camera starts", INDUSTRY.start, "The first view is the edition's own (its main site or area)."),
    toggle("flyTo", "Fly-to buttons", "The edition's views along the bottom."),
    tags("styles", "Map styles offered", INDUSTRY.styles, "The schematic is still shown whenever Azure Maps can't be reached. One style alone: no style buttons."),
    tags("kpis", "Key figures along the top", INDUSTRY.kpis, "None: no figures, only the title."),
    tags("panels", "Panels", INDUSTRY.panels, "Without the card, selecting a site or a vehicle only flies to it from the lists."),
    tags("actions", "Buttons on what is selected", INDUSTRY.actions, "Fly here always stays."),
    toggle("tour", "Industry tour button", "Flies through every industry's live map in turn, for the big screen."),
    toggle("tourQr", "QR code during the tour", "The code visitors scan to ask for a demo, shown only while the demo tools are on."),
    seconds("tourSeconds", "Each view of the tour", "How long the tour stays on each view.", 8.5, 3, 60, 0.5),
    seconds("refreshSeconds", "Live refresh every", "How often the alarms, responders and vehicles are read again.", 15, 5, 300),
  ],
  validate: (v) => among([v.style], v.styles, INDUSTRY.styles, "Map style when the page opens", "the map styles offered"),
});

// ---------------- the 3D Digital Twin ----------------

const TELECOM = {
  lenses: [
    ["ops", "Operations"],
    ["xray", "Network X-ray"],
    ["plant", "Central office"],
    ["iot", "IoT & predictive"],
    ["foresight", "Foresight"],
  ],
  start: [
    ["district", "All of West Bay"],
    ["exchange", "The central office, close in"],
    ["open", "The central office opened floor by floor"],
  ],
  quality: [
    ["high", "Cinematic"],
    ["fast", "Fast"],
  ],
  scene: [
    ["agents", "AI agents at their stations"],
    ["missions", "Missions as arcs, agent to the work"],
    ["people", "People at work: staff and contractors"],
    ["streets", "Street life: traffic and crowds"],
    ["labels", "Names over the buildings, cables, agents and people"],
  ],
  panels: [
    ["kpis", "Key figures along the top"],
    ["card", "The card of what is selected"],
    ["strip", "The strip along the bottom"],
    ["tools", "Zoom, rotate and home buttons"],
  ],
  whatIfs: [
    ["cooling", "A cooling unit trips"],
    ["power", "Mains lost, the generator fails"],
    ["cut", "A trunk is cut"],
    ["surge", "MWC Doha keynote surge"],
    ["dig", "An excavator digs by a trunk"],
  ],
};

export const telecomTwinDisplay = settings.define({
  id: "display.twin-telecom",
  title: "3D Digital Twin: West Bay",
  area: AREA,
  description: "QNBN's West Bay core exchange and its district in 3D: the lenses and the one it opens on, where the camera starts, the rendering, what the scene shows, the panels, and the what-ifs offered to simulate before acting.",
  editions: ["telecom"],
  fields: [
    tags("lenses", "Lenses offered", TELECOM.lenses, "One lens alone: no lens buttons."),
    pick("lens", "Lens when the page opens", TELECOM.lenses, "The central office lens always opens the exchange."),
    pick("startView", "Where the camera starts", TELECOM.start),
    pick("quality", "Rendering when the page opens", TELECOM.quality, "Cinematic: glow and soft shadows. Fast: lighter on the graphics card."),
    toggle("qualitySwitch", "People may switch the rendering", "Each person's choice is remembered in their browser until you change the rendering here."),
    tags("scene", "What the scene shows", TELECOM.scene, "Without the names, a building, agent or person shows its name when pointed at or selected."),
    tags("panels", "Panels", TELECOM.panels),
    tags("whatIfs", "What-ifs offered", TELECOM.whatIfs, "Simulate before you act: the twin plays each response in a sandbox and nothing changes until someone runs one live. None: no simulator and no Rehearse buttons."),
    seconds("idleSpin", "Turn slowly after", "How long without a touch before the view turns slowly on its own, for a big screen. 0: never.", 0, 0, 600),
    seconds("refreshSeconds", "Live refresh every", "How often the twin is read again (the forecast: every minute).", 4, 2, 120),
  ],
  validate: (v) => among([v.lens], v.lenses, TELECOM.lenses, "Lens when the page opens", "the lenses offered"),
});

// The industries' own 3D twins: their lenses and views as each scene has them (src/components/twins/<id>/Scene.jsx).
const EDITION_TWINS = {
  oilgas: {
    title: "the offshore platform",
    description: "The North Field platform in 3D, above and below the sea",
    lenses: [
      ["operations", "Operations"],
      ["process", "Process flows"],
      ["safety", "Fire & gas safety"],
      ["subsea", "Subsea"],
      ["night", "Night"],
    ],
    views: [
      ["hero", "Overview"],
      ["topsides", "Process topsides"],
      ["helideck", "Helideck & quarters"],
      ["flare", "Flare & derrick"],
      ["wellhead", "Bridge & wellheads"],
      ["field", "North Field"],
      ["subsea", "Subsea & PL-07"],
    ],
  },
  healthcare: {
    title: "the hospital",
    description: "The hospital in 3D: its departments, theatres, medical gases and devices",
    lenses: [
      ["operations", "Operations"],
      ["theatres", "Theatres"],
      ["critical", "Critical care"],
      ["engineering", "Engineering"],
      ["infection", "Infection control"],
    ],
    views: [
      ["hero", "Overview"],
      ["ot", "OT suite"],
      ["theatre", "Theatre 3 · live air"],
      ["emergency", "Emergency department"],
      ["imaging", "Imaging · MRI & CT"],
      ["wards", "ICU, wards & pharmacy"],
      ["plant", "Medical gases & plant"],
    ],
  },
  banking: {
    title: "the ATM",
    description: "Any ATM in 3D, inside and out",
    lenses: [
      ["operations", "Operations"],
      ["inside", "X-ray inside"],
      ["security", "Security"],
      ["cash", "Cash"],
    ],
    views: [
      ["hero", "The ATM"],
      ["customer", "Customer's view"],
      ["fascia", "Card & PIN pad"],
      ["cash", "Cash dispenser"],
      ["safe", "Safe & cassettes"],
      ["lobby", "The lobby"],
    ],
  },
};
const EDITION = {
  quality: [
    ["high", "High quality"],
    ["low", "Fast"],
  ],
  panels: [
    ["kpis", "Key figures along the top"],
    ["assets", "Assets and their sensors"],
    ["alarms", "Live alarms"],
    ["feed", "The agents at work"],
    ["details", "The card of what is selected"],
  ],
  hotspots: [
    ["all", "On every asset"],
    ["alerts", "On assets in alarm, and the one selected"],
    ["none", "None"],
  ],
  actions: [
    ["record", "Open in Dynamics 365"],
    ["ask", "Ask the AI Orchestrator"],
  ],
};

export const editionTwinDisplays = Object.fromEntries(
  Object.entries(EDITION_TWINS).map(([edition, twin]) => [
    edition,
    settings.define({
      id: `display.twin-${edition}`,
      title: `3D Digital Twin: ${twin.title}`,
      area: AREA,
      description: `${twin.description}: the lenses and views offered and where the camera starts, the rendering, the markers, panels and buttons, the tour, the real alarms and how often it refreshes.`,
      editions: [edition],
      fields: [
        tags("lenses", "Lenses offered", twin.lenses, "One lens alone: no lens buttons."),
        pick("lens", "Lens when the page opens", twin.lenses),
        pick("startView", "Where the camera starts", twin.views),
        tags("views", "Fly-to views offered", twin.views, "None: no Fly to buttons (the tour then visits the alarms only)."),
        pick("quality", "Rendering when the page opens", EDITION.quality, "High quality: shadows and ambient occlusion. Fast: lighter on the graphics card."),
        toggle("qualitySwitch", "People may switch the rendering", "Each person's choice is remembered in their browser until you change the rendering here."),
        pick("hotspots", "Markers on the assets", EDITION.hotspots, "The dots in 3D that show each asset's state; one in alarm shows its name."),
        tags("panels", "Panels", EDITION.panels, "Without the card, selecting an asset only flies to it."),
        tags("actions", "Buttons on what is selected", EDITION.actions, "Fly here always stays."),
        toggle("realAlarm", "Raise a real alarm", "Sends one of the Showcase's alarms for real, from the monitoring system: the agents run its runbook. A demo tool as well: refused while the demo tools are off (Admin › Platform)."),
        toggle("tour", "Tour button", "Cycles the views and the alarms, for the big screen."),
        seconds("tourSeconds", "Each stop of the tour", "How long the tour stays on each view or alarm.", 9, 3, 60, 0.5),
        seconds("idleSpin", "Turn slowly after", "How long without a touch before the view turns slowly on its own (the booth's attract mode). 0: never.", 45, 0, 600),
        seconds("refreshSeconds", "Live refresh every", "How often the sensors and alarms are read again.", 4, 2, 120),
      ],
      validate: (v) => among([v.lens], v.lenses, twin.lenses, "Lens when the page opens", "the lenses offered"),
    }),
  ]),
);

const HOTEL = {
  lenses: [
    ["operations", "Operations"],
    ["iot", "IoT & AI"],
    ["energy", "Energy"],
  ],
  quality: [
    ["high", "Cinematic"],
    ["fast", "Fast"],
  ],
  panels: [
    ["kpis", "Key figures along the top"],
    ["clock", "The clock"],
    ["tools", "Zoom, rotate and home buttons"],
    ["card", "The card of what is selected"],
    ["journey", "The guest journey (the AI analyst and the energy panel in their lenses)"],
    ["lists", "The live lists"],
    ["hint", "The hint along the bottom"],
  ],
  lists: [
    ["rooms", "Rooms"],
    ["agents", "Agents"],
    ["missions", "Missions"],
    ["arrivals", "En route"],
  ],
  scene: [
    ["agents", "AI agents at their stations"],
    ["missions", "Missions as arcs between the agents"],
    ["arrivals", "Guests' cars and chauffeurs on the airport road"],
    ["labels", "Names over the buildings, agents, cars and the airport"],
  ],
};

export const hotelTwinDisplay = settings.define({
  id: "display.twin-hotel",
  title: "3D Digital Twin: the hotel",
  area: AREA,
  description: "The hotel in 3D with its rooms, AI agents, arriving guests and systems: the lenses and the one it opens on, the rendering, the panels and live lists, and what the scene shows.",
  editions: ["hospitality"],
  fields: [
    tags("lenses", "Lenses offered", HOTEL.lenses, "One lens alone: no lens buttons. IoT & AI and Energy need the facility's live data."),
    pick("lens", "Lens when the page opens", HOTEL.lenses),
    pick("quality", "Rendering when the page opens", HOTEL.quality, "Cinematic: glow, soft shadows and reflections. Fast: lighter on the graphics card."),
    toggle("qualitySwitch", "People may switch the rendering", "Each person's choice is remembered in their browser until you change the rendering here."),
    tags("panels", "Panels", HOTEL.panels),
    tags("lists", "Live list tabs", HOTEL.lists, "The tabs of the live lists, in the Operations lens."),
    tags("scene", "What the scene shows", HOTEL.scene),
    seconds("idleSpin", "Turn slowly after", "How long without a touch before the view turns slowly on its own, for a big screen. 0: never.", 0, 0, 600),
  ],
  validate(v) {
    const errors = among([v.lens], v.lenses, HOTEL.lenses, "Lens when the page opens", "the lenses offered");
    if (v.panels.includes("lists") && !v.lists.length) errors.push("Live list tabs: choose at least one, or leave the live lists out of the panels");
    return errors;
  },
});
