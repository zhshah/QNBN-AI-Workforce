import { AGENTS } from "./personas.js";

/**
 * What an agent's tool is doing while it runs, in the hotel's words (the label consoles show until the result says what
 * was done). Unknown tools read as their name in plain words.
 */

const clip = (text, max = 60) => {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};
const words = (value) => String(value ?? "").replace(/_/g, " ").trim();
const at = (time) => (time ? ` at ${time}` : "");
const day = (date) => (date === "today" || date === "tomorrow" ? ` ${date}` : "");
const agentName = (key, fallback) => AGENTS[key]?.name ?? fallback;

function parse(raw) {
  if (raw && typeof raw === "object") return raw;
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function booking(verb, a) {
  if (a.service === "restaurant") return `${verb} a table${a.venue ? ` at ${a.venue}` : ""}${a.party_size ? ` for ${a.party_size}` : ""}${day(a.date)}${at(a.time)}`;
  if (a.service === "spa") return `${verb === "Checking" ? "Checking the spa's availability" : "Booking the spa"}${a.treatment ? ` (${words(a.treatment)})` : ""}${day(a.date)}${a.time ? ` for ${a.time}` : ""}`;
  if (a.service === "room_upgrade") return verb === "Checking" ? "Checking room upgrades" : `Upgrading the room${a.room_type ? ` to ${a.room_type}` : ""}`;
  if (a.service === "stay_extension") return verb === "Checking" ? "Checking an extra night" : `Extending the stay${a.new_check_out ? ` to ${a.new_check_out}` : ""}`;
  return verb === "Checking" ? "Checking availability" : "Making the booking";
}

const FAULT = { air_conditioning: "air-conditioning", plumbing: "plumbing", electrical: "electrical", tv: "TV", door_lock: "door lock" };

const UPDATE = {
  confirm_arrival: (a) => `Noting the arrival time${a.time ? ` (${a.time})` : ""}`,
  confirm_checked_in: () => "Confirming the check-in",
  request_early_check_in: (a) => `Requesting early check-in${at(a.time)}`,
  request_late_checkout: (a) => `Requesting late check-out${a.time ? ` until ${a.time}` : ""}`,
  confirm_check_out: () => "Confirming the departure plan",
};

const DOING = {
  find_booking: (a) => (a.confirmation_number ? `Finding booking ${clip(a.confirmation_number, 20)}` : a.last_name ? `Finding the booking for ${clip([a.first_name, a.last_name].filter(Boolean).join(" "), 40)}` : "Finding the booking"),
  get_booking_details: () => "Opening the guest's booking",
  search_hotel_knowledge: (a) => (a.query ? `Looking up “${clip(a.query)}”` : "Looking it up in the hotel's information"),
  check_availability: (a) => booking("Checking", a),
  make_reservation: (a) => booking("Booking", a),
  update_reservation: (a) => UPDATE[a.action]?.(a) ?? "Updating the booking",
  add_guest_request: (a) => (a.category === "feedback" ? "Noting the guest's feedback" : "Noting the guest's request"),
  arrange_airport_transfer: (a) => `Handing the ${a.direction === "departure" ? "ride to the airport" : "airport pickup"} to ${agentName("transport", "Transport")}`,
  report_room_issue: (a) => (a.category === "wifi" ? `Reporting the Wi-Fi problem to ${agentName("it", "IT")}` : `Reporting the ${FAULT[a.category] ?? "room"} problem to ${agentName("operations", "Operations")}`),
  hand_over_request: (a) => (a.request ? `Handing over “${clip(a.request, 50)}”` : "Handing the request to a colleague"),
  escalate_to_front_desk: () => "Asking the front desk to follow up",
  start_self_check_in: () => "Opening the passport scanner",
  end_call: () => "Wrapping up the call",
  end_chat: () => "Wrapping up the chat",
  add_to_call: () => "Bringing a partner into the call",
  remove_from_call: () => "Letting the partner leave the call",
  record_vendor_confirmation: () => "Recording the partner's confirmation",
  record_approval_decision: () => "Recording the manager's decision",
  record_dispatch: () => "Recording who is on the way",
  record_guest_update: () => "Noting what the guest was told",
  record_escalation: () => "Recording the engineer's answer",
  record_shift_response: () => "Recording the answer about the shift",
  record_arrival_status: () => "Recording the guest's arrival plan",
  record_pickup_change: () => "Moving the pickup",
  record_meeting_point: () => "Recording the meeting point",
  record_offer_response: () => "Recording the answer to the room offer",
  record_checkout_plan: () => "Recording the check-out plan",
  record_assignment: () => "Recording who takes the request",
  record_schedule: () => "Booking the repair slot",
  record_outcome: () => "Recording the outcome",
  get_medical_help: (a) => (a.emergency_signs?.length ? "Emergency: getting the duty manager and security" : "Bringing the on-call doctor to the guest"),
  rescue_group_travel: (a) => `Handing the stranded group${a.group_size ? ` of ${a.group_size}` : ""} to ${agentName("frontoffice", "the front office")}`,
  plan_special_occasion: (a) => `Pricing the ${clip(words(a.occasion) || "special occasion", 40)}`,
  book_special_occasion: () => "Booking the special occasion",
  record_doctor_plan: () => "Recording what the doctor decided",
  record_duty_response: () => "Recording the duty manager's answer",
  record_group_plan: () => "Recording the flight and the coach",
  record_boat_plan: () => "Recording the boat and the florist",
};

/** The running label for a tool call; `raw` is the model's JSON arguments (or the parsed object). */
export function toolDoing(name, raw) {
  const phrase = DOING[name]?.(parse(raw));
  if (phrase) return phrase;
  const text = words(name);
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}…` : "Working…";
}
