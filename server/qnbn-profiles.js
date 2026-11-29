// QNBN's clients as a CRM knows them: legal name, website, industry (ISIC Rev.4), ownership and listing, group and
// parent, the head office in Qatar (and the group's headquarters for international clients), size, when they were
// founded, what they do and what they buy from QNBN, and how QNBN bills and escalates with them. Public information,
// rounded (employees and revenue are approximate, revenue in QAR from the latest published year); government and
// security bodies keep only what is public. Kept apart from the record generator (server/qnbn-data.js), so the services,
// tickets and history it builds are unchanged. Dynamics 365 (accounts and contacts), the records search index, the AI's
// tools and the CRM page all read it from here.
import { CLIENTS, SLA_PROFILES } from "./qnbn-data.js";

// The industries Dynamics 365's account industry list gains (QNBN's own words for its clients' sectors).
export const INDUSTRIES = [
  "Telecommunications",
  "International connectivity",
  "Satellite & space",
  "Cloud & data centres",
  "Science & technology",
  "Government & public sector",
  "Defence, security & justice",
  "Infrastructure & public works",
  "Utilities (electricity & water)",
  "Healthcare",
  "Education & research",
  "Oil, gas & energy",
  "Engineering & energy services",
  "Banking & financial services",
  "Media & broadcasting",
  "Real estate & urban development",
  "Hospitality & leisure",
  "Automotive & trading",
  "Events, sport & exhibitions",
  "Transport, ports & customs",
  "Culture & heritage",
];

const DOHA = "Doha";
const QATAR = "Qatar";
// Where the head offices are (approximate district centres).
const AT = {
  westBay: [25.324, 51.53],
  dafna: [25.322, 51.525],
  msheireb: [25.286, 51.526],
  corniche: [25.2935, 51.537],
  oldDoha: [25.288, 51.532],
  hmc: [25.295, 51.501],
  educationCity: [25.315, 51.44],
  qstp: [25.3245, 51.437],
  aspire: [25.264, 51.444],
  katara: [25.359, 51.526],
  pearl: [25.37, 51.55],
  airport: [25.273, 51.608],
  salwa: [25.26, 51.49],
  oldGhanem: [25.285, 51.538],
  decc: [25.3226, 51.5297],
  doha: [25.2854, 51.531],
  rayyan: [25.29, 51.43],
};
const hq = (name, line1, line2, at, { po = null, city = DOHA, region = "Doha" } = {}) => ({ name, line1, line2, city, region, po, lat: AT[at][0], lon: AT[at][1] });

/**
 * Per client: legal name, website, industry, ISIC, ownership (public, private, subsidiary, government, state-owned),
 * listing [ticker, exchange], parent client, group, head office, group headquarters, employees, annual revenue (QAR),
 * founded, what they do, and their licence or regulatory status.
 */
