/**
 * The edition's vocabulary: how an industry pack words what the hotel says. The code, the data and everything stored
 * speak hospitality; every edge where words leave the app (the screens, which apply the same list, emails, WhatsApp
 * and SMS, the agents' prompts) goes through `say()` of the active edition. Hospitality has no vocabulary, so it reads
 * exactly as written. No imports: any module can use it without an import cycle.
 */

// The hotel's mission names (each playbook's label) and view names, as the screens show them.
export const MISSION_LABELS = {
  airport_transfer: "Luxury airport transfer",
  maintenance: "Room maintenance",
  it_incident: "Guest Wi-Fi incident",
  staff_cover: "Shift cover",
  late_arrival: "Late arrival",
  waitlist_offer: "Waitlist resale",
  late_checkout: "Overdue check-out",
  guest_request: "Guest request",
  facility_maintenance: "Predictive maintenance",
  custom: "Designed scenario",
  rate_change: "Rate change",
  frontier_medical: "Doctor on the call",
  frontier_group: "Stranded group rescue",
  frontier_occasion: "Special occasion",
};
export const VIEW_LABELS = { dashboard: "Hotel today", twin: "Live hotel" };

// What each hotel word the editions re-word means: the AI writes a generated pack's vocabulary from this list.
export const HOTEL_WORDS = [
  "hotel", "hotels", "Hotel today", "Live hotel", "the hotel", "five-star hotel", "hotel clock", "hotel time",
  "guest", "guests", "guest request", "guest requests", "guest relations", "Guest Relations", "in house", "in-house", "Guests in house",
  "booking", "bookings", "booking system", "booking reference", "reservation", "reservations", "reservation ledger", "New booking", "Booking confirmation",
  "room", "rooms", "room type", "room types", "room-night", "room-nights", "room revenue", "rooms sold", "Room fault", "room issue", "Room maintenance", "Room offer", "Room not vacated", "in-room dining", "room service", "room attendant", "key card",
  "night", "nights", "tonight", "Occupancy tonight", "Rooms free tonight", "Rooms tonight", "free tonight", "occupancy", "occupied", "ADR", "RevPAR",
  "arrival", "arrivals", "Arrivals today", "VIP arrivals", "Late arrival", "late arrivals", "departure", "departures", "Departures today",
  "check-in", "check-ins", "checked in", "check in", "Self check-in", "Passport self check-in", "Face ID check-in", "Early check-in",
  "check-out", "check-outs", "checkout", "checked out", "check out", "Late check-out", "late check-outs", "Overdue check-out", "Check-out plan",
  "no-show", "no-shows", "waitlist", "waitlisted", "Waitlist resale", "stay", "stays", "length of stay",
  "concierge", "AI concierge", "lobby", "lobby avatar", "lobby screen", "front office", "Front office board", "front desk", "Front Office Manager",
  "housekeeping", "housekeeping supervisor", "housekeeper", "turndown", "valet parking", "airport transfer", "Luxury airport transfer", "airport pickup", "airport car", "chauffeur", "chauffeurs", "limousine", "minibar", "ballroom",
  "spa", "dining", "suite", "suites",
  "Guest Wi-Fi incident", "Shift cover", "Guest request",
];

// The hotel's sentences an edition replaces whole (sample questions, empty states, the lobby's opening line), and a
// generated pack's fallbacks for them.
export const GENERIC_LABELS = {
  "Occupancy tonight": "Utilisation today",
  "ADR · RevPAR": "Average value",
  "Room revenue · MTD": "Revenue · MTD",
  "Any spa slots tomorrow?": "Any appointments tomorrow?",
  "Can I upgrade my room?": "Can I upgrade my service?",
  "Extend my stay by a night": "Can I change my booking?",
  "Dining, spa & transfers": "Services & extras",
  "No dining, spa or transfer reservations yet.": "No services or extras booked yet.",
  "What does the spa offer and when is it open?": "What are your opening hours?",
  "What is the late check-out policy?": "What is your cancellation policy?",
  "Dining & spa": "Services & extras",
  "Spa, dining, transfers and upgrades a guest accepts become won opportunities in Sales.": "Services, extras and upgrades that are accepted become won opportunities in Sales.",
  "Talk to me like you would to our concierge: your booking, your bill, dining, spa, transfers or the best of Doha. In English or Arabic.": "Talk to me like you would to our team: your bookings, payments, services or anything else you need. In English or Arabic.",
};
export const HOTEL_LABELS = Object.keys(GENERIC_LABELS);

