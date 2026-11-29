// Healthcare (Al Thuraya Medical Centre): its live map, the value chain on Azure Maps (server/edition-map.js reads it).
// The main campus in Al Sadd as a 3D twin, building by building: the clinics, imaging, theatres, sterile services, the
// lab and blood bank, the pharmacies and the plant rooms, with the devices the alarms name where they stand. Around it the
// satellite clinics in Lusail, The Pearl and Al Wakrah, the ambulance stations and patient transport on the roads, the
// central medical store and clinical engineering workshop, the suppliers, the pharma cold chain from HIA and Hamad Port,
// and the corporate clients whose staff come for their medicals. Places are approximate and checked against Qatar's real
// coastline (server/network-geo.js); the organisation, its sites, vendors and clients are demonstration data.

const views = [
  { id: "qatar", label: "All Qatar · the care network", center: [51.3, 25.33], zoom: 8.5, pitch: 30, bearing: 0 },
  { id: "doha", label: "Doha · hospital and clinics", center: [51.525, 25.29], zoom: 11.2, pitch: 45, bearing: -15 },
  { id: "campus", label: "Main campus · 3D twin", center: [51.4895, 25.2838], zoom: 16.3, pitch: 58, bearing: -20 },
  { id: "imaging", label: "Imaging, theatres & CSSD", center: [51.4872, 25.2838], zoom: 17, pitch: 62, bearing: 25 },
  { id: "supply", label: "Supply chain · the south", center: [51.54, 25.13], zoom: 10.3, pitch: 40, bearing: 10 },
  { id: "north", label: "Lusail & The Pearl", center: [51.53, 25.385], zoom: 13.2, pitch: 50, bearing: 20 },
];

const kinds = {
  hospital: { label: "Hospital", color: "#f472b6", beam: true },
  satellite: { label: "Satellite clinic", color: "#22d3ee", beam: true },
  clinic: { label: "Clinic or department", color: "#60a5fa", beam: false },
  emergency: { label: "Emergency & ambulance station", color: "#f8fafc", beam: false },
  imaging: { label: "Imaging (MRI, CT, X-ray)", color: "#a78bfa", beam: false },
  device: { label: "Medical device", color: "#a3e635", beam: false },
  coldchain: { label: "Medicine & vaccine fridges", color: "#2dd4bf", beam: false },
  lab: { label: "Lab & blood bank", color: "#e879f9", beam: false },
  pharmacy: { label: "Pharmacy & medical store", color: "#4ade80", beam: false },
  plant: { label: "Medical gases & plant", color: "#fde047", beam: false },
  service: { label: "Engineering & service depot", color: "#fb923c", beam: false },
  partner: { label: "Supplier, partner or client", color: "#cbd5e1", beam: false },
};

