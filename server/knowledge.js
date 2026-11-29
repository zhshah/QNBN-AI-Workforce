import { SearchClient, SearchIndexClient } from "@azure/search-documents";
import { config } from "./config.js";
import { credential, embed } from "./azure.js";
import { telemetry } from "./telemetry.js";
import { HOTEL_KNOWLEDGE } from "./seed-data.js";
import { fullName } from "./crm.js";
import { describeReservation, folioSummary } from "./booking.js";

const indexClient = new SearchIndexClient(config.search.endpoint, credential);
const searchClient = new SearchClient(config.search.endpoint, config.search.index, credential);

const INDEX = {
  name: config.search.index,
  fields: [
    { name: "id", type: "Edm.String", key: true, filterable: true },
    { name: "docType", type: "Edm.String", filterable: true, facetable: true },
    { name: "guestId", type: "Edm.String", filterable: true },
    { name: "category", type: "Edm.String", filterable: true, facetable: true },
    { name: "title", type: "Edm.String", searchable: true },
    { name: "content", type: "Edm.String", searchable: true },
    {
      name: "contentVector",
      type: "Collection(Edm.Single)",
      searchable: true,
      hidden: true,
      vectorSearchDimensions: config.embeddings.dimensions,
      vectorSearchProfileName: "vector-profile",
    },
    { name: "updatedAt", type: "Edm.DateTimeOffset", filterable: true, sortable: true },
  ],
  vectorSearch: {
    algorithms: [{ name: "hnsw", kind: "hnsw", parameters: { metric: "cosine" } }],
    profiles: [{ name: "vector-profile", algorithmConfigurationName: "hnsw" }],
  },
};

// The knowledge sources administrators added (docType "source", category "<edition>.<audience>"): which ones the staff's
// tools (Ask, the AI Orchestrator) and the customer-facing agents may read. knowledge-sources.js sets it.
let sourceScope = { internal: () => [], public: () => [] };
export const useSourceScope = (scope) => void (sourceScope = scope);
const sourceFilter = (categories) => (categories.length ? `(docType eq 'source' and search.in(category, '${categories.map((c) => c.replace(/'/g, "''")).join(",")}', ','))` : "");
const withSources = (filter, categories) => {
  const sources = sourceFilter(categories);
  return sources ? `(${filter}) or ${sources}` : filter;
};

const longDate = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export function describeGuest(guest, { bill = true } = {}) {
  const b = guest.booking;
  const lines = [
    `Guest ${fullName(guest)} (guest ID ${guest.id}), Thuraya Rewards ${guest.loyalty.tier} member ${guest.loyalty.number} with ${guest.loyalty.points} points.`,
    `Preferred language: ${guest.language === "ar" ? "Arabic" : "English"}.${guest.nationality ? ` Nationality: ${guest.nationality}.` : ""}`,
    guest.preferences.length ? `Preferences: ${guest.preferences.join("; ")}.` : "",
    guest.notes ? `Notes: ${guest.notes}` : "",
    guest.dynamicsNotes?.text ? `Notes from the hotel team in ${guest.dynamicsNotes.source ?? "Dynamics 365"}: ${guest.dynamicsNotes.text}` : "",
    `Current booking ${b.confirmation}: ${b.roomType}${b.roomNumber ? `, room ${b.roomNumber}` : ""}, check-in ${longDate(b.checkIn)}, check-out ${longDate(b.checkOut)}, ${b.adults} adult(s)${b.children ? ` and ${b.children} child(ren)` : ""}, ${b.ratePlan} rate at ${b.currency} ${b.nightlyRate} per night. Status: ${b.status}.`,
    b.arrival.flight ? `Arrival flight: ${b.arrival.flight}.` : "",
    b.arrival.eta ? `Confirmed arrival time: ${b.arrival.eta}.` : "",
    b.earlyCheckIn ? `Early check-in ${b.earlyCheckIn.status} for ${b.earlyCheckIn.time}.` : "",
    b.lateCheckout ? `Late check-out ${b.lateCheckout.status} until ${b.lateCheckout.time}.` : "",
    ...guest.requests.map((r) => `Request (${r.status}): ${r.category.replace(/_/g, " ")} - ${r.details}${r.time ? ` at ${r.time}` : ""}.`),
    ...(guest.reservations ?? []).map((r) => `Reservation ${describeReservation(r)}.`),
    ...(b.modifications ?? []).map((m) => `${m.type}: ${m.from} to ${m.to} (QAR ${m.extraTotal}).`),
    bill ? billLine(guest) : "",
    ...guest.stays.map((s) => `Previous stay ${s.dates} in a ${s.roomType}: ${s.notes}`),
  ];
  return lines.filter(Boolean).join("\n");
}