const SMALL = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "per", "with", "&"]);
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const letters = (text) => text.replace(/[^A-Za-z]/g, "");
const allCaps = (text) => letters(text).length > 1 && letters(text) === letters(text).toUpperCase();
const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const titleCase = (text) => text.split(" ").map((w, i) => (i && SMALL.has(w) ? w : capitalise(w))).join(" ");
const normal = (text) => text.replace(/\s+/g, " ").toLowerCase();

/** The edition's word in the style of the hotel word it replaces: "Guest" → "Customer", "Front Office" → "Branch Network". */
function styled(found, key, word) {
  if (found === key) return word;
  if (allCaps(found) && !allCaps(key)) return word.toUpperCase();
  if (/^[A-Z]/.test(found) && !/^[A-Z]/.test(key)) {
    const parts = found.split(/\s+/);
    return parts.length > 1 && parts.every((w) => SMALL.has(w) || !/^[a-z]/.test(w)) ? titleCase(word) : capitalise(word);
  }
  if (/^[a-z]/.test(found) && /^[A-Z]/.test(key) && !allCaps(word.split(" ")[0])) return word.charAt(0).toLowerCase() + word.slice(1);
  return word;
}

/** "a" or "an" before a word, by how it is said ("an ATM", "a user", "an hour"). */
function article(word, original) {
  const first = word.split(/[\s-]/)[0];
  const an = allCaps(first) ? /^[AEFHILMNORSX]/.test(first) : /^(?:[aeio]|u(?!ni|s[eu]|r[aeiou])|hour|honou?r|heir|honest)/i.test(first);
  const chosen = an ? "an" : "a";
  return /^A/.test(original) ? capitalise(chosen) : chosen;
}

const IDENTITY = Object.assign((text) => text, { identity: true });
const tokens = (text) => text.toLowerCase().split(/[^a-z0-9]+/);

