import { useEffect, useRef, useState } from "react";
import { AlarmClock, BadgeCheck, BedDouble, CalendarCheck, CalendarClock, CalendarSearch, CarFront, ClipboardCheck, ClipboardPlus, DoorOpen, FileText, Flag, HandPlatter, Handshake, Headset, IdCard, MapPin, MessageSquareText, PenLine, Search, ServerCog, UserCheck, UserMinus, UserPlus, UserSearch, Wrench } from "lucide-react";
import { humanize } from "../../format.js";

/**
 * Every agent tool in the hotel's words: what the agent is doing while it runs and what it did (the result's own label
 * is shown when it says more), its icon and the system it touches.
 */
export const TOOL_META = {
  find_booking: { icon: UserSearch, system: "booking", doing: "Finding the booking", done: "Found the booking" },
  get_booking_details: { icon: FileText, system: "booking", doing: "Opening the guest's booking", done: "Opened the guest's booking" },
  check_availability: { icon: CalendarSearch, system: "booking", doing: "Checking availability", done: "Checked availability" },
  make_reservation: { icon: CalendarCheck, system: "booking", doing: "Making the booking", done: "Booked it" },
  update_reservation: { icon: PenLine, system: "booking", doing: "Updating the booking", done: "Updated the booking" },
  add_guest_request: { icon: ClipboardPlus, system: "booking", doing: "Noting the guest's request", done: "Noted the request" },
  escalate_to_front_desk: { icon: Headset, system: "booking", doing: "Asking the front desk to follow up", done: "Front desk asked to follow up" },
  search_hotel_knowledge: { icon: Search, system: "search", doing: "Looking it up in the hotel's information", done: "Found the answer" },
  arrange_airport_transfer: { icon: CarFront, system: "booking", doing: "Handing the airport transfer to Transport", done: "Handed the transfer over" },
  report_room_issue: { icon: Wrench, system: "booking", doing: "Reporting the room problem", done: "Reported the problem" },
  hand_over_request: { icon: HandPlatter, system: "booking", doing: "Handing the request to a colleague", done: "Handed the request over" },
  start_self_check_in: { icon: IdCard, system: "booking", doing: "Opening the passport scanner", done: "Opened the passport scanner" },
  record_vendor_confirmation: { icon: Handshake, system: "workflow", doing: "Recording the partner's confirmation", done: "Recorded the partner's answer" },
  record_approval_decision: { icon: BadgeCheck, system: "workflow", doing: "Recording the manager's decision", done: "Recorded the decision" },
  record_dispatch: { icon: Wrench, system: "workflow", doing: "Recording who is on the way", done: "Recorded who is on the way" },
  record_guest_update: { icon: MessageSquareText, system: "workflow", doing: "Noting what the guest was told", done: "Guest informed" },
  record_escalation: { icon: ServerCog, system: "workflow", doing: "Recording the engineer's answer", done: "Recorded the engineer's answer" },
  record_shift_response: { icon: CalendarClock, system: "workflow", doing: "Recording the answer about the shift", done: "Recorded the shift answer" },
  record_arrival_status: { icon: AlarmClock, system: "workflow", doing: "Recording the guest's arrival plan", done: "Recorded the arrival plan" },
  record_pickup_change: { icon: CarFront, system: "workflow", doing: "Moving the pickup", done: "Moved the pickup" },
  record_offer_response: { icon: BedDouble, system: "workflow", doing: "Recording the answer to the room offer", done: "Recorded the answer" },
  record_checkout_plan: { icon: DoorOpen, system: "workflow", doing: "Recording the check-out plan", done: "Recorded the check-out plan" },
  record_meeting_point: { icon: MapPin, system: "workflow", doing: "Recording the meeting point", done: "Meeting point agreed" },
  record_assignment: { icon: UserCheck, system: "workflow", doing: "Recording who takes the request", done: "Recorded who takes it" },
  record_schedule: { icon: CalendarClock, system: "workflow", doing: "Booking the repair slot", done: "Booked the repair slot" },
  record_outcome: { icon: ClipboardCheck, system: "workflow", doing: "Recording the outcome", done: "Recorded the outcome" },
  add_to_call: { icon: UserPlus, system: null, doing: "Bringing a partner into the call", done: "Partner added to the call" },
  remove_from_call: { icon: UserMinus, system: null, doing: "Letting the partner leave the call", done: "Partner left the call" },
  end_call: { icon: Flag, system: null, doing: "Wrapping up the call", done: "Wrapped up the call" },
  end_chat: { icon: Flag, system: null, doing: "Wrapping up the chat", done: "Wrapped up the chat" },
};

