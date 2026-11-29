// Retail (Al Thuraya Retail Group): its live map, the value chain on Azure Maps (server/edition-map.js reads it).
// Containers land at Hamad Port, reefer trucks cross the border at Abu Samra and air freight lands at Hamad International
// Airport. Everything flows into the two distribution centres (Birkat Al Awamer for ambient, non-food and hampers; the
// Industrial Area for chilled and frozen), out on the DC shuttles to the stores (the stores tab: hypermarkets,
// supermarkets and fashion in the malls), the two dark stores and the Metro-station lockers, and on to homes and B2B
// customers (the accounts tab) in Doha Last Mile Couriers' vans. Local farms and Al Khor's fishermen feed the fresh DC.
// Engineers leave the nearest store services base when a cold room warms or a store's tills go offline. Suppliers,
// customers, orders and vehicles are demonstration data; places, roads and authorities are Qatar's.

// Camera presets: the whole supply chain first, then where the stores, the containers and the orders are.
const views = [
  { id: "qatar", label: "All of Qatar", center: [51.3, 25.3], zoom: 8.3, pitch: 30, bearing: 0 },
  { id: "doha", label: "Doha stores", center: [51.475, 25.305], zoom: 11.3, pitch: 48, bearing: -15 },
  { id: "dc-port", label: "DC and Hamad Port", center: [51.55, 25.07], zoom: 11.6, pitch: 55, bearing: 25 },
  { id: "hamad-port", label: "Hamad Port containers", center: [51.617, 25.027], zoom: 14.6, pitch: 60, bearing: -30 },
  { id: "lusail", label: "Lusail and The Pearl", center: [51.515, 25.405], zoom: 12.6, pitch: 55, bearing: 20 },
  { id: "west-bay", label: "West Bay and Msheireb", center: [51.523, 25.303], zoom: 13.6, pitch: 60, bearing: -10 },
];

// The legend: light pillars over the hypermarkets, the distribution centres and the gateways goods come in through.
const kinds = {
  hypermarket: { label: "Hypermarkets", color: "#ff9f1c", beam: true },
  supermarket: { label: "Supermarkets", color: "#ffe14d", beam: false },
  fashion: { label: "Fashion stores and pop-ups", color: "#ff5fa2", beam: false },
  express: { label: "Dark stores and online shop", color: "#00f5f0", beam: false },
  locker: { label: "Collection lockers", color: "#c77dff", beam: false },
  b2b: { label: "B2B customers and counters", color: "#f15bff", beam: false },
  dc: { label: "Distribution centres", color: "#3fa9ff", beam: true },
  gateway: { label: "Port, border and air cargo", color: "#ffffff", beam: true },
  inbound: { label: "Inbound containers, reefers", color: "#8c9eff", beam: false },
  farm: { label: "Local farms and suppliers", color: "#a3ff3c", beam: false },
  service: { label: "Service bases and partners", color: "#2ee59d", beam: false },
};

