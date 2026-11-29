// Passport self check-in at the lobby avatar: Azure AI Document Intelligence (prebuilt ID document model, keyless with the
// app's identity) reads the photo page; the app checks the machine-readable zone, matches the booking arriving today,
// assigns a room and checks the guest in, and the avatar welcomes them. The image is never stored: only the document
// type, its issuing country, its expiry month and the last digits of its number are kept on the booking.
// The presenter's own booking can also check in with their face: the kiosk compares the camera with the photos on file
// on the device itself (1:1 verification, no image leaves the browser) and sends only what it measured; the server holds
// it to its own threshold and the booking's state, then checks in exactly as a passport scan does.
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { analyzeDocument } from "./azure.js";
import { PRESENTER, publicFile } from "./branding.js";
import { crm, fullName, hotelToday, isAutopilot } from "./crm.js";
import { hotelClock } from "./clock.js";
import { addDays, reservations } from "./reservations.js";
import { FLOORS_BY_TYPE, ROOMS_PER_FLOOR, roomNumberOf } from "./seed-data.js";

export const CHECK_IN_METHOD = "Passport self check-in (lobby avatar)";
// Starts with "Passport" so Fabric's reports count it with the kiosk's passport check-ins.
export const FACE_METHOD = "Passport self check-in · face match (lobby avatar)";
const MODEL = "prebuilt-idDocument";
const FACE_PHOTOS = { live: "/private/presenter.jpg", passport: "/private/presenter-passport.jpg" };
// Calibrated on the presenter's two photos (0.135 apart, 0.27 at worst when blurred, dimmed or tilted) against other
// faces, the closest a bearded look-alike portrait at 0.50 to 0.54: a descriptor distance up to 0.42 is the same person.
const FACE = { threshold: 0.42, frames: 3, backends: new Set(["wasm", "webgl", "cpu", "webgpu"]) };
export const MAX_IMAGE_BYTES = 4_500_000;
const RESULT_TTL_MS = 15 * 60_000;
const SCANS_PER_MINUTE = 20;

const COUNTRIES = {
  UTO: "Utopia (ICAO specimen)", QAT: "Qatar", SAU: "Saudi Arabia", ARE: "United Arab Emirates", KWT: "Kuwait", OMN: "Oman", BHR: "Bahrain", GBR: "United Kingdom", USA: "United States", IND: "India", PAK: "Pakistan",
  DEU: "Germany", D: "Germany", FRA: "France", ITA: "Italy", ESP: "Spain", CHN: "China", JPN: "Japan", KOR: "South Korea", AUS: "Australia", EGY: "Egypt", JOR: "Jordan", LBN: "Lebanon", TUR: "Türkiye",
  PHL: "Philippines", CAN: "Canada", NLD: "Netherlands", BRA: "Brazil", ZAF: "South Africa", BGR: "Bulgaria", NOR: "Norway", IRL: "Ireland", CHE: "Switzerland", SWE: "Sweden", NZL: "New Zealand", SGP: "Singapore",
};
const DOC_TYPES = { "idDocument.passport": "Passport", "idDocument.nationalIdentityCard": "National ID card", "idDocument.residencePermit": "Residence permit", "idDocument.driverLicense": "Driving licence" };

// ---- ICAO 9303 machine-readable zone ----
const mrzValue = (c) => (c === "<" ? 0 : c >= "0" && c <= "9" ? c.charCodeAt(0) - 48 : c.charCodeAt(0) - 55);
const checkDigit = (text) => String([...text].reduce((sum, c, i) => sum + mrzValue(c) * [7, 3, 1][i % 3], 0) % 10);

/** The two 44-character lines of a passport (TD3), from OCR text; null when they are not there. */
function td3Lines(text) {
  const lines = String(text ?? "")
    .toUpperCase()
    .replace(/[«‹]/g, "<")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ""))
    .filter((l) => /^[A-Z0-9<]{40,46}$/.test(l));
  if (lines.length < 2) return null;
  const [a, b] = lines.slice(-2).map((l) => l.padEnd(44, "<").slice(0, 44));
  return a.startsWith("P") ? [a, b] : null;
}

