// The GuestBooking table in Dynamics 365 Customer Service (Dataverse): one row per hotel booking with the guest, the
// stay, its value and what the AI concierge did for it. The table was made by the hotel's Dynamics 365 team (prefix
// cr9ef); scripts/d365-setup.js adds these columns, the app keeps live bookings in sync and scripts/d365-history.js loads
// the hotel's 90-day booking history.
import { ROOM_TYPES } from "./seed-data.js";

export const BOOKINGS = { entity: "cr9ef_guestbooking", set: "cr9ef_guestbookings", id: "cr9ef_guestbookingid", name: "cr9ef_name", contact: "cr9ef_Contact", key: "cr9ef_bookingref", solution: "Cr353be" };
// The hotel's own Customer Service app and its dashboard (scripts/d365-dashboard.js).
export const HOTEL_APP = { uniquename: "thur_GuestExperience", name: "Al Thuraya Guest Experience", dashboard: "Al Thuraya · Guest experience" };

// Choice values use the table publisher's option prefix (36266).
const choice = (options) => Object.fromEntries(options.map(([key, label, color], i) => [key, { value: 362_660_000 + i, label, color }]));

export const STATUS = choice([["Reserved", "Reserved", "#3D6192"], ["CheckedIn", "Checked in", "#1D7A4B"], ["CheckedOut", "Checked out", "#6B7483"], ["NoShow", "No-show", "#B42331"], ["Cancelled", "Cancelled", "#946200"]]);
export const ROOMS = choice(Object.keys(ROOM_TYPES).map((type) => [type, type]));
export const TIERS = choice([["Member", "Member", "#6B7483"], ["Silver", "Silver", "#8E99A8"], ["Gold", "Gold", "#A8864A"], ["Platinum", "Platinum", "#23426B"]]);
export const LANGUAGES = choice([["en", "English"], ["ar", "Arabic"]]);
export const CHANNELS = choice([["website", "Hotel website"], ["app", "Al Thuraya app"], ["ota", "Online travel agency"], ["agent", "Travel agent"], ["corporate", "Corporate agreement"], ["phone", "Phone reservations"], ["ai", "AI concierge"], ["walkin", "Walk-in"]]);
export const CHECK_IN = choice([["desk", "Front desk"], ["kiosk", "Passport self check-in (lobby avatar)"], ["referred", "Front desk (referred by the kiosk)"]]);
export const SENTIMENT = choice([["positive", "Positive", "#1D7A4B"], ["neutral", "Neutral", "#6B7483"], ["negative", "Negative", "#B42331"]]);
export const SOURCE = choice([["live", "AI concierge app (live)", "#A8864A"], ["history", "Hotel history", "#6B7483"]]);

const column = (kind, name, label, section, extra = {}) => ({ kind, schema: `cr9ef_${name}`, label, section, ...extra });
const text = (name, label, section, maxLength, extra) => column("String", name, label, section, { maxLength, ...extra });
const memo = (name, label, section, maxLength = 2000, extra) => column("Memo", name, label, section, { maxLength, ...extra });
const whole = (name, label, section, extra) => column("Integer", name, label, section, extra);
const money = (name, label, section, description) => column("Money", name, label, section, { description });
const pick = (name, label, section, options, extra) => column("Picklist", name, label, section, { options, ...extra });
const date = (name, label, section) => column("Date", name, label, section);
const when = (name, label, section) => column("DateTime", name, label, section);