// The stores (the stores tab), each where it trades: the hypermarkets, the supermarkets, fashion in the malls, the online
// shop's control room, the two dark stores, the winter pop-ups and the collection lockers at Doha Metro stations.
const stores = [
  { id: "ST-101", name: "Lusail Hypermarket", kind: "hypermarket", lat: 25.433, lon: 51.495, where: "land", tab: "stores", detail: "Hypermarket · 42 tills, 118 refrigerated cabinets · 08:00-24:00 · manager Nasser Al-Marri" },
  { id: "ST-102", name: "Al Rayyan Hypermarket", kind: "hypermarket", lat: 25.293, lon: 51.424, where: "land", tab: "stores", detail: "Hypermarket · 44 tills, 124 cabinets · 08:00-24:00 · promoted 65-inch TVs on the next DC shuttle" },
  { id: "ST-103", name: "Al Wakrah Hypermarket", kind: "hypermarket", lat: 25.159, lon: 51.596, where: "land", tab: "stores", detail: "Hypermarket · 36 tills, 102 cabinets · its service desk holds the parcels from locker bank B" },
  { id: "ST-104", name: "Abu Hamour Hypermarket", kind: "hypermarket", lat: 25.238, lon: 51.489, where: "land", tab: "stores", detail: "Hypermarket · 34 tills, 96 cabinets · 08:00-24:00 · express orders out in under 2 hours" },
  { id: "ST-105", name: "Al Gharrafa Hypermarket", kind: "hypermarket", lat: 25.3365, lon: 51.4475, where: "land", tab: "stores", detail: "Hypermarket · 30 tills, 88 cabinets · click-and-collect picked in waves, express van DL-31" },
  { id: "ST-106", name: "Umm Salal Hypermarket", kind: "hypermarket", lat: 25.4105, lon: 51.412, where: "land", tab: "stores", detail: "Hypermarket · 24 tills, 70 cabinets · escalator E-2 stopped, the lift engineer on site" },
  { id: "ST-107", name: "Al Khor Hypermarket", kind: "hypermarket", lat: 25.6745, lon: 51.488, where: "land", tab: "stores", detail: "Hypermarket for Al Khor and the north · 26 tills, 74 cabinets · two staff short for the weekend" },
  { id: "ST-108", name: "West Bay Mall", kind: "supermarket", lat: 25.3265, lon: 51.5305, where: "land", tab: "stores", detail: "Supermarket and fashion in a West Bay mall · 16 tills, 38 cabinets · 10:00-22:00 · MID 4471-0028-07" },
  { id: "ST-109", name: "Lusail Mall fashion", kind: "fashion", lat: 25.405, lon: 51.5208, where: "land", tab: "stores", detail: "Fashion in a Lusail mall · 10 tills · 10:00-22:00, to 24:00 at weekends · fitting-room A/C fault" },
  { id: "ST-110", name: "Al Wakrah Mall fashion", kind: "fashion", lat: 25.1707, lon: 51.5882, where: "land", tab: "stores", detail: "Fashion in an Al Wakrah mall · 8 tills · 10:00-22:00" },
  { id: "ST-111", name: "The Pearl fashion", kind: "fashion", lat: 25.37, lon: 51.55, where: "land", tab: "stores", detail: "Fashion at The Pearl · 6 tills · leather bags from Milano Pelle's new range" },
  { id: "ST-112", name: "Msheireb fashion", kind: "fashion", lat: 25.2885, lon: 51.5285, where: "land", tab: "stores", detail: "Fashion in Msheireb Downtown Doha · 6 tills · 10:00-22:00" },
  { id: "ST-113", name: "Al Waab Hypermarket", kind: "hypermarket", lat: 25.2665, lon: 51.4635, where: "land", tab: "stores", detail: "Hypermarket · 18 tills, 78 cabinets, 2 escalators · 4,000 electronic shelf labels on the way" },
  { id: "ST-114", name: "Muaither Hypermarket", kind: "hypermarket", lat: 25.2765, lon: 51.399, where: "land", tab: "stores", detail: "Hypermarket · 16 tills, 68 cabinets · 08:00-24:00 · home deliveries by van DL-22" },
  { id: "ST-115", name: "Industrial Area Hypermarket", kind: "hypermarket", lat: 25.193, lon: 51.438, where: "land", tab: "stores", detail: "Busiest store by footfall · 20 tills, 52 cabinets · 07:00-24:00 · average basket QAR 52" },
  { id: "ST-116", name: "Al Sadd Supermarket", kind: "supermarket", lat: 25.286, lon: 51.5045, where: "land", tab: "stores", detail: "Supermarket · 8 tills, 44 cabinets · dairy multideck MD-07 door seal torn, Coolserv booked" },
  { id: "ST-117", name: "Madinat Khalifa Supermarket", kind: "supermarket", lat: 25.319, lon: 51.473, where: "land", tab: "stores", detail: "Supermarket · 7 tills, 38 cabinets · 07:00-24:00" },
  { id: "ST-118", name: "Old Airport Supermarket", kind: "supermarket", lat: 25.25, lon: 51.558, where: "land", tab: "stores", detail: "Supermarket · 7 tills, 40 cabinets · 07:00-24:00" },
  { id: "ST-119", name: "Mesaieed Supermarket", kind: "supermarket", lat: 24.993, lon: 51.547, where: "land", tab: "stores", detail: "Supermarket for Mesaieed town · 5 tills, 30 cabinets · 07:00-23:00" },
  { id: "ST-120", name: "Dukhan Supermarket", kind: "supermarket", lat: 25.425, lon: 50.795, where: "land", tab: "stores", detail: "Supermarket on the west coast · 4 tills, 28 cabinets · freezer FZ-02 defrost overdue" },
  { id: "ST-121", name: "Education City Supermarket", kind: "supermarket", lat: 25.32, lon: 51.442, where: "land", tab: "stores", detail: "Supermarket · 5 tills, 32 cabinets · click-and-collect at the service desk" },
  { id: "ST-122", name: "Al Thumama Supermarket", kind: "supermarket", lat: 25.233, lon: 51.526, where: "land", tab: "stores", detail: "Supermarket · 7 tills, 40 cabinets · chiller CH-1 tripped at 27 °C, HVAC engineer on the way" },
  { id: "ST-123", name: "Al Wukair Supermarket", kind: "supermarket", lat: 25.1445, lon: 51.518, where: "land", tab: "stores", detail: "Supermarket · 6 tills, 36 cabinets · 07:00-24:00" },
  { id: "ST-124", name: "Al Rayyan Mall fashion", kind: "fashion", lat: 25.3255, lon: 51.348, where: "land", tab: "stores", detail: "Fashion in an Al Rayyan mall · 5 tills · 10:00-22:00" },
  { id: "ST-125", name: "Umm Salal Mall fashion", kind: "fashion", lat: 25.418, lon: 51.402, where: "land", tab: "stores", detail: "Fashion in Umm Salal · 5 tills · abayas from the National Day collection" },
  { id: "ST-126", name: "Duhail Mall fashion", kind: "fashion", lat: 25.3372, lon: 51.4811, where: "land", tab: "stores", detail: "Fashion in Al Duhail · 4 tills · 10:00-22:00" },
  { id: "ST-127", name: "Abu Hamour Mall fashion", kind: "fashion", lat: 25.2476, lon: 51.4892, where: "land", tab: "stores", detail: "Fashion in Abu Hamour · 4 tills · entrance door D-1 stuck open, a spare door operator reserved" },
  { id: "ST-128", name: "Lusail Boulevard fashion", kind: "fashion", lat: 25.4158, lon: 51.5, where: "land", tab: "stores", detail: "Fashion on Lusail Boulevard · 4 tills · 10:00-23:00 · Milano Pelle's spring samples" },
  { id: "ST-129", name: "Online shop (web and app)", kind: "express", lat: 25.387, lon: 51.527, where: "land", tab: "stores", detail: "Its control room · orders from all of Qatar, picked in 14 stores and the 2 dark stores" },
  { id: "ST-130", name: "Dark store, Al Sadd", kind: "express", lat: 25.28, lon: 51.4975, where: "land", tab: "stores", detail: "Express and quick-commerce orders only · 1,210 orders today · 07:00-02:00" },
  { id: "ST-131", name: "Dark store, Lusail", kind: "express", lat: 25.448, lon: 51.492, where: "land", tab: "stores", detail: "980 orders today · picking 25 minutes behind: 3 pickers off sick, 38 express orders late" },
  { id: "ST-132", name: "Sealine winter camping pop-up", kind: "fashion", lat: 24.865, lon: 51.505, where: "land", tab: "stores", detail: "Tents, generators, cool boxes, charcoal and water · 1 November to 30 April" },
  { id: "ST-133", name: "Old Doha Port winter pop-up", kind: "fashion", lat: 25.294, lon: 51.5445, where: "land", tab: "stores", detail: "Fashion, gifts and National Day accessories · Thursday to Saturday · card terminals on 4G" },
  { id: "ST-134", name: "Collection lockers, Msheireb Metro station", kind: "locker", lat: 25.2828, lon: 51.5257, where: "land", tab: "stores", detail: "120 lockers · open in Doha Metro hours · pick-up codes by SMS, valid for 3 days" },
  { id: "ST-135", name: "Collection lockers, Education City Metro station", kind: "locker", lat: 25.3167, lon: 51.4256, where: "land", tab: "stores", detail: "80 lockers · open in Doha Metro hours" },
  { id: "ST-136", name: "Collection lockers, DECC Metro station", kind: "locker", lat: 25.3229, lon: 51.5277, where: "land", tab: "stores", detail: "80 lockers · exhibition week at DECC (8 to 10 November): collections expected to double" },
  { id: "ST-137", name: "Collection lockers, Al Wakrah Metro station", kind: "locker", lat: 25.1935, lon: 51.596, where: "land", tab: "stores", detail: "60 lockers · bank B controller fault: 22 parcels moved to the Al Wakrah Hypermarket desk" },
  { id: "ST-138", name: "Corporate gifting showroom, West Bay", kind: "b2b", lat: 25.32, lon: 51.5235, where: "land", tab: "stores", detail: "Client appointments · 7,400 National Day hampers ordered so far, for delivery by 17 December" },
  { id: "ST-139", name: "B2B trade counter, Birkat Al Awamer DC", kind: "b2b", lat: 25.083, lon: 51.4955, where: "land", tab: "stores", detail: "Trade buyers 06:00-14:00 · rice rationed to 20 bags a buyer while its containers are held" },
];

