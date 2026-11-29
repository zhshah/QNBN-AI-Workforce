import { Fragment, useState, useSyncExternalStore } from "react";

/**
 * The organisation's branding on the client: Admin's names, logos, theme, terms, footer and home page, and the (fixed)
 * presenter. App loads it (GET /api/branding) into this store, which applies the theme to the page (CSS custom
 * properties on :root); every view reads it with useBranding(). A "branding.updated" live event re-applies it in every
 * console without a reload.
 */
let current = null;
const listeners = new Set();
export const brandingStore = {
  set(next) {
    current = next;
    applyBranding(next);
    for (const listener of listeners) listener();
  },
  get: () => current,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
export const useBranding = () => useSyncExternalStore(brandingStore.subscribe, brandingStore.get);

export const DEFAULT_EMBLEM = "/brand/emblem.webp";
const DEFAULT_FAVICON = "/brand/favicon.png";
// Every corner radius in the stylesheets is multiplied by this scale.
const RADIUS_SCALE = { sharp: 0.4, soft: 1, rounded: 1.5 };
const SEGOE_TEXT = '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
const SEGOE_DISPLAY = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
const MODERN = 'Inter, "Inter Variable", Aptos, "Segoe UI Variable Text", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';
// No web fonts are downloaded: each choice is a stack of fonts already on the device.
export const FONTS = {
  segoe: { label: "Segoe UI Variable", text: SEGOE_TEXT, display: SEGOE_DISPLAY, brand: SEGOE_DISPLAY },
  inter: { label: "Modern sans (Inter, Aptos)", text: MODERN, display: MODERN, brand: MODERN },
  serif: { label: "Serif display (Georgia titles)", text: SEGOE_TEXT, display: SEGOE_DISPLAY, brand: 'Georgia, "Times New Roman", serif' },
};
export const RADII = { sharp: "Sharp", soft: "Soft", rounded: "Rounded" };
export const CHROMES = { dark: "Dark navigation", light: "Light navigation" };
export const MODES = { light: "Aurora Prism (light, the enterprise default)", dark: "Aurora dark (mission control)", classic: "Classic (the preset's colours)" };
/** The organisation's look: Aurora Prism (light) unless Admin chose otherwise. */
export const themeMode = (theme) => (["dark", "light", "classic"].includes(theme?.mode) ? theme.mode : "light");

// Each person may prefer light or dark for themselves (the top bar's switch): kept in this browser, over Admin's look.
const USER_THEME = "ui.theme";
/** The look this person chose for themselves ("light" or "dark"), or null to follow the organisation's. */
export function userTheme() {
  try {
    const mode = localStorage.getItem(USER_THEME);
    return mode === "light" || mode === "dark" ? mode : null;
  } catch {
    return null;
  }
}
/** The look on screen: the person's own choice, else the organisation's. */
export const effectiveMode = (b) => userTheme() ?? themeMode(b?.theme);
/** The navigation's style on screen: a coloured (dark) rail with both Aurora looks, the preset's choice with Classic. */
export const effectiveChrome = (b) => {
  const mode = effectiveMode(b);
  return mode === "classic" ? (b?.theme?.chrome ?? "dark") : "dark";
};
/** Chooses this person's look (null: back to the organisation's) and applies it at once. */
export function setUserTheme(mode) {
  try {
    if (mode === "light" || mode === "dark") localStorage.setItem(USER_THEME, mode);
    else localStorage.removeItem(USER_THEME);
  } catch {
    // Private browsing without storage: the choice lasts until the page reloads.
  }
  if (current) applyBranding(current);
  for (const listener of listeners) listener();
}
/** The look on screen ("light", "dark" or "classic"), re-rendering when it changes. */
export const useThemeMode = () => useSyncExternalStore(brandingStore.subscribe, () => effectiveMode(current));

/** The theme as CSS custom properties; the stylesheets derive every tint and shade from these. Aurora brings its own palette and type. */
export function themeVars(theme) {
  const c = theme.colors;
  const font = FONTS[theme.font] ?? FONTS.serif;
  if (themeMode(theme) !== "classic") return { "--radius-scale": String(RADIUS_SCALE[theme.radius] ?? 1) };
  return {
    "--brand": c.brand,
    "--accent": c.accent,
    "--accent-2": c.accent2,
    "--gold": c.highlight,
    "--ok": c.success,
    "--warn": c.warning,
    "--bad": c.danger,
    "--canvas": c.canvas,
    "--radius-scale": String(RADIUS_SCALE[theme.radius] ?? 1),
    "--text": font.text,
    "--display": font.display,
    "--brand-font": font.brand,
  };
}

/** Applies a branding to the page: theme tokens, header style, title, icon and agent pictures. */
export function applyBranding(b) {
  const root = document.documentElement;
  const mode = effectiveMode(b);
  // The person's own choice of light or dark uses the Aurora palette; Classic keeps the preset's colours.
  const vars = themeVars({ ...b.theme, mode });
  // Switching to Aurora drops the classic colours set before (the stylesheet's palette applies).
  for (const name of THEME_PROPS) if (!(name in vars)) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
  root.dataset.theme = mode;
  root.dataset.chrome = effectiveChrome(b);
  // Image addresses are checked by the server (this app's own /brand or /brand-assets files only).
  root.style.setProperty("--lobby-image", b.imagery.lobby ? `url("${b.imagery.lobby}")` : "none");
  document.title = `${b.identity.organizationName} · ${b.identity.productName}`;
  const icon = document.querySelector('link[rel="icon"]') ?? document.head.appendChild(Object.assign(document.createElement("link"), { rel: "icon" }));
  const favicon = b.logos.favicon || DEFAULT_FAVICON;
  if (icon.getAttribute("href") !== favicon) {
    icon.setAttribute("href", favicon);
    icon.removeAttribute("type");
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", mode === "classic" ? b.theme.colors.brand : mode === "dark" ? "#060a13" : "#f6f8fb");
  agentPhotos = Object.fromEntries(Object.entries(b.agents ?? {}).map(([key, value]) => [key, value.photo]));
}
const THEME_PROPS = ["--brand", "--accent", "--accent-2", "--gold", "--ok", "--warn", "--bad", "--canvas", "--text", "--display", "--brand-font"];

let agentPhotos = {};
/** An agent's picture chosen in Admin, if any (Avatar falls back to the built-in portrait or initials). */
export const agentPhoto = (key) => agentPhotos[key] ?? null;

/** Branding from /api/config only, for the rare start-up where /api/branding did not answer. */
export function fallbackBranding(config) {
  return {
    edition: { id: config.industry?.id ?? "hospitality", name: config.industry?.name ?? "Hospitality", suggestedPreset: "althuraya" },
    identity: { productName: config.productName ?? `${config.hotelBrand} AI Workforce`, organizationName: config.hotelName, shortName: config.hotelBrand, tagline: config.hotelTagline, description: "" },
    logos: { wordmark: "/brand/wordmark.webp", wordmarkOnDark: "/brand/wordmark-light.webp", emblem: DEFAULT_EMBLEM, favicon: DEFAULT_FAVICON },
    imagery: { lobby: "/brand/lobby.webp", watermark: "" },
    theme: { preset: "althuraya", colors: { brand: "#0c192d", accent: "#23426b", accent2: "#3d6192", highlight: "#a8864a", success: "#1d7a4b", warning: "#946200", danger: "#b42331", canvas: "#f3f4f6" }, radius: "soft", font: "serif", chrome: "dark" },
    presenter: { name: "Zahir Hussain Shah", title: "Global Administrator", photo: "/private/presenter.jpg" },
    footer: { text: "**{productName}** · Enterprise multi-agent operations platform", microsoftLogo: true },
    terms: { customer: "guest", customers: "guests", booking: "booking", bookings: "bookings", site: "hotel", room: "room", rooms: "rooms", stay: "stay", checkIn: "check-in", today: "Hotel today", concierge: "concierge" },
    agents: {},
  };
}

/** The emblem for small places: the built-in one has a lighter small version. */
export const smallEmblem = (b) => (b.logos.emblem === DEFAULT_EMBLEM ? "/brand/emblem-small.webp" : b.logos.emblem);

/** The wordmark that reads on the navigation: the light one on a dark rail, the dark one on a light rail (none = type). */
export const headerWordmark = (b, chrome = b.theme.chrome) => (chrome === "light" ? b.logos.wordmark : b.logos.wordmarkOnDark) || "";

/** The big faint mark behind the live stage and the executive overview. */
export const watermark = (b) => b.imagery.watermark || b.logos.emblem || "";

// The built-in wordmark has a letterhead lockup and an email version of its own.
const DEFAULT_WORDMARK = "/brand/wordmark.webp";
/** The logo on documents (purchase orders, work orders): the light-background wordmark, or none (the name in type). */
export const letterheadLogo = (b) => (b.logos.wordmark === DEFAULT_WORDMARK ? "/brand/logo-horizontal.webp" : b.logos.wordmark);
/** The logo an email preview shows where the email carries its inline logo. */
export const emailLogo = (b) => (b.logos.wordmark === DEFAULT_WORDMARK ? "/brand/email-logo.png" : b.logos.wordmark || "/brand/email-logo.png");

/** A capitalised term ("guest" → "Guest"). */
export const capital = (text) => (text ? text[0].toUpperCase() + text.slice(1) : "");

/** Initials for a person's name (a profile without a photo). */
export function initials(name = "") {
  const words = name.replace(/^(mr|mrs|ms|miss|dr)\.?\s+/i, "").split(/[\s-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words.at(-1)[0] : "")).toUpperCase() || "?";
}

/** The right-hand side of the footer: fixed, not an Admin setting. */
export const FOOTER_CREDIT = "Solution developed by Zahir Hussain Shah";

/** The presenter's photo, drawn at its display size (initials when there is none or it does not load). */
export function PresenterPhoto({ presenter, size, large = false }) {
  const [broken, setBroken] = useState(null);
  const photo = presenter.photo && presenter.photo !== broken ? presenter.photo : "";
  return (
    <span className={`presenter-photo${large ? " presenter-photo-lg" : ""}`}>
      {photo ? <img src={photo} alt="" width={size} height={size} draggable="false" onError={() => setBroken(photo)} /> : <span>{initials(presenter.name)}</span>}
    </span>
  );
}

/** Footer text with {productName}, {organizationName} and {shortName} filled in and **bold** runs. */
export function Markup({ text, identity }) {
  const filled = String(text ?? "").replace(/\{(productName|organizationName|shortName)\}/g, (_, key) => identity[key] ?? "");
  return filled.split("**").map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}
