import { createElement } from "react";
import { Ambulance, Apple, Armchair, BedSingle, Briefcase, BriefcaseMedical, Building2, Bus, Cable, CalendarCheck, Coffee, Factory, FileClock, GraduationCap, HandHeart, HandHelping, Headset, Hospital, Landmark, LogIn, LogOut, Package, PackageCheck, Plane, RadioTower, School, Ship, ShoppingBag, ShoppingBasket, Store, TrainFront, Truck, Warehouse, Wrench, Zap } from "lucide-react";
import { brandingStore } from "./branding.jsx";

/**
 * The edition's vocabulary on the screen. The views are written in the hotel's words; when another edition runs, this
 * layer words every text, tooltip, label and placeholder the page shows in the edition's vocabulary (the list the
 * server compiles, server/vocabulary.js) and swaps hotel icons for the edition's. Data stays as it is: anything inside
 * [data-raw] (transcripts, messages, records, queries), code and form fields is never touched. The hotel edition has no
 * vocabulary, so nothing is observed or changed. Switching editions re-words the page in place, and back again.
 */

const SMALL = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "per", "with", "&"]);
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const letters = (text) => text.replace(/[^A-Za-z]/g, "");
const allCaps = (text) => letters(text).length > 1 && letters(text) === letters(text).toUpperCase();
const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const titleCase = (text) => text.split(" ").map((w, i) => (i && SMALL.has(w) ? w : capitalise(w))).join(" ");
const normal = (text) => text.replace(/\s+/g, " ").toLowerCase();
const tokens = (text) => text.toLowerCase().split(/[^a-z0-9]+/);

// The same rewriting as server/vocabulary.js rewriter(): keep both in step.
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

function article(word, original) {
  const first = word.split(/[\s-]/)[0];
  const an = allCaps(first) ? /^[AEFHILMNORSX]/.test(first) : /^(?:[aeio]|u(?!ni|s[eu]|r[aeiou])|hour|honou?r|heir|honest)/i.test(first);
  const chosen = an ? "an" : "a";
  return /^A/.test(original) ? capitalise(chosen) : chosen;
}

const IDENTITY = Object.assign((text) => text, { identity: true });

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

