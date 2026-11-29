import { config } from "./config.js";
import { crm, hotelToday, isAutopilot } from "./crm.js";
import { CONTACTS, guestContact, organisationOf } from "./personas.js";
import { callSettings } from "./call-settings.js";
import { toE164 } from "./whatsapp.js";
import { ASSUMPTIONS, STAFF_MINUTES } from "./mission-value.js";
import { approvers } from "./approvers.js";
import { hotelClock, parseTime } from "./clock.js";
import { workflows } from "./workflows.js";
import { designer } from "./designer.js";
import { industry } from "./industry.js";
import { shiftDefaults } from "./playbooks/staffCover.js";
import { representativesOf } from "./crm-people.js";
import { showcase } from "./qnbn-showcase.js";

// QNBN's client processes are cast with a client's representative (never a hotel guest): who would ask for each.
const QNBN_CAST = { "Client reports a loss of service": "ACC-OOREDOO", "Central office access request": "ACC-MSFT", "Reason-for-outage report and service credits": "ACC-QE" };
function castRepresentative(processName) {
  const reps = representativesOf(QNBN_CAST[processName] ?? "ACC-OOREDOO");
  const r = reps.find((x) => x.primary) ?? reps[0];
  return r ? `rep:${r.id}` : null;
}

/**
 * The demo scenario library: situations a hotel meets every day, each cast with a demo guest whose booking fits.
 * A conversation scenario starts with the guest (an AI voice plays them, or the presenter does on a real phone or at
 * the avatar); the agents then hand the work on by themselves. A back-office scenario starts a mission directly.
 * entry: inbound (the guest calls the hotel) | outbound (the concierge calls the guest) | avatar (lobby screen) | mission
 * requires: in_house | arriving | arriving_today | departing_today | checked_out
 */