function billLine(guest) {
  const bill = folioSummary(guest);
  return `Bill so far: charges ${bill.currency} ${bill.totalCharges}, paid ${bill.currency} ${bill.paid}, balance due ${bill.currency} ${bill.balanceDue}.`;
}

async function upload(docs) {
  const vectors = await embed(docs.map((doc) => `${doc.title}\n${doc.content}`));
  const now = new Date();
  await telemetry.time("search", "index", () => searchClient.mergeOrUploadDocuments(docs.map((doc, i) => ({ ...doc, contentVector: vectors[i], updatedAt: now }))));
}

// Focused documents per guest rank far better in vector search than one long profile.
function guestDocuments(guest) {
  const name = fullName(guest);
  const b = guest.booking;
  const doc = (part, title, lines) => ({
    id: `guest-${guest.id}-${part}`,
    docType: "guest",
    guestId: guest.id,
    category: "Guest profile",
    title,
    content: lines.filter(Boolean).join("\n"),
  });
  const docs = [
    doc("profile", `Profile and preferences of ${name}`, [
      `${name} is a Thuraya Rewards ${guest.loyalty.tier} member (${guest.loyalty.number}, ${guest.loyalty.points} points).`,
      `Preferred language: ${guest.language === "ar" ? "Arabic" : "English"}.${guest.nationality ? ` Nationality: ${guest.nationality}.` : ""}`,
      guest.preferences.length ? `Preferences: ${guest.preferences.join("; ")}.` : "No recorded preferences.",
      guest.notes ? `Notes: ${guest.notes}` : "",
      guest.dynamicsNotes?.text ? `Notes from the hotel team in ${guest.dynamicsNotes.source ?? "Dynamics 365"}: ${guest.dynamicsNotes.text}` : "",
    ]),
    doc("booking", `Current reservation ${b.confirmation} of ${name}`, [
      `Reservation ${b.confirmation}: ${b.roomType}${b.roomNumber ? `, room ${b.roomNumber}` : ""}, check-in ${longDate(b.checkIn)}, check-out ${longDate(b.checkOut)}.`,
      `${b.adults} adult(s)${b.children ? ` and ${b.children} child(ren)` : ""}, ${b.ratePlan} rate at ${b.currency} ${b.nightlyRate} per night. Status: ${b.status}.`,
      b.arrival.flight ? `Arrival flight: ${b.arrival.flight}.` : "",
      b.arrival.eta ? `Confirmed arrival time: ${b.arrival.eta}.` : "",
      b.earlyCheckIn ? `Early check-in ${b.earlyCheckIn.status} for ${b.earlyCheckIn.time}.` : "",
      b.lateCheckout ? `Late check-out ${b.lateCheckout.status} until ${b.lateCheckout.time}.` : "",
      ...guest.requests.map((r) => `Request (${r.status}): ${r.category.replace(/_/g, " ")} - ${r.details}${r.time ? ` at ${r.time}` : ""}.`),
      ...(guest.reservations ?? []).map((r) => `Reservation ${describeReservation(r)}.`),
      billLine(guest),
    ]),
  ];
  if (guest.stays.length) {
    docs.push(
      doc("history", `Previous stays and past requests of ${name}`, guest.stays.map((s) => `Last visit ${s.dates}, stayed in a ${s.roomType}: ${s.notes}`)),
    );
  }
  return docs;
}

export async function indexGuests(guests) {
  await upload(guests.flatMap(guestDocuments));
}

/** A deleted guest's documents leave the index. */
export async function removeGuestDocuments(guestId) {
  await telemetry.time("search", "delete", () => searchClient.deleteDocuments("id", ["profile", "booking", "history"].map((part) => `guest-${guestId}-${part}`)));
}