// The distribution centres, the gateways goods come in through, the suppliers' containers and trucks there (the
// suppliers tab), the local farms, the store services bases engineers leave from and the B2B customers (the accounts tab).
const places = [
  { id: "DC-BAA", name: "Birkat Al Awamer distribution centre", kind: "dc", lat: 25.086, lon: 51.491, where: "land", depot: true, detail: "Ambient, non-food and hamper DC · IT depot and facilities spares · store shuttles 10:00, 14:00, 18:00" },
  { id: "DC-FRESH", name: "Industrial Area fresh distribution centre", kind: "dc", lat: 25.189, lon: 51.447, where: "land", detail: "Chilled and frozen DC · dairy, poultry and fish in before 06:00 · B2B fresh drops in 2 °C vans" },
  { id: "HAMAD-PORT", name: "Hamad Port container terminal", kind: "gateway", lat: 25.028, lon: 51.618, where: "land", detail: "Where the group's containers land · 17 in clearance this week with Gulf Gate Logistics" },
  { id: "HIA-CARGO", name: "Hamad International Airport cargo terminal", kind: "gateway", lat: 25.26, lon: 51.615, where: "land", detail: "Air freight: Kenyan avocados, Lebanese cherries and figs, Italian leather and Turkish fashion" },
  { id: "ABU-SAMRA", name: "Abu Samra border crossing", kind: "gateway", lat: 24.756, lon: 50.856, where: "land", detail: "The land border with Saudi Arabia · reefer trucks from Oman, the UAE, Jordan and Saudi Arabia" },

  { id: "SU-303", name: "Orient Rice Traders containers, customs inspection", kind: "inbound", lat: 25.033, lon: 51.611, where: "land", tab: "suppliers", detail: "3 × 40 ft of basmati rice (5,400 bags) held for a customs inspection · PO-26-11872" },
  { id: "SU-304", name: "Shenzhen Brightview Electronics containers", kind: "inbound", lat: 25.03, lon: 51.625, where: "land", tab: "suppliers", detail: "Own-label TVs and small appliances from China · next 1 × 40 ft in 12 days · PO-26-11910" },
  { id: "SU-305", name: "Nile Valley Produce reefers", kind: "inbound", lat: 25.022, lon: 51.612, where: "land", tab: "suppliers", detail: "Egyptian fruit and vegetables · 2 reefers for the fresh DC tomorrow 06:00" },
  { id: "SU-313", name: "Riverina Halal Meats reefer", kind: "inbound", lat: 25.021, lon: 51.623, where: "land", tab: "suppliers", detail: "Chilled Australian lamb and beef · 1 × 40 ft reefer berthed, discharge tomorrow · PO-26-11931" },
  { id: "SU-314", name: "Pampas Halal Proteins reefers", kind: "inbound", lat: 25.025, lon: 51.629, where: "land", tab: "suppliers", detail: "Frozen Brazilian chicken · 2 × 40 ft reefers in 18 days · the last two 5 and 7 days late via Jebel Ali" },
  { id: "SU-320", name: "Cape Citrus Exporters reefers", kind: "inbound", lat: 25.019, lon: 51.617, where: "land", tab: "suppliers", detail: "South African citrus · 2 × 40 ft reefers in 6 days · PO-26-11915" },
  { id: "SU-332", name: "Ningbo Outdoor Gear containers", kind: "inbound", lat: 25.035, lon: 51.62, where: "land", tab: "suppliers", detail: "Tents and BBQ grills for the camping season · 1 × 40 ft, 8 days behind · PO-26-11826" },
  { id: "SU-312", name: "Muscat Bay Seafood reefer trucks", kind: "inbound", lat: 24.762, lon: 50.86, where: "land", tab: "suppliers", detail: "Omani seafood by reefer truck · Sundays and Wednesdays, 04:00 at the fresh DC" },
  { id: "SU-316", name: "Medina Dates Company trucks", kind: "inbound", lat: 24.766, lon: 50.865, where: "land", tab: "suppliers", detail: "Khalas and Sukkari dates from Saudi Arabia · 18 pallets tomorrow 08:00 · PO-26-11947" },
  { id: "SU-318", name: "Jordan Valley Fresh reefer trucks", kind: "inbound", lat: 24.77, lon: 50.87, where: "land", tab: "suppliers", detail: "Jordanian vegetables and herbs · 3 reefer trucks a week to the fresh DC" },
  { id: "SU-323", name: "Gulf Frozen Foods reefer trucks", kind: "inbound", lat: 24.76, lon: 50.87, where: "land", tab: "suppliers", detail: "Frozen vegetables and ready meals from the UAE · 2 reefer trucks queued, now due at 22:00" },
  { id: "SU-306", name: "Anatolia Textiles air cargo", kind: "inbound", lat: 25.2575, lon: 51.612, where: "land", tab: "suppliers", detail: "Winter collection from Türkiye by air and sea · 22 cartons tomorrow" },
  { id: "SU-319", name: "Rift Valley Fresh Exports air cargo", kind: "inbound", lat: 25.263, lon: 51.618, where: "land", tab: "suppliers", detail: "Kenyan avocados, mangoes and green beans · 1.2 t offloaded, now on tomorrow's 03:40 arrival" },

  { id: "SU-301", name: "Gulf Fresh Dairy Co. farm", kind: "farm", lat: 25.61, lon: 51.35, where: "land", tab: "suppliers", detail: "Fresh milk and laban · daily 05:00 to the fresh DC · 97% fill rate" },
  { id: "SU-302", name: "Al Waha Poultry Farms", kind: "farm", lat: 25.5, lon: 51.33, where: "land", tab: "suppliers", detail: "Fresh poultry · daily 04:30 to the fresh DC" },
  { id: "SU-309", name: "Al Sheehaniya Hydroponic Farms", kind: "farm", lat: 25.39, lon: 51.235, where: "land", tab: "suppliers", detail: "Hydroponic leafy greens and herbs · 340 crates a day, 06:00 to the fresh DC" },
  { id: "SU-311", name: "Al Khor Fisheries Trading", kind: "farm", lat: 25.684, lon: 51.511, where: "land", tab: "suppliers", detail: "Hammour, kingfish and shrimp landed at Al Khor · catch down 30% after two days of strong winds" },
  { id: "SU-322", name: "Al Wajba Bakery Products", kind: "farm", lat: 25.295, lon: 51.38, where: "land", tab: "suppliers", detail: "Arabic bread baked from 02:00 · 3 drops a day to every food store · returns under 2%" },

  { id: "SVC-IA", name: "Store services base, Industrial Area", kind: "service", lat: 25.178, lon: 51.425, where: "land", tab: "suppliers", record: "SU-307", depot: true, detail: "Coolserv refrigeration engineers on call 24/7, 2-hour response · compressors and fan motors" },
  { id: "SVC-NORTH", name: "Store services base, Umm Salal", kind: "service", lat: 25.398, lon: 51.425, where: "land", tab: "suppliers", record: "SU-335", depot: true, detail: "Sahara Cool HVAC engineers for Lusail, Umm Salal and Al Khor · chillers in 24 stores · 3-hour response" },
  { id: "SVC-DOHA", name: "Store systems service centre, Doha", kind: "service", lat: 25.27, lon: 51.534, where: "land", tab: "suppliers", record: "SU-308", depot: true, detail: "Doha Store Systems and the on-call technician · spare tills, PIN pads, scales and 4G backup terminals" },
  { id: "SU-337", name: "Doha Last Mile Couriers van hub", kind: "service", lat: 25.25, lon: 51.508, where: "land", tab: "suppliers", detail: "62 vans and 140 riders on today's shifts · QAR 14 a drop, QAR 22 for express" },
  { id: "SU-340", name: "Gulf Gate Logistics, Hamad Port", kind: "service", lat: 25.03, lon: 51.588, where: "land", tab: "suppliers", detail: "Freight forwarder and customs broker · inspection slots, trucks and delivery slots to the DCs" },

  { id: "AC-1004", name: "Pearl Hospitality Group hotels, West Bay", kind: "b2b", lat: 25.3195, lon: 51.534, where: "land", tab: "accounts", detail: "Four hotels in West Bay and Lusail · weekly dry goods, 45 days credit · rice order 88-41260 delayed" },
  { id: "AC-1006", name: "Al Sadd Catering Services", kind: "b2b", lat: 25.2905, lon: 51.4935, where: "land", tab: "accounts", detail: "Twice-weekly delivery, 30 days credit · rice short on order 88-41263" },
  { id: "AC-1013", name: "Corniche Bay Hotels", kind: "b2b", lat: 25.2985, lon: 51.516, where: "land", tab: "accounts", detail: "3 hotels · daily fresh delivery at 06:00 in a 2 °C van · 45 days credit" },
  { id: "AC-1015", name: "Al Wakrah Beach Resort", kind: "b2b", lat: 25.15, lon: 51.608, where: "land", tab: "accounts", detail: "Twice-weekly delivery · 30 days credit · Grace Achieng, Executive Chef" },
  { id: "AC-1017", name: "Gulf Camp Catering camps, Ras Laffan", kind: "b2b", lat: 25.88, lon: 51.525, where: "land", tab: "accounts", detail: "6 camps in Ras Laffan Industrial City · 18,000 meals a day · 3 trucks loading for order 88-41311" },
  { id: "AC-1018", name: "Mesaieed Camp Services", kind: "b2b", lat: 24.97, lon: 51.535, where: "land", tab: "accounts", detail: "Camps in Mesaieed Industrial City · weekly delivery · 40 of 160 cooking-oil tins short" },
  { id: "AC-1019", name: "Dukhan Field Services Catering camps", kind: "b2b", lat: 25.38, lon: 50.82, where: "land", tab: "accounts", detail: "3 field camps · 5,200 meals a day · weekly delivery to Dukhan" },
  { id: "AC-1028", name: "Al Najada Restaurants Group, Souq Waqif", kind: "b2b", lat: 25.2875, lon: 51.533, where: "land", tab: "accounts", detail: "8 restaurants around Souq Waqif · daily fresh drops before 09:00 · order 88-41398 picking" },
  { id: "AC-1032", name: "Simaisma Beach Camps", kind: "b2b", lat: 25.572, lon: 51.48, where: "land", tab: "accounts", detail: "Winter camps, 40 tents · weekly water, charcoal and dry goods · 1 November to 30 April" },
];

