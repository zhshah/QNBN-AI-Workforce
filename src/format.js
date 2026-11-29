const DAY_MS = 86_400_000;

export const shortDate = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export const nights = (booking) => Math.round((new Date(booking.checkOut) - new Date(booking.checkIn)) / DAY_MS);

export const dateTime = (iso) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });

export const duration = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export const money = (amount, currency) => `${currency} ${Number(amount).toLocaleString("en-US")}`;

export const humanize = (value) => {
  const text = String(value ?? "").replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Older records called background missions' unsent emails and messages "simulated": they read as practice runs. */
export const plainDetail = (text) =>
  text
    ? String(text)
        .replace(/^Simulated (emails?|WhatsApp) to (.+): not sent \(autopilot\)$/, "Practice $1 to $2: recorded, not sent")
        .replace(/^Autopilot mission: simulated, not sent$/, "Practice run: recorded, not sent")
    : text;

export const formatPhone = (e164) =>
  e164
    ? e164
        .replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "+1 $1 $2 $3")
        .replace(/^\+974(\d{4})(\d{4})$/, "+974 $1 $2")
        .replace(/^\+44(7\d{3})(\d{6})$/, "+44 $1 $2")
    : "No phone on file";

export function stayLabel(booking, today) {
  const days = Math.round((new Date(booking.checkIn) - new Date(today)) / DAY_MS);
  if (booking.status === "NoShow") return { text: "No-show · room released", tone: "bad" };
  if (booking.status === "CheckedOut") return { text: "Checked out", tone: "muted" };
  if (booking.status === "CheckedIn") {
    if (booking.checkOut <= today && booking.lateCheckout?.status === "confirmed") return { text: `Late check-out ${booking.lateCheckout.time}`, tone: "warn" };
    return booking.checkOut <= today ? { text: "Departing today", tone: "warn" } : { text: "In house", tone: "ok" };
  }
  if (days <= 0 && booking.lateArrival) return { text: `Arriving late · ${booking.lateArrival.eta}`, tone: "warn" };
  if (days <= 0) return { text: "Arriving today", tone: "info" };
  if (days === 1) return { text: "Arriving tomorrow", tone: "info" };
  return { text: `Arriving in ${days} days`, tone: "muted" };
}

export const OUTCOME_TONE = {
  completed: "ok",
  changes_requested: "info",
  callback_requested: "warn",
  wrong_person: "muted",
  voicemail: "muted",
  declined: "muted",
  ended_by_guest: "muted",
  not_connected: "bad",
};

export const timeOfDay = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });

export function timeAgo(iso) {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : dateTime(iso);
}

/** "in 27 min" style (relative, so it never clashes with the demo hotel clock). */
export function timeUntil(iso) {
  const minutes = Math.ceil((new Date(iso) - Date.now()) / 60_000);
  if (minutes < 1) return "any moment";
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `in ${hours} h${minutes % 60 && hours < 10 ? ` ${minutes % 60} min` : ""}`;
}

/** Posted charges, payments and balance of a guest's bill (pending = booked services not yet charged). */
export function bill(guest) {
  const charges = guest.folio?.charges ?? [];
  const posted = charges.filter((c) => !c.pending);
  const total = posted.reduce((sum, c) => sum + c.amount, 0);
  const paid = (guest.folio?.payments ?? []).reduce((sum, p) => sum + p.amount, 0);
  return { posted, pending: charges.filter((c) => c.pending), total, paid, balance: Math.max(0, total - paid) };
}

export const SENTIMENT_TONE = { positive: "ok", neutral: "muted", negative: "bad" };

export const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export const channelLabel = (channel) => ({ concierge: "Avatar concierge", agent: "AI agent call", whatsapp: "WhatsApp chat", sms: "SMS chat", email: "Email conversation", inbound: "Incoming phone call", a2a: "Partner agent (A2A)" })[channel] ?? "AI phone call";

// Colour emoji (with the joiners and variation selectors that build them) never show in an AI's answer; the typographic
// marks the console sets on purpose stay.
const KEEP = new Set(["✓", "✔", "✗", "✘", "★", "☆", "✂"]);
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{231A}\u{231B}\u{23E9}-\u{23FA}\uFE0F\u200D]+ ?/gu;
export const noEmoji = (text) =>
  String(text ?? "").replace(EMOJI, (m) => {
    const kept = [...m.trimEnd()].filter((c) => KEEP.has(c)).join("");
    return kept ? kept + (m.endsWith(" ") ? " " : "") : "";
  });
