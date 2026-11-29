import { crm, isAutopilot } from "../crm.js";
import { hhmm, parseTime } from "../clock.js";
import { AGENTS } from "../personas.js";
import { defineAction } from "../platform-actions.js";
import { frontierRedirect } from "../playbooks/frontier/tools.js";
import { ownerOf, REQUEST_CATEGORIES } from "../playbooks/guestRequest.js";
import { reservations } from "../reservations.js";
import { workflows } from "../workflows.js";
import { asPerson, clip, fail, matcher, missionOf, plural, top } from "./kit.js";

/**
 * The Hospitality edition: a guest's booking (the guests in the CRM and the reservation ledger, as Ask finds them), and a
 * guest's service request handed to the right colleague as the concierge hands it (the "Guest request" mission: triage,
 * the person who arranges it, the service ticket and the call back).
 */

const HOSPITALITY = ["hospitality"];
const REF = /^(ATH-\d{6}|R\d{6})$/i;

const featured = (g) => ({ guestId: g.id, name: g.fullName, tier: g.loyalty?.tier ?? null, reference: g.booking.confirmation, roomType: g.booking.roomType, room: g.booking.roomNumber ?? null, arrives: g.booking.checkIn, departs: g.booking.checkOut, status: g.booking.status, eta: g.booking.arrival?.eta ?? null, inCrm: true });
const ledger = (r) => ({ guestId: null, name: r.name, tier: r.loyalty?.tier ?? null, reference: r.confirmation, roomType: r.roomType, room: r.roomNumber ?? null, arrives: r.checkIn, departs: r.checkOut, status: r.status, eta: r.eta ?? null, company: r.company ?? null, nights: r.nights, inCrm: false });

/** A guest of the CRM by their ID (G1001) or their booking reference. */
function guestNamed(text) {
  const key = clip(text, 40);
  const g = crm.get(key.toUpperCase()) ?? crm.list().find((x) => x.booking?.confirmation?.toUpperCase() === key.toUpperCase());
  if (g && !isAutopilot(g)) return g;
  if (REF.test(key) && reservations.get(key.toUpperCase())) throw fail(400, `${key.toUpperCase()} is in the reservation ledger, not among the guests the agents look after: make them a customer first (Designer › Customers)`);
  throw fail(400, `There is no guest “${key}”: give their ID (G…) or booking reference`);
}

defineAction({
  id: "booking.find",
  module: "Guests",
  title: "Find a guest booking",
  description: "Finds bookings by reference, the guest's name or a company: the guests the agents look after (in the CRM) and the hotel's reservation ledger, each with dates, room, status and loyalty tier.",
  inputs: [{ key: "search", label: "Booking reference, guest's name or company", type: "text", required: true, max: 60 }],
  outputs: [{ key: "bookings", label: "The bookings", type: "list" }],
  risk: "read",
  permission: "view.guests",
  agentOp: "guest.read",
  editions: HOSPITALITY,
  async run(input) {
    const text = clip(input.search, 60);
    const match = matcher(text);
    const byRef = REF.test(text) ? reservations.get(text.toUpperCase()) : null;
    const inLedger = byRef ? [byRef] : text.split(/[,;]/).flatMap((part) => (part.trim().length >= 2 ? reservations.list({ search: part.trim(), limit: 10, sort: "-checkIn" }).rows : []));
    const inCrm = crm.list().filter((g) => !isAutopilot(g) && g.booking && match?.(`${g.fullName} ${g.booking.confirmation} ${g.id}`));
    const bookings = top([...inCrm.map(featured), ...inLedger.map(ledger)]);
    return { summary: bookings.length ? `${plural(bookings.length, "booking")} matching “${text}”: ${bookings.slice(0, 3).map((b) => `${b.name} (${b.reference}, ${b.arrives} to ${b.departs})`).join("; ")}` : `No booking matches “${text}”`, data: { bookings } };
  },
});

defineAction({
  id: "guest.request",
  module: "Guests",
  title: "Record a guest's service request",
  description: "Hands a guest's request to the colleague whose desk it lands on, as the concierge does: they raise the service ticket, get the right person to arrange it and call the guest back with the time. A doctor, a stranded group or a special occasion is not a service request: the concierge's own processes handle those.",
  inputs: [
    { key: "guest", label: "Guest", type: "text", required: true, max: 40, help: "Their ID (G…) or booking reference" },
    { key: "request", label: "What they ask for", type: "longtext", required: true, max: 300 },
    { key: "category", label: "Kind", type: "enum", options: Object.entries(REQUEST_CATEGORIES).map(([value, label]) => ({ value, label })), default: "other" },
    { key: "when", label: "When", type: "text", max: 40, help: "A time such as 18:30, or words such as “after lunch”" },
    { key: "location", label: "Where", type: "text", max: 80 },
    { key: "urgent", label: "Urgent", type: "boolean" },
  ],
  outputs: [
    { key: "missionId", label: "The mission's ID" },
    { key: "owner", label: "The colleague it went to" },
  ],
  risk: "write",
  permission: "missions.start",
  agentOp: "handoff.start",
  editions: HOSPITALITY,
  async run(input, ctx) {
    const guest = guestNamed(input.guest);
    const details = clip(input.request, 300);
    const other = frontierRedirect(details);
    if (other) throw fail(400, `Not a service request: ${other.label}. The concierge's own process handles it (ask the concierge, or start it from the Designer)`);
    const minutes = parseTime(input.when);
    const at = minutes == null ? null : hhmm(minutes);
    const request = { details, category: Object.hasOwn(REQUEST_CATEGORIES, input.category ?? "") ? input.category : "other", when: at ?? clip(input.when, 40), at, location: clip(input.location, 80), urgency: input.urgent ? "urgent" : "normal" };
    const owner = AGENTS[ownerOf(request)] ?? AGENTS.frontoffice;
    if (ctx.practice) return { summary: `Would hand ${guest.fullName}'s request to ${owner.name} (${owner.title}): “${clip(details, 120)}”`, data: { practice: true, guest: guest.fullName, owner: owner.name, category: request.category } };
    const w = missionOf(ctx);
    const started = await asPerson(ctx, () => workflows.start("guest_request", { guest, request, trigger: ctx.identity ? "operator" : (w?.trigger ?? "operator") }));
    return { summary: `Handed ${guest.fullName}'s request to ${owner.name} (${owner.title}) as mission ${started.id}: “${clip(details, 120)}”`, data: { missionId: started.id, owner: owner.name, category: request.category, guest: guest.fullName }, link: `/?mission=${encodeURIComponent(started.id)}` };
  },
});
