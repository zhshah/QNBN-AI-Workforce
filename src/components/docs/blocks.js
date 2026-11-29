// Building blocks of the Documentation's content: each section is a list of these, rendered by Documentation.jsx.
// Texts may use **bold** and `code` (rendered as elements, never as HTML).
export const p = (text) => ({ t: "p", text });
export const h = (text) => ({ t: "h", text });
export const ul = (items) => ({ t: "ul", items });
export const ol = (items) => ({ t: "ol", items });
/** Numbered steps: [title, text] pairs. */
export const steps = (items) => ({ t: "steps", items: items.map(([title, text]) => ({ title, text })) });
export const table = (cols, rows) => ({ t: "table", cols, rows });
/** A callout: tone is "tip", "info", "warn" or "key". */
export const note = (tone, text, title = null) => ({ t: "note", tone, text, title });
/** A grid of cards: [title, text, tag?]. */
export const cards = (items) => ({ t: "cards", items: items.map(([title, text, tag = null]) => ({ title, text, tag })) });
/** A left-to-right flow: [title, sub]. */
export const flow = (items) => ({ t: "flow", items: items.map(([title, sub = ""]) => ({ title, sub })) });
/** Terms and their meaning: [term, text]. */
export const dl = (items) => ({ t: "dl", items });
export const code = (text) => ({ t: "code", text });
/** Buttons that open a page of the console: [view, section, label]. */
export const go = (items) => ({ t: "go", items: items.map(([view, section, label]) => ({ view, section, label })) });
/** A tutorial's facts: [label, text] pairs, such as time, what you need and the pages it uses. */
export const meta = (items) => ({ t: "meta", items });