/** Whether every check digit of a passport's MRZ is right (null when there is no readable TD3 MRZ). */
export function mrzValid(text) {
  const lines = td3Lines(text);
  if (!lines) return null;
  const l = lines[1];
  const optional = l.slice(28, 42);
  return (
    checkDigit(l.slice(0, 9)) === l[9] &&
    checkDigit(l.slice(13, 19)) === l[19] &&
    checkDigit(l.slice(21, 27)) === l[27] &&
    (/^<+$/.test(optional) ? ["<", "0"].includes(l[42]) : checkDigit(optional) === l[42]) &&
    checkDigit(l.slice(0, 10) + l.slice(13, 20) + l.slice(21, 43)) === l[43]
  );
}

/** A specimen passport's machine-readable zone (for the demo passports the kiosk draws). */
export function specimenMrz({ surname, given, number, nationality, birth, sex, expiry, state = "UTO" }) {
  const name = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ").trim().split(/\s+/).join("<");
  const line1 = `P<${state}${name(surname)}<<${name(given)}`.padEnd(44, "<").slice(0, 44);
  const doc = number.padEnd(9, "<");
  const ymd = (iso) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);
  const optional = "<".repeat(14);
  const body = `${doc}${checkDigit(doc)}${nationality}${ymd(birth)}${checkDigit(ymd(birth))}${sex}${ymd(expiry)}${checkDigit(ymd(expiry))}${optional}<`;
  const composite = checkDigit(body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43));
  return [line1, `${body}${composite}`];
}

// ---- matching the document to a booking ----
const fold = (s) => String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
const letters = (s) => fold(s).replace(/[^A-Z]/g, "");
const words = (s) => fold(s).split(/[^A-Z]+/).filter(Boolean);
function nameMatches(doc, guest) {
  if (!doc.lastName || letters(doc.lastName) !== letters(guest.lastName)) return false;
  const first = letters(guest.firstName);
  const given = words(doc.firstName);
  return given.length > 0 && (given[0] === first || letters(doc.firstName).startsWith(first) || (first.startsWith(given[0]) && given[0].length >= 3));
}

/** Cards with one "Name" line give a single name field: the last word is the family name. */
function withBothNames(doc) {
  if (!doc || (doc.firstName && doc.lastName)) return doc;
  const all = words(doc.firstName ?? doc.lastName);
  return all.length >= 2 ? { ...doc, firstName: all.slice(0, -1).join(" "), lastName: all.at(-1) } : doc;
}

/** Guests whose first and family names are both printed on the document (when its name fields were not read). */
function namedIn(text, guests) {
  const printed = new Set(words(text));
  return guests.filter((g) => [...words(g.firstName), ...words(g.lastName)].every((w) => printed.has(w)));
}

const value = (field) => field?.valueString ?? field?.valueDate ?? field?.valueCountryRegion ?? field?.content ?? null;

/** The fields of the first document Document Intelligence found, from the visual zone or else from the MRZ. */
function documentFields(result) {
  const doc = result?.documents?.[0];
  if (!doc) return null;
  const f = doc.fields ?? {};
  const mrz = f.MachineReadableZone?.valueObject ?? {};
  const pick = (name) => value(f[name]) ?? value(mrz[name]);
  // The issuing state and nationality as printed in a passport's MRZ (Document Intelligence normalises unknown codes such
  // as the specimen state UTO to the nearest country it knows).
  const lines = td3Lines(f.MachineReadableZone?.content);
  const code = (text) => text?.replace(/</g, "") || null;
  return {
    docType: doc.docType ?? "idDocument",
    confidence: doc.confidence ?? 0,
    firstName: pick("FirstName"),
    lastName: pick("LastName"),
    number: pick("DocumentNumber"),
    birth: pick("DateOfBirth"),
    expiry: pick("DateOfExpiration"),
    sex: pick("Sex"),
    issuingCountry: code(lines?.[0].slice(2, 5)) ?? pick("CountryRegion"),
    nationality: code(lines?.[1].slice(10, 13)) ?? value(f.Nationality) ?? value(mrz.Nationality) ?? pick("CountryRegion"),
    mrz: f.MachineReadableZone?.content ?? null,
  };
}