export async function rebuildIndex(guests) {
  try {
    await indexClient.deleteIndex(config.search.index);
  } catch (error) {
    if (error.statusCode !== 404) throw error;
  }
  await indexClient.createIndex(INDEX);
  await indexHotelKnowledge();
  await indexGuests(guests);
  await markEmbeddings();
}

// Which embeddings model the index's vectors come from, kept in the index (a document of docType "meta", which no search
// reads): another model's vectors are not comparable, so the index is built again when Admin › AI control center changes it.
const EMBEDDINGS_MARK = "meta-embeddings";
const embeddingsModel = () => `${new URL(config.embeddings.endpoint).host}/${config.embeddings.deployment}/${config.embeddings.dimensions}`;

async function markEmbeddings() {
  await searchClient.mergeOrUploadDocuments([{ id: EMBEDDINGS_MARK, docType: "meta", guestId: "", category: "meta", title: "Embeddings model", content: embeddingsModel(), updatedAt: new Date() }]);
}

/** Whether the index's vectors come from the embeddings model the app runs with (an index made before the mark is taken as so, and marked). */
export async function embeddingsCurrent() {
  // A search, not getDocument: the SDK cannot read a missing document's empty 404 answer and throws a TypeError instead.
  const found = await searchClient.search("*", { filter: "docType eq 'meta'", select: ["id", "content"], top: 10 });
  for await (const { document } of found.results) if (document.id === EMBEDDINGS_MARK) return document.content === embeddingsModel();
  await markEmbeddings();
  return true;
}

/** The hotel's own documents (policies, facilities, the area), written over the ones in the index. */
export async function indexHotelKnowledge() {
  await upload(
    HOTEL_KNOWLEDGE.map(({ id, category, title, content }) => ({ id: `hotel-${id}`, docType: "hotel", guestId: "", category, title, content })),
  );
}

/** Whether the index holds the hotel's documents as the code has them (not after a rebrand or an edit of them). */
export async function hotelKnowledgeCurrent() {
  const indexed = new Map();
  const found = await searchClient.search("*", { filter: "docType eq 'hotel'", select: ["id", "title", "content"], top: 1000 });
  for await (const { document } of found.results) indexed.set(document.id, document);
  return HOTEL_KNOWLEDGE.every(({ id, title, content }) => indexed.get(`hotel-${id}`)?.title === title && indexed.get(`hotel-${id}`)?.content === content);
}

export async function documentCount() {
  try {
    return await telemetry.time("search", "count", () => searchClient.getDocumentsCount());
  } catch (error) {
    if (error.statusCode === 404) return 0;
    throw error;
  }
}

/** An industry pack's documents, in the same index (docType "industry", category = the pack's id). */
export async function indexIndustryKnowledge(pack) {
  if (!pack.knowledge?.length) return 0;
  await upload(pack.knowledge.map(({ id, title, content }) => ({ id: `industry-${pack.id}-${id}`.replace(/[^A-Za-z0-9_-]/g, "-"), docType: "industry", guestId: "", category: pack.id, title, content })));
  return pack.knowledge.length;
}

/** How many of an industry pack's documents the index holds. */
export async function industryDocumentCount(packId) {
  try {
    const found = await telemetry.time("search", "count", () => searchClient.search("*", { filter: `docType eq 'industry' and category eq '${packId.replace(/'/g, "''")}'`, top: 0, includeTotalCount: true }));
    return found.count ?? 0;
  } catch (error) {
    if (error.statusCode === 404) return 0;
    throw error;
  }
}

// guestId is always bound server-side to the identified guest, never taken from the model.
// Without a guest (walk-up visitor not yet identified) only hotel documents are searchable.
// With an industry pack, that pack's documents are searched instead of the hotel's (with the guest's own, if any).
export async function searchKnowledge(query, guestId, { industry = null } = {}) {
  const [vector] = await embed([query]);
  const guest = guestId ? ` or guestId eq '${guestId.replace(/'/g, "''")}'` : "";
  // Public knowledge sources ground the customer-facing agents too; internal ones never reach them.
  const filter = withSources(industry ? `(docType eq 'industry' and category eq '${industry.replace(/'/g, "''")}')${guest}` : guestId ? `docType eq 'hotel'${guest}` : "docType eq 'hotel'", sourceScope.public());
  const response = await telemetry.time("search", "query", () =>
    searchClient.search(query, {
      filter,
      top: 4,
      select: ["title", "content", "docType", "category"],
      vectorSearchOptions: {
        queries: [{ kind: "vector", vector, fields: ["contentVector"], kNearestNeighborsCount: 10 }],
      },
    }),
  );
  const hits = [];
  for await (const result of response.results) {
    hits.push({ title: result.document.title, source: result.document.docType, content: result.document.content });
  }
  return hits;
}