// A hotel word that is part of a name stays as it is: an address, a link, a path or an identifier (concierge@demo.example,
// network-concierge-demo-rec, data/concierge.json), or a compound a phrase would break ("concierge-led").
const EDGE = /[\s<>()[\]{}"“”‘’,;|`]/;
function inName(text, start, end, word) {
  let from = start;
  while (from > 0 && !EDGE.test(text[from - 1])) from -= 1;
  let to = end;
  while (to < text.length && !EDGE.test(text[to])) to += 1;
  const name = text.slice(from, to).replace(/^[*'’]+|[*.:!?'’]+$/g, "");
  if (name.length <= end - start) return false;
  if (/@|:\/\/|^www\.|^[~.]?\/|\/.*\/|\w_\w/i.test(name)) return true;
  if (/\s/.test(word) && (/\w[-/]$/.test(text.slice(Math.max(0, start - 2), start)) || /^[-/]\w/.test(text.slice(end, end + 2)))) return true;
  return !/[A-Z]/.test(name) && (/[a-z0-9]\.[a-z0-9]/i.test(name) || /\d/.test(name) || (name.match(/[-/]/g) ?? []).length >= 2);
}

/**
 * A function that words a text in the edition's vocabulary. `words` maps hotel words and phrases to the edition's
 * (longest first; a word mapped to itself shields it from shorter matches), `labels` replaces whole labels (one mapped
 * to itself is kept as it is). The case of each hotel word is kept and "a"/"an" follows the new word. Without a
 * vocabulary it returns the text unchanged.
 */
export function rewriter({ words = {}, labels = {} } = {}) {
  const map = new Map();
  for (const [from, to] of Object.entries(words)) if (typeof to === "string" && to.trim() && from.trim()) map.set(normal(from.trim()), { key: from.trim(), word: to.trim() });
  const whole = new Map(Object.entries(labels).filter(([from, to]) => typeof to === "string" && to.trim() && from.trim()).map(([from, to]) => [from.trim(), to.trim()]));
  const changes = [...map.values()].some(({ key, word }) => key !== word) || [...whole].some(([from, to]) => from !== to);
  if (!changes) return IDENTITY;
  const keys = [...map.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`\\b(?:(a|an)(\\s+))?(${keys.map((k) => escapeRe(k).replace(/ /g, "\\s+")).join("|")})\\b`, "gi");
  // A text can only hold a hotel word if it holds that word's longest token: most texts are skipped without the regex.
  const anchors = new Set(keys.map((k) => tokens(k).sort((a, b) => b.length - a.length)[0]));
  const say = (text) => {
    if (typeof text !== "string" || !text) return text;
    const trimmed = text.trim();
    if (whole.has(trimmed)) return text.replace(trimmed, whole.get(trimmed));
    if (!tokens(text).some((t) => anchors.has(t))) return text;
    return text.replace(pattern, (match, a, space, found, offset) => {
      const entry = map.get(normal(found));
      if (!entry || normal(entry.word) === normal(entry.key)) return match;
      const start = offset + match.length - found.length;
      if (inName(text, start, start + found.length, entry.word)) return match;
      const word = styled(found, entry.key, entry.word);
      return a ? `${article(word, a)}${space}${word}` : word;
    });
  };
  return say;
}

/** Every string in a value (objects and arrays included) worded by `fn`; other values as they are. */
// Colour emoji (and the joiners and variation selectors that build them) never reach an email, a card or a reply; the
// typographic marks the app sets on purpose stay.
const KEEP = new Set(["✓", "✔", "✗", "✘", "★", "☆", "✂"]);
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{231A}\u{231B}\u{23E9}-\u{23FA}\uFE0F\u200D]+ ?/gu;
export const noEmoji = (text) =>
  typeof text !== "string"
    ? text
    : text.replace(EMOJI, (m) => {
        const kept = [...m.trimEnd()].filter((c) => KEEP.has(c)).join("");
        return kept ? kept + (m.endsWith(" ") ? " " : "") : "";
      });

export function sayAll(value, fn = say) {
  if (fn.identity) return value;
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((v) => sayAll(v, fn));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sayAll(v, fn)]));
  return value;
}

// The hotel's default terms (Admin → Terminology) and the hotel words each one stands for.
export const HOTEL_TERMS = { customer: "guest", customers: "guests", booking: "booking", bookings: "bookings", site: "hotel", room: "room", rooms: "rooms", stay: "stay", checkIn: "check-in", today: "Hotel today", concierge: "concierge" };
const TERM_WORDS = {
  customer: ["guest"],
  customers: ["guests"],
  booking: ["booking"],
  bookings: ["bookings"],
  site: ["hotel"],
  room: ["room"],
  rooms: ["rooms"],
  checkIn: ["check-in"],
  today: ["Hotel today"],
  concierge: ["concierge"],
};
// "Stay" is a noun only after these words ("the stay", "their stay"): as a verb ("it stays open") it is left alone.
const STAY_BEFORE = ["the", "their", "his", "her", "your", "a", "this", "each", "every"];

/** Hotel words for the terms that differ from the hotel's (Admin → Terminology, or a pack's terms). */
function termWords(terms = {}) {
  const out = {};
  for (const [term, keys] of Object.entries(TERM_WORDS)) {
    const value = terms[term];
    if (typeof value !== "string" || !value.trim() || value.trim().toLowerCase() === HOTEL_TERMS[term].toLowerCase()) continue;
    for (const key of keys) out[key] = value.trim();
  }
  const stay = terms.stay?.trim();
  if (stay && stay.toLowerCase() !== "stay") for (const before of STAY_BEFORE) out[`${before} stay`] = `${before} ${stay}`;
  return out;
}