export const SCENARIOS = [
  // ---- Frontier: people and partners join the agents' calls; a person approves in Teams ----
  {
    id: "frontier-doctor",
    title: "A doctor joins the guest's call",
    area: "frontier",
    entry: "inbound",
    guestId: "G1015",
    requires: "in_house",
    agents: ["concierge", "frontoffice", "operations", "finance"],
    tags: ["Frontier", "Human in the call", "Medical"],
    summary: "Late at night a mother writes that her daughter has a fever. Layla calls her back and brings the hotel's on-call doctor into the same call: the doctor decides, and the AI team arranges everything around her decision.",
    ask: "get a doctor to see your seven-year-old daughter Lina, who has had a fever of 38.5 since this afternoon and is very tired",
    details: "She is drinking a little water, has no rash and is breathing normally. You are in your room with her. If they say they will call you back with a doctor, thank them and say goodbye.",
    purpose: "checkin_followup",
    mood: "Worried but calm.",
    frontier: {
      mission: "frontier_medical",
      story: [
        "The guest asks for a doctor on any channel. Layla checks for emergency signs first (then it is 999, the duty manager and security at once) and never gives medical advice.",
        "Layla calls the guest back and adds the on-call doctor to the same call: the doctor asks her questions and decides, a room visit or the emergency department. Layla records only what the doctor decided.",
        "Around the decision: the duty manager is told by email and Teams, security escorts the doctor from the lobby, housekeeping brings blankets and water, tomorrow's check-out moves at no charge, the visit fee goes on the bill only with the guest's yes, and Layla checks in at 09:00.",
      ],
      people: [
        { key: "oncall_doctor", part: "joins" },
        { key: "duty_manager", part: "alert" },
        { key: "security_desk", part: "email" },
        { key: "housekeeping_supervisor", part: "email" },
      ],
      samples: {
        call: "Hello, my daughter is seven and has had a fever of 38.5 since this afternoon, and she is very tired. Can you get a doctor to see her?",
        message: "Hi, my daughter (7) has had a fever of 38.5 since this afternoon and she's very tired. Can you get a doctor to see her?",
        sms: "My daughter (7) has had a fever of 38.5 since this afternoon and is very tired. Can you get a doctor to see her?",
        email: { subject: "A doctor for my daughter", text: "Hello,\n\nMy daughter is seven and has had a fever of 38.5 since this afternoon. She is very tired. Could you get a doctor to see her? Please call me back on my mobile.\n\nThank you" },
      },
      value: `${STAFF_MINUTES.frontier_medical} min of staff time returned · the doctor on the line minutes after the first message (measured on every mission)`,
    },
  },
  {
    id: "frontier-stranded-group",
    title: "Stranded delegation: flight cancelled",
    area: "frontier",
    entry: "inbound",
    guestId: "G1007",
    requires: "in_house",
    agents: ["concierge", "frontoffice", "transport", "finance", "operations"],
    tags: ["Frontier", "Two partners on one call", "Approval in Teams"],
    summary: "Twelve colleagues are stranded by a cancelled flight. Reem holds the rooms at a group rate a manager approves in Teams, Karim settles the flight and the coach with two partners on one call, and the group is looked after tonight.",
    ask: "get rooms tonight for your group of twelve colleagues from Nordwerk and the first flight home tomorrow, because your Qatar Airways flight QR 59 to Munich tonight was cancelled",
    details: "Your own room is already booked tonight. Nordwerk pays: please invoice the company. Two of the group are vegetarian.",
    purpose: "checkin_followup",
    mood: "Under pressure but polite: you are responsible for the group.",
    frontier: {
      mission: "frontier_group",
      story: [
        "The group lead writes on any channel: the flight is cancelled and twelve people need a bed tonight. Reem holds real rooms (availability drops at once) at a distressed-group rate: 30% below tonight's rate, never under the floor.",
        "Beyond Reem's own limit the rate goes to the designated rates approver as a Teams card (rooms, rates, revenue, occupancy): approve, or reject and Reem applies her best rate.",
        "Karim calls the travel agency's group desk and adds the coach company to the same call: the first flight home, check-in and the lobby pickup agreed by all three. Amira orders the coach (a manager approves above her limit), the kitchen prepares dinner and breakfast boxes, and the lead gets the itinerary.",
      ],
      people: [
        { key: "travel_partner", part: "callee" },
        { key: "coach_partner", part: "joins" },
        { key: "fnb_team", part: "email" },
        { key: "revenue_manager", part: "email" },
      ],
      approvals: ["rates", "purchases"],
      samples: {
        call: "Hi, our flight QR 59 to Munich tonight has been cancelled. There are twelve of us from Nordwerk: we need rooms for one more night and the first flight tomorrow.",
        message: "Our QR 59 flight to Munich tonight is cancelled. There are 12 of us from Nordwerk. We need to stay one more night and get on the first flight tomorrow. Please invoice Nordwerk.",
        sms: "Our QR 59 to Munich tonight is cancelled. 12 of us from Nordwerk need rooms tonight and the first flight tomorrow. Invoice Nordwerk.",
        email: { subject: "Flight cancelled: 12 of us need rooms tonight", text: "Hello,\n\nOur QR 59 flight to Munich tonight has been cancelled. There are 12 of us from Nordwerk. We need to stay one more night and get on the first flight tomorrow. Please invoice Nordwerk.\n\nThank you" },
      },
      value: `Revenue from rooms that would otherwise stand empty tonight (counted only once booked at the approved rate) · ${STAFF_MINUTES.frontier_group} min of staff time returned`,
    },
  },
  {
    id: "frontier-sunset-surprise",
    title: "Sunset surprise on the bay",
    area: "frontier",
    entry: "inbound",
    guestId: "G1002",
    requires: "in_house",
    agents: ["concierge", "transport", "finance", "operations"],
    tags: ["Frontier", "Two partners on one call", "Approval in Teams"],
    summary: "A guest asks for an anniversary surprise at sunset on a private boat. Layla prices a package, books it only after an explicit yes, Karim settles the boat and the flowers with two partners on one call, and a manager approves the partner orders in Teams.",
    ask: "arrange a surprise for your husband today at sunset on a private boat, with flowers and a photographer, for your wedding anniversary; your budget is up to twenty thousand riyals",
    details: "Your husband Michael flew in to join you for the weekend. If they say the sunset is too soon to prepare, accept the time they offer. When they tell you the package and its total price, say clearly: Yes, please book it.",
    purpose: "checkin_followup",
    mood: "Excited and a little secretive: your husband must not find out.",
    frontier: {
      mission: "frontier_occasion",
      story: [
        "The guest asks for a special occasion on any channel. Layla prices a package within the budget (private dhow, floral styling, photographer, chef's dinner on board, limousine, room surprise), valid for 30 minutes.",
        "Nothing is booked until the guest says yes to the exact total. Then Karim calls the dhow charter and adds the florist to the same call: berth, boarding time and when the florist dresses the boat.",
        "Amira's partner orders go to the designated purchases approver in Teams; the photographer is booked, the kitchen and housekeeping prepare dinner and the room surprise, the guest gets the itinerary (only the guest: it is a surprise) and the package goes on the room bill.",
      ],
      people: [
        { key: "dhow_partner", part: "callee" },
        { key: "florist", part: "joins" },
        { key: "photographer", part: "email" },
        { key: "fnb_team", part: "email" },
        { key: "housekeeping_supervisor", part: "email" },
      ],
      approvals: ["purchases"],
      samples: {
        call: "Hello, it's our wedding anniversary today. Can you arrange a surprise for my wife at sunset on a private boat, with flowers and a photographer? My budget is up to twenty thousand riyals.",
        message: "It's our wedding anniversary today. Can you arrange a surprise for my wife at sunset on a private boat, with flowers and a photographer? Budget up to QAR 20,000.",
        sms: "Our anniversary is today: a sunset surprise for my wife on a private boat, with flowers and a photographer? Budget up to QAR 20,000.",
        email: { subject: "Anniversary surprise at sunset", text: "Hello,\n\nIt's our wedding anniversary today. Can you arrange a surprise for my wife at sunset on a private boat, with flowers and a photographer? My budget is up to QAR 20,000.\n\nThank you" },
      },
      then: "When the concierge gives the package and its total, reply: “Yes, please book it.”",
      value: `In-house services + a ${Math.round(ASSUMPTIONS.partnerMargin * 100)}% margin on partner services (counted only once the guest said yes and it is booked) · ${STAFF_MINUTES.frontier_occasion} min of staff time returned`,
    },
  },

  // ---- front office ----
  { id: "valet-car", title: "Car brought to the main entrance", area: "front_office", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge", "frontoffice"], tags: ["Hand-off", "Urgent"], summary: "The guest phones for her car from valet parking. The front office agent raises a ticket, phones the right colleague and the concierge calls her back with the time.", ask: "have your car brought from valet parking to the main entrance in fifteen minutes", details: "It is a black Range Rover; you are driving to a meeting in West Bay.", purpose: "checkin_followup" },
  { id: "luggage-pickup", title: "Luggage collected from the room", area: "front_office", entry: "inbound", guestId: "G1007", requires: "in_house", agents: ["concierge", "frontoffice"], tags: ["Hand-off"], summary: "An early departure: the guest wants his suitcases collected tonight and kept at the bell desk.", ask: "have your three suitcases collected from your room at ten tonight and kept at the bell desk until your early departure tomorrow", details: "Your taxi to the airport is at five tomorrow morning.", purpose: "checkin_followup" },
  { id: "wake-up-call", title: "Wake-up call before an early flight", area: "front_office", entry: "inbound", guestId: "G1007", requires: "in_house", agents: ["concierge", "frontoffice"], tags: ["Hand-off"], summary: "A wake-up call for 05:15 goes to the front office agent as a ticket for the night team.", ask: "book a wake-up call for five fifteen tomorrow morning", details: "Your flight to Munich leaves at eight.", purpose: "checkin_followup" },
  { id: "early-check-in", title: "Early check-in on arrival day", area: "front_office", entry: "outbound", guestId: "G1001", requires: "arriving", agents: ["concierge"], tags: ["Arrival"], summary: "The concierge's pre-arrival call: the guest confirms his arrival and asks to check in early; it is recorded on the booking.", ask: "check in early, at around ten in the morning, because your flight lands at seven", details: "Flight QR 16 from London, two adults.", purpose: "pre_arrival" },
  { id: "late-checkout-request", title: "Late check-out request", area: "front_office", entry: "inbound", guestId: "G1007", requires: "in_house", agents: ["concierge"], tags: ["Policy"], summary: "The concierge checks the late check-out policy for his loyalty tier and records the request.", ask: "keep your room until three tomorrow afternoon", details: "Your flight home is only in the evening.", purpose: "checkin_followup" },

  // ---- housekeeping ----
  { id: "towels-pillow", title: "Extra towels and a firmer pillow", area: "housekeeping", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge", "operations"], tags: ["Hand-off"], summary: "Amenities for the room: the operations agent routes it to housekeeping and the right attendant takes it.", ask: "have two extra bath towels and a firmer pillow brought to your room", details: "You are in the room now.", purpose: "checkin_followup" },
  { id: "laundry-suit", title: "Suit pressed for tonight", area: "housekeeping", entry: "inbound", guestId: "G1007", requires: "in_house", agents: ["concierge", "operations"], tags: ["Hand-off"], summary: "Laundry with a deadline: a suit collected, pressed and back in the room by 18:00.", ask: "have a suit collected, pressed and returned to your room by six this evening", details: "It is a dark blue wool suit for a dinner at seven.", purpose: "checkin_followup" },
  { id: "room-makeup", title: "Room made up while at the pool", area: "housekeeping", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge", "operations"], tags: ["Hand-off"], summary: "The guest steps out: housekeeping makes up the room now.", ask: "have your room made up now while you are at the pool for the next hour", details: "Please also replace the bathrobes.", purpose: "checkin_followup" },
  { id: "baby-cot", title: "Baby cot for a family arrival (Arabic)", area: "housekeeping", entry: "outbound", guestId: "G1004", requires: "arriving", agents: ["concierge", "operations"], tags: ["Arabic", "Family", "Hand-off"], summary: "A pre-arrival call in Arabic: the family asks for a baby cot and a bottle warmer in the suite before they arrive.", ask: "have a baby cot and a bottle warmer ready in the family suite when you arrive", details: "You travel with your husband and your eight-month-old son.", purpose: "pre_arrival" },

  // ---- engineering ----
  { id: "ac-not-cooling", title: "Air conditioning not cooling (VIP)", area: "engineering", entry: "inbound", guestId: "G1003", requires: "in_house", agents: ["concierge", "operations"], tags: ["VIP", "Urgent", "Repair"], summary: "A Platinum guest's room is at 28 °C: a P1 work order, the duty engineer dispatched by phone and a call back with the ETA.", ask: "get the air conditioning fixed: it is blowing warm air and the room is at twenty-eight degrees", details: "You are in the room now and have a video call at four.", purpose: "checkin_followup", mood: "Tired and a little impatient, but polite." },
  { id: "shower-leak", title: "Leaking shower found on a check-in call", area: "engineering", entry: "outbound", guestId: "G1002", requires: "in_house", agents: ["concierge", "operations"], tags: ["Repair"], summary: "The concierge's check-in follow-up uncovers a problem: the shower drain is blocked and water pools on the floor.", ask: "when they ask how the room is, say the shower drain is blocked and water is pooling on the bathroom floor, and ask for someone to fix it", details: "You will be out between two and four.", purpose: "checkin_followup" },
  { id: "door-lock", title: "Key card no longer opens the door", area: "engineering", entry: "avatar", guestId: "G1007", requires: "in_house", agents: ["concierge", "operations"], tags: ["Repair", "Urgent", "Avatar"], summary: "At the lobby screen: the guest's key card stopped working. The door lock goes to engineering at once.", ask: "get help because your key card no longer opens your door, room fourteen twelve", details: "You are standing in the lobby with your shopping bags.", purpose: "checkin_followup" },

  // ---- Wi-Fi & tech ----
  { id: "wifi-drops", title: "Wi-Fi drops before a video call", area: "tech", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge", "it"], tags: ["Urgent"], summary: "The IT agent runs diagnostics on the room's access point, escalates to the on-call engineer and sends a premium Wi-Fi pass.", ask: "get the Wi-Fi fixed: it keeps dropping and you have an important video call in an hour", details: "Your laptop and phone both lose the connection every few minutes.", purpose: "checkin_followup" },

  // ---- transport ----
  { id: "airport-pickup", title: "Airport pickup for tomorrow's arrival", area: "transport", entry: "outbound", guestId: "G1001", requires: "arriving", agents: ["concierge", "transport", "finance"], tags: ["Partner", "Transfer"], summary: "On the pre-arrival call the guest accepts a luxury pickup: the transport agent books it with the partner and finance issues the purchase order.", ask: "accept the airport pickup when it is offered", details: "You land tomorrow at seven ten in the morning on QR 16 from London: two passengers, three suitcases.", purpose: "pre_arrival" },
  { id: "airport-dropoff", title: "Late check-out and a car to the airport", area: "transport", entry: "outbound", guestId: "G1003", requires: "departing_today", agents: ["concierge", "transport", "finance"], tags: ["Transfer", "VIP"], summary: "The check-out call: the Platinum guest keeps the room until 16:00 by policy and books a car to the airport for tonight.", ask: "keep the room until four in the afternoon and book a car to the airport at ten thirty tonight", details: "Flight QR 804 at one fifteen at night: one passenger, two suitcases.", purpose: "checkout" },
  { id: "taxi-souq", title: "Taxi to Souq Waqif now", area: "transport", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge", "transport"], tags: ["Partner", "Urgent", "Hand-off"], summary: "A ride in ten minutes: the transport agent phones the limousine partner and the guest gets the car details.", ask: "get a taxi to Souq Waqif in ten minutes", details: "Two people; you are waiting in the lobby.", purpose: "checkin_followup" },
  { id: "desert-safari", title: "Desert safari tomorrow", area: "transport", entry: "inbound", guestId: "G1007", requires: "in_house", agents: ["concierge", "frontoffice"], tags: ["Experience", "Hand-off"], summary: "The concierge explains the Inland Sea safari (24 hours' notice, QAR 450 per person) and hands the booking to the front office.", ask: "book a desert safari to the Inland Sea for two people tomorrow afternoon", details: "You and a colleague; you are free from one o'clock.", purpose: "checkin_followup" },

  // ---- dining & spa ----
  { id: "dinner-booking", title: "Dinner at The Pearl Grill", area: "dining", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge"], tags: ["Booking"], summary: "The concierge checks availability, offers alternatives if eight is full and books the table in the booking system.", ask: "book a table for two at The Pearl Grill tonight at eight", details: "A quiet table if possible.", purpose: "checkin_followup" },
  { id: "spa-booking", title: "Signature massage tomorrow", area: "dining", entry: "inbound", guestId: "G1007", requires: "in_house", agents: ["concierge"], tags: ["Booking"], summary: "A spa slot checked, priced and booked, with alternatives when the time is taken.", ask: "book a sixty-minute signature massage at Sidra Spa tomorrow at four in the afternoon", details: "Any therapist is fine.", purpose: "checkin_followup" },
  { id: "in-room-dining", title: "Room-service order", area: "dining", entry: "inbound", guestId: "G1003", requires: "in_house", agents: ["concierge", "operations"], tags: ["Hand-off"], summary: "An in-room dining order becomes a ticket; with no dining contact in the directory, the duty manager arranges it.", ask: "have a club sandwich and a fresh orange juice sent to your room", details: "No tomatoes, please.", purpose: "checkin_followup" },

  // ---- VIP & celebrations ----
  { id: "anniversary", title: "Anniversary surprise in the room", area: "vip", entry: "outbound", guestId: "G1010", requires: "arriving", agents: ["concierge", "frontoffice"], tags: ["VIP", "Celebration", "Hand-off"], summary: "On the pre-arrival call the guest asks for flowers and a cake for her anniversary; the front office arranges it.", ask: "have flowers and a small cake in the room tonight for your wedding anniversary", details: "Your husband does not know: it is a surprise. White roses if possible.", purpose: "pre_arrival" },
  { id: "birthday-dinner", title: "Birthday dinner with a cake", area: "vip", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge", "frontoffice"], tags: ["Celebration", "Booking", "Multi-agent"], summary: "One call, two jobs: the concierge books the table herself and hands the birthday cake to the front office.", ask: "book a table for two at The Pearl Grill tonight at eight thirty and have a birthday cake brought to the table", details: "It is your sister's birthday; write 'Happy Birthday Emma' on the cake.", purpose: "checkin_followup" },
  { id: "arabic-vip-arrival", title: "Arabic-speaking VIP: arrival and pickup", area: "vip", entry: "outbound", guestId: "G1004", requires: "arriving", agents: ["concierge", "transport", "finance"], tags: ["Arabic", "VIP", "Transfer"], summary: "A pre-arrival call in Gulf Arabic: the guest confirms her arrival and books an airport pickup for the family.", ask: "confirm your arrival and accept the airport pickup when it is offered", details: "You land on your arrival day at two forty in the afternoon on QR 1073 from Kuwait: four passengers, six suitcases.", purpose: "pre_arrival" },

  // ---- rooms & revenue ----
  { id: "upgrade", title: "Sea-view upgrade", area: "revenue", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge"], tags: ["Upsell", "Revenue"], summary: "The concierge checks what is free, quotes the upgrade and books it when the guest accepts.", ask: "upgrade to a room with a sea view for the rest of your stay, if the price is reasonable", details: "Up to about QAR 400 more per night is fine.", purpose: "checkin_followup" },
  { id: "extend-stay", title: "One more night", area: "revenue", entry: "inbound", guestId: "G1007", requires: "in_house", agents: ["concierge"], tags: ["Revenue"], summary: "Availability checked and the extra night added to the booking at the quoted rate.", ask: "extend your stay by one more night", details: "Your meetings moved by a day.", purpose: "checkin_followup" },
  { id: "no-show", title: "No-show and the room resold", area: "revenue", entry: "mission", guestId: "G1009", requires: "arriving_today", clock: "17:01", mission: "late_arrival", agents: ["frontoffice", "finance"], tags: ["Time-based", "Revenue"], summary: "Two hours after his ETA the front office agent calls the guest: he is not coming. Finance applies the no-show fee, the room goes back on sale and the waitlist gets an offer." },
  { id: "overdue-checkout", title: "Room still occupied after check-out", area: "revenue", entry: "mission", guestId: "G1003", requires: "departing_today", clock: "12:31", mission: "late_checkout", agents: ["operations", "finance", "concierge", "transport"], tags: ["Time-based", "Revenue", "VIP"], summary: "At 12:31 the room is still occupied: operations flags it, finance prices the options and the concierge calls the guest." },

  // ---- billing ----
  { id: "bill-question", title: "A charge the guest does not recognise", area: "billing", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge"], tags: ["Complaint", "Billing"], summary: "The concierge reads the bill from the booking system, explains the charge and escalates the refund to a person.", ask: "ask what the dining charge on your bill is and have it removed, because you did not eat at the hotel restaurant last night", details: "You were out at a business dinner.", purpose: "checkin_followup", mood: "Firm but polite." },
  { id: "invoice-company", title: "Invoice made out to the company", area: "billing", entry: "inbound", guestId: "G1007", requires: "in_house", agents: ["concierge", "finance"], tags: ["Billing", "Hand-off"], summary: "An invoice request goes to the finance agent, who routes it to the finance manager.", ask: "have your invoice made out to your company, Nordwerk Industrietechnik GmbH in Munich, and emailed to your accounts team", details: "The company's VAT number is DE 123 456 789.", purpose: "checkin_followup" },

  // ---- service recovery ----
  { id: "noisy-neighbours", title: "Noisy neighbours at night", area: "recovery", entry: "inbound", guestId: "G1002", requires: "in_house", agents: ["concierge", "frontoffice"], tags: ["Complaint", "Urgent", "Hand-off"], summary: "A complaint at night: the front office agent gets the duty manager to deal with it and the guest is called back.", ask: "ask for something to be done about loud music from the room next door: it is keeping you awake", details: "It has been going on for an hour.", purpose: "checkin_followup", mood: "Tired and annoyed." },
  { id: "unhappy-vip", title: "Unhappy VIP asks for a manager", area: "recovery", entry: "inbound", guestId: "G1003", requires: "in_house", agents: ["concierge", "operations"], tags: ["Complaint", "VIP"], summary: "The concierge apologises, gets housekeeping on the room at once and has a manager call the guest back.", ask: "complain that your room was not cleaned today, have it cleaned now and ask for a manager to call you", details: "You came back at three and nothing had been done.", purpose: "checkin_followup", mood: "Upset, as a Platinum member who expects better." },
  { id: "lost-item", title: "Item left behind after check-out", area: "recovery", entry: "inbound", guestId: "G1006", requires: "checked_out", agents: ["concierge", "frontoffice"], tags: ["Lost & found", "Hand-off"], summary: "A former guest calls about a charger left in the room; it becomes a lost-and-found ticket.", ask: "find the laptop charger you left in room zero nine zero seven and have it sent to your office in Dubai", details: "A white 65-watt charger, probably by the desk.", purpose: "feedback" },
  { id: "feedback-call", title: "Post-stay feedback call", area: "recovery", entry: "outbound", guestId: "G1006", requires: "checked_out", agents: ["concierge"], tags: ["Feedback"], summary: "The concierge asks how the stay was, records the rating and the comments for guest relations.", ask: "give a rating of four out of five: the pool was lovely but the Wi-Fi was slow in your room", details: "You would come back.", purpose: "feedback" },

  // ---- lobby avatar ----
  { id: "avatar-dinner-tip", title: "Walk-up: dinner tip and booking", area: "dining", entry: "avatar", guestId: "G1002", requires: "in_house", agents: ["concierge"], tags: ["Avatar", "Booking"], summary: "At the lobby screen the guest asks for a dinner recommendation and has the table booked on the spot.", ask: "ask for a good place for dinner tonight and book a table for two at eight", details: "You like grilled seafood.", purpose: "checkin_followup" },
  { id: "avatar-two-requests", title: "Walk-up: two requests, two agents", area: "front_office", entry: "avatar", guestId: "G1007", requires: "in_house", agents: ["concierge", "frontoffice", "operations"], tags: ["Avatar", "Multi-agent", "Hand-off"], summary: "One conversation, two hand-offs: the luggage goes to the front office agent, the laundry to the operations agent.", ask: "have your two suitcases brought down to the lobby at six tonight, and have two shirts laundered by tomorrow morning", details: "You are in the lobby now.", purpose: "checkin_followup" },

  // ---- people & staffing ----
  { id: "shift-gap", title: "Sick call: fill tomorrow's early shift", area: "people", entry: "mission", mission: "staff_cover", agents: ["hr"], tags: ["Staffing"], summary: "The HR agent checks the roster rules and phones standby room attendants until someone accepts." },

  // ---- arrivals with the hotel clock ----
  { id: "lost-at-airport", title: "Guest lost at the airport (three-way call)", area: "transport", entry: "mission", guestId: "G1011", requires: "arriving_today", clock: "16:31", mission: "late_arrival", agents: ["frontoffice", "transport", "finance", "operations"], tags: ["Three-way", "Time-based", "Partner"], summary: "Two hours overdue: the front office agent calls the guest, who cannot find his chauffeur, and adds the chauffeur to the live call." },
  { id: "delayed-arrival", title: "Flight delayed: hold the room, move the pickup", area: "transport", entry: "mission", guestId: "G1010", requires: "arriving_today", clock: "18:31", mission: "late_arrival", agents: ["frontoffice", "transport"], tags: ["Time-based", "Transfer"], summary: "The guest's flight was held: the room is held for her and the transport agent moves the airport pickup." },
];

export const AREAS = { frontier: "Frontier", front_office: "Front office", housekeeping: "Housekeeping", engineering: "Engineering", tech: "Wi-Fi & tech", transport: "Transport", dining: "Dining & spa", vip: "VIP & celebrations", revenue: "Rooms & revenue", billing: "Billing", recovery: "Service recovery", people: "People & staffing", designed: "Designed" };

const BY_ID = new Map(SCENARIOS.map((s) => [s.id, s]));
// The seed's fallback numbers are fictional: a real call must never dial them.
const FICTIONAL = /^\+1425555\d{4}$/;

/** Whether a scenario can run now: its guest must be in the state its story starts from. */
export function readiness(s) {
  if (!s.guestId) return { ready: true, phoneReady: true };
  const guest = crm.get(s.guestId);
  if (!guest) return { ready: false, reason: "This demo guest is not in the booking system: the story comes back with the next demo day" };
  const b = guest.booking;
  const today = hotelToday();
  const ok = {
    in_house: b.status === "CheckedIn",
    arriving: b.status === "Reserved",
    arriving_today: b.status === "Reserved" && b.checkIn === today,
    departing_today: b.status === "CheckedIn" && b.checkOut === today,
    checked_out: b.status === "CheckedOut",
  }[s.requires ?? "in_house"];
  const reason = ok ? null : `${guest.fullName} is no longer ${{ in_house: "in house", arriving: "arriving", arriving_today: "arriving today", departing_today: "checking out today", checked_out: "checked out" }[s.requires]}: the story comes back with the next demo day`;
  return { ready: Boolean(ok), reason, phoneReady: Boolean(guest.phone && !FICTIONAL.test(guest.phone)) };
}

/** The library as the consoles show it: the built-in scenarios and the designer's saved ones. */
export function scenarioView() {
  const inHouse = crm.list().find((g) => g.booking.status === "CheckedIn" && !isAutopilot(g)) ?? null;
  // An industry edition's own processes come first, in its pack's groups and order (the database keeps no order).
  const pack = industry.active();
  const areaOf = (group) => `edition-${group.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  const processes = (pack.processes ?? []).filter((p) => p.group);
  const groups = new Map(processes.map((p) => [p.name, p.group]));
  const rank = new Map(processes.map((p, i) => [p.name, i]));
  // QNBN serves organisations: its library holds its own processes only, and its showcase comes first.
  const b2b = pack.id === "telecom";
  const designed = designer.editionScenarios().filter((s) => !b2b || s.industry === pack.id).map((s) => {
    const group = s.industry === pack.id ? groups.get(s.name) : null;
    const guestId = s.subject.type === "guest" ? (b2b ? castRepresentative(s.name) : (s.subject.guestId ?? inHouse?.id ?? null)) : null;
    const rep = b2b && guestId ? crm.get(guestId) : null;
    const trigger = s.trigger.type === "clock" ? "Time-based" : s.trigger.type === "signal" ? (pack.alarms ? "Alarm runbook" : "Signal") : s.trigger.type === "request" ? "Guest asks" : null;
    return {
      id: `designed:${s.id}`,
      designedId: s.id,
      title: s.name,
      area: group ? areaOf(group) : "designed",
      entry: "mission",
      guestId,
      agents: [...new Set([s.leadAgent, ...s.steps.map((step) => step.agent).filter(Boolean)])],
      tags: ["Designed", ...(trigger ? [trigger] : []), ...(s.steps.some((step) => step.partner) ? ["Three-way"] : [])],
      summary: s.description || `Your designed scenario: ${s.steps.length} steps, led by the ${s.leadAgent} agent.`,
      ready: s.subject.type === "guest" ? Boolean(guestId) : s.subject.type === "record" ? Boolean(s.subject.recordId) : true,
      reason: s.subject.type === "guest" ? (guestId ? null : "Needs a guest in house") : s.subject.type === "record" && !s.subject.recordId ? "Run it from the Designer: choose the record it is about" : null,
      phoneReady: true,
      ...(rep ? { subject: { key: rep.id, name: rep.fullName, role: rep.role, organisation: rep.company } } : {}),
    };
  });
  const edition = designed.filter((s) => s.area !== "designed").sort((a, b) => rank.get(a.title) - rank.get(b.title));
  const present = new Set(edition.map((s) => s.area));
  const editionAreas = Object.fromEntries(processes.map((p) => [areaOf(p.group), p.group]).filter(([key]) => present.has(key)));
  const editionFirst = edition.length > 0;
  if (b2b) {
    const stories = showcase();
    return {
      areas: { ...(stories.length ? { showcase: "Showcase · agents and people" } : {}), ...editionAreas, designed: AREAS.designed },
      defaultArea: stories.length ? "showcase" : (Object.keys(editionAreas)[0] ?? null),
      areaIcon: pack.icon ?? null,
      scenarios: [...stories, ...edition, ...designed.filter((s) => s.area === "designed")],
    };
  }
  return {
    areas: { ...editionAreas, ...AREAS },
    // The library opens on the edition's first group (the hotel's on Frontier).
    defaultArea: editionFirst ? Object.keys(editionAreas)[0] : null,
    areaIcon: editionFirst ? pack.icon : null,
    scenarios: [...edition, ...SCENARIOS.map((s) => ({ ...s, ...readiness(s), ...(s.frontier && { frontier: frontierView(s) }) })), ...designed.filter((s) => s.area === "designed")],
  };
}

const ending = (phone) => String(phone).slice(-4);

/**
 * How each person in a Frontier story takes part on this app now: on their own phone, as an AI stand-in (and why), or by
 * email. The main call rings a real phone only on the hosted app: the guest who wrote in is called back on their own
 * phone; a partner when their contact (or the call settings) say "real phone". Someone added to the call joins as a
 * person only on a real call, from a number of their own.
 */
function frontierView(s) {
  const mode = callSettings.view().mode;
  const reach = (c) => {
    const phone = toE164(c.phone);
    if (c.answer === "ai") return { phone: null, why: "set to Always AI stand-in in Designer → Contacts" };
    if (!phone) return { phone: null, why: "set a number in Designer → Contacts" };
    if (!config.hosted) return { phone: null, why: "real calls need the app's public address" };
    return { phone, why: null };
  };
  const callee = s.frontier.people.find((p) => p.part === "callee");
  const calleeContact = callee ? CONTACTS[callee.key] : null;
  const calleePhone = calleeContact ? reach(calleeContact).phone : null;
  const realCall = calleeContact ? Boolean(calleePhone) && (calleeContact.answer === "phone" || mode === "phone") : config.hosted;
  const people = s.frontier.people
    .map(({ key, part }) => {
      const c = CONTACTS[key];
      if (!c) return null;
      const base = { key, part, name: c.name, role: c.role ?? null, organisation: organisationOf(c.organisation) ?? null };
      if (part === "alert") {
        // By default every colleague's phone is the demo phone: an emergency raised from it cannot ring it too.
        const shared = key === "duty_manager" && toE164(c.phone) && toE164(c.phone) === toE164(config.demoGuestPhone);
        const how = key !== "duty_manager" ? "told by email and a Teams alert" : `told by email and a Teams alert (phoned at once in an emergency${shared ? "; an AI stand-in when it is raised from the demo phone: set their own number in Designer → Contacts" : ""})`;
        return { ...base, joins: "email", how };
      }
      if (part === "email") return { ...base, joins: "email", how: "told by email" };
      const r = reach(c);
      const person = part === "callee" ? realCall : realCall && Boolean(r.phone) && r.phone !== calleePhone;
      const why = r.why ?? (part === "callee" ? "calls are set to AI stand-ins in the Operations center" : realCall ? "set a number of their own in Designer → Contacts" : "the call runs with AI stand-ins");
      return { ...base, joins: person ? "person" : "ai", phoneEnding: person ? ending(r.phone) : null, how: person ? `${part === "callee" ? "answers" : "joins"} as a person (phone ending ${ending(r.phone)})` : `AI stand-in (${why})` };
    })
    .filter(Boolean);
  const approvals = (s.frontier.approvals ?? []).map((type) => {
    const route = approvers.route(type);
    return { type, label: route.label, nominated: route.nominated, people: route.people.map((p) => p.name) };
  });
  return { ...s.frontier, people, approvals };
}

const FEMALE = new Set(["Ms.", "Mrs.", "Miss"]);

/** The AI guest's persona for a conversation scenario: who they are, what they want and how the call goes. */
function guestBrief(s, guest) {
  const b = guest.booking;
  const where =
    b.status === "CheckedIn" ? `staying in room ${b.roomNumber} until ${b.checkOut}` : b.status === "Reserved" ? `booked to arrive on ${b.checkIn} (booking ${b.confirmation})` : `who stayed in room ${b.roomNumber} until ${b.checkOut}`;
  const language = guest.language === "ar" ? "Speak Gulf Arabic (Qatari dialect), warmly and politely." : "Speak English.";
  const opening =
    s.entry === "outbound"
      ? '- The hotel is calling you. When you pick up, say only "Hello?". Let them lead; when they ask how things are or whether you need anything, bring up what you want.'
      : "- You are calling the hotel. When they answer, say who you are and what you want in one or two sentences.";
  return `You are ${guest.fullName}, a ${guest.loyalty.tier} member ${where} at ${config.hotel.name} in Doha. ${language}
${opening}
- What you want: ${s.ask}.
${s.details ? `- Details to give when asked: ${s.details}\n` : ""}${s.mood ? `- Your mood: ${s.mood}\n` : ""}- Answer their questions briefly and naturally. If they ask who you are, give your name; your booking reference is ${b.confirmation}.
- Once they have arranged it or told you who will, thank them and say goodbye.
- One or two short sentences per turn, like a real person on the phone. Never say you are an AI or that this is a test.`;
}

// A voice chosen for the guest in Designer → Customers wins; Arabic guests otherwise get a Qatari Arabic voice.
const guestVoice = (guest) => guest.rehearsal?.voice ?? (guest.language === "ar" ? (FEMALE.has(guest.title) ? "ar-QA-AmalNeural" : "ar-QA-MoazNeural") : guestContact(guest).standIn.voice);

/** A conversation scenario played with an AI guest: the persona, the voice and who starts the call. */
export function rehearsalPlan(id) {
  const s = BY_ID.get(id);
  if (!s || s.entry === "mission" || !readiness(s).ready) return null;
  const guest = crm.get(s.guestId);
  // At the lobby screen the avatar needs a person in front of it: with an AI guest the same visit runs as a phone call in.
  const entry = s.entry === "outbound" ? "outbound" : "inbound";
  return { scenario: s, guest, entry, purpose: s.purpose, instructions: guestBrief(s, guest), voice: guestVoice(guest) };
}

/** Starts a back-office scenario's mission; scenarios on the hotel clock move it there first, with the AI watch paused. */
export async function runMission(id) {
  const s = BY_ID.get(id);
  if (!s) throw Object.assign(new Error("Unknown scenario"), { status: 404 });
  if (s.entry !== "mission") throw Object.assign(new Error("This scenario is a conversation: play it from the Scenarios tab"), { status: 400 });
  const state = readiness(s);
  if (!state.ready) throw Object.assign(new Error(state.reason), { status: 409 });
  if (s.clock) {
    await hotelClock.setAutopilot(false);
    await hotelClock.set(parseTime(s.clock));
  }
  if (s.mission === "staff_cover") return workflows.start("staff_cover", { reason: shiftDefaults().reason });
  return workflows.start(s.mission, { guest: crm.get(s.guestId), trigger: "operator" });
}