const toolWords = (name) => humanize(name ?? "step");
// Older records said "Running find_booking" or used system words: they read in the hotel's words too.
const RENAMED = [
  [/^CRM updated: (.+?) request added$/i, (m) => `Request noted: ${m[1]}`],
  [/^CRM updated: /i, () => "Booking updated: "],
  [/^Searched knowledge: "(.*)"$/i, (m) => `Looked up “${m[1]}”`],
  [/^Read the booking system record$/i, () => "Opened the guest's booking"],
  [/^Wrap-up: (.+)$/i, (m) => `Wrapped up · ${m[1].toLowerCase()}`],
  [/^Knowledge search \(empty query\)$/i, () => "Nothing to look up yet"],
];
const TECHNICAL = /^[a-z]+(?:_[a-z]+)+(?: (?:failed|was cut off; retrying|is not available on this call))?$|^(?:Running|Unknown tool) [a-z_]+$/;

/** An action's title in plain words: running, done or failed. */
export function actionTitle(action) {
  const meta = TOOL_META[action.name];
  const label = String(action.label ?? "").trim();
  if (!label || TECHNICAL.test(label)) {
    if (action.status === "running") return meta?.doing ?? `${toolWords(action.name)}…`;
    if (action.status === "error") return `${meta?.doing ?? toolWords(action.name)}: did not go through`;
    return meta?.done ?? toolWords(action.name);
  }
  for (const [pattern, swap] of RENAMED) {
    const match = label.match(pattern);
    if (match) return label.replace(pattern, swap(match));
  }
  return label;
}

/** An action's detail without system names (older passport scans named the reading service). */
export const actionDetail = (action) => (action.detail ? String(action.detail).replace(/^Azure (AI )?Document Intelligence reads the photo page$/i, "The visitor holds the passport photo page up to the camera") : null);

/** Re-renders every second while active (call timers). */
export function useTicker(active) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);
}

/** Counts down while active, then calls onDone once. */
export function useCountdown(active, seconds, onDone) {
  const [left, setLeft] = useState(seconds);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!active) return;
    setLeft(seconds);
    const started = Date.now();
    const timer = setInterval(() => {
      const remaining = seconds - Math.floor((Date.now() - started) / 1000);
      setLeft(Math.max(0, remaining));
      if (remaining <= 0) {
        clearInterval(timer);
        done.current();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [active, seconds]);
  return left;
}

/** Whole seconds until a moment (epoch ms), re-rendered as they pass; null when there is no moment. */
export function useSecondsUntil(at) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (at == null) return;
    const timer = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(timer);
  }, [at]);
  return at == null ? null : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/** Streams live audio levels into CSS variables (--agent, --guest) without re-rendering React. */
export function useLevelVars(sessionRef, elementRef, active) {
  useEffect(() => {
    if (!active) return;
    let frame;
    let agent = 0;
    let guest = 0;
    const tick = () => {
      const levels = sessionRef.current?.levels?.() ?? { agent: 0, guest: 0 };
      agent = agent * 0.75 + levels.agent * 0.25;
      guest = guest * 0.75 + levels.guest * 0.25;
      elementRef.current?.style.setProperty("--agent", agent.toFixed(3));
      elementRef.current?.style.setProperty("--guest", guest.toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      elementRef.current?.style.setProperty("--agent", "0");
      elementRef.current?.style.setProperty("--guest", "0");
    };
  }, [active, sessionRef, elementRef]);
}

export const elapsed = (live) => (live?.connectedAt ? Math.max(0, Math.round(((live.endedAt ?? Date.now()) - live.connectedAt) / 1000)) : 0);