const sites = [...stores, ...places];

// The routes: container and reefer hauls into the DCs, the DC shuttles and B2B runs out to the stores and customers,
// the fresh runs from the farms, home and express delivery in Doha (QNBN's road segments where they fit), the shipping
// lanes into Hamad Port and the air-freight approaches to Hamad International Airport. Paths are [lon, lat].
const routes = [
  { id: "port-dc", name: "Hamad Port → Birkat Al Awamer DC", kind: "container haul", where: "land", flow: true, path: [[51.618, 25.027], [51.612, 25.037], [51.595, 25.042], [51.57, 25.05], [51.545, 25.06], [51.52, 25.07], [51.505, 25.08], [51.491, 25.086]] },
  { id: "port-fdc", name: "Hamad Port → G-Ring → fresh DC (reefers)", kind: "cold chain haul", where: "land", flow: true, path: [[51.618, 25.027], [51.612, 25.037], [51.595, 25.045], [51.57, 25.065], [51.545, 25.09], [51.52, 25.115], [51.5, 25.14], [51.48, 25.16], [51.465, 25.175], [51.447, 25.189]] },
  { id: "salwa-road", name: "Abu Samra → Salwa Road → fresh DC", kind: "cold chain haul", where: "land", flow: true, path: [[50.856, 24.756], [50.9, 24.84], [50.98, 24.93], [51.07, 25.0], [51.17, 25.075], [51.25, 25.13], [51.335, 25.185], [51.38, 25.195], [51.42, 25.198], [51.447, 25.189]] },
  { id: "orbital", name: "Orbital Highway: Birkat Al Awamer → Al Khor → Ras Laffan", kind: "logistics road", where: "land", flow: true, path: [[51.491, 25.086], [51.46, 25.105], [51.42, 25.14], [51.39, 25.18], [51.37, 25.23], [51.36, 25.28], [51.362, 25.33], [51.375, 25.39], [51.385, 25.45], [51.41, 25.52], [51.44, 25.59], [51.465, 25.645], [51.488, 25.6745], [51.5, 25.74], [51.515, 25.81], [51.525, 25.88]] },
  { id: "dc-doha", name: "DC shuttle: Birkat Al Awamer → Al Thumama → Corniche → West Bay", kind: "delivery route", where: "land", flow: true, path: [[51.491, 25.086], [51.495, 25.11], [51.505, 25.14], [51.515, 25.17], [51.525, 25.2], [51.53, 25.22], [51.532, 25.2354], [51.53, 25.26], [51.5262, 25.2858], [51.526, 25.29], [51.522, 25.2945], [51.516, 25.299], [51.515, 25.305], [51.516, 25.31], [51.52, 25.314], [51.525, 25.318], [51.526, 25.323]] },
  { id: "dc-wakrah", name: "DC shuttle: Birkat Al Awamer → Al Wukair → Al Wakrah", kind: "delivery route", where: "land", flow: true, path: [[51.491, 25.086], [51.5, 25.105], [51.51, 25.125], [51.518, 25.1445], [51.54, 25.152], [51.56, 25.16], [51.58, 25.163], [51.596, 25.159]] },
  { id: "dc-mesaieed", name: "Birkat Al Awamer → Mesaieed → Sealine", kind: "delivery route", where: "land", path: [[51.491, 25.086], [51.5, 25.06], [51.515, 25.035], [51.53, 25.01], [51.547, 24.993], [51.54, 24.975], [51.53, 24.95], [51.52, 24.92], [51.51, 24.89], [51.505, 24.865]] },
  { id: "hia-fdc", name: "Airport cargo terminal → Old Airport → fresh DC", kind: "cargo haul", where: "land", flow: true, path: [[51.615, 25.26], [51.6, 25.265], [51.585, 25.262], [51.5625, 25.2525], [51.545, 25.245], [51.532, 25.2354], [51.515, 25.236], [51.4955, 25.2365], [51.48, 25.225], [51.465, 25.215], [51.447, 25.189]] },
  { id: "fdc-b2b", name: "Fresh DC → Al Sadd → Souq Waqif → Corniche hotels", kind: "cold chain delivery", where: "land", flow: true, path: [[51.447, 25.189], [51.465, 25.215], [51.4955, 25.2365], [51.498, 25.26], [51.4985, 25.2835], [51.511, 25.287], [51.526, 25.2858], [51.533, 25.2875], [51.528, 25.291], [51.522, 25.2955], [51.516, 25.2985]] },
  { id: "ia-rayyan", name: "Home delivery: Industrial Area → Al Waab → Muaither", kind: "home delivery", where: "land", path: [[51.438, 25.193], [51.432, 25.22], [51.43, 25.24], [51.445, 25.255], [51.4635, 25.2665], [51.45, 25.276], [51.44, 25.286], [51.4305, 25.2905], [51.424, 25.293], [51.41, 25.285], [51.399, 25.2765]] },
  { id: "locker-run", name: "Locker van: DECC → Msheireb → Education City", kind: "parcel delivery", where: "land", path: [[51.5277, 25.3229], [51.525, 25.318], [51.52, 25.314], [51.516, 25.31], [51.515, 25.305], [51.516, 25.299], [51.522, 25.2945], [51.526, 25.29], [51.5257, 25.2828], [51.512, 25.283], [51.49, 25.281], [51.465, 25.283], [51.445, 25.287], [51.435, 25.302], [51.4256, 25.3167]] },
  { id: "pearl-express", name: "Lusail Boulevard → The Pearl", kind: "home delivery", where: "land", path: [[51.5, 25.4158], [51.505, 25.4], [51.512, 25.385], [51.521, 25.3755], [51.53, 25.3725], [51.54, 25.3725], [51.549, 25.371], [51.55, 25.37]] },
  { id: "fresh-north", name: "Fresh run: Al Khor → Lusail → Umm Salal → fresh DC", kind: "supply run", where: "land", flow: true, via: ["-LUS-KH-01", "LUS-RY-01", "-IA-RY-01"] },
  { id: "greens-run", name: "Greens run: Al Shahaniya → Al Rayyan → fresh DC", kind: "supply run", where: "land", via: ["-RY-SH-01", "-IA-RY-01"] },
  { id: "dukhan-road", name: "Dukhan Road: Industrial Area → Al Shahaniya → Dukhan", kind: "delivery route", where: "land", via: ["IA-RY-01", "RY-SH-01", "SH-DK-01"] },
  { id: "lusail-expressway", name: "Lusail Expressway: Lusail → West Bay", kind: "express delivery", where: "land", flow: true, via: ["LUS-WB-02"] },
  { id: "c-ring", name: "Al Sadd → Msheireb → Corniche → Katara", kind: "express delivery", where: "land", via: ["-MS-SADD-01", "-WB-MS-01", "WB-KAT-01"] },
  { id: "gharrafa", name: "Al Rayyan → Al Gharrafa → Al Duhail", kind: "express delivery", where: "land", via: ["RY-GHR-01", "GHR-DUH-01"] },
  { id: "waab", name: "Al Rayyan → Al Waab → West Bay", kind: "express delivery", where: "land", via: ["RY-WB-01"] },
  { id: "wakrah-airport", name: "Al Wakrah → Airport → Old Airport", kind: "express delivery", where: "land", via: ["-HIA-WK-01", "HIA-OAP-01"] },
  { id: "lane-hormuz", name: "Container lane: Strait of Hormuz → Hamad Port", kind: "shipping lane", where: "sea", path: [[53.2, 26.3], [52.8, 26.05], [52.35, 25.85], [52.05, 25.55], [51.85, 25.3], [51.74, 25.12], [51.69, 25.03], [51.655, 25.01], [51.635, 25.011], [51.618, 25.0135]] },
  { id: "lane-feeder", name: "Reefer feeder: Jebel Ali → Hamad Port", kind: "shipping lane", where: "sea", path: [[53.2, 24.95], [52.75, 24.98], [52.3, 25.0], [51.95, 25.0], [51.75, 25.0], [51.68, 25.005], [51.64, 25.0105], [51.618, 25.0135]] },
  { id: "air-south", name: "Air freight from Nairobi: approach to HIA", kind: "flight path", where: "air", path: [[50.45, 24.4], [51.0, 24.62], [51.45, 24.85], [51.68, 25.02], [51.655, 25.12], [51.638, 25.164], [51.622, 25.206], [51.606, 25.248], [51.597, 25.272], [51.59, 25.29]] },
  { id: "air-north", name: "Air freight from Europe and the Levant: approach to HIA", kind: "flight path", where: "air", path: [[50.45, 26.95], [50.95, 26.45], [51.45, 25.95], [51.8, 25.55], [51.88, 25.3], [51.8, 25.15], [51.7, 25.08], [51.655, 25.12], [51.638, 25.164], [51.622, 25.206], [51.606, 25.248], [51.59, 25.29]] },
  { id: "air-out", name: "Departures from HIA", kind: "flight path", where: "air", path: [[51.639, 25.238], [51.623, 25.28], [51.605, 25.33], [51.58, 25.4], [51.55, 25.55], [51.4, 25.9], [51.1, 26.4], [50.75, 26.9]] },
];