// The main campus in Al Sadd, on the C-Ring: one site per department or device, about 45 m apart, so the 3D view reads
// building by building (imaging and theatres west, the tower in the middle, outpatients and women's and children's east).
const campus = [
  // Main tower: wards and ICU.
  { id: "ATMC-MAIN", name: "Al Thuraya Medical Centre · main tower", kind: "hospital", lat: 25.284, lon: 51.4893, where: "land", detail: "220 beds, ICU, six theatres and 24/7 emergency care; 9 floors and 6,850 connected devices on the twin" },
  { id: "V-ICU-06", name: "Ventilator V-ICU-06 · ICU", kind: "device", lat: 25.2848, lon: 51.48885, where: "land", tab: "devices", detail: "Gulf Respiratory Care; oxygen cell replaced at the PPM" },
  { id: "V-ICU-01", name: "Ventilator V-ICU-01 · ICU", kind: "device", lat: 25.2852, lon: 51.4893, where: "land", tab: "devices", detail: "Gulf Respiratory Care; checked at every readiness round" },
  { id: "IP-ICU-14", name: "Infusion pump IP-ICU-14 · ICU", kind: "device", lat: 25.2848, lon: 51.48975, where: "land", tab: "devices", detail: "Arabian Infusion Systems; battery at 71% of its design capacity" },
  { id: "WF-4B", name: "Ward medicine fridge WF-4B · Ward 4B", kind: "coldchain", lat: 25.2832, lon: 51.48885, where: "land", tab: "devices", detail: "Gulf Cold Chain Equipment; door-open alarms go to the ward team first" },
  { id: "IP-6A-03", name: "Infusion pump IP-6A-03 · Ward 6A", kind: "device", lat: 25.2832, lon: 51.48975, where: "land", tab: "devices", detail: "Arabian Infusion Systems; battery packs from the biomedical store" },
  // Emergency Department and its ambulance bay (south-east, on the C-Ring).
  { id: "CL-01", name: "Emergency Department & ambulance bay", kind: "emergency", lat: 25.2812, lon: 51.49155, where: "land", tab: "clinics", detail: "24/7 emergency care; the ambulance bay takes transfers and the patient transport fleet" },
  { id: "CT-2", name: "CT-2 (64-slice) · Emergency Department", kind: "imaging", lat: 25.282, lon: 51.492, where: "land", tab: "devices", detail: "Emergency CT beside resus; studies go straight to PACS for reporting" },
  { id: "V-ED-02", name: "Ventilator V-ED-02 · ED resus", kind: "device", lat: 25.2808, lon: 51.49245, where: "land", tab: "devices", detail: "Gulf Respiratory Care; oxygen cell calibrated at every readiness check" },
  // Imaging centre (south-west): two MRI, CT and X-ray, with the plant room under them.
  { id: "CL-07", name: "Imaging (MRI and CT)", kind: "imaging", lat: 25.282, lon: 51.48705, where: "land", tab: "clinics", detail: "07:00-23:00; urgent and inpatient scans first, outpatients told before they travel" },
  { id: "MRI-1", name: "MRI-1 (3 T) · serial MR3-0457", kind: "imaging", lat: 25.2828, lon: 51.4866, where: "land", tab: "devices", detail: "Meridian full-service contract FSC-MRI-23-071; helium level and cold head read remotely" },
  { id: "MRI-2", name: "MRI-2 (1.5 T)", kind: "imaging", lat: 25.2828, lon: 51.4875, where: "land", tab: "devices", detail: "Meridian Medical Imaging; takes MRI-1's urgent scans and extra evening lists" },
  { id: "CT-1", name: "CT-1 (128-slice)", kind: "imaging", lat: 25.2812, lon: 51.4866, where: "land", tab: "devices", detail: "Meridian Medical Imaging; contrast studies, chilled water from the imaging plant room" },
  { id: "XR-1", name: "X-ray room XR-1 (digital)", kind: "imaging", lat: 25.2812, lon: 51.4875, where: "land", tab: "devices", detail: "Meridian Medical Imaging; images to PACS for reporting" },
  { id: "CL-33", name: "X-ray & Ultrasound", kind: "imaging", lat: 25.2808, lon: 51.48795, where: "land", tab: "clinics", detail: "X-ray 24/7, ultrasound 07:00-23:00" },
  { id: "CH-MRI-1", name: "MRI-1 chiller CH-MRI-1 · imaging plant room", kind: "plant", lat: 25.2832, lon: 51.48705, where: "land", tab: "devices", detail: "Basement plant room; cools MRI-1's cold head, with a backup chilled-water loop" },
  { id: "IM-STORE", name: "Imaging store · contrast media", kind: "pharmacy", lat: 25.2824, lon: 51.48795, where: "land", tab: "inventory", record: "IM-GAD-10", detail: "Gadolinium and iodinated contrast and CT injector kits, from Doha Pharma Distribution" },
  // Theatres, day surgery, endoscopy and sterile services (north-west).
  { id: "AN-T1", name: "Anaesthesia machine AN-T1 · Theatre 1", kind: "device", lat: 25.284, lon: 51.4866, where: "land", tab: "devices", detail: "Gulf Anaesthesia Systems; leak test before every list" },
  { id: "AN-T6", name: "Anaesthesia machine AN-T6 · Theatre 6", kind: "device", lat: 25.284, lon: 51.4875, where: "land", tab: "devices", detail: "Gulf Anaesthesia Systems; absorber seal kits from the biomedical store" },
  { id: "CL-08", name: "Day Surgery Unit", kind: "clinic", lat: 25.2848, lon: 51.48705, where: "land", tab: "clinics", detail: "06:30-20:00: cataract and short-stay lists beside the six main theatres" },
  { id: "CL-16", name: "Endoscopy Suite", kind: "clinic", lat: 25.2856, lon: 51.4866, where: "land", tab: "clinics", detail: "Three rooms, 07:00-19:00; scopes reprocessed on the washer-disinfectors next door" },
  { id: "EWD-1", name: "Endoscope washer-disinfector EWD-1", kind: "device", lat: 25.286, lon: 51.48795, where: "land", tab: "devices", detail: "Doha Endoscopy Services" },
  { id: "EWD-2", name: "Endoscope washer-disinfector EWD-2", kind: "device", lat: 25.2856, lon: 51.4875, where: "land", tab: "devices", detail: "Doha Endoscopy Services; detergent dosing pump from the biomedical store" },
  { id: "ST-03", name: "Steriliser ST-03 · Sterile Services", kind: "device", lat: 25.286, lon: 51.48705, where: "land", tab: "devices", detail: "Doha Sterile Solutions; a door seal gasket held for it in the biomedical store" },
  { id: "ST-07", name: "Steriliser ST-07 (steam, 8 trays) · Sterile Services", kind: "device", lat: 25.2864, lon: 51.4866, where: "land", tab: "devices", detail: "Doha Sterile Solutions; Bowie-Dick test every morning" },
  { id: "ST-05", name: "Steriliser ST-05 (steam, 6 trays) · Sterile Services", kind: "device", lat: 25.2864, lon: 51.4875, where: "land", tab: "devices", detail: "Doha Sterile Solutions; theatre instrument sets overnight" },
  { id: "ST-01", name: "Steriliser ST-01 (steam, 6 trays) · Sterile Services", kind: "device", lat: 25.2868, lon: 51.48705, where: "land", tab: "devices", detail: "Doha Sterile Solutions" },
  // Medical gases (north).
  { id: "GAS-AIR-2", name: "Medical air compressor MA-2 · gas plant room", kind: "plant", lat: 25.286, lon: 51.48885, where: "land", tab: "devices", detail: "Gulf Medical Gases; duty and standby with MA-1, the dryer's dew point watched" },
  { id: "GAS-O2-VIE", name: "Medical oxygen VIE tank · gas compound", kind: "plant", lat: 25.2868, lon: 51.48885, where: "land", tab: "devices", detail: "Filled every 5 days by Gulf Medical Gases' tanker; reserve manifold of 2 × 12 cylinders" },
  // Laboratory and blood bank.
  { id: "CL-32", name: "Laboratory (phlebotomy)", kind: "lab", lat: 25.282, lon: 51.4893, where: "land", tab: "clinics", detail: "06:30-22:00; samples from the satellite clinics arrive by courier" },
  { id: "BB-01", name: "Blood bank fridge BB-01 (2-6 °C)", kind: "lab", lat: 25.2816, lon: 51.48885, where: "land", tab: "devices", detail: "Al Khaleej Lab Systems" },
  { id: "FZ-01", name: "Plasma freezer FZ-01 (−30 °C)", kind: "lab", lat: 25.2816, lon: 51.4893, where: "land", tab: "devices", detail: "Al Khaleej Lab Systems" },
  { id: "BB-02", name: "Blood bank fridge BB-02 (2-6 °C)", kind: "lab", lat: 25.2816, lon: 51.48975, where: "land", tab: "devices", detail: "Al Khaleej Lab Systems; condenser clean booked with the PPM" },
  // Central and outpatient pharmacy (south, by the entrance).
  { id: "CR-01", name: "Pharmacy cold room CR-01 (walk-in)", kind: "coldchain", lat: 25.2812, lon: 51.4884, where: "land", tab: "devices", detail: "Twin compressors; 2-8 °C with about QAR 1.4 million of stock" },
  { id: "PH-03", name: "Medicine fridge PH-03 · central pharmacy", kind: "coldchain", lat: 25.2808, lon: 51.48885, where: "land", tab: "devices", detail: "Vaccines and insulin, about QAR 64,000" },
  { id: "CP-VAC", name: "Central pharmacy vaccine store", kind: "pharmacy", lat: 25.2808, lon: 51.4893, where: "land", tab: "inventory", record: "VX-PCV", detail: "Programme, travel and antenatal vaccines for the clinics and the satellite clinics" },
  { id: "VF-05", name: "Vaccine fridge VF-05 (backup) · central pharmacy", kind: "coldchain", lat: 25.2812, lon: 51.48975, where: "land", tab: "devices", detail: "Backup fridge: quarantined doses on labelled shelves" },
  { id: "CL-34", name: "Outpatient Pharmacy", kind: "pharmacy", lat: 25.2808, lon: 51.4902, where: "land", tab: "clinics", detail: "07:00-23:00; WhatsApp refills delivered at home in Doha within 24 hours" },
  { id: "PH-01", name: "Medicine fridge PH-01 · outpatient pharmacy", kind: "coldchain", lat: 25.2812, lon: 51.49065, where: "land", tab: "devices", detail: "Gulf Cold Chain Equipment" },
  // Heart centre.
  { id: "CATH-1", name: "Cath lab CATH-1", kind: "imaging", lat: 25.282, lon: 51.49065, where: "land", tab: "devices", detail: "Meridian Medical Imaging; coronary angiography lists" },
  { id: "CL-31", name: "Cardiac Diagnostics", kind: "clinic", lat: 25.2824, lon: 51.4902, where: "land", tab: "clinics", detail: "Echocardiography, stress tests and Holter monitoring for Cardiology" },
  { id: "CL-05", name: "Cardiology", kind: "clinic", lat: 25.2828, lon: 51.49065, where: "land", tab: "clinics", detail: "Outpatients 08:00-18:00" },
  // Outpatient centre (east).
  { id: "CL-02", name: "Orthopaedics", kind: "clinic", lat: 25.2828, lon: 51.49155, where: "land", tab: "clinics", detail: "Outpatients 08:00-20:00" },
  { id: "CL-11", name: "Ophthalmology", kind: "clinic", lat: 25.2828, lon: 51.49245, where: "land", tab: "clinics", detail: "Outpatients 08:00-20:00; cataract surgery in the Day Surgery Unit" },
  { id: "CL-09", name: "Dermatology", kind: "clinic", lat: 25.2836, lon: 51.49155, where: "land", tab: "clinics", detail: "Outpatients 08:00-20:00" },
  { id: "CL-10", name: "ENT", kind: "clinic", lat: 25.2836, lon: 51.49245, where: "land", tab: "clinics", detail: "Outpatients 08:00-18:00" },
  { id: "VF-02", name: "Vaccine fridge VF-02 · Travel & Vaccination Clinic", kind: "coldchain", lat: 25.284, lon: 51.492, where: "land", tab: "devices", detail: "Meningococcal ACWY for Umrah travellers and the travel vaccines" },
  { id: "CL-18", name: "Endocrinology & Diabetes", kind: "clinic", lat: 25.2844, lon: 51.49155, where: "land", tab: "clinics", detail: "Outpatients 08:00-20:00" },
  { id: "CL-36", name: "Occupational Health", kind: "clinic", lat: 25.2844, lon: 51.49245, where: "land", tab: "clinics", detail: "07:00-15:00: pre-employment and fitness medicals for corporate clients across Qatar" },
  // Women's and children's building (north-east).
  { id: "CL-04", name: "Paediatrics", kind: "clinic", lat: 25.2852, lon: 51.492, where: "land", tab: "clinics", detail: "08:00-22:00; childhood vaccinations from VF-01" },
  { id: "VF-01", name: "Vaccine fridge VF-01 · Paediatrics", kind: "coldchain", lat: 25.2856, lon: 51.49155, where: "land", tab: "devices", detail: "Gulf Cold Chain Equipment; the 12-month clinic's doses" },
  { id: "VF-06", name: "Vaccine fridge VF-06 · Paediatrics", kind: "coldchain", lat: 25.2856, lon: 51.49245, where: "land", tab: "devices", detail: "Gulf Cold Chain Equipment; hinge and door gasket on the watch list" },
  { id: "CL-26", name: "Antenatal Clinic", kind: "clinic", lat: 25.2864, lon: 51.49155, where: "land", tab: "clinics", detail: "Women's Health, 08:00-20:00" },
  { id: "CL-28", name: "Breast Clinic", kind: "clinic", lat: 25.2864, lon: 51.49245, where: "land", tab: "clinics", detail: "Mammography MG-1 and ultrasound in the clinic, 08:00-16:00" },
  { id: "MG-1", name: "Mammography MG-1 (tomosynthesis)", kind: "imaging", lat: 25.2868, lon: 51.492, where: "land", tab: "devices", detail: "Meridian Medical Imaging; annual medical physics test with the PPM" },
  // Dialysis Unit (north).
  { id: "CL-19", name: "Dialysis Unit (22 stations)", kind: "clinic", lat: 25.286, lon: 51.48975, where: "land", tab: "clinics", detail: "06:00-24:00 in three shifts; wheelchair taxis bring patients from as far as Al Khor" },
  { id: "HD-07", name: "Haemodialysis machine HD-07", kind: "device", lat: 25.2864, lon: 51.4902, where: "land", tab: "devices", detail: "Arabian Dialysis Technologies; conductivity checked before every shift" },
];

