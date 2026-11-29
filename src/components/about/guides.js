import { hotelGuide, namesFrom } from "./guide.js";
import { telecomGuide } from "./guide-telecom.js";
import { platformSections } from "./guide-platform.js";

/** The About page's groups, as the contents name them. */
export const GROUP_LABELS = {
  start: "Start here",
  tabs: "The app, tab by tab",
  overview: "Overview",
  agentic: "Agentic OS",
  operate: "Operate",
  engage: "Engage",
  build: "Build",
  adopt: "Reuse & adopt",
  setup: "Set up in the app",
  how: "How it works",
  run: "Run the demo",
  why: "Why it matters",
};

// The reading order: QNBN's guide follows the rail's groups; the hotel's is the presenter's guide it has always been.
const ORDER = {
  telecom: ["start", "overview", "agentic", "operate", "engage", "build", "adopt", "setup", "how", "why"],
  other: ["start", "tabs", "setup", "how", "run", "why"],
};

/**
 * The solution guide for the edition running: the Telecommunications edition (QNBN) has its own, written in its words;
 * the hotel, and the editions built on its pages, have the hotel's (the screen's vocabulary words it for them). Both end
 * with the shared "Set up in the app" sections. Sections written in their own words are marked `raw`: the vocabulary
 * layer leaves them as written. A section of a group the order doesn't know comes last rather than disappearing.
 */
export function guideFor(config, team) {
  const n = namesFrom(config, team);
  const telecom = n.edition === "telecom";
  const own = telecom ? telecomGuide(n) : hotelGuide(n);
  const all = [...own.sections.map((s) => (telecom ? { ...s, raw: true } : s)), ...platformSections(n).map((s) => ({ ...s, raw: true }))];
  const order = telecom ? ORDER.telecom : ORDER.other;
  const rank = (s) => (order.includes(s.group) ? order.indexOf(s.group) : order.length);
  const sections = all.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map(({ s }) => s);
  const groups = [...new Set(sections.map((s) => s.group))].map((id) => ({ id, label: GROUP_LABELS[id] ?? "More" }));
  return { n, telecom, intro: own.intro, links: (own.links ?? []).filter(([, id]) => sections.some((s) => s.id === id)), groups, sections };
}