/** The columns scripts/d365-setup.js adds (sections are the form's). */
export const BOOKING_COLUMNS = [
  text("GuestId", "Guest ID", "guest", 20, { description: "The guest in the Al Thuraya AI concierge app (G… live guests, P… and H… hotel history)" }),
  text("Salutation", "Title", "guest", 20),
  text("FirstName", "First name", "guest", 100),
  text("LastName", "Last name", "guest", 100),
  text("GuestName", "Guest name", "guest", 200),
  text("Email", "Email", "guest", 100, { format: "Email" }),
  text("MobilePhone", "Mobile phone", "guest", 30, { format: "Phone" }),
  text("Nationality", "Nationality", "guest", 60),
  pick("Language", "Preferred language", "guest", LANGUAGES),
  pick("LoyaltyTier", "Thuraya Rewards tier", "loyalty", TIERS),
  text("LoyaltyNumber", "Thuraya Rewards number", "loyalty", 20),
  whole("LoyaltyPoints", "Points balance", "loyalty"),
  whole("PreviousStays", "Previous stays", "loyalty"),
  text("BookingRef", "Booking reference", "stay", 20, { description: "The hotel's confirmation number (unique: the app finds the row by it)" }),
  pick("BookingStatus", "Booking status", "stay", STATUS),
  pick("BookingChannel", "Booked via", "stay", CHANNELS),
  pick("RoomType", "Room type", "stay", ROOMS),
  text("RoomNumber", "Room number", "stay", 10),
  date("ArrivalDate", "Arrival", "stay"),
  date("DepartureDate", "Departure", "stay"),
  whole("Nights", "Nights", "stay"),
  whole("Adults", "Adults", "stay"),
  whole("Children", "Children", "stay"),
  text("RatePlan", "Rate plan", "stay", 100),
  text("Guarantee", "Guarantee", "stay", 100),
  money("NightlyRate", "Nightly rate", "value"),
  money("RoomRevenue", "Room revenue", "value", "Nights × nightly rate"),
  money("ExtrasRevenue", "Spa, dining and transfers", "value", "Extras booked for the stay"),
  money("AIRevenue", "Sold by the AI concierge", "value", "Paid extras, upgrades and extensions the AI agents sold (part of the total)"),
  money("TotalValue", "Total stay value", "value", "Room revenue + extras"),
  text("ArrivalFlight", "Arrival flight", "arrival", 100),
  text("ExpectedArrival", "Expected arrival time", "arrival", 30),
  column("Boolean", "ArrivalConfirmed", "Arrival time confirmed", "arrival"),
  text("AirportTransfer", "Airport transfer", "arrival", 300),
  text("EarlyCheckIn", "Early check-in", "arrival", 100),
  text("LateCheckout", "Late check-out", "arrival", 100),
  pick("CheckInMethod", "Check-in method", "checkin", CHECK_IN),
  when("CheckedInOn", "Checked in on", "checkin"),
  text("IdDocument", "ID document", "checkin", 60, { description: "Document type and issuing country read at check-in (no document numbers or images are stored)" }),
  column("Decimal", "IdConfidence", "ID check confidence", "checkin", { precision: 3, min: 0, max: 1 }),
  memo("ConciergeNotes", "Notes for the AI concierge", "notes", 2000, { description: "What the hotel team wants the AI concierge to know about this guest: the app reads it within a minute" }),
  memo("Preferences", "Preferences", "notes"),
  memo("SpecialRequests", "Special requests", "notes", 4000),
  memo("HotelReservations", "Spa, dining and transfer bookings", "notes", 4000),
  memo("BookingChanges", "Booking changes", "notes"),
  memo("StayHistory", "Stay history", "notes"),
  memo("GuestNotes", "Guest profile notes", "notes"),
  whole("AIConversations", "AI conversations", "ai"),
  when("LastAIContact", "Last AI conversation", "ai"),
  pick("Sentiment", "Latest guest sentiment", "ai", SENTIMENT),
  memo("LastAISummary", "Latest AI summary", "ai"),
  whole("AIMissions", "AI missions for this guest", "ai"),
  whole("OpenFollowUps", "Open follow-ups for people", "ai"),
  pick("RecordSource", "Source", "sync", SOURCE),
  text("AppUpdatedBy", "Last changed in the app by", "sync", 100),
  whole("AppRevision", "App revision", "sync"),
  when("SyncedOn", "Synced from the app on", "sync"),
];