const masked = (number) => (number ? `${"•".repeat(Math.max(2, String(number).length - 3))}${String(number).slice(-3)}` : null);
const yearsBetween = (from, to) => {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  let years = b.getUTCFullYear() - a.getUTCFullYear();
  if (b.getUTCMonth() < a.getUTCMonth() || (b.getUTCMonth() === a.getUTCMonth() && b.getUTCDate() < a.getUTCDate())) years -= 1;
  return years;
};
const hash = (text) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const later = (a, b) => (a > b ? a : b);
const roomOf = (b) => ({ number: b.roomNumber, type: b.roomType, floor: Number(b.roomNumber.slice(0, -2)) });

/** The face match as people read it: 100% at distance 0, 80% at the threshold, 0% at distance 1 (other faces: 0.5 to 1.2). */
export const similarityOf = (distance, threshold = FACE.threshold) =>
  Math.round(10 * (distance <= threshold ? 100 - (20 * distance) / threshold : Math.max(0, (80 * (1 - distance)) / (1 - threshold)))) / 10;

/** The kiosk's measured match, held to the hotel's own threshold: a distance, enough live frames, a known face engine. */
function measuredMatch(m) {
  const bad = (message, status = 400) => Object.assign(new Error(message), { status });
  const distance = Number(m?.distance);
  const frames = Number(m?.frames);
  if (!Number.isFinite(distance) || distance < 0 || distance > 2) throw bad("The face match is missing its measured distance");
  if (!Number.isInteger(frames) || frames < FACE.frames || frames > 60) throw bad(`The face match needs at least ${FACE.frames} camera frames in a row`);
  if (!FACE.backends.has(m?.backend)) throw bad("Unknown face engine");
  const model = String(m?.model ?? "").replace(/[^\w .,·:+()/-]/g, "").slice(0, 100);
  if (!/^face-api \d/.test(model)) throw bad("Unknown face model");
  if (distance > FACE.threshold) throw bad("The face does not match the photo on file", 422);
  return { distance: Math.round(distance * 1000) / 1000, threshold: FACE.threshold, frames, backend: m.backend, model, similarity: similarityOf(distance), onDevice: true };
}
const flowSeconds = (flowSec, seconds) => (Number.isFinite(flowSec) && flowSec > 0 && flowSec < 600 ? Math.round(flowSec) : seconds);
/** What the kiosk and the avatar learn about the guest who checked in. */
const guestView = (g) => ({ id: g.id, name: g.fullName, firstName: g.firstName, title: g.title, lastName: g.lastName, tier: g.loyalty.tier, confirmation: g.booking.confirmation, checkOut: g.booking.checkOut, ratePlan: g.booking.ratePlan, roomType: g.booking.roomType });

/**
 * A free room of the booked type, on a floor that suits the guest: never one another guest has, nor one the reservation
 * ledger has on any night of the stay (failing that, one it has free on the first night; on a sold-out showcase night,
 * one of its extra stays, which gives way).
 */
export function assignRoom(guest, guests = crm.list()) {
  const b = guest.booking;
  const [lo, hi] = FLOORS_BY_TYPE[b.roomType] ?? FLOORS_BY_TYPE["Deluxe City View King"];
  const held = guests.filter((g) => g.id !== guest.id && g.booking.roomNumber && !["Cancelled", "NoShow"].includes(g.booking.status));
  const taken = new Set(held.map((g) => g.booking.roomNumber));
  const first = later(b.checkIn, hotelToday());
  const tonight = reservations.occupancyByType(first).rooms;
  const after = new Set();
  for (let night = addDays(first, 1); night < b.checkOut; night = addDays(night, 1)) for (const room of reservations.occupancyByType(night).rooms) after.add(room);
  const stay = new Set([...tonight, ...after]);
  // On a sold-out showcase night an extra stay gives way: a room free for the rest of the stay first, then any.
  const extra = reservations.extraRooms(first);
  const firm = extra.size ? new Set([...tonight].filter((room) => !extra.has(room))) : null;
  const passes = firm ? [stay, new Set([...firm, ...after]), tonight, firm] : [stay, tonight];
  const high = guest.preferences?.some((p) => /high floor/i.test(p));
  const floors = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const start = hash(guest.id) % floors.length;
  const order = high ? [...floors].reverse() : [...floors.slice(start), ...floors.slice(0, start)];
  for (const busy of passes) {
    for (const floor of order) {
      for (let k = 0; k < ROOMS_PER_FLOOR; k++) {
        const room = roomNumberOf(floor, ((hash(`${guest.id}|${floor}`) + k) % ROOMS_PER_FLOOR) + 1);
        if (!taken.has(room) && !busy.has(room)) return room;
      }
    }
  }
  return null;
}

