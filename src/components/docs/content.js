// The Documentation's table of contents: nineteen parts in reading order, each section numbered ("3.2") and given the
// plain text the search looks through. The administrator's guide comes second: a customer's deployment is set up in the app.
import { START, HOW } from "./part-1.js";
import { INTEGRATIONS, CONSOLE } from "./part-2.js";
import { TUTORIALS } from "./part-3.js";
import { AGENT365, EXTEND, GOVERN, OPERATE, REFERENCE } from "./part-4.js";
import { V2 } from "./part-5.js";
import { V3 } from "./part-6.js";
import { V4 } from "./part-7.js";
import { V5 } from "./part-8.js";
import { V6 } from "./part-9.js";
import { V7 } from "./part-10.js";
import { V8 } from "./part-11.js";
import { ADMIN } from "./part-12.js";
import { V9 } from "./part-13.js";

const RAW = [START, ADMIN, V9, V8, V7, V6, V5, V4, V3, V2, HOW, INTEGRATIONS, CONSOLE, TUTORIALS, GOVERN, EXTEND, AGENT365, OPERATE, REFERENCE];

const plain = (text) => String(text ?? "").replace(/\*\*|`|\*/g, "");

/** Every word a section shows, for the search. */
function textOf(section) {
  const words = [section.title, section.summary];
  for (const b of section.blocks) {
    if (b.text) words.push(b.text, b.title);
    if (b.items) for (const item of b.items) words.push(...(Array.isArray(item) ? item : typeof item === "object" ? Object.values(item) : [item]));
    if (b.cols) words.push(...b.cols, ...b.rows.flat());
  }
  return plain(words.filter(Boolean).join(" ")).toLowerCase();
}

export const PARTS = RAW.map((part, i) => ({
  ...part,
  n: i + 1,
  sections: part.sections.map((s, j) => ({ ...s, part: part.id, n: `${i + 1}.${j + 1}`, search: textOf(s) })),
}));

export const SECTIONS = PARTS.flatMap((p) => p.sections);

export const sectionById = (id) => SECTIONS.find((s) => s.id === id) ?? null;