const P = {
  "ACC-QNBN": { legal: "Qatar National Broadband Network (QNBN)", web: "https://qnbn.qa", industry: "Telecommunications", isic: "6110", own: "State-owned", hq: hq("QNBN head office", "Al Bidda Tower", "West Bay", "westBay", { po: "24139" }), employees: 250, founded: 2011, about: "Qatar's national passive fibre network: builds and runs the open-access fibre, central offices and points of presence that operators, government and enterprises rent." },
  "ACC-OOREDOO": { legal: "Ooredoo Q.P.S.C.", web: "https://www.ooredoo.qa", industry: "Telecommunications", isic: "6110", own: "Public", listing: ["ORDS", "Qatar Stock Exchange"], group: "Ooredoo Group (operations across the Middle East, North Africa and Southeast Asia)", hq: hq("Ooredoo Tower", "Diplomatic Area Street", "West Bay", "westBay", { po: "217" }), employees: 2000, revenue: 7_239_000_000, fy: "FY2025 (Ooredoo Qatar segment)", founded: 1987, licence: "CRA licence: public fixed and mobile telecommunications networks and services", about: "Qatar's incumbent integrated operator (mobile, fixed, enterprise, wholesale and international) and the flagship of Ooredoo Group." },
  "ACC-VODAFONE": { legal: "Vodafone Qatar P.Q.S.C.", web: "https://www.vodafone.qa", industry: "Telecommunications", isic: "6120", own: "Public", listing: ["VFQS", "Qatar Stock Exchange"], group: "A Vodafone Group partner market", hq: hq("Vodafone Qatar headquarters, Building 02", "Msheireb Downtown Doha", "Msheireb", "msheireb", { po: "27727" }), employees: 900, revenue: 3_447_000_000, fy: "FY2025", founded: 2008, licence: "CRA licence: public mobile and fixed telecommunications networks and services", about: "Qatar's second integrated operator (mobile, home broadband, enterprise and IoT), listed on the Qatar Stock Exchange." },
  "ACC-MOI": { legal: "Ministry of Interior, State of Qatar", web: "https://portal.moi.gov.qa", industry: "Defence, security & justice", isic: "8423", own: "Government", hq: hq("Ministry of Interior", "Ministry of Interior headquarters", "Doha", "doha"), about: "Responsible for public security, civil defence, traffic, passports and residency, and the national security equipment in the streets." },
  "ACC-MOFA": { legal: "Ministry of Foreign Affairs, State of Qatar", web: "https://mofa.gov.qa", industry: "Government & public sector", isic: "8421", own: "Government", hq: hq("Ministry of Foreign Affairs", "Al Dafna", "West Bay", "dafna"), employees: 2500, about: "Conducts Qatar's foreign policy, diplomatic missions and consular services, and hosts international conferences." },
  "ACC-MCIT": { legal: "Ministry of Communications and Information Technology", web: "https://www.mcit.gov.qa", industry: "Government & public sector", isic: "8413", own: "Government", hq: hq("Ministry of Communications and Information Technology", "West Bay", "Doha", "westBay"), employees: 600, about: "Sets Qatar's digital agenda (digital government, smart Qatar, the digital economy) and runs the Government Network programme." },
  "ACC-DIWAN": { legal: "Amiri Diwan, State of Qatar", web: "https://www.diwan.gov.qa", industry: "Government & public sector", isic: "8411", own: "Government", hq: hq("Amiri Diwan", "Al Corniche Street", "Doha Corniche", "corniche"), about: "The office of His Highness the Amir; also delivers national state events." },
  "ACC-CRA": { legal: "Communications Regulatory Authority (CRA)", web: "https://www.cra.gov.qa", industry: "Government & public sector", isic: "8413", own: "Government", hq: hq("Communications Regulatory Authority", "West Bay", "Doha", "westBay"), employees: 250, founded: 2014, licence: "QNBN's regulator: licences, approves QNBN's tariffs (R-02 to R-06), measures R5 supply and R6 repair times and hears escalated disputes", about: "Qatar's regulator for telecommunications, information technology and postal services." },
  "ACC-MME": { legal: "Ministry of Municipality", web: "https://www.mm.gov.qa", industry: "Government & public sector", isic: "8411", own: "Government", hq: hq("Ministry of Municipality", "Al Corniche Street", "Doha", "corniche"), employees: 5000, about: "Runs municipal services, urban planning, building permits and the smart-city services of the municipalities (Baladiya)." },
  "ACC-MOEHE": { legal: "Ministry of Education and Higher Education", web: "https://www.edu.gov.qa", industry: "Education & research", isic: "8412", own: "Government", hq: hq("Ministry of Education and Higher Education", "Al Dafna", "West Bay", "dafna"), employees: 30000, about: "Runs Qatar's public schools and higher-education policy, including national examinations." },
  "ACC-MOPH": { legal: "Ministry of Public Health", web: "https://www.moph.gov.qa", industry: "Healthcare", isic: "8412", own: "Government", hq: hq("Ministry of Public Health", "Al Rumeilah", "Doha", "corniche"), employees: 2500, about: "Regulates Qatar's health system and runs the national health data and public-health programmes." },
  "ACC-HMC": { legal: "Hamad Medical Corporation", web: "https://www.hamad.qa", industry: "Healthcare", isic: "8610", own: "Government", hq: hq("Hamad Bin Khalifa Medical City", "Al Rayyan Road", "Hamad Medical City", "hmc", { po: "3050" }), employees: 29000, founded: 1979, about: "Qatar's main public healthcare provider: a network of public hospitals, the national ambulance service and home care." },
  "ACC-PWA": { legal: "Public Works Authority (Ashghal)", web: "https://www.ashghal.gov.qa", industry: "Infrastructure & public works", isic: "8411", own: "Government", hq: hq("Ashghal Tower", "Al Dafna", "West Bay", "dafna"), employees: 3000, founded: 2004, about: "Plans, builds and maintains Qatar's roads, drainage and public buildings, coordinates road works and runs the intelligent transport systems on the roads." },
  "ACC-ISF": { legal: "Internal Security Force (ISF)", web: null, industry: "Defence, security & justice", isic: "8423", own: "Government", hq: hq("ISF", "Doha", "Doha", "doha"), about: "Internal security force. Site details are held by the client's security office and shared only as needed." },
  "ACC-QAG": { legal: "QAG", web: null, industry: "Defence, security & justice", isic: "8422", own: "Government", hq: hq("QAG", "Doha", "Doha", "doha"), about: "Government security organisation. New connections need security-cleared engineers and escorted access; site details are shared only as needed." },
  "ACC-GN": { legal: "Government Network (GN)", web: "https://www.mcit.gov.qa", industry: "Government & public sector", isic: "6190", own: "Government", parent: "ACC-MCIT", hq: hq("Government Network operations", "West Bay", "Doha", "westBay"), about: "Qatar's secure network connecting ministries and government agencies, run under the Ministry of Communications and IT on QNBN's fibre." },
  "ACC-SC": { legal: "Supreme Committee for Delivery & Legacy", web: "https://www.sc.qa", industry: "Events, sport & exhibitions", isic: "9319", own: "Government", hq: hq("Supreme Committee for Delivery & Legacy", "Al Bidda Tower", "West Bay", "westBay"), employees: 400, founded: 2011, about: "Delivered the FIFA World Cup Qatar 2022 stadiums and infrastructure and now runs their legacy and the major events held in them." },
  "ACC-SJC": { legal: "Supreme Judicial Council", web: "https://www.sjc.gov.qa", industry: "Defence, security & justice", isic: "8423", own: "Government", hq: hq("Supreme Judicial Council", "Doha", "Doha", "doha"), employees: 1500, about: "Oversees Qatar's courts and the judiciary's systems." },
  "ACC-NCSA": { legal: "National Cyber Security Agency (NCSA)", web: "https://www.ncsa.gov.qa", industry: "Defence, security & justice", isic: "8423", own: "Government", hq: hq("National Cyber Security Agency", "Doha", "Doha", "doha"), employees: 300, founded: 2021, about: "Qatar's national cyber security authority: national cyber security operations, standards and incident response." },
  "ACC-GAC": { legal: "General Authority of Customs", web: "https://www.customs.gov.qa", industry: "Transport, ports & customs", isic: "8411", own: "Government", hq: hq("General Authority of Customs", "Doha", "Doha", "doha"), employees: 2000, about: "Qatar's customs authority at Hamad Port, Hamad International Airport and the Abu Samra land border." },
  "ACC-QM": { legal: "Qatar Museums", web: "https://qm.org.qa", industry: "Culture & heritage", isic: "9102", own: "Government", hq: hq("Qatar Museums", "Al Corniche Street", "Doha Corniche", "corniche"), employees: 1200, founded: 2005, about: "Runs Qatar's museums (among them the Museum of Islamic Art and the National Museum of Qatar), galleries, heritage sites and public art." },
  "ACC-QE": { legal: "QatarEnergy", web: "https://www.qatarenergy.qa", industry: "Oil, gas & energy", isic: "0620", own: "State-owned", hq: hq("QatarEnergy headquarters", "Al Corniche Street", "West Bay", "westBay", { po: "3212" }), employees: 10000, founded: 1974, about: "Qatar's state energy company (LNG, oil, petrochemicals) with operations at Ras Laffan, Mesaieed and Dukhan." },
  "ACC-QG": { legal: "QatarEnergy LNG (formerly Qatargas)", web: "https://www.qatarenergylng.qa", industry: "Oil, gas & energy", isic: "0620", own: "Subsidiary", parent: "ACC-QE", hq: hq("QatarEnergy LNG head office", "West Bay", "Doha", "westBay"), employees: 7500, founded: 1984, about: "Operates Qatar's LNG trains at Ras Laffan Industrial City, with its head office in West Bay; Qatargas and RasGas merged in 2018 and the company became QatarEnergy LNG in 2022." },
  "ACC-MCD": { legal: "McDermott International (Qatar branch)", web: "https://www.mcdermott.com", industry: "Engineering & energy services", isic: "4290", own: "Private", global: "Houston, Texas, United States", hq: hq("McDermott Qatar office", "West Bay", "Doha", "westBay"), employees: 30000, founded: 1923, about: "Global offshore and onshore energy engineering and construction contractor delivering packages for the North Field expansion." },
  "ACC-TOTAL": { legal: "TotalEnergies SE (TotalEnergies E&P Qatar)", web: "https://totalenergies.com", industry: "Oil, gas & energy", isic: "0610", own: "Public", listing: ["TTE", "Euronext Paris"], global: "Courbevoie (Paris La Défense), France", hq: hq("TotalEnergies Qatar office", "The Pearl-Qatar", "Doha", "pearl"), employees: 100000, revenue: 663_700_000_000, fy: "FY2025 (USD 182.3 bn)", founded: 1924, about: "Global multi-energy company (oil, gas, LNG, renewables) and a partner in Qatar's North Field LNG expansion." },
  "ACC-SAIPEM": { legal: "Saipem S.p.A. (Qatar branch)", web: "https://www.saipem.com", industry: "Engineering & energy services", isic: "4290", own: "Public", listing: ["SPM", "Euronext Milan"], global: "Milan, Italy", hq: hq("Saipem onshore base", "Mesaieed Industrial City", "Mesaieed", "doha", { city: "Mesaieed", region: "Al Wakrah" }), employees: 30000, revenue: 63_700_000_000, fy: "FY2025 (EUR 15.5 bn)", founded: 1957, about: "Italian energy engineering and construction contractor delivering offshore and onshore packages in Qatar." },
  "ACC-DUKHAN": { legal: "Dukhan Bank Q.P.S.C.", web: "https://www.dukhanbank.com", industry: "Banking & financial services", isic: "6419", own: "Public", listing: ["DUBK", "Qatar Stock Exchange"], hq: hq("Dukhan Bank head office, Building 47", "Street 119", "Old Ghanem", "oldGhanem", { po: "27778" }), employees: 1000, revenue: 4_923_000_000, fy: "FY2025", founded: 2008, about: "Islamic bank formed from Barwa Bank and International Bank of Qatar, renamed Dukhan Bank in 2022 and listed on the Qatar Stock Exchange in 2023." },
  "ACC-QIIB": { legal: "Qatar International Islamic Bank Q.P.S.C. (QIIB)", web: "https://www.qiib.com.qa", industry: "Banking & financial services", isic: "6419", own: "Public", listing: ["QIIK", "Qatar Stock Exchange"], hq: hq("QIIB head office", "Grand Hamad Street", "Old Doha", "oldDoha", { po: "664" }), employees: 900, revenue: 3_320_000_000, fy: "FY2025", founded: 1991, about: "Islamic bank founded in 1991 and listed on the Qatar Stock Exchange, serving retail, corporate and government clients." },
  "ACC-TGS": { legal: "The Group Securities", web: "https://www.thegroup.com.qa", industry: "Banking & financial services", isic: "6612", own: "Private", hq: hq("The Group Securities", "Omar Al Mukhtar Street", "West Bay", "westBay", { po: "24571" }), employees: 70, about: "Qatari brokerage trading on the Qatar Stock Exchange for retail and institutional investors." },
  "ACC-ARTV": { legal: "Al Rayyan Satellite Channel (Al Rayyan TV)", web: "https://www.alrayyan.tv", industry: "Media & broadcasting", isic: "6020", own: "Government", hq: hq("Al Rayyan TV", "Al Bareed Street", "Al Souq", "oldDoha", { po: "29888" }), employees: 250, founded: 2012, about: "Qatari satellite television channel for family, heritage, culture and sports programming." },
  "ACC-BEIN": { legal: "beIN Media Group", web: "https://www.beinsports.com", industry: "Media & broadcasting", isic: "6020", own: "Private", hq: hq("beIN Media Group headquarters", "Doha", "Doha", "westBay"), employees: 4000, founded: 2014, about: "Global sports and entertainment network headquartered in Doha, broadcasting across the Middle East, North Africa and beyond." },
  "ACC-ALKASS": { legal: "Al Kass Sports Channels", web: "https://www.alkass.net", industry: "Media & broadcasting", isic: "6020", own: "Government", hq: hq("Al Kass Sports Channels", "Al Waab", "Aspire Zone", "aspire", { region: "Al Rayyan" }), employees: 500, founded: 2008, about: "Qatar's sports broadcaster (Qatar Stars League and regional competitions), with outside-broadcast units at the stadiums." },
  "ACC-MSHEIREB": { legal: "Msheireb Properties", web: "https://www.msheireb.com", industry: "Real estate & urban development", isic: "6810", own: "Subsidiary", parent: "ACC-QF", hq: hq("Msheireb Properties", "Msheireb Downtown Doha", "Msheireb", "msheireb"), employees: 600, founded: 2008, about: "Qatar Foundation's real-estate developer behind Msheireb Downtown Doha, a smart and sustainable city district." },
  "ACC-AKH": { legal: "Aspire Katara Hospitality (AKH)", web: "https://akh.com.qa", industry: "Hospitality & leisure", isic: "5610", own: "Private", hq: hq("Aspire Katara Hospitality", "Katara Cultural Village", "Katara", "katara"), employees: 800, about: "Runs restaurants, cafés and hospitality venues in Katara Cultural Village, Aspire Park and beyond, with event and hospitality consultancy." },
  "ACC-JAIDAH": { legal: "Jaidah Motors and Trading Company W.L.L.", web: "https://www.jaidah.com", industry: "Automotive & trading", isic: "4510", own: "Private", group: "Jaidah Group", hq: hq("Jaidah Motors and Trading Company", "Salwa Road", "Doha", "salwa"), employees: 1200, founded: 1950, about: "Part of Jaidah Group: distributes automotive brands, commercial vehicles and heavy equipment in Qatar, with showrooms and workshops." },
  "ACC-QCHEH": { legal: "QCHEH (operator of the Doha Exhibition and Convention Center)", web: "https://decc.qa", industry: "Events, sport & exhibitions", isic: "8230", own: "Government", hq: hq("Doha Exhibition and Convention Center (DECC)", "Al Corniche Street", "West Bay", "decc"), employees: 300, about: "Operates the Doha Exhibition and Convention Center (DECC) in West Bay, the venue of MWC Doha and Qatar's major exhibitions." },
  "ACC-MSFT": { legal: "Microsoft Corporation (Microsoft Qatar)", web: "https://www.microsoft.com", industry: "Cloud & data centres", isic: "6311", own: "Public", listing: ["MSFT", "Nasdaq"], global: "Redmond, Washington, United States", hq: hq("Microsoft Qatar", "West Bay", "Doha", "westBay"), employees: 228000, revenue: 1_207_900_000_000, fy: "FY2026, year to June (USD 331.8 bn)", founded: 1975, about: "Global technology company; its Azure Qatar Central cloud region, launched in 2022, runs from data centres in Doha." },
  "ACC-GOOGLE": { legal: "Google LLC (Google Cloud Doha region)", web: "https://cloud.google.com", industry: "Cloud & data centres", isic: "6311", own: "Public", listing: ["GOOGL", "Nasdaq"], global: "Mountain View, California, United States", hq: hq("Google Cloud, Doha region", "Doha", "Doha", "doha"), employees: 190000, revenue: 1_466_300_000_000, fy: "FY2025, Alphabet (USD 402.8 bn)", founded: 1998, about: "Alphabet's Google; Google Cloud opened its Doha cloud region in 2023." },
  "ACC-ESHAILSAT": { legal: "Es'hailSat (Qatar Satellite Company)", web: "https://www.eshailsat.qa", industry: "Satellite & space", isic: "6130", own: "State-owned", hq: hq("Es'hailSat headquarters and teleport", "Doha", "Doha", "rayyan", { region: "Al Rayyan" }), employees: 150, founded: 2010, about: "Qatar's satellite operator (the Es'hail-1 and Es'hail-2 satellites), serving broadcasters and government from its teleport in Qatar." },
  "ACC-GBI": { legal: "Gulf Bridge International (GBI)", web: "https://www.gbiinc.com", industry: "International connectivity", isic: "6110", own: "Private", hq: hq("Gulf Bridge International", "Level 2, QSTP Tech 1", "Education City", "qstp", { city: "Al Rayyan", region: "Al Rayyan" }), employees: 150, founded: 2008, about: "Doha-based submarine cable operator whose GBI cable system links the Gulf states with Europe and Asia through its landing station in Qatar." },
  "ACC-GSMA": { legal: "GSM Association (GSMA), organiser of MWC Doha", web: "https://www.mwcdoha.com", industry: "Events, sport & exhibitions", isic: "9412", own: "Other", global: "London, United Kingdom", hq: hq("MWC Doha", "Doha Exhibition and Convention Center", "West Bay", "decc"), employees: 1000, founded: 1995, about: "The global mobile industry's association and organiser of MWC; MWC Doha takes place at the Doha Exhibition and Convention Center." },
  "ACC-HIA": { legal: "Hamad International Airport (operated by MATAR)", web: "https://dohahamadairport.com", industry: "Transport, ports & customs", isic: "5223", own: "Subsidiary", group: "Qatar Airways Group", hq: hq("Hamad International Airport", "Airport campus", "Doha", "airport"), employees: 7500, founded: 2014, about: "Qatar's international hub airport, opened in 2014 and run by MATAR, part of Qatar Airways Group." },
  "ACC-QF": { legal: "Qatar Foundation for Education, Science and Community Development", web: "https://www.qf.org.qa", industry: "Education & research", isic: "8530", own: "Other", hq: hq("Qatar Foundation headquarters", "Education City", "Al Rayyan", "educationCity", { po: "5825", city: "Al Rayyan", region: "Al Rayyan" }), employees: 7000, founded: 1995, about: "Non-profit organisation founded in 1995 behind Education City: university campuses, Hamad Bin Khalifa University, research institutes and community programmes." },
  "ACC-QSTP": { legal: "Qatar Science & Technology Park", web: "https://qstp.org.qa", industry: "Science & technology", isic: "7210", own: "Subsidiary", parent: "ACC-QF", hq: hq("Qatar Science & Technology Park", "Education City", "Al Rayyan", "qstp", { city: "Al Rayyan", region: "Al Rayyan" }), employees: 150, founded: 2009, about: "Qatar Foundation's technology park and free zone hosting research centres, technology companies and start-ups." },
  "ACC-ASPIRE": { legal: "Aspire Zone Foundation", web: "https://www.aspirezone.qa", industry: "Events, sport & exhibitions", isic: "9311", own: "Government", hq: hq("Aspire Zone Foundation", "Al Waab Street", "Aspire Zone", "aspire", { region: "Al Rayyan" }), employees: 1500, founded: 2008, about: "Runs Aspire Zone's sports city: Khalifa International Stadium, the Aspire Dome, Aspire Park and its community sport programmes." },
  "ACC-KAHRAMAA": { legal: "Qatar General Electricity & Water Corporation (Kahramaa)", web: "https://www.km.qa", industry: "Utilities (electricity & water)", isic: "3510", own: "State-owned", hq: hq("Kahramaa headquarters", "Al Corniche Street", "Al Dafna", "dafna"), employees: 4500, founded: 2000, about: "Qatar's electricity and water transmission and distribution corporation, with substations, reservoirs and SCADA control across the country." },
};