// Around Qatar: the satellite clinics, ambulance stations, the Support Services Centre in Abu Hamour (central medical
// store, clinical engineering and the transport fleet), the vendors' service depots, the suppliers and the corporate
// clients whose staff come for their medicals.
const network = [
  { id: "CL-38", name: "Lusail Satellite Clinic", kind: "satellite", lat: 25.3858, lon: 51.529, where: "land", tab: "clinics", detail: "Lusail Marina District, 08:00-22:00: family medicine for Lusail and the north" },
  { id: "CL-40", name: "The Pearl Family Clinic", kind: "satellite", lat: 25.3712, lon: 51.553, where: "land", tab: "clinics", detail: "Porto Arabia, The Pearl, 09:00-21:00" },
  { id: "CL-39", name: "Al Wakrah Satellite Clinic", kind: "satellite", lat: 25.17, lon: 51.605, where: "land", tab: "clinics", detail: "Near the old souq, 08:00-22:00: family medicine and vaccinations for the south" },
  { id: "VF-03", name: "Vaccine fridge VF-03 · Al Wakrah Satellite Clinic", kind: "coldchain", lat: 25.1696, lon: 51.6044, where: "land", tab: "devices", detail: "Gulf Cold Chain Equipment; wireless probe TP-0455" },
  { id: "AMB-LUS", name: "Ambulance station · Lusail", kind: "emergency", lat: 25.4125, lon: 51.501, where: "land", detail: "Patient transport for the north: an ambulance and a wheelchair taxi on standby" },
  { id: "AMB-WAK", name: "Ambulance station · Al Wakrah", kind: "emergency", lat: 25.179, lon: 51.593, where: "land", detail: "Patient transport for the south: Al Wakrah, Al Wukair and Mesaieed" },
  { id: "HMC", name: "Hamad Medical City (HMC)", kind: "hospital", lat: 25.293, lon: 51.502, where: "land", detail: "Public referral partner: transfers, and mutual-aid loans of consumables from HMC's central stores" },
  { id: "SSC-CMS", name: "Central medical store · Support Services Centre", kind: "pharmacy", lat: 25.2365, lon: 51.4955, where: "land", tab: "inventory", record: "CS-STAP-60B", detail: "Abu Hamour: consumables for the theatres, wards and satellite clinics, with daily runs to the campus" },
  { id: "SSC-BME", name: "Clinical engineering workshop & biomedical store", kind: "service", lat: 25.2372, lon: 51.4962, where: "land", depot: true, tab: "inventory", record: "BM-ST-SEAL", detail: "On-call biomedical engineers with common spares; about 20 minutes to the main campus at night" },
  { id: "SSC-FLEET", name: "Patient transport fleet base", kind: "emergency", lat: 25.2358, lon: 51.4965, where: "land", detail: "Ambulances, wheelchair taxis, store vans and the pharmacy's delivery vans" },
  { id: "MMI", name: "Meridian Medical Imaging · Doha service centre", kind: "service", lat: 25.193, lon: 51.43, where: "land", depot: true, detail: "MRI and CT field engineers, spares and liquid helium (2 dewars of 250 L in Doha)" },
  { id: "GCC", name: "Gulf Cold Chain Equipment · service centre", kind: "service", lat: 25.15, lon: 51.56, where: "land", depot: true, detail: "Fridge, freezer and cold-room engineers; temperature probes and compressor relays" },
  { id: "GMS", name: "Gulf MedSupply Trading · Doha warehouse", kind: "partner", lat: 25.1, lon: 51.5, where: "land", detail: "Surgical consumables at contract price: stapler reloads, trocars, gloves and drapes" },
  { id: "DPD", name: "Doha Pharma Distribution · cold-chain warehouse", kind: "partner", lat: 25.205, lon: 51.445, where: "land", detail: "Contrast media and medicines for the central pharmacy and the imaging store" },
  { id: "GMG", name: "Gulf Medical Gases · Mesaieed filling plant", kind: "plant", lat: 24.99, lon: 51.545, where: "land", detail: "Liquid oxygen for the campus VIE tank, every 5 days by road tanker" },
  { id: "HIA-CARGO", name: "HIA cargo terminal · pharma cold chain", kind: "partner", lat: 25.255, lon: 51.625, where: "land", detail: "Vaccines and temperature-sensitive medicines arrive by air freight" },
  { id: "AC-1031", name: "Gulf Quay Stevedoring WLL · Hamad Port", kind: "partner", lat: 25.03, lon: 51.615, where: "land", tab: "accounts", detail: "Staff plan: crews at Hamad Port, annual fitness medicals every March" },
  { id: "AC-1034", name: "Doha Aviation Ground Services WLL · HIA", kind: "partner", lat: 25.268, lon: 51.617, where: "land", tab: "accounts", detail: "Staff plan: shift workers at Hamad International Airport, evening slots preferred" },
  { id: "AC-1024", name: "Mesaieed Fabrication & Engineering WLL", kind: "partner", lat: 24.97, lon: 51.555, where: "land", tab: "accounts", detail: "Staff plan: 26 pre-employment medicals in Occupational Health (AP-26-48291)" },
  { id: "AC-1032", name: "Dukhan Oilfield Catering WLL", kind: "partner", lat: 25.42, lon: 50.79, where: "land", tab: "accounts", detail: "Staff plan: rotational staff from Dukhan, booked on their days off" },
  { id: "AC-1029", name: "Al Khor Aggregates & Quarrying WLL", kind: "partner", lat: 25.66, lon: 51.43, where: "land", tab: "accounts", detail: "Staff plan: quarry staff from Al Khor; work injuries billed to the employer" },
  { id: "AC-1025", name: "Al Rayyan Schools Group", kind: "partner", lat: 25.293, lon: 51.425, where: "land", tab: "accounts", detail: "Staff plan for teachers and their families" },
];

