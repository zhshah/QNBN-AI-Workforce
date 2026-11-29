// Azure AI Search over the business's records, so any agent finds the right record by what it is about and not only by
// its exact name: the people directory (our staff, the clients' representatives and the outside partners with their
// type), the partner organisations' AI agents and, in the Telecommunications edition, the clients and their framework
// agreements. The records stay in their systems (Dynamics 365, the operations data, Azure SQL); the index holds a short
// text of each, embedded for vector search. A sync embeds only the records whose text changed and drops the ones gone.
import { createHash } from "node:crypto";
import { config } from "./config.js";
import { industry } from "./industry.js";
import { qnbn } from "./qnbn.js";
import { FAMILIES } from "./qnbn-commercial.js";
import { contactProfile, ESCALATION_LEVELS, profileOf } from "./qnbn-profiles.js";
import { contactList } from "./people.js";
import { representativesOf } from "./crm-people.js";
import { agentMesh } from "./agent-mesh.js";
import { indexedRecords, indexRecords, removeDocuments, searchRecordDocs } from "./knowledge.js";

export const RECORD_KINDS = { client: "Client", agreement: "Agreement", person: "Directory contact", representative: "Client representative", agent: "Partner AI agent" };
const GROUPS = { clients: ["client"], agreements: ["agreement"], people: ["person", "representative"], agents: ["agent"] };
export const RECORD_GROUPS = ["all", ...Object.keys(GROUPS)];
const SYNC_MS = 30 * 60_000;

const hashOf = (doc) => createHash("sha256").update(`${doc.title}\n${doc.content}`).digest("hex").slice(0, 20);
const safe = (text) => String(text).replace(/[^A-Za-z0-9_-]/g, "-");
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" }) : null);
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const text = (parts) => parts.filter(Boolean).join(" ");
const article = (word) => (/^[aeiou]/i.test(word) ? "an" : "a");