const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const ORDER = ["ACC-QNBN", ...CLIENTS.map((c) => c.id)];
// Dynamics 365's ownership choice: Public, Private, Subsidiary; government and state-owned bodies are "Other".
export const OWNERSHIP_CODE = { Public: 1, Private: 2, Subsidiary: 3, Government: 4, "State-owned": 4, Other: 4 };
export const OWNERSHIP_TEXT = { Public: "Listed company", Private: "Private company", Subsidiary: "Subsidiary", Government: "Government entity", "State-owned": "State-owned company", Other: "Not-for-profit or association" };
export const TIERS = ["Strategic", "Key", "Standard"];
const TIER_OF = { Critical: "Strategic", Enhanced: "Key", Standard: "Standard" };

/** A client's customer account number in QNBN's billing (stable: its place in QNBN's client list). */
export const accountNumberOf = (id) => (ORDER.includes(id) ? `CA-${10000 + ORDER.indexOf(id)}` : null);

/** The client's full profile (null for an unknown client). `c` may be passed when it is already known. */
export function profileOf(id, c = CLIENT[id]) {
  const p = P[id];
  if (!p) return null;
  const sla = c?.sla ?? "Critical";
  const government = c?.type === "Government" || c?.type === "Regulator" || p.own === "Government";
  const international = Boolean(p.global);
  return {
    id,
    accountNumber: accountNumberOf(id),
    legalName: p.legal,
    website: p.web ?? null,
    industry: p.industry,
    isic: p.isic ? `ISIC ${p.isic}` : null,
    ownership: p.own,
    ownershipText: p.listing ? `Listed on ${p.listing[1]} (${p.listing[0]})` : OWNERSHIP_TEXT[p.own],
    ticker: p.listing?.[0] ?? null,
    exchange: p.listing?.[1] ?? null,
    parent: p.parent ?? null,
    group: p.group ?? null,
    groupHeadquarters: p.global ?? null,
    international,
    headOffice: p.hq,
    address: [p.hq.name, p.hq.line1, p.hq.line2, p.hq.po ? `PO Box ${p.hq.po}` : null, p.hq.city, QATAR].filter((x, i, all) => x && all.indexOf(x) === i).join(", "),
    country: QATAR,
    employees: p.employees ?? null,
    revenueQar: p.revenue ?? null,
    revenueYear: p.fy ?? null,
    founded: p.founded ?? null,
    about: p.about,
    licence: p.licence ?? (government ? "Government entity: orders under a government purchase order" : null),
    tier: id === "ACC-QNBN" ? "Strategic" : TIER_OF[sla],
    languages: international ? "English" : "Arabic and English",
    paymentTerms: "Net 30",
    billing: { cycle: "Monthly: cut-off on the 27th, invoice within 3 days, due 30 days after issue", delivery: "PDF invoice by email to accounts payable, and on the TT Web portal", method: "Bank transfer in QAR", poRequired: government },
    slaLabel: SLA_PROFILES[sla]?.label ?? sla,
  };
}