const sites = [...campus, ...network];

// Routes ([lon, lat]): patient transport and clinic runs on the roads, the supply and cold chains, a shipping lane into
// Hamad Port, an air-freight approach to HIA's west runway and the campus service road.
const routes = [
  { id: "transfer-hmc", name: "Transfers · ED ↔ Hamad Medical City", kind: "ambulance route", where: "land", path: [[51.4918, 25.2809], [51.4935, 25.2805], [51.4985, 25.2826], [51.5, 25.286], [51.5012, 25.2895], [51.502, 25.2928]] },
  { id: "clinic-lusail", name: "Clinic run · campus ↔ Lusail Satellite Clinic", kind: "clinic run", where: "land", path: [[51.489, 25.2873], [51.4893, 25.296], [51.4898, 25.306], [51.4905, 25.318], [51.508, 25.322], [51.518, 25.328], [51.5205, 25.342], [51.521, 25.356], [51.5222, 25.369], [51.5215, 25.3755], [51.5195, 25.38], [51.5235, 25.3835], [51.5265, 25.385], [51.529, 25.3858]] },
  { id: "clinic-pearl", name: "Clinic run · campus ↔ The Pearl Family Clinic", kind: "clinic run", where: "land", path: [[51.489, 25.2873], [51.4893, 25.296], [51.4898, 25.306], [51.4905, 25.318], [51.508, 25.322], [51.518, 25.328], [51.5205, 25.342], [51.521, 25.356], [51.5235, 25.37], [51.5285, 25.3735], [51.5345, 25.3735], [51.5395, 25.3742], [51.5465, 25.3752], [51.553, 25.3712]] },
  { id: "clinic-wakrah", name: "Clinic run · campus ↔ Al Wakrah Satellite Clinic", kind: "clinic run", where: "land", path: [[51.4918, 25.2809], [51.5, 25.2822], [51.512, 25.283], [51.53, 25.274], [51.548, 25.256], [51.565, 25.235], [51.578, 25.215], [51.588, 25.195], [51.596, 25.182], [51.602, 25.173], [51.605, 25.17]] },
  { id: "north-al-khor", name: "Al Shamal Road · Al Khor → campus", kind: "road", where: "land", flow: true, path: [[51.497, 25.682], [51.492, 25.65], [51.48, 25.62], [51.466, 25.58], [51.456, 25.54], [51.452, 25.5], [51.46, 25.462], [51.476, 25.436], [51.493, 25.42], [51.499, 25.414], [51.493, 25.395], [51.488, 25.37], [51.483, 25.35], [51.484, 25.33], [51.487, 25.31], [51.4885, 25.298], [51.489, 25.2873]] },
  { id: "north-umm-salal", name: "Umm Salal → campus", kind: "road", where: "land", path: [[51.4075, 25.4135], [51.418, 25.39], [51.432, 25.365], [51.448, 25.342], [51.464, 25.325], [51.478, 25.308], [51.486, 25.296], [51.489, 25.2873]] },
  { id: "west-dukhan", name: "Dukhan Highway · Dukhan → campus", kind: "road", where: "land", flow: true, path: [[50.79, 25.42], [50.9, 25.41], [51.05, 25.4], [51.22, 25.37], [51.28, 25.35], [51.35, 25.32], [51.4, 25.302], [51.4305, 25.2905], [51.445, 25.287], [51.465, 25.283], [51.48, 25.2815], [51.4862, 25.2815]] },
  { id: "south-mesaieed", name: "Mesaieed → campus (oxygen, staff bus)", kind: "road", where: "land", path: [[51.545, 24.99], [51.553, 25.01], [51.56, 25.03], [51.57, 25.065], [51.58, 25.1], [51.59, 25.135], [51.596, 25.16], [51.59, 25.188], [51.578, 25.215], [51.565, 25.235], [51.548, 25.256], [51.53, 25.274], [51.512, 25.283], [51.5, 25.285], [51.494, 25.288], [51.489, 25.2873]] },
  { id: "store-run", name: "Store run · central medical store → campus", kind: "delivery route", where: "land", flow: true, path: [[51.4965, 25.2358], [51.4955, 25.242], [51.4945, 25.25], [51.4935, 25.26], [51.4925, 25.27], [51.4915, 25.278], [51.4905, 25.2806]] },
  { id: "store-south", name: "Satellite top-up · store → Al Wakrah clinic", kind: "delivery route", where: "land", path: [[51.4965, 25.2358], [51.515, 25.23], [51.54, 25.218], [51.565, 25.203], [51.585, 25.19], [51.596, 25.18], [51.602, 25.173], [51.605, 25.17]] },
  { id: "supply-gms", name: "Gulf MedSupply → central medical store", kind: "supply route", where: "land", flow: true, path: [[51.5, 25.1], [51.505, 25.125], [51.503, 25.15], [51.499, 25.18], [51.497, 25.21], [51.496, 25.23], [51.4955, 25.2365]] },
  { id: "port-gms", name: "Hamad Port → Gulf MedSupply (containers)", kind: "supply route", where: "land", path: [[51.61, 25.03], [51.5975, 25.04], [51.58, 25.055], [51.555, 25.072], [51.525, 25.09], [51.5, 25.1]] },
  { id: "sea-hamad-port", name: "Shipping lane → Hamad Port", kind: "shipping lane", where: "sea", flow: true, path: [[52.4, 25.18], [52.1, 25.08], [51.85, 25.03], [51.72, 25.01], [51.66, 25.006], [51.64, 25.012], [51.623, 25.019]] },
  { id: "air-hia", name: "Air freight · approach to HIA", kind: "flight path", where: "air", path: [[52.3, 25.95], [51.95, 25.78], [51.72, 25.64], [51.58, 25.54], [51.5176, 25.48], [51.5367, 25.43], [51.5519, 25.39], [51.5748, 25.33], [51.59, 25.29], [51.606, 25.248], [51.615, 25.251], [51.625, 25.255]] },
  { id: "hia-pharma", name: "Cold chain · HIA cargo → Doha Pharma Distribution", kind: "cold-chain route", where: "land", flow: true, path: [[51.625, 25.255], [51.622, 25.262], [51.61, 25.262], [51.595, 25.255], [51.585, 25.245], [51.575, 25.238], [51.545, 25.23], [51.515, 25.222], [51.485, 25.215], [51.465, 25.21], [51.445, 25.205]] },
  { id: "pharma-campus", name: "Cold chain · Doha Pharma → central pharmacy", kind: "cold-chain route", where: "land", path: [[51.445, 25.205], [51.452, 25.225], [51.46, 25.245], [51.47, 25.262], [51.479, 25.275], [51.484, 25.28], [51.4862, 25.2815]] },
  { id: "meridian-campus", name: "Meridian service centre → imaging", kind: "service route", where: "land", path: [[51.43, 25.193], [51.432, 25.2], [51.4305, 25.23], [51.43, 25.26], [51.435, 25.278], [51.45, 25.286], [51.465, 25.283], [51.48, 25.2815], [51.4862, 25.2815]] },
  {
    id: "rx-delivery", name: "Pharmacy home delivery · Doha, The Pearl, Lusail", kind: "delivery route", where: "land",
    path: [[51.4902, 25.2806], [51.5, 25.2822], [51.512, 25.283], [51.5262, 25.2858], [51.5235, 25.2905], [51.519, 25.2965], [51.516, 25.304], [51.517, 25.311], [51.5215, 25.315], [51.529, 25.3185], [51.524, 25.33], [51.5205, 25.342], [51.521, 25.356], [51.5235, 25.37], [51.5285, 25.3735], [51.5345, 25.3735], [51.5395, 25.3742], [51.5465, 25.3752], [51.553, 25.3712], [51.5465, 25.3752], [51.5395, 25.3742], [51.5285, 25.3735], [51.5215, 25.3755], [51.5195, 25.38], [51.5235, 25.3835], [51.5265, 25.385], [51.516, 25.395], [51.506, 25.405], [51.499, 25.414], [51.493, 25.395], [51.488, 25.37], [51.483, 25.35], [51.484, 25.33], [51.487, 25.31], [51.4885, 25.298], [51.489, 25.2873], [51.4932, 25.287], [51.4932, 25.2806], [51.4902, 25.2806]],
  },
  { id: "campus-loop", name: "Campus service road", kind: "service road", where: "land", path: [[51.4862, 25.2806], [51.4928, 25.2806], [51.4928, 25.2871], [51.4862, 25.2871], [51.4862, 25.2806]] },
];