/**
 * The edition's vocabulary, ready to use: the pack's own words, with words from Admin's terminology on top where it
 * differs from the edition's default terms. `views` and `missions` name the pages and missions the screens show.
 */
export function compileVocabulary(pack, terms = {}, defaultTerms = {}) {
  const vocab = pack?.vocab ?? {};
  const overridden = Object.fromEntries(Object.entries(terms).filter(([k, v]) => v !== defaultTerms[k]));
  // The edition's default terms complete the pack's own (a pack generated earlier has no plural or assistant term).
  const words = { ...termWords({ ...pack?.terms, ...defaultTerms }), ...(vocab.words ?? {}) };
  for (const [type, label] of Object.entries(vocab.missions ?? {})) if (MISSION_LABELS[type] && label) words[MISSION_LABELS[type]] = label;
  for (const [id, label] of Object.entries(vocab.views ?? {})) if (VIEW_LABELS[id] && label) words[VIEW_LABELS[id]] = label;
  Object.assign(words, termWords(overridden));
  // The platform's own names read the same in every edition ("Decision Room" is not a hotel room).
  Object.assign(words, PLATFORM_NAMES);
  // A hotel word that is also another word's replacement stays as it is (else a text worded twice would change again).
  const outputs = new Set(Object.entries(words).filter(([k, v]) => typeof v === "string" && normal(k) !== normal(v)).map(([, v]) => normal(v)));
  for (const key of Object.keys(words)) if (outputs.has(normal(key))) words[key] = key;
  // The edition's own words are kept as they are: a text worded twice (an email, then the screen) reads the same.
  const keys = new Set(Object.keys(words).map(normal));
  for (const to of Object.values(words)) {
    if (typeof to !== "string" || !to.trim() || keys.has(normal(to.trim()))) continue;
    words[to.trim()] = to.trim();
    keys.add(normal(to.trim()));
  }
  // Each replaced sentence is kept as it is once replaced (it may hold words the vocabulary would change again).
  const labels = { ...(vocab.labels ?? {}) };
  for (const to of Object.values(labels)) if (typeof to === "string" && to.trim()) labels[to.trim()] ??= to.trim();
  return {
    words,
    labels,
    icons: { ...(vocab.icons ?? {}) },
    views: { ...(vocab.views ?? {}) },
    missions: { ...(vocab.missions ?? {}) },
  };
}

/** The active edition's wording (set by Admin → branding whenever the edition or its terms change). */
export let say = IDENTITY;
export function setWording(vocabulary) {
  say = rewriter(vocabulary);
  return say;
}

// The platform's own feature names: never reworded by an edition.
export const PLATFORM_NAMES = Object.fromEntries(["Decision Room", "Decision Rooms", "decision room", "Agent Mesh", "Agentic OS"].map((w) => [w, w]));

// Hotel words with another meaning that an edition's words must not touch ("cold room" is not a guest room).
export const KEEP_WORDS = Object.fromEntries(["cold room", "cold rooms", "network room", "server room", "plant room", "meeting room", "meeting rooms", "war room", "war rooms", "War room", "War rooms", "night audit", "night manager", "night shift", "late at night", "at night", "Good night", "Sidra Spa", "email arrives", "message arrives", "arrives from Dynamics 365"].map((w) => [w, w]));