// What moves: container ships and a reefer feeder into Hamad Port, freighters on approach, Gulf Gate Logistics' boxes to
// the DC, reefers in from Abu Samra, the DC shuttles and B2B trucks, the fresh runs, and the vans and riders carrying
// today's online orders (the orders tab).
const movers = [
  { id: "mv-gulf-meridian", label: "MV Gulf Meridian · 2,800 TEU", kind: "container-ship", route: "lane-hormuz", minutes: 150, offset: 0.12, back: true },
  { id: "mv-najma-express", label: "MV Najma Express · 1,900 TEU", kind: "container-ship", route: "lane-hormuz", minutes: 150, offset: 0.62, back: true },
  { id: "mv-dana-reefer", label: "MV Dana Reefer · Jebel Ali", kind: "reefer-vessel", route: "lane-feeder", minutes: 120, offset: 0.35, back: true },
  { id: "af-nbo", label: "Freighter NBO→DOH · avocados", kind: "aircraft", route: "air-south", minutes: 28, offset: 0.25 },
  { id: "af-bey", label: "Freighter BEY→DOH · figs", kind: "aircraft", route: "air-north", minutes: 34, offset: 0.1, record: "SU-317", tab: "suppliers" },
  { id: "af-mxp", label: "Freighter MXP→DOH · leather", kind: "aircraft", route: "air-north", minutes: 34, offset: 0.6, record: "SU-329", tab: "suppliers" },
  { id: "af-out", label: "Freighter DOH→IST · departing", kind: "aircraft", route: "air-out", minutes: 22, offset: 0.4 },
  { id: "gg-07", label: "Gulf Gate GG-07 · 40 ft box", kind: "truck", route: "port-dc", minutes: 14, offset: 0, back: true },
  { id: "gg-11", label: "Gulf Gate GG-11 · 40 ft box", kind: "truck", route: "port-dc", minutes: 14, offset: 0.35, back: true },
  { id: "gg-15", label: "Gulf Gate GG-15 · 40 ft box", kind: "truck", route: "port-dc", minutes: 14, offset: 0.7, back: true },
  { id: "gg-12", label: "Reefer GG-12 · chilled lamb", kind: "reefer-truck", route: "port-fdc", minutes: 18, offset: 0.2, back: true },
  { id: "rf-jordan", label: "Reefer · Jordan Valley Fresh", kind: "reefer-truck", route: "salwa-road", minutes: 45, offset: 0.15 },
  { id: "rf-muscat", label: "Reefer · Muscat Bay Seafood", kind: "reefer-truck", route: "salwa-road", minutes: 45, offset: 0.5 },
  { id: "tr-dates", label: "Dates truck · 18 pallets", kind: "truck", route: "salwa-road", minutes: 45, offset: 0.8 },
  { id: "b2b-41311", label: "B2B 88-41311 · Ras Laffan", kind: "truck", route: "orbital", minutes: 60, offset: 0.1, record: "88-41311", tab: "orders" },
  { id: "sh-ba21", label: "DC shuttle BA-21 · Al Khor", kind: "truck", route: "orbital", minutes: 60, offset: 0.55, back: true },
  { id: "sh-ba12", label: "DC shuttle BA-12 · Doha", kind: "truck", route: "dc-doha", minutes: 26, offset: 0.2, back: true },
  { id: "b2b-41329", label: "B2B 88-41329 · schools", kind: "truck", route: "dc-doha", minutes: 26, offset: 0.7, back: true, record: "88-41329", tab: "orders" },
  { id: "sh-ba07", label: "DC shuttle BA-07 · Al Wakrah", kind: "truck", route: "dc-wakrah", minutes: 16, offset: 0.4, back: true },
  { id: "b2b-41384", label: "B2B 88-41384 · Mesaieed camps", kind: "truck", route: "dc-mesaieed", minutes: 20, offset: 0.3, back: true, record: "88-41384", tab: "orders" },
  { id: "rf-avocados", label: "Reefer · Kenyan avocados", kind: "reefer-truck", route: "hia-fdc", minutes: 18, offset: 0.5, back: true },
  { id: "cv-41293", label: "Chilled van · 88-41293", kind: "reefer-van", route: "fdc-b2b", minutes: 18, offset: 0.15, back: true, record: "88-41293", tab: "orders" },
  { id: "cv-41398", label: "Chilled van · 88-41398", kind: "reefer-van", route: "fdc-b2b", minutes: 18, offset: 0.65, back: true, record: "88-41398", tab: "orders" },
  { id: "dl-14", label: "Van DL-14 · 88-41290", kind: "delivery-van", route: "ia-rayyan", minutes: 14, offset: 0.1, back: true, record: "88-41290", tab: "orders" },
  { id: "dl-22", label: "Van DL-22 · 88-41429", kind: "delivery-van", route: "ia-rayyan", minutes: 14, offset: 0.6, back: true, record: "88-41429", tab: "orders" },
  { id: "lk-2", label: "Locker van LK-2 · 3 stations", kind: "delivery-van", route: "locker-run", minutes: 20, offset: 0.3, back: true },
  { id: "ps-41297", label: "Personal shopper · 88-41297", kind: "delivery-van", route: "pearl-express", minutes: 10, offset: 0.2, back: true, record: "88-41297", tab: "orders" },
  { id: "fish-alkhor", label: "Fish truck · Al Khor catch", kind: "reefer-truck", route: "fresh-north", minutes: 40, offset: 0.05 },
  { id: "milk-tanker", label: "Milk tanker · Gulf Fresh", kind: "tanker-truck", route: "fresh-north", minutes: 40, offset: 0.45 },
  { id: "greens-truck", label: "Greens truck · Al Shahaniya", kind: "reefer-truck", route: "greens-run", minutes: 22, offset: 0.3 },
  { id: "dk-camps", label: "DC truck · Dukhan camps", kind: "truck", route: "dukhan-road", minutes: 45, offset: 0.25, back: true },
  { id: "ex-41305", label: "Express 88-41305 · late", kind: "delivery-van", route: "lusail-expressway", minutes: 12, offset: 0.3, back: true, record: "88-41305", tab: "orders" },
  { id: "qn-rider", label: "QuickNest rider · 30 min", kind: "motorbike", route: "lusail-expressway", minutes: 12, offset: 0.75, back: true },
  { id: "r-118", label: "Rider R-118 · 88-41420", kind: "motorbike", route: "c-ring", minutes: 12, offset: 0.2, back: true, record: "88-41420", tab: "orders" },
  { id: "ex-41302", label: "Express 88-41302 · Al Sadd", kind: "delivery-van", route: "c-ring", minutes: 12, offset: 0.65, back: true, record: "88-41302", tab: "orders" },
  { id: "dl-31", label: "Van DL-31 · 88-41411", kind: "delivery-van", route: "gharrafa", minutes: 10, offset: 0.4, back: true, record: "88-41411", tab: "orders" },
  { id: "r-207", label: "Rider R-207 · 88-41320", kind: "motorbike", route: "waab", minutes: 11, offset: 0.5, back: true, record: "88-41320", tab: "orders" },
  { id: "ex-41252", label: "Express 88-41252 · Al Wakrah", kind: "delivery-van", route: "wakrah-airport", minutes: 13, offset: 0.3, back: true, record: "88-41252", tab: "orders" },
];

