import { config } from "./config.js";

const env = process.env;
const phoneFor = (key) => env[`CONTACT_${key.toUpperCase()}_PHONE`] || config.demoGuestPhone || "";
const realEmailFor = (key) => env[`CONTACT_${key.toUpperCase()}_EMAIL`] || null;

/**
 * The hotel's AI agents. Every voice is checked by `npm run preflight`. AGENTS and CONTACTS have no prototype: keys come
 * from people, designed scenarios and the AI's plans, and a key such as "constructor" or "__proto__" must find nobody.
 */
export const AGENTS = Object.assign(Object.create(null), {
  concierge: { key: "concierge", name: config.hotel.agentName, title: "Guest Concierge Agent", department: "Guest Services", voice: config.voiceLive.voiceEnglish, tone: "blue", summary: "Talks with guests by phone and at the lobby avatar, and hands work to the team." },
  frontoffice: { key: "frontoffice", name: env.AGENT_FRONTOFFICE_NAME || "Reem", title: "Front Office Agent", department: "Front Office & Reservations", voice: env.VOICE_FRONTOFFICE || "en-US-Emma:DragonHDLatestNeural", tone: "green", summary: "Watches arrivals, departures and room inventory; handles late arrivals, no-shows and the waitlist." },
  transport: { key: "transport", name: config.transport.agentName, title: "Transport Coordination Agent", department: "Transport & Mobility", voice: config.transport.voice, tone: "teal", summary: "Books chauffeurs and transfers with partners by phone." },
  operations: { key: "operations", name: env.AGENT_OPERATIONS_NAME || "Yousef", title: "Operations Agent", department: "Engineering & Housekeeping", voice: env.VOICE_OPERATIONS || "en-US-Brian:DragonHDLatestNeural", tone: "orange", summary: "Raises work orders and service tickets, dispatches engineers and routes guest requests to the right team by phone." },
  finance: { key: "finance", name: env.AGENT_FINANCE_NAME || "Amira", title: "Finance Agent", department: "Finance", voice: env.VOICE_FINANCE || "en-US-Aria:DragonHDLatestNeural", tone: "violet", summary: "Checks quotes and bills, drafts purchase orders and phones for approvals." },
  hr: { key: "hr", name: env.AGENT_HR_NAME || "Hana", title: "People & HR Agent", department: "Human Resources", voice: env.VOICE_HR || "en-US-Jenny:DragonHDLatestNeural", tone: "pink", summary: "Fills open shifts by calling standby staff and keeps the roster current." },
  it: { key: "it", name: env.AGENT_IT_NAME || "Sam", title: "IT Admin Agent", department: "IT", voice: env.VOICE_IT || "en-US-Davis:DragonHDLatestNeural", tone: "cyan", summary: "Diagnoses network incidents and escalates to on-call engineers." },
});

const person = (key, fields) => ({ key, phone: phoneFor(key), realEmail: realEmailFor(key), organisation: config.hotel.name, ...fields });
// A partner rings only on a number set for them: never the demo phone.
const partner = (key, fields) => ({ key, phone: env[`CONTACT_${key.toUpperCase()}_PHONE`] || "", realEmail: realEmailFor(key), department: null, tickets: false, ...fields });

// Names the organisation has had (its first name, a pre-rebrand name, earlier Admin names): contacts saved under one of
// them are its own staff, and they read under the current name.
const OWN_NAMES = new Set([config.hotel.name, "Contoso Grand Hotel Doha"]);
export const ownOrganisation = (organisation) => Boolean(organisation) && (organisation === config.hotel.name || OWN_NAMES.has(organisation));
export const organisationOf = (organisation) => (ownOrganisation(organisation) ? config.hotel.name : organisation);
export const knowOrganisationNames = (names) => names.filter(Boolean).forEach((name) => OWN_NAMES.add(name));

// People an industry pack installed for another edition than the one running (industry.js keeps the set current). They
// stay saved, and their own processes still reach them, but routing, matching and the AI designer leave them out. The
// designer database is shared, so a pack another copy of the app installed is known by its people's name and organisation.
const OTHER_EDITION = new Set();
const OTHER_PEOPLE = new Set();
export function setOtherEditionContacts(keys, people = []) {
  OTHER_EDITION.clear();
  for (const key of keys) OTHER_EDITION.add(key);
  OTHER_PEOPLE.clear();
  for (const person of people) OTHER_PEOPLE.add(person);
}
// The hotel's own built-in people and partners (the contacts defined below) are the Hospitality edition's: in another
// edition they stay saved, but nobody lists, matches or routes to them (industry.js says which edition runs).
const HOTEL_CONTACTS = new Set();
let hotelRunning = true;
export const setHotelEdition = (running) => void (hotelRunning = Boolean(running));
/** Whether a contact (or its key) belongs to the running edition. */
export const inEdition = (contact) => {
  const key = typeof contact === "string" ? contact : contact?.key;
  if (OTHER_EDITION.has(key)) return false;
  if (HOTEL_CONTACTS.has(key)) return hotelRunning;
  const person = typeof contact === "string" ? CONTACTS[key] : contact;
  return !(person && OTHER_PEOPLE.has(`${person.name}|${person.organisation}`));
};