const SCOPES = { hotel: "docType eq 'hotel'", guests: "docType eq 'guest'", all: "docType eq 'hotel' or docType eq 'guest'" };

/**
 * The assistant's search: the same hybrid query (keywords + vectors) over the hotel's documents, the guests' profiles or
 * both, with each passage's document id, category and score, and the filter used. An industry edition searches its pack.
 */
export async function searchSources(query, { scope = "hotel", industry = null, top = 4 } = {}) {
  const [vector] = await embed([query]);
  const base = industry && scope !== "guests" ? `docType eq 'industry' and category eq '${industry.replace(/'/g, "''")}'` : (SCOPES[scope] ?? SCOPES.hotel);
  // The staff's tools also read every knowledge source of the edition (internal and public).
  const filter = scope === "guests" ? base : withSources(base, sourceScope.internal());
  const response = await telemetry.time("search", "query", () =>
    searchClient.search(query, {
      filter,
      top,
      select: ["id", "title", "content", "docType", "category", "guestId"],
      vectorSearchOptions: { queries: [{ kind: "vector", vector, fields: ["contentVector"], kNearestNeighborsCount: 12 }] },
    }),
  );
  const hits = [];
  for await (const result of response.results) {
    const d = result.document;
    hits.push({ id: d.id, title: d.title, category: d.category, docType: d.docType, guestId: d.guestId || null, content: d.content, score: result.score ?? null });
  }
  return { hits, filter };
}

// ---- the business's records (docType "record", category "<edition>.<kind>"), kept current by records-index.js ----
const inCategories = (categories) => `docType eq 'record' and search.in(category, '${categories.map((c) => c.replace(/'/g, "''")).join(",")}', ',')`;

/** The records the index holds for these categories: id → { id, title, content }. */
export async function indexedRecords(categories) {
  const out = new Map();
  try {
    const found = await searchClient.search("*", { filter: inCategories(categories), select: ["id", "title", "content"], top: 5000 });
    for await (const { document } of found.results) out.set(document.id, document);
  } catch (error) {
    if (error.statusCode !== 404) throw error;
  }
  return out;
}

/** Records written to the index (embedded from their title and text), in batches. */
export async function indexRecords(docs) {
  for (let i = 0; i < docs.length; i += 64) await upload(docs.slice(i, i + 64).map((d) => ({ guestId: "", ...d, docType: "record" })));
}

/** A knowledge source's passages written to the index (embedded), in batches. */
export async function indexSourceDocs(docs) {
  for (let i = 0; i < docs.length; i += 64) await upload(docs.slice(i, i + 64).map((d) => ({ guestId: "", ...d, docType: "source" })));
}

/** Documents removed from the index by id (records, a source's passages). */
export async function removeDocuments(ids) {
  for (let i = 0; i < ids.length; i += 500) {
    const batch = ids.slice(i, i + 500);
    await telemetry.time("search", "delete", () => searchClient.deleteDocuments("id", batch));
  }
}

/** Hybrid search (keywords + vectors) over the records of these categories. */
export async function searchRecordDocs(query, { categories, top = 6 }) {
  const [vector] = await embed([query]);
  const filter = inCategories(categories);
  const response = await telemetry.time("search", "query", () =>
    searchClient.search(query, {
      filter,
      top,
      select: ["id", "title", "content", "category"],
      vectorSearchOptions: { queries: [{ kind: "vector", vector, fields: ["contentVector"], kNearestNeighborsCount: 24 }] },
    }),
  );
  const hits = [];
  for await (const result of response.results) hits.push({ id: result.document.id, title: result.document.title, content: result.document.content, category: result.document.category, score: result.score ?? null });
  return { hits, filter };
}
