// The people the agents work with in the running edition, one directory for everyone who reads it (the AI Orchestrator,
// Ask, the plans): our own staff, the clients' people and the outside partners, each partner with the kind of partner it
// is. The hotel's own built-in people only count in the Hospitality edition (personas.js, inEdition).
import { config } from "./config.js";
import { industry } from "./industry.js";
import { networkTwin } from "./network-twin.js";
import { CONTACTS, inEdition, organisationOf, ownOrganisation } from "./personas.js";
import { CLIENTS } from "./qnbn-data.js";

/** The edition's clients by organisation (telecom: every client account in the CRM and the organisations on the network twin). */
export function clientOrganisations() {
  return industry.active().id === "telecom" ? new Set([...CLIENTS.flatMap((c) => [c.name, c.short]), ...networkTwin.clients().map((c) => c.client)]) : new Set();
}
// A client organisation's department that works with us as a partner (permits, regulation, utilities, contracting).
const PARTNER_ROLE = /contractor|roads projects|regulat|licens|permit|power supply|grid/i;

/** person (our own staff), partner (suppliers, contractors, authorities) or customer (a client organisation's contact). */
export function categoryOf(contact, clients = clientOrganisations()) {
  if (!contact.organisation || ownOrganisation(contact.organisation)) return "person";
  if (clients.has(contact.organisation) && !PARTNER_ROLE.test(`${contact.department ?? ""} ${contact.role ?? ""}`)) return "customer";
  return "partner";
}

// What kind of partner an outside organisation is, from its name, role and department: the first that fits.
const PARTNER_TYPES = [
  [/emergency|civil defen|\b999\b|ambulance|police/i, "Emergency services"],
  [/subsea|carrier|international|cable system|\bgbi\b|\bnoc\b.*(operator|subsea)/i, "Carrier"],
  [/contractor|contracting|civil works|splic|fiberworks|\bmep\b|refrigeration|maintenance|facilities desk/i, "Contractor"],
  [/authority|ministry|ashghal|baladiya|municipal|regulat|\bcra\b|customs|government|roads projects/i, "Authority"],
  [/kahramaa|utility|electricity|\bwater\b|power supply/i, "Utility"],
  [/vendor|supplier|procure|applicant|distributor/i, "Supplier"],
  [/transport|limousine|chauffeur|coach|dhow|travel|airport|baggage|courier/i, "Transport & travel"],
  [/medical|doctor|physician|clinic|hospital|pharmacy/i, "Medical"],
  [/florist|catering|events?\b|venue/i, "Events & venues"],
];

/** The kind of partner an outside organisation is ("Contractor", "Authority", "Carrier"…), or "Partner". */
export function partnerType(contact) {
  const words = `${contact.organisation ?? ""} ${contact.role ?? ""} ${contact.department ?? ""} ${contact.name ?? ""}`;
  return PARTNER_TYPES.find(([pattern]) => pattern.test(words))?.[1] ?? "Partner";
}

/**
 * Whether the agents may reach this contact here: the edition's own people and customers, people added in the Designer
 * (or by the AI Orchestrator), and every outside partner and supplier. Outside the hotel, the hotel's own built-in staff
 * and partners stay out (they are not this organisation's people), and so do another edition's industry pack's people.
 */
export function offered(c) {
  if (!c?.key || !c.name || !inEdition(c)) return false;
  return industry.active().id === "hospitality" || /^c_/.test(c.key) || !ownOrganisation(c.organisation);
}

/** The directory as the agents see it: every contact they may reach, with its category and (partners) partner type. */
export function contactList() {
  const clients = clientOrganisations();
  return Object.values(CONTACTS)
    .filter(offered)
    .map((c) => {
      const category = categoryOf(c, clients);
      return { key: c.key, name: c.name, role: c.role ?? "", department: c.department ?? "", organisation: organisationOf(c.organisation) ?? config.hotel.name, category, partnerType: category === "partner" ? partnerType(c) : null, phone: Boolean(c.phone), email: Boolean(c.realEmail || c.email) };
    });
}