/**
 * People and partners the agents call or email. Phones default to the demo phone so a presenter can play every role;
 * `standIn` describes the AI voice that plays the person in rehearsal mode.
 */
export const CONTACTS = Object.assign(Object.create(null), {
  transport_vendor: {
    key: "transport_vendor",
    name: config.transport.vendorName,
    role: "Luxury transport partner",
    organisation: config.transport.vendorName,
    phone: config.transport.vendorPhone,
    realEmail: config.transport.vendorEmail || null,
    email: "reservations@pearl-limousines.example",
    standIn: { name: config.transport.dispatcherName, title: "reservations dispatcher", voice: config.transport.dispatcherVoice },
  },
  // Only a phone set for the chauffeur himself is conferenced in over PSTN; otherwise an AI chauffeur joins the call over ACS.
  chauffeur: {
    key: "chauffeur",
    name: env.CHAUFFEUR_NAME || "Tariq Hassan",
    role: "Chauffeur",
    organisation: config.transport.vendorName,
    phone: env.CONTACT_CHAUFFEUR_PHONE || "",
    realEmail: null,
    email: "dispatch@pearl-limousines.example",
    standIn: { voice: env.VOICE_CHAUFFEUR || "en-IN-AaravNeural" },
  },
  finance_manager: person("finance_manager", { name: config.finance.managerName, role: "Finance Manager", department: "Finance", email: "finance.manager@althuraya.example", standIn: { voice: "en-GB-LibbyNeural" } }),
  duty_engineer: person("duty_engineer", { name: "Rajesh Menon", role: "Duty Engineer", department: "Engineering", email: "duty.engineer@althuraya.example", standIn: { voice: "en-IN-PrabhatNeural" } }),
  it_oncall: person("it_oncall", { name: "Daniel Okafor", role: "On-call Network Engineer", department: "IT", email: "it.oncall@althuraya.example", standIn: { voice: "en-NG-AbeoNeural" } }),
  staff_maria: person("staff_maria", { name: "Maria Santos", role: "Room Attendant", department: "Housekeeping", email: "maria.santos@althuraya.example", standIn: { voice: "en-PH-RosaNeural" } }),
  staff_joseph: person("staff_joseph", { name: "Joseph Mensah", role: "Room Attendant", department: "Housekeeping", email: "joseph.mensah@althuraya.example", standIn: { voice: "en-KE-ChilembaNeural" } }),
  housekeeping_supervisor: person("housekeeping_supervisor", { name: "Grace Otieno", role: "Housekeeping Supervisor", department: "Housekeeping", email: "housekeeping@althuraya.example" }),
  engineering_team: person("engineering_team", { name: "Engineering team", role: "Engineering", department: "Engineering", email: "engineering@althuraya.example" }),
  it_servicedesk: person("it_servicedesk", { name: "IT Service Desk", role: "IT team", department: "IT", email: "it.servicedesk@althuraya.example" }),
  hr_manager: person("hr_manager", { name: "Leila Haddad", role: "HR Manager", department: "Human Resources", email: "hr@althuraya.example" }),
  front_office_manager: person("front_office_manager", { name: "Nadia Rahman", role: "Front Office Manager", department: "Front Office", email: "frontoffice@althuraya.example" }),
  revenue_manager: person("revenue_manager", { name: "Khalid Nasser", role: "Revenue Manager", department: "Revenue", email: "revenue@althuraya.example" }),
  // The Frontier stories' people. Partners ring a real person only when a phone is set for them (env or Designer →
  // Contacts); otherwise an AI stand-in plays them. `tickets: false` keeps them out of everyday service-ticket routing.
  duty_manager: person("duty_manager", { name: "Hassan Jaber", role: "Duty Manager", department: "Front Office", email: "duty.manager@althuraya.example", standIn: { voice: "en-GB-ThomasNeural" }, tickets: false }),
  security_desk: person("security_desk", { name: "Security control room", role: "Security", department: "Security", email: "security@althuraya.example", tickets: false }),
  fnb_team: person("fnb_team", { name: "Banquets & F&B team", role: "Food & Beverage", department: "Food & Beverage", email: "fnb@althuraya.example", tickets: false }),
  oncall_doctor: partner("oncall_doctor", { name: "Dr. Lina Farouk", role: "On-call physician", organisation: "Doha Medical Partners", email: "oncall@doha-medical-partners.example", standIn: { voice: "en-IE-EmilyNeural" } }),
  travel_partner: partner("travel_partner", { name: "Priya Nair", role: "Group desk", organisation: "Gulf Corporate Travel", email: "groups@gulf-corporate-travel.example", standIn: { voice: "en-ZA-LeahNeural" } }),
  coach_partner: partner("coach_partner", { name: "Omar Siddiqui", role: "Coach & minibus dispatch", organisation: "Doha Coach Lines", email: "dispatch@doha-coach-lines.example", standIn: { voice: "en-AU-WilliamNeural" } }),
  dhow_partner: partner("dhow_partner", { name: "Faisal Rahimi", role: "Charter desk", organisation: "Al Bahr Private Dhows", email: "charters@albahr-dhows.example", standIn: { voice: "en-CA-LiamNeural" } }),
  florist: partner("florist", { name: "Maya Rizk", role: "Floral designer", organisation: "Petal & Palm Doha", email: "studio@petal-and-palm.example", standIn: { voice: "en-CA-ClaraNeural" } }),
  photographer: partner("photographer", { name: "Daniel Reyes", role: "Photographer", organisation: "Lens & Light Studio", email: "bookings@lens-and-light.example" }),
});
for (const key of Object.keys(CONTACTS)) HOTEL_CONTACTS.add(key);