/**
 * A fictional specimen passport for a guest: dates and number stable per guest id, valid MRZ check digits. `state` is
 * ICAO's specimen state UTO for the kiosk's demo passports, QAT for the presenter's face-match demonstration.
 */
function specimenFor(guest, { state = "UTO", surname = guest.lastName, given = guest.firstName } = {}) {
  const h = hash(guest.id);
  const birth = `${1968 + (h % 27)}-${String((h % 12) + 1).padStart(2, "0")}-${String((h % 27) + 1).padStart(2, "0")}`;
  const issued = `${2021 + (h % 4)}-${String(((h >> 3) % 12) + 1).padStart(2, "0")}-${String(((h >> 5) % 27) + 1).padStart(2, "0")}`;
  const expiry = `${Number(issued.slice(0, 4)) + 10}${issued.slice(4)}`;
  const sex = /^(Ms|Mrs|Miss)\b/.test(guest.title) ? "F" : "M";
  const number = state === "UTO" ? `U${String(h % 10_000_000).padStart(8, "0")}` : `SPC${String(h % 1_000_000).padStart(6, "0")}`;
  const specimen = { surname, given, number, nationality: state, birth, sex, expiry, issued, state };
  return { ...specimen, mrz: specimenMrz(specimen) };
}

class CheckIns extends EventEmitter {
  #results = new Map();
  #scans = [];

  get available() {
    return Boolean(config.docIntel.endpoint);
  }

  #throttle() {
    const now = Date.now();
    this.#scans = this.#scans.filter((at) => now - at < 60_000);
    if (this.#scans.length >= SCANS_PER_MINUTE) throw Object.assign(new Error("Too many scans: wait a moment and try again"), { status: 429 });
    this.#scans.push(now);
  }

  /** Guests arriving today who can check in at the kiosk, with the specimen passport the kiosk can show for each. */
  arrivals() {
    const today = hotelToday();
    return crm
      .list()
      .filter((g) => g.booking.status === "Reserved" && g.booking.checkIn === today && !isAutopilot(g))
      .map((g) => ({ guestId: g.id, name: g.fullName, roomType: g.booking.roomType, tier: g.loyalty.tier, flight: g.booking.arrival?.flight ?? null, specimen: specimenFor(g) }));
  }

  /**
   * The one booking with a face on file (the presenter's): its photos for the kiosk's on-device verification, the
   * threshold it must meet, the guest records it is looked up among and the specimen Qatari passport on file (in the
   * presenter's full name when the booking has the same family name); null when the booking is not in the records.
   */
  face() {
    const guest = crm.get(config.faceCheckIn.guestId);
    if (!guest) return null;
    const names = PRESENTER.name.split(/\s+/);
    const holder = letters(names.at(-1)) === letters(guest.lastName) ? { surname: names.at(-1), given: names.slice(0, -1).join(" ") } : { surname: guest.lastName, given: guest.firstName };
    const references = [
      { id: "passport", label: "Passport photo", src: FACE_PHOTOS.passport },
      { id: "profile", label: "Profile photo", src: FACE_PHOTOS.live },
    ].filter((r) => publicFile(r.src));
    const photo = publicFile(FACE_PHOTOS.live) ? FACE_PHOTOS.live : "";
    const today = hotelToday();
    const records = crm.list().filter((g) => !isAutopilot(g) && (g.booking.status === "CheckedIn" || (g.booking.status === "Reserved" && g.booking.checkIn === today)));
    const b = guest.booking;
    return {
      guestId: guest.id,
      name: guest.fullName,
      recordName: `${guest.firstName} ${guest.lastName}`,
      title: guest.title,
      lastName: guest.lastName,
      holder: `${holder.given} ${holder.surname}`,
      tier: guest.loyalty.tier,
      photo,
      passportPhoto: publicFile(FACE_PHOTOS.passport) ? FACE_PHOTOS.passport : photo,
      references,
      threshold: FACE.threshold,
      frames: FACE.frames,
      // The guests arriving or in house today, the kiosk's look-up: only this booking has a face on file.
      records: { count: records.length, sample: records.filter((g) => g.id !== guest.id).slice(0, 11).map((g) => ({ id: g.id, name: g.fullName })) },
      booking: { confirmation: b.confirmation, status: b.status, roomType: b.roomType, roomNumber: b.roomNumber ?? null, checkIn: b.checkIn, checkOut: b.checkOut },
      specimen: specimenFor(guest, { state: "QAT", ...holder }),
    };
  }