function clientRecords() {
  const out = [];
  const agreements = qnbn.agreements().items;
  const msfaOf = new Map(agreements.filter((a) => a.type === "msfa").map((a) => [a.client, a]));
  for (const c of qnbn.clients()) {
    const reps = representativesOf(c.id);
    const msfa = msfaOf.get(c.id);
    const families = agreements.filter((a) => a.client === c.id && a.type === "sfa" && !a.negotiation).map((a) => FAMILIES[a.family]?.label ?? a.family);
    const p = profileOf(c.id);
    const f = qnbn.crmFigures(c.id);
    out.push({
      kind: "client",
      key: `client:${c.id}`,
      ref: c.id,
      title: `${c.name} (${c.short})`,
      content: text([
        `${c.name} (${c.short}) is a QNBN client: ${c.type} in ${c.sector}, a client since ${c.since}, account ${c.id} in Dynamics 365.`,
        `Service level ${c.slaLabel}. ${c.services} active fibre services worth ${qar(c.mrcQar)} a month${c.pending ? `, ${c.pending} more being delivered` : ""}${c.critical ? `, ${c.critical} of them critical` : ""}.`,
        families.length ? `Buys: ${families.join(", ")}.` : "",
        `QNBN account manager: ${c.accountManager}.`,
        reps.length ? `Representatives: ${reps.map((r) => `${r.name}, ${r.role}${r.primary ? " (primary)" : ""}`).join("; ")}.` : "",
        msfa ? `Master services framework agreement ${msfa.id}: ${msfa.status}${msfa.commencedAt ? `, commenced ${day(msfa.commencedAt)}` : ""}${msfa.termEndAt ? `; the current term runs ${day(msfa.termStartAt)} to ${day(msfa.termEndAt)} and notice of non-renewal is due by ${day(msfa.noticeByAt)}` : ""}.` : "",
        p ? `Company: ${p.legalName}, customer account ${p.accountNumber}; ${p.industry}${p.isic ? ` (${p.isic})` : ""}; ${p.ownershipText}${p.group ? `; ${p.group}` : ""}. Head office: ${p.address}.${p.groupHeadquarters ? ` Group headquarters: ${p.groupHeadquarters}.` : ""}${p.website ? ` Website ${p.website}.` : ""}${p.employees ? ` About ${p.employees.toLocaleString("en-US")} employees.` : ""}${p.revenueQar ? ` Revenue ${qar(p.revenueQar)} (${p.revenueYear}).` : ""}${p.founded ? ` Founded ${p.founded}.` : ""} ${p.about}` : "",
        p ? `${p.tier} client. Billing: ${p.billing.cycle}; ${p.paymentTerms}${p.billing.poRequired ? "; a purchase order is required" : ""}.` : "",
        f?.lastOrder ? `Latest service order ${f.lastOrder.id} (${f.lastOrder.title}, ${f.lastOrder.stage}); ${f.openOrders} open orders.` : "",
      ]),
    });
    // A pack's own representative is in the directory already (as a person record).
    for (const r of reps.filter((x) => !x.contactKey)) {
      out.push({
        kind: "representative",
        key: `rep:${r.id}`,
        ref: r.id,
        title: `${r.name}, ${c.short}`,
        content: text([
          `${r.name} is ${article(r.role || "x")} ${r.role || "representative"} at ${c.name} (${c.short}), a QNBN client in ${c.sector}.`,
          r.kind ? `${r.kind === "technical" ? "Technical" : "Commercial"} contact${r.primary ? " and the client's primary representative" : ""}.` : "",
          (() => {
            const cp = contactProfile({ role: r.role ?? "", primary: Boolean(r.primary), client: c.id });
            return `${cp.department}; ${ESCALATION_LEVELS[cp.level - 1]} in QNBN's escalation matrix${cp.signatory ? "; authorised signatory" : ""}.`;
          })(),
          "Held as a contact on the client's account in Dynamics 365.",
        ]),
      });
    }
  }
  for (const a of agreements) {
    const what = a.type === "msfa" ? "the master services framework agreement" : `the sub-framework agreement for ${FAMILIES[a.family]?.label ?? a.family}`;
    out.push({
      kind: "agreement",
      key: a.id,
      ref: a.id,
      title: `${a.title} (${a.id})`,
      content: text([
        `${a.title} (${a.id}) is ${what} between QNBN and ${a.clientName}.`,
        `Status: ${a.status}.`,
        a.negotiation ? `Under negotiation${a.expectedAt ? `, expected to be signed by ${day(a.expectedAt)}` : ""}.` : a.commencedAt ? `In force since ${day(a.commencedAt)}${a.termEndAt ? `; the current term ends ${day(a.termEndAt)} and notice of non-renewal is due by ${day(a.noticeByAt)}` : ""}.` : "",
        `${a.services ?? 0} services, ${qar(a.monthlyValue)} a month, ${a.slaProfile} service level${a.frtHours ? ` (repair within ${a.frtHours} hours)` : ""}.`,
        a.qnbnRepresentative ? `QNBN representative: ${a.qnbnRepresentative}${a.qnbnRepresentativeTitle ? `, ${a.qnbnRepresentativeTitle}` : ""}.` : "",
        a.clientRepresentative ? `Client representative: ${a.clientRepresentative}.` : "",
      ]),
    });
  }
  return out;
}

function peopleRecords() {
  return contactList().map((c) => ({
    kind: "person",
    key: c.key,
    ref: c.key,
    title: `${c.name}${c.organisation ? `, ${c.organisation}` : ""}`,
    content: text([
      `${c.name}${c.role ? `, ${c.role}` : ""}${c.organisation ? ` at ${c.organisation}` : ""}${c.department ? ` (${c.department})` : ""}.`,
      c.category === "person" ? "A member of our own staff." : c.category === "customer" ? "A client's representative." : `An outside partner: ${c.partnerType ?? "Partner"}.`,
      `Reachable by ${[c.phone && "phone", c.email && "email"].filter(Boolean).join(" and ") || "no recorded channel yet"}.`,
    ]),
  }));
}

function agentRecords() {
  return agentMesh.partners().map((p) => ({
    kind: "agent",
    key: `partner:${p.id}`,
    ref: p.id,
    title: `${p.name}, ${p.organisation}`,
    content: text([
      `${p.name} is the AI agent of ${p.organisation}${p.kind ? ` (${p.kind})` : ""}: ${p.role}.`,
      p.skills?.length ? `It can: ${p.skills.map((s) => `${s.name}${s.description ? ` (${s.description})` : ""}`).join("; ")}.` : "",
      "Reached agent to agent over the A2A protocol.",
    ]),
  }));
}

class RecordsIndex {
  #known = new Map(); // edition → Map(document id → hash of what the index holds)
  #meta = new Map(); // document id → { kind, key, ref }
  #running = null;
  #again = false;
  #generation = 0;
  #timer = null;
  #last = null;
  #lastAt = 0;

