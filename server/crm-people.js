// The client organisations' people in QNBN's CRM (Dynamics 365 contacts, loaded from the same records the app keeps), as
// contacts the AI agents can email, text or call: "rep:<contact id>" is one representative, "client:<client id>" the
// client's primary one. A representative the directory also holds (a pack's own person) is that directory contact.
import { CONTACTS } from "./personas.js";
import { industry } from "./industry.js";
import { qnbn } from "./qnbn.js";
import { personOf } from "./qnbn-commercial.js";
import { CLIENT_REACH, CLIENTS } from "./qnbn-data.js";
import { vendorDirectory } from "./vendor-directory.js";

const KEY = /^(rep|client):([A-Za-z0-9_-]{2,40})$/;
const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));

/** A client's representatives as the CRM holds them: { id, name, role, kind, primary, email, phone, contactKey }. */
export function representativesOf(clientId) {
  const client = CLIENT[clientId];
  if (!client || industry.active().id !== "telecom") return [];
  return qnbn.contactsOf(client.id).map((p) => {
    const directory = p.fromPack ? CONTACTS[industry.contactKey(p.id)] : null;
    const who = personOf(p);
    return {
      id: p.id,
      name: directory?.name ?? who.name,
      role: directory?.role ?? who.role ?? "",
      kind: p.kind ?? null,
      primary: Boolean(p.primary),
      // The person's own address, else the starting records' test contact (Admin › Organisation); none: null, never reached.
      email: directory?.realEmail || p.email || CLIENT_REACH.email || null,
      phone: directory?.phone || p.phone || CLIENT_REACH.phone || null,
      contactKey: directory?.key ?? null,
    };
  });
}

/**
 * The contact behind "rep:…" or "client:…" (a client's representative, Telecommunications), or "vendor:…" / "vcon:…" (a
 * vendor's or partner's person, from Dynamics 365, any edition); null for anything else. Shaped like a directory contact.
 */
export function crmPerson(key) {
  if (/^(vendor|vcon):/.test(String(key ?? ""))) return vendorDirectory.person(key);
  const m = KEY.exec(String(key ?? ""));
  if (!m || industry.active().id !== "telecom") return null;
  const [, kind, id] = m;
  let client = null;
  let rep = null;
  if (kind === "client") {
    client = CLIENT[id] ?? CLIENTS.find((c) => c.short.toLowerCase() === id.toLowerCase()) ?? null;
    const reps = client ? representativesOf(client.id) : [];
    rep = reps.find((r) => r.primary) ?? reps[0] ?? null;
  } else {
    const record = qnbn.contactById(id);
    client = record ? (CLIENT[record.client] ?? null) : null;
    rep = client ? (representativesOf(client.id).find((r) => r.id === id) ?? null) : null;
  }
  if (!client || !rep) return null;
  // A pack's own person is the directory's contact (their persona, voice and call settings come with them).
  if (rep.contactKey && CONTACTS[rep.contactKey]) return CONTACTS[rep.contactKey];
  return { key: `rep:${rep.id}`, name: rep.name, role: rep.role, organisation: client.name, department: "Client", phone: rep.phone, email: rep.email, realEmail: rep.email, crm: { client: client.id, contact: rep.id } };
}