// A generated pack's fallbacks: neutral words where the AI gave none, so no hotel jargon is left on its screens.
export const GENERIC_TERMS = { customer: "customer", customers: "customers", booking: "booking", bookings: "bookings", site: "site", room: "slot", rooms: "slots", stay: "visit", checkIn: "arrival", today: "Today", concierge: "assistant" };
export const GENERIC_WORDS = {
  ...KEEP_WORDS,
  "five-star hotel": "organisation", "Whole hotel": "Whole site", "Destination hotel": "Main site", "guest relations": "customer relations",
  "room type": "type", "room types": "types", "room-night": "slot-day", "room-nights": "slot-days", "room revenue": "revenue", "rooms sold": "slots booked", "in-room dining": "refreshments", "room service": "on-site service", "room attendant": "service assistant", "room attendants": "service assistants", "key card": "access card",
  occupancy: "utilisation", occupied: "booked", ADR: "Avg. value", RevPAR: "Revenue per slot", tonight: "today",
  "check-out": "close-out", "check-outs": "close-outs", checkout: "close-out", "checked out": "closed", "Late check-out": "Late close-out", "late check-outs": "late close-outs", "Check-out plan": "Close-out plan",
  "Self check-in": "Self-registration", "Passport self check-in": "Passport registration", "Face ID check-in": "Face ID registration", "checked in": "arrived",
  "front office": "front line", "Front office board": "Operations board", "front desk": "service desk", "Front Office Manager": "Service Manager", housekeeping: "facilities", housekeeper: "service assistant", housekeepers: "service assistants", turndown: "evening shift", "evening turndown": "evening shift", valet: "car park", "valet parking": "the car park",
  "airport transfer": "transport", "airport transfers": "transports", "airport pickup": "transport pickup", "airport car": "transport", chauffeur: "driver", chauffeurs: "drivers", limousine: "transport",
  minibar: "fridge", minibars: "fridges", "minibar fridges": "fridges", ballroom: "event hall",
  "in house": "active", "in-house": "active", "AI concierge": "AI assistant", "lobby concierge": "lobby assistant",
};
// The icons a hotel screen shows that an edition swaps, and every icon an edition may use instead (the client has them).
export const GENERIC_ICONS = { hotel: "building-2", "bed-double": "calendar-check", "concierge-bell": "headset", "door-open": "file-clock", "hand-platter": "hand-helping", luggage: "briefcase", plane: "truck", "plane-landing": "calendar-check", "plane-takeoff": "truck", "car-front": "truck", "utensils-crossed": "coffee" };
export const ICON_NAMES = ["ambulance", "apple", "armchair", "bed-single", "briefcase", "briefcase-medical", "building-2", "bus", "cable", "calendar-check", "coffee", "factory", "file-clock", "graduation-cap", "hand-heart", "hand-helping", "headset", "hospital", "landmark", "log-in", "log-out", "package", "package-check", "plane", "radio-tower", "school", "ship", "shopping-bag", "shopping-basket", "store", "train-front", "truck", "warehouse", "wrench", "zap"];

// The hotel's names a switch's summary compares, before and after.
const SAMPLES = {
  pages: ["Hotel today", "Front office board"],
  missions: ["Overdue check-out", "Late arrival", "Luxury airport transfer", "Waitlist resale", "Guest request", "Room maintenance", "Guest Wi-Fi incident", "Shift cover"],
  words: ["Guest", "Booking", "Room", "Check-in", "Check-out", "Concierge", "Front office", "Housekeeping"],
  kpis: ["Occupancy tonight", "Rooms free tonight", "ADR · RevPAR", "Guests in house", "Arrivals today"],
};

/** The hotel's page, mission, word and KPI names as one vocabulary and as another, where they differ. */
export function wordingChanges(fromVocabulary, toVocabulary) {
  const from = rewriter(fromVocabulary ?? {});
  const to = rewriter(toVocabulary ?? {});
  return Object.fromEntries(Object.entries(SAMPLES).map(([group, list]) => [group, list.map((s) => [from(s), to(s)]).filter(([a, b]) => a !== b)]));
}

/** A short note for an agent's instructions: the words this edition uses instead of the hotel's (empty for the hotel). */
export function wordingNote(vocabulary, organisation) {
  const pairs = Object.entries(vocabulary?.words ?? {}).filter(([from, to]) => from.toLowerCase() !== to.toLowerCase() && !from.includes(" ") && from.length > 2);
  if (!pairs.length) return "";
  const list = pairs.slice(0, 40).map(([from, to]) => `${to} (not "${from}")`).join(", ");
  return `# Language of ${organisation}
${organisation} is not a hotel. Use its own words whenever you speak or write: ${list}. Records and tools may still use hotel field names: read them in these words, and keep tool names, codes and values exactly as they are.`;
}