  categories(edition, kinds = Object.keys(RECORD_KINDS)) {
    return kinds.map((k) => `${edition}.${k}`);
  }

  #records(pack) {
    const list = [...(pack.id === "telecom" ? clientRecords() : []), ...peopleRecords(), ...agentRecords()];
    return list.map((r) => ({ ...r, id: `record-${pack.id}-${r.kind}-${safe(r.ref)}`, category: `${pack.id}.${r.kind}` }));
  }

  /** Brings the index in line with the records (one sync at a time; one asked for meanwhile runs right after). */
  sync() {
    if (!config.search?.endpoint) return Promise.resolve(null);
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#running = this.#sync().finally(() => {
      this.#running = null;
      if (this.#again) {
        this.#again = false;
        this.sync().catch((error) => console.warn(`[records] the records index could not be synced: ${error.message}`));
      }
    });
    return this.#running;
  }

  async #sync() {
    const generation = this.#generation;
    const pack = industry.active();
    const records = this.#records(pack);
    let known = this.#known.get(pack.id);
    if (!known) {
      known = new Map();
      for (const [id, doc] of await indexedRecords(this.categories(pack.id))) known.set(id, hashOf(doc));
    }
    const changed = records.filter((r) => known.get(r.id) !== hashOf(r));
    const ids = new Set(records.map((r) => r.id));
    const gone = [...known.keys()].filter((id) => !ids.has(id));
    if (changed.length) await indexRecords(changed.map(({ id, category, title, content }) => ({ id, category, title, content })));
    if (gone.length) await removeDocuments(gone);
    for (const r of changed) known.set(r.id, hashOf(r));
    for (const id of gone) known.delete(id);
    // The index was rebuilt while this ran: what it holds is read again next time.
    if (generation === this.#generation) this.#known.set(pack.id, known);
    this.#lastAt = Date.now();
    for (const r of records) this.#meta.set(r.id, { kind: r.kind, key: r.key, ref: r.ref });
    const byKind = {};
    for (const r of records) byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
    this.#last = { edition: pack.id, at: new Date().toISOString(), records: records.length, byKind, embedded: changed.length, removed: gone.length, error: null };
    if (changed.length || gone.length) console.log(`[records] ${pack.name}: ${records.length} records in Azure AI Search (${changed.length} embedded, ${gone.length} removed)`);
    return this.#last;
  }

  /** Syncs now, after an edition change and every 30 minutes (only changed records are embedded again). */
  start() {
    if (this.#timer) return;
    const run = () =>
      this.sync().catch((error) => {
        this.#last = { ...(this.#last ?? {}), at: new Date().toISOString(), error: error.message };
        console.warn(`[records] the records index could not be synced: ${error.message}`);
      });
    run();
    industry.on("applied", () => setTimeout(run, 1500).unref?.());
    this.#timer = setInterval(run, SYNC_MS);
    this.#timer.unref?.();
  }

  /** After the index was rebuilt (a demo reset, a new day): the records are indexed again (once syncing has started). */
  refresh() {
    this.#known.clear();
    this.#generation++;
    if (this.#timer) this.sync().catch((error) => console.warn(`[records] the records were not indexed again: ${error.message}`));
  }

  /** Hybrid search over the active edition's records: each hit with its kind and the key a plan uses for it. */
  async search(query, { kind = "all", top = 6 } = {}) {
    const pack = industry.active();
    if (!this.#known.has(pack.id)) await this.sync().catch(() => null);
    // Contacts added or changed since are picked up in the background.
    else if (Date.now() - this.#lastAt > 5 * 60_000) this.sync().catch(() => null);
    const kinds = GROUPS[kind] ?? Object.keys(RECORD_KINDS);
    const { hits, filter } = await searchRecordDocs(query, { categories: this.categories(pack.id, kinds), top });
    return {
      filter,
      hits: hits.map((h) => {
        const kindOf = String(h.category ?? "").split(".").pop();
        const meta = this.#meta.get(h.id);
        return { ...h, kind: kindOf, label: RECORD_KINDS[kindOf] ?? "Record", key: meta?.key ?? null, recordId: meta?.ref ?? null };
      }),
    };
  }

  status() {
    return this.#last;
  }
}

export const recordsIndex = new RecordsIndex();