export const profiles = () => ORDER.map((id) => profileOf(id)).filter(Boolean);

// ---------- the clients' people ----------
const ROLE_RULES = [
  [/noc|duty|operations centre|operations lead|network operations/i, { role: "NOC & operations", department: "Network Operations Centre", level: 1, portal: true, method: "Phone" }],
  [/architect|planning|engineer/i, { role: "Technical", department: "Network Engineering", level: 1, portal: true, method: "Email" }],
  [/procurement|purchas/i, { role: "Commercial & procurement", department: "Procurement", level: 2, signatory: true, method: "Email" }],
  [/commercial|account|sales|business/i, { role: "Commercial & procurement", department: "Commercial", level: 2, method: "Email" }],
  [/financ|billing|payable/i, { role: "Billing & finance", department: "Finance", level: 2, signatory: true, method: "Email" }],
  [/facilit|security|access/i, { role: "Facilities & access", department: "Facilities & Security", level: 1, method: "Phone" }],
  [/head|director|chief|manager|lead/i, { role: "Technical", department: "Infrastructure", level: 2, portal: true, method: "Email" }],
];

/** How a client's representative works with QNBN: their role, department, escalation level and how to reach them. */
export function contactProfile({ role = "", primary = false, client = null } = {}) {
  const rule = ROLE_RULES.find(([test]) => test.test(role))?.[1] ?? { role: "Technical", department: "IT", level: 1, method: "Email" };
  const senior = /head|director|chief|vice president|vp\b/i.test(role);
  const p = P[client];
  return {
    role: primary ? "Primary contact" : rule.role,
    department: rule.department,
    level: senior ? 3 : primary ? Math.max(2, rule.level) : rule.level,
    portalUser: Boolean(rule.portal),
    signatory: Boolean(rule.signatory || senior),
    decisionMaker: primary || senior || rule.level >= 2,
    preferred: rule.method,
    language: p?.global ? "English" : "Arabic and English",
  };
}
export const CONTACT_ROLES = ["Primary contact", "NOC & operations", "Technical", "Commercial & procurement", "Billing & finance", "Facilities & access"];
export const ESCALATION_LEVELS = ["Level 1: operations", "Level 2: management", "Level 3: executive"];