// What moves: ambulances, and the wheelchair taxis with the appointments they carry; store, pharmacy and lab vans; the
// suppliers' and cold-chain trucks with the stock they bring; the oxygen tanker, a feeder ship and an air freighter; the
// vendor's and the biomedical engineers; and the porters on the campus road.
const movers = [
  { id: "amb-07", label: "AMB-07 · transfer to HMC", kind: "ambulance", route: "transfer-hmc", minutes: 8, offset: 0, back: true },
  { id: "amb-03", label: "AMB-03 · Al Khor → ED", kind: "ambulance", route: "north-al-khor", minutes: 42, offset: 0.35 },
  { id: "amb-02", label: "AMB-02 · Lusail standby", kind: "ambulance", route: "clinic-lusail", minutes: 26, offset: 0.2, back: true },
  { id: "amb-04", label: "AMB-04 · The Pearl standby", kind: "ambulance", route: "clinic-pearl", minutes: 28, offset: 0.8, back: true },
  { id: "amb-05", label: "AMB-05 · Al Wakrah standby", kind: "ambulance", route: "clinic-wakrah", minutes: 24, offset: 0.6, back: true },
  { id: "wc-48270", label: "Wheelchair taxi · AP-26-48270", kind: "wheelchair-taxi", route: "north-al-khor", minutes: 48, offset: 0.1, record: "AP-26-48270", tab: "appointments" },
  { id: "wc-48251", label: "Wheelchair taxi · AP-26-48251", kind: "wheelchair-taxi", route: "north-umm-salal", minutes: 30, offset: 0.4, record: "AP-26-48251", tab: "appointments" },
  { id: "wc-48418", label: "Wheelchair taxi · AP-26-48418", kind: "wheelchair-taxi", route: "clinic-wakrah", minutes: 28, offset: 0.15, record: "AP-26-48418", tab: "appointments" },
  { id: "rx-van-1", label: "Rx van 1 · refills", kind: "delivery-van", route: "rx-delivery", minutes: 80, offset: 0 },
  { id: "rx-van-2", label: "Rx van 2 · refills", kind: "delivery-van", route: "rx-delivery", minutes: 80, offset: 0.5 },
  { id: "rx-van-3", label: "Rx van 3 · Al Wakrah refills", kind: "delivery-van", route: "clinic-wakrah", minutes: 30, offset: 0.85, back: true },
  { id: "store-van-1", label: "Store van · theatre supplies", kind: "delivery-van", route: "store-run", minutes: 16, offset: 0.1, back: true },
  { id: "store-van-2", label: "Store van · Al Wakrah top-up", kind: "delivery-van", route: "store-south", minutes: 26, offset: 0.3, back: true },
  { id: "hmc-loan", label: "HMC loan · 12 stapler reloads", kind: "delivery-van", route: "transfer-hmc", minutes: 10, offset: 0.5, back: true, record: "CS-STAP-60B", tab: "inventory" },
  { id: "gms-truck", label: "Gulf MedSupply · PO-26-3318", kind: "truck", route: "supply-gms", minutes: 22, offset: 0.25, record: "CS-GLOVE-75", tab: "inventory" },
  { id: "box-truck", label: "Container truck · consumables", kind: "truck", route: "port-gms", minutes: 25, offset: 0.5, back: true },
  { id: "feeder", label: "Feeder ship · medical boxes", kind: "container-ship", route: "sea-hamad-port", minutes: 120, offset: 0.3 },
  { id: "freighter", label: "Freighter · vaccines 2-8 °C", kind: "aircraft", route: "air-hia", minutes: 14, offset: 0.2 },
  { id: "cold-truck", label: "Cold-chain truck · vaccines", kind: "truck", route: "hia-pharma", minutes: 26, offset: 0.4, back: true },
  { id: "dpd-van", label: "Doha Pharma · CT contrast", kind: "delivery-van", route: "pharma-campus", minutes: 20, offset: 0.6, back: true, record: "IM-IOD-100", tab: "inventory" },
  { id: "o2-tanker", label: "Oxygen tanker · VIE fill", kind: "tanker-truck", route: "south-mesaieed", minutes: 45, offset: 0.15 },
  { id: "mfe-bus", label: "MFE bus · 9 medicals", kind: "bus", route: "south-mesaieed", minutes: 50, offset: 0.55, back: true, record: "AP-26-48291", tab: "appointments" },
  { id: "dukhan-bus", label: "Dukhan staff bus · check-ups", kind: "bus", route: "west-dukhan", minutes: 75, offset: 0.3, back: true },
  { id: "meridian-he", label: "Meridian · helium dewars", kind: "truck", route: "meridian-campus", minutes: 25, offset: 0.2 },
  { id: "meridian-fe", label: "Meridian · field engineer", kind: "service-van", route: "meridian-campus", minutes: 22, offset: 0.7, back: true },
  { id: "bme-van", label: "Biomed engineer · spares", kind: "service-van", route: "store-run", minutes: 14, offset: 0.6, back: true },
  { id: "lab-lusail", label: "Lab courier · Lusail samples", kind: "delivery-van", route: "clinic-lusail", minutes: 26, offset: 0.65, back: true },
  { id: "lab-pearl", label: "Lab courier · Pearl samples", kind: "delivery-van", route: "clinic-pearl", minutes: 28, offset: 0.35, back: true },
  { id: "porter-1", label: "Porter buggy · specimens", kind: "buggy", route: "campus-loop", minutes: 6, offset: 0 },
  { id: "porter-2", label: "Pharmacy runner · ward stock", kind: "buggy", route: "campus-loop", minutes: 6, offset: 0.5 },
];