// Areas: the container terminal, the logistics park, the Industrial Area, the express delivery area, the dark stores'
// 30-minute circles and the customs truck park at Abu Samra. Rings are [lon, lat], closed.
const zones = [
  { id: "z-hamad-port", name: "Hamad Port container terminal", kind: "port", color: "#ffffff", ring: [[51.604, 25.018], [51.62, 25.016], [51.634, 25.019], [51.634, 25.038], [51.604, 25.038], [51.604, 25.018]] },
  { id: "z-birkat", name: "Birkat Al Awamer logistics park", kind: "logistics park", color: "#3fa9ff", ring: [[51.465, 25.06], [51.515, 25.06], [51.52, 25.1], [51.47, 25.105], [51.465, 25.06]] },
  { id: "z-industrial", name: "Industrial Area", kind: "industrial area", color: "#8c9eff", ring: [[51.4, 25.165], [51.465, 25.165], [51.47, 25.215], [51.405, 25.22], [51.4, 25.165]] },
  { id: "z-express", name: "Express 2-hour delivery area", kind: "delivery area", color: "#00f5f0", ring: [[51.39, 25.15], [51.62, 25.15], [51.64, 25.28], [51.56, 25.44], [51.48, 25.47], [51.38, 25.43], [51.33, 25.33], [51.34, 25.22], [51.39, 25.15]] },
  { id: "z-qc-sadd", name: "30-minute quick commerce, Al Sadd dark store", kind: "delivery area", color: "#00f5f0", ring: [[51.5273, 25.28], [51.5233, 25.2936], [51.5124, 25.3035], [51.4975, 25.3071], [51.4826, 25.3035], [51.4717, 25.2936], [51.4677, 25.28], [51.4717, 25.2664], [51.4826, 25.2565], [51.4975, 25.2529], [51.5124, 25.2565], [51.5233, 25.2664], [51.5273, 25.28]] },
  { id: "z-qc-lusail", name: "30-minute quick commerce, Lusail dark store", kind: "delivery area", color: "#00f5f0", ring: [[51.5218, 25.448], [51.5178, 25.4616], [51.5069, 25.4715], [51.492, 25.4751], [51.4771, 25.4715], [51.4662, 25.4616], [51.4622, 25.448], [51.4662, 25.4344], [51.4771, 25.4245], [51.492, 25.4209], [51.5069, 25.4245], [51.5178, 25.4344], [51.5218, 25.448]] },
  { id: "z-abu-samra", name: "Abu Samra customs truck park", kind: "border", color: "#ffffff", ring: [[50.852, 24.752], [50.878, 24.756], [50.878, 24.775], [50.86, 24.775], [50.852, 24.752]] },
];

export default { views, kinds, sites, routes, movers, zones };