  /** A recent result for the avatar's opening (when the visitor scanned before talking to it). */
  result(id) {
    const r = this.#results.get(id);
    return r && Date.now() - r.at < RESULT_TTL_MS ? r : null;
  }

  /** Keeps the result for the avatar's opening and streams the check-in (Microsoft Fabric's CheckIns table). */
  #publish(result, row) {
    this.#results.set(result.id, result);
    for (const [key, r] of this.#results) if (Date.now() - r.at > RESULT_TTL_MS) this.#results.delete(key);
    const { guest } = result;
    this.emit("checkin", {
      Timestamp: new Date().toISOString(),
      CheckInId: result.id,
      GuestId: guest?.id ?? "",
      Confirmation: guest?.confirmation ?? "",
      Result: result.outcome === "checked_in" ? "checked_in" : result.outcome === "already_checked_in" ? "already_checked_in" : "referred",
      Reason: result.reason ?? "",
      RoomNumber: result.room?.number ?? "",
      RoomType: guest?.roomType ?? "",
      Tier: guest?.tier ?? "",
      Checks: Object.fromEntries(result.checks.map((c) => [c.key, c.ok])),
      ...row,
    });
    console.log(`[checkin] ${result.id}: ${result.outcome}${guest ? ` · ${guest.id}` : ""}${result.room ? ` · room ${result.room.number}` : ""}${result.reason ? ` · ${result.reason}` : ""} (${result.seconds}s)`);
  }