// Areas: the main campus, Hamad Medical City, the Support Services Centre and Hamad Port (closed rings, [lon, lat]).
const zones = [
  { id: "zone-campus", name: "Al Thuraya Medical Centre · main campus", kind: "campus", color: "#f472b6", ring: [[51.4858, 25.2802], [51.4932, 25.2802], [51.4932, 25.2874], [51.4858, 25.2874], [51.4858, 25.2802]] },
  { id: "zone-hmc", name: "Hamad Medical City", kind: "hospital campus", color: "#f9a8d4", ring: [[51.4985, 25.2895], [51.5065, 25.2895], [51.5065, 25.2965], [51.4985, 25.2965], [51.4985, 25.2895]] },
  { id: "zone-ssc", name: "Support Services Centre · Abu Hamour", kind: "logistics yard", color: "#4ade80", ring: [[51.4945, 25.2348], [51.4977, 25.2348], [51.4977, 25.2382], [51.4945, 25.2382], [51.4945, 25.2348]] },
  { id: "zone-port", name: "Hamad Port", kind: "port", color: "#cbd5e1", ring: [[51.603, 25.018], [51.632, 25.018], [51.632, 25.042], [51.603, 25.042], [51.603, 25.018]] },
];

export default { views, kinds, sites, routes, movers, zones };