/** A function that words a text in the edition's vocabulary ({ words, labels }); the text as it is without one. */
export function rewriter({ words = {}, labels = {} } = {}) {
  const map = new Map();
  for (const [from, to] of Object.entries(words)) if (typeof to === "string" && to.trim() && from.trim()) map.set(normal(from.trim()), { key: from.trim(), word: to.trim() });
  const whole = new Map(Object.entries(labels).filter(([from, to]) => typeof to === "string" && to.trim() && from.trim()).map(([from, to]) => [from.trim(), to.trim()]));
  if (![...map.values()].some(({ key, word }) => key !== word) && ![...whole].some(([from, to]) => from !== to)) return IDENTITY;
  const keys = [...map.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`\\b(?:(a|an)(\\s+))?(${keys.map((k) => escapeRe(k).replace(/ /g, "\\s+")).join("|")})\\b`, "gi");
  const anchors = new Set(keys.map((k) => tokens(k).sort((a, b) => b.length - a.length)[0]));
  return (text) => {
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
}

let current = { say: IDENTITY, icons: {}, signature: "" };
const signatureOf = (vocab) => JSON.stringify([vocab?.words ?? {}, vocab?.labels ?? {}, vocab?.icons ?? {}]);

/** The text in the edition's words (for text the page does not show itself: confirmations, downloads, titles). */
export const say = (text) => current.say(text);

/** A text whose quoted parts (“…”: someone's own words, which are data) stay as written. */
export function Quoted({ text }) {
  if (typeof text !== "string" || !text.includes("“")) return text ?? null;
  return text.split(/(“[^”]*”)/).map((part, i) => (part.startsWith("“") ? createElement("span", { key: i, "data-raw": "" }, part) : part));
}

// Every icon an edition may swap in (server/vocabulary.js ICON_NAMES): drawn once, hidden, and copied into the icons.
const ICONS = { ambulance: Ambulance, apple: Apple, armchair: Armchair, "bed-single": BedSingle, briefcase: Briefcase, "briefcase-medical": BriefcaseMedical, "building-2": Building2, bus: Bus, cable: Cable, "calendar-check": CalendarCheck, coffee: Coffee, factory: Factory, "file-clock": FileClock, "graduation-cap": GraduationCap, "hand-heart": HandHeart, "hand-helping": HandHelping, headset: Headset, hospital: Hospital, landmark: Landmark, "log-in": LogIn, "log-out": LogOut, package: Package, "package-check": PackageCheck, plane: Plane, "radio-tower": RadioTower, school: School, ship: Ship, "shopping-bag": ShoppingBag, "shopping-basket": ShoppingBasket, store: Store, "train-front": TrainFront, truck: Truck, warehouse: Warehouse, wrench: Wrench, zap: Zap };
const SPRITE = "vocab-icons";

/** The hidden set of icons the layer copies from (rendered once by App). */
export function VocabularyIcons() {
  return createElement(
    "div",
    { id: SPRITE, hidden: true, "aria-hidden": "true" },
    Object.entries(ICONS).map(([name, Icon]) => createElement(Icon, { key: name, "data-vocab-icon": name })),
  );
}

// Data and code are shown as they are (form fields' placeholders and labels are worded, never what is typed in them);
// the hidden icon set is the layer's own.
const SKIP = `script,style,code,pre,kbd,samp,[data-raw],[contenteditable="true"],[contenteditable=""],#${SPRITE}`;
const ATTRS = ["title", "aria-label", "placeholder", "alt"];
const texts = new WeakMap();
const attrs = new WeakMap();
// For tests and reviews: what the layer re-worded on this page (before → after).
const changes = new Map();
if (typeof window !== "undefined") window.__vocab = { changes, active: () => !current.say.identity, say };

function wordText(node) {
  if (node.parentElement?.tagName === "TEXTAREA") return;
  const value = node.nodeValue;
  const state = texts.get(node);
  const raw = state && value === state.out ? state.raw : value;
  const out = current.say(raw);
  if (out !== value) node.nodeValue = out;
  if (out === raw) texts.delete(node);
  else {
    texts.set(node, { raw, out });
    if (changes.size < 20000) changes.set(raw.trim(), out.trim());
  }
}

function wordAttr(el, name) {
  const value = el.getAttribute(name);
  if (value == null) return;
  const states = attrs.get(el) ?? new Map();
  const state = states.get(name);
  const raw = state && value === state.out ? state.raw : value;
  const out = current.say(raw);
  if (out !== value) el.setAttribute(name, out);
  if (out === raw) states.delete(name);
  else {
    states.set(name, { raw, out });
    if (changes.size < 20000) changes.set(raw.trim(), out.trim());
  }
  if (states.size) attrs.set(el, states);
  else attrs.delete(el);
}

/** A hotel icon drawn as the edition's (its own paths hidden, the edition icon's added), or back to itself. */
function swapIcon(svg) {
  const hotel = [...svg.classList].find((c) => c.startsWith("lucide-") && current.icons[c.slice(7)]);
  const target = hotel ? current.icons[hotel.slice(7)] : null;
  const shown = svg.getAttribute("data-vocab-swap");
  if ((target ?? null) === shown) return;
  for (const added of svg.querySelectorAll(":scope > [data-vocab-added]")) added.remove();
  for (const child of svg.children) {
    if (!child.hasAttribute("data-vocab-hidden")) continue;
    child.style.removeProperty("display");
    child.removeAttribute("data-vocab-hidden");
  }
  svg.removeAttribute("data-vocab-swap");
  const source = target && document.querySelector(`#${SPRITE} [data-vocab-icon="${target}"]`);
  if (!source) return;
  for (const child of svg.children) {
    child.style.display = "none";
    child.setAttribute("data-vocab-hidden", "");
  }
  for (const child of source.children) {
    const copy = child.cloneNode(true);
    copy.setAttribute("data-vocab-added", "");
    svg.appendChild(copy);
  }
  svg.setAttribute("data-vocab-swap", target);
}

function wordElement(el) {
  for (const name of ATTRS) if (el.hasAttribute(name)) wordAttr(el, name);
  if (el.tagName === "svg" && el.classList.contains("lucide")) swapIcon(el);
}

/** Words a subtree (skipping data, code and form fields). */
function wordTree(root) {
  if (root.nodeType === Node.TEXT_NODE) {
    if (!root.parentElement?.closest(SKIP)) wordText(root);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE || root.closest(SKIP)) return;
  wordElement(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.nodeType === Node.ELEMENT_NODE && node.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) wordText(node);
    else wordElement(node);
  }
}

let observer = null;

function onMutations(records) {
  for (const record of records) {
    if (record.type === "characterData") {
      if (!record.target.parentElement?.closest(SKIP)) wordText(record.target);
    } else if (record.type === "attributes") {
      if (!record.target.closest(SKIP)) wordAttr(record.target, record.attributeName);
    } else for (const node of record.addedNodes) if (node.isConnected) wordTree(node);
  }
}

/** Applies the branding's vocabulary to the page and keeps applying it as the page changes; again on every new edition. */
function apply(branding) {
  const vocab = branding?.vocab ?? {};
  const signature = signatureOf(vocab);
  if (signature === current.signature) return;
  const was = !current.say.identity || Object.keys(current.icons).length;
  current = { say: rewriter(vocab), icons: vocab.icons ?? {}, signature };
  changes.clear();
  const on = !current.say.identity || Object.keys(current.icons).length > 0;
  if (on && !observer) {
    observer = new MutationObserver(onMutations);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  // Re-word what is on the page now (the hotel's own words come back when the hotel edition returns).
  if (on || was) wordTree(document.body);
  if (!on && observer) {
    observer.disconnect();
    observer = null;
  }
}

/** Starts the layer (once, after the page's first render): it follows the branding store from then on. */
export function startVocabulary() {
  apply(brandingStore.get());
  return brandingStore.subscribe(() => apply(brandingStore.get()));
}