  /**
   * Reads a passport photo page and checks the visitor in. Returns what the kiosk shows: the checks, the guest, the room
   * and the welcome; on any doubt the visitor is referred to the front desk instead.
   */
  async scan(image, { flowSec = null } = {}) {
    if (!this.available) throw Object.assign(new Error("Passport reading is not configured"), { status: 503 });
    this.#throttle();

    const started = Date.now();
    const analysis = await analyzeDocument(MODEL, image);
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    const doc = withBothNames(documentFields(analysis));
    const today = hotelToday();
    const id = `CI-${randomUUID().slice(0, 8)}`;
    const checks = [];
    const add = (key, label, ok, detail = null) => checks.push({ key, label, ok, detail });

    const active = crm.list().filter((g) => g.booking.status !== "CheckedOut");
    const fieldsRead = Boolean(doc && doc.confidence >= 0.5 && doc.lastName && doc.firstName);
    // Some ID cards are recognised without their name fields: the name printed on the card can still match a booking.
    const printed = doc && doc.confidence >= 0.5 && !fieldsRead ? namedIn(analysis?.content, active) : [];
    const read = fieldsRead || printed.length > 0;
    const type = doc ? (DOC_TYPES[doc.docType] ?? "Identity document") : null;
    add("documentRead", "Document read", read, doc ? `${type} · ${Math.round(doc.confidence * 100)}% confidence${fieldsRead ? "" : printed.length ? " · name read from the printed text" : " · the name could not be read"}` : "No identity document found in the image");
    const document = doc
      ? {
          type,
          docType: doc.docType,
          name: fieldsRead ? [doc.firstName, doc.lastName].join(" ") : printed.length === 1 ? `${printed[0].firstName} ${printed[0].lastName}` : "",
          number: masked(doc.number),
          issuingCountry: doc.issuingCountry,
          issuingCountryName: COUNTRIES[doc.issuingCountry] ?? doc.issuingCountry,
          nationality: doc.nationality,
          expires: doc.expiry?.slice(0, 7) ?? null,
          confidence: Math.round(doc.confidence * 1000) / 1000,
        }
      : null;

    let guest = null;
    let reason = null;
    if (!read) reason = doc ? `The ${type.toLowerCase()} was found, but the name on it could not be read: hold the passport's photo page flat and close to the camera` : "No passport photo page was found in the picture: hold the photo page flat inside the frame";
    else {
      const named = fieldsRead ? active.filter((g) => nameMatches(doc, g)) : printed;
      const arriving = named.filter((g) => g.booking.status === "Reserved" && g.booking.checkIn === today);
      guest = arriving.length === 1 ? arriving[0] : named.length === 1 ? named[0] : null;
      add("nameMatches", "Name matches a booking", Boolean(guest), guest ? `${guest.fullName} · ${guest.booking.confirmation}` : named.length > 1 ? "More than one booking under this name" : `No booking under ${document.name}`);
      if (!guest) reason = named.length > 1 ? "More than one booking matches this name" : "No booking was found under the name on the document";
      else if (guest.booking.status === "CheckedIn") reason = `already checked in to room ${guest.booking.roomNumber}`;
      else if (guest.booking.status !== "Reserved") reason = "the booking is no longer active (released as a no-show or cancelled)";
      else {
        const due = guest.booking.checkIn === today;
        add("arrivingToday", "Arriving today", due, due ? `${guest.booking.roomType} · ${guest.booking.checkIn} to ${guest.booking.checkOut}` : `The booking is for ${guest.booking.checkIn}`);
        if (!due) reason = `the booking starts on ${guest.booking.checkIn}`;
      }
    }
    if (read && guest && !reason) {
      const coversStay = Boolean(doc.expiry) && doc.expiry >= guest.booking.checkOut;
      add("notExpired", "Valid for the whole stay", coversStay, doc.expiry ? `Expires ${doc.expiry.slice(0, 7)}` : "No expiry date found");
      if (!coversStay) reason = !doc.expiry ? "The document's expiry date could not be read" : doc.expiry < today ? "The document has expired" : "The document expires during the stay";
      const age = doc.birth ? yearsBetween(doc.birth, today) : null;
      add("adult", "Adult guest", age == null ? null : age >= 18, age == null ? "Date of birth not read" : "18 or over");
      if (age != null && age < 18) reason = "Guests under 18 check in with a parent at the front desk";
      const mrz = mrzValid(doc.mrz);
      add("mrz", "The coded lines at the bottom of the page", mrz, mrz == null ? "Not readable: the printed details were used" : mrz ? "Every check digit is valid" : "The check digits do not match");
      if (mrz === false) reason = "The coded lines on the passport did not verify";
    }

    let room = null;
    if (!reason) {
      const number = assignRoom(guest);
      if (!number) reason = `no ${guest.booking.roomType} is ready yet`;
      else {
        room = { number, type: guest.booking.roomType, floor: Number(number.slice(0, -2)) };
        guest = await crm.update(
          guest.id,
          (g) => {
            const b = g.booking;
            Object.assign(b, { status: "CheckedIn", roomNumber: number, checkInConfirmed: true, checkedInAt: new Date().toISOString() });
            b.selfCheckIn = { id, at: new Date().toISOString(), clock: hotelClock.hhmm(), method: CHECK_IN_METHOD, document: document.type, issuingCountry: document.issuingCountry, expires: document.expires, number: document.number, verifiedBy: `Azure Document Intelligence (${MODEL})`, confidence: document.confidence };
          },
          CHECK_IN_METHOD,
        );
      }
    }

    const ok = Boolean(room);
    const already = Boolean(guest && !ok && guest.booking.status === "CheckedIn" && reason?.startsWith("already"));
    const outcome = ok ? "checked_in" : already ? "already_checked_in" : read ? "referred" : "unreadable";
    const result = {
      id,
      at: Date.now(),
      ok,
      outcome,
      seconds,
      model: MODEL,
      document,
      checks,
      guest: guest ? guestView(guest) : null,
      room: room ?? (already ? roomOf(guest.booking) : null),
      reason: ok ? null : reason,
    };
    this.#publish(result, {
      Method: CHECK_IN_METHOD,
      DocumentType: doc?.docType ?? "",
      IssuingCountry: doc?.issuingCountry ?? "",
      Nationality: doc?.nationality ?? "",
      Confidence: doc?.confidence ?? null,
      DurationSec: flowSeconds(flowSec, seconds),
      Model: MODEL,
    });
    return result;
  }

  /**
   * Face check-in for the booking with a face on file: the kiosk measured the match on the device (no image is sent);
   * this holds it to the hotel's threshold, checks the booking and checks it in exactly as a passport scan does. A guest
   * already in house is welcomed back to their room without changing the booking.
   */
  async faceCheckIn({ flowSec = null, match = null, guestId = null } = {}) {
    this.#throttle();
    const profile = this.face();
    if (!profile) throw Object.assign(new Error("Face check-in needs the booking of the guest whose face is on file, which is not in the hotel's records"), { status: 404 });
    if (guestId && guestId !== profile.guestId) throw Object.assign(new Error("Only the guest whose face is on file can check in with their face"), { status: 400 });
    const m = measuredMatch(match);
    const started = Date.now();
    const today = hotelToday();
    const id = `CI-${randomUUID().slice(0, 8)}`;
    const confidence = Math.round(m.similarity * 10) / 1000;
    const s = profile.specimen;
    let guest = crm.get(profile.guestId);
    const b = guest.booking;
    const checks = [];
    const add = (key, label, ok, detail = null) => checks.push({ key, label, ok, detail });
    add("faceMatch", "Face matches the photo on file", true, `${m.similarity}% similarity · distance ${m.distance}, threshold ${m.threshold}`);
    add("frames", "Live camera, frame after frame", true, `${m.frames} matching frames in a row, compared on this device`);

    let reason = null;
    if (!["Reserved", "CheckedIn"].includes(b.status)) reason = "the booking is no longer active";
    else if (b.checkIn > today) reason = `the booking starts on ${b.checkIn}`;
    else if (b.checkOut <= today) reason = "the stay ends today";
    const already = !reason && b.status === "CheckedIn" && Boolean(b.roomNumber);
    add("booking", already ? "Booking" : "Booking for today", !reason, `${b.confirmation} · ${reason ?? (already ? `in house, room ${b.roomNumber}` : b.roomType)}`);
    const coversStay = s.expiry >= b.checkOut;
    add("notExpired", "Passport on file valid for the whole stay", coversStay, `Expires ${s.expiry.slice(0, 7)}`);
    if (!reason && !already && !coversStay) reason = "The passport on file expires during the stay";
    if (already) reason = `already checked in to room ${b.roomNumber}`;

    let room = null;
    if (!reason) {
      const number = assignRoom(guest);
      if (!number) reason = `no ${b.roomType} is ready yet`;
      else {
        room = { number, type: b.roomType, floor: Number(number.slice(0, -2)) };
        const at = new Date().toISOString();
        guest = await crm.update(
          guest.id,
          (g) => {
            Object.assign(g.booking, { status: "CheckedIn", roomNumber: number, checkInConfirmed: true, checkedInAt: at });
            g.booking.selfCheckIn = {
              id,
              at,
              clock: hotelClock.hhmm(),
              method: FACE_METHOD,
              document: "Passport",
              issuingCountry: s.state,
              expires: s.expiry.slice(0, 7),
              number: masked(s.number),
              verifiedBy: `On-device face verification (${m.model}, ${m.backend})`,
              confidence,
              face: { distance: m.distance, threshold: m.threshold, frames: m.frames },
            };
          },
          FACE_METHOD,
        );
      }
    }

    const ok = Boolean(room);
    const outcome = ok ? "checked_in" : already ? "already_checked_in" : "referred";
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    const result = {
      id,
      at: Date.now(),
      ok,
      outcome,
      method: "face",
      seconds,
      model: m.model,
      match: m,
      document: { type: "Passport", docType: "idDocument.passport", name: profile.holder, number: masked(s.number), issuingCountry: s.state, issuingCountryName: "State of Qatar (specimen)", nationality: s.nationality, expires: s.expiry.slice(0, 7), confidence },
      checks,
      guest: guestView(guest),
      room: room ?? (already ? roomOf(b) : null),
      reason: ok ? null : reason,
    };
    this.#publish(result, { Method: FACE_METHOD, DocumentType: "idDocument.passport", IssuingCountry: s.state, Nationality: s.nationality, Confidence: confidence, DurationSec: flowSeconds(flowSec, seconds), Model: `${m.model} · ${m.backend}` });
    return result;
  }

  /**
   * Demo only: puts the booking with a face on file back to arriving today (no room, no check-in), so the presenter can
   * show the whole face check-in again. The next hotel day re-creates it from the designer as before.
   */
  async faceReset() {
    const profile = this.face();
    if (!profile) throw Object.assign(new Error("The booking with a face on file is not in the hotel's records"), { status: 404 });
    const today = hotelToday();
    const before = profile.booking;
    await crm.update(
      profile.guestId,
      (g) => {
        const b = g.booking;
        const nights = Math.max(1, Math.round((Date.parse(b.checkOut) - Date.parse(b.checkIn)) / 86_400_000) || 1);
        Object.assign(b, { status: "Reserved", roomNumber: null, checkIn: today, checkOut: b.checkOut > today ? b.checkOut : addDays(today, nights), checkInConfirmed: false, earlyCheckIn: null, lateCheckout: null });
        // No arrival time: the AI watch must not start a late-arrival call to the presenter's own phone while the demo waits.
        b.arrival = { ...b.arrival, eta: null };
        for (const key of ["checkedInAt", "selfCheckIn", "noShow", "lateArrival"]) delete b[key];
        if (g.folio?.charges) g.folio.charges = g.folio.charges.filter((c) => !(c.category === "room" && c.date < today));
      },
      "Demo: face check-in reset",
    );
    console.log(`[checkin] ${profile.guestId}: reset to arriving today for the face check-in demo (was ${before.status}${before.roomNumber ? `, room ${before.roomNumber}` : ""})`);
    return this.face();
  }

  /** What the avatar is told about a scan at its kiosk (it then speaks to the visitor). Only facts from the hotel's records. */
  note(result) {
    if (result.ok) {
      const { guest, room } = result;
      const club = /club|suite/i.test(`${guest.ratePlan} ${guest.roomType}`);
      const breakfast = /breakfast|club|inclusive/i.test(guest.ratePlan ?? "")
        ? `Breakfast is included with their rate: Al Bahr restaurant on the ground floor from 6:30 AM${club ? ", or the Executive Club lounge on level 20" : ""}.`
        : "Breakfast is served at Al Bahr restaurant on the ground floor from 6:30 AM (QAR 145 per adult on their rate).";
      const how = result.method === "face"
        ? `checked in at this kiosk with their face: the kiosk matched their face to the photo on file for their booking (${result.match.similarity}% similarity, compared on the device) and every check passed`
        : `completed passport self check-in at this kiosk. Azure Document Intelligence read their ${result.document.type.toLowerCase()} and every check passed`;
      return `SYSTEM: The visitor just ${how}. They are ${guest.name} (${guest.tier} member, booking ${guest.confirmation}), now CHECKED IN to room ${room.number} on floor ${room.floor} (${room.type}) until ${guest.checkOut}; their digital room key is in the Al Thuraya app. ${breakfast} Welcome them warmly by name, tell them their room number and floor, mention breakfast in one sentence and offer help with their luggage. Do not add other directions or facts; use search_hotel_knowledge if they ask. Never read out passport details.`;
    }
    if (result.outcome === "already_checked_in") {
      const how = result.method === "face" ? "The kiosk just recognised the visitor's face" : "The visitor scanned their passport at this kiosk";
      return `SYSTEM: ${how}: they are ${result.guest.name}, already checked in to room ${result.room.number} on floor ${result.room.floor}. Welcome them back warmly by name, tell them they are all set in room ${result.room.number} and ask how you can help.`;
    }
    return `SYSTEM: The visitor's ${result.method === "face" ? "face check-in" : "passport scan"} at this kiosk could not complete self check-in: ${result.reason}. Apologise briefly, explain that a front office colleague will finish the check-in at the desk a few steps away, and offer to help with anything meanwhile. Do not read out passport details.`;
  }
}

export const checkins = new CheckIns();