/** Standby staff the HR agent can offer shifts to (rehearsal: Maria declines, Joseph accepts). */
export const STAFF = [
  { id: "S-214", contact: "staff_maria", name: "Maria Santos", role: "Room Attendant", department: "Housekeeping", overtimeHours: 2, weeklyHours: 40, onShiftTomorrow: false, skills: ["VIP turndown"], standInAnswer: "decline" },
  { id: "S-231", contact: "staff_joseph", name: "Joseph Mensah", role: "Room Attendant", department: "Housekeeping", overtimeHours: 4, weeklyHours: 40, onShiftTomorrow: false, skills: ["Suites"], standInAnswer: "accept" },
  { id: "S-248", contact: null, name: "Ana Reyes", role: "Room Attendant", department: "Housekeeping", overtimeHours: 1, weeklyHours: 48, onShiftTomorrow: true, skills: [], standInAnswer: null },
  { id: "S-262", contact: null, name: "Ibrahim Saleh", role: "Houseman", department: "Housekeeping", overtimeHours: 0, weeklyHours: 36, onShiftTomorrow: false, skills: [], standInAnswer: null },
];

/** A guest as a contact: emails go to the demo inbox unless the designer set a delivery address for this guest. */
export const guestContact = (guest) => ({
  key: `guest:${guest.id}`,
  name: guest.fullName ?? `${guest.title} ${guest.firstName} ${guest.lastName}`,
  role: "Hotel guest",
  organisation: null,
  phone: guest.phone,
  realEmail: guest.deliverTo || null,
  email: guest.email ?? null,
  persona: guest.rehearsal?.persona || null,
  standIn: { voice: guest.rehearsal?.voice ?? (["Ms.", "Mrs."].includes(guest.title) ? "en-GB-SoniaNeural" : "en-GB-RyanNeural") },
});

/** A waitlisted caller (not yet a guest in the booking system). */
export const waitlistContact = (entry) => ({
  key: `waitlist:${entry.id}`,
  name: `${entry.title} ${entry.firstName} ${entry.lastName}`,
  role: "Waitlisted guest",
  organisation: null,
  phone: entry.phone,
  realEmail: null,
  email: entry.email,
  standIn: { voice: entry.rehearsal?.voice ?? "en-GB-RyanNeural" },
});

/** Roster metadata for the browser (no private numbers beyond what the console dials anyway). */
export const teamView = () => ({
  agents: Object.values(AGENTS).map(({ voice, ...agent }) => ({ ...agent, voice })),
  contacts: Object.values(CONTACTS).map(({ key, name, role, organisation, department, phone, email, standIn, answer }) => ({ key, name, role, organisation: organisationOf(organisation) ?? null, department: department ?? null, phone: phone || null, email, standInVoice: standIn?.voice ?? null, answer: answer ?? null })),
  staff: STAFF.map(({ standInAnswer, ...staff }) => staff),
});
