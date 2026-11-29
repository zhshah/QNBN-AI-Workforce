// The wording of the messages the platform sends to people (Admin › Messages): each feature defines its own group of
// templates next to the code that sends the message, and fills them in when it writes one, so a saved change reaches the
// next message. The layout, the lists and the data stay in the code; the words around them are the administrator's.
// The defaults are the words the code always used, so nothing changes until an administrator saves.
import { fill, settings } from "./settings.js";

export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** One line (a subject, a heading, a Teams notification): the template's own line breaks become spaces. */
export const line = (template, vars) => fill(String(template ?? "").replace(/\s*\n\s*/g, " "), vars);

/** Wording inside an HTML email: the template's text and every value escaped, its line breaks kept as <br>. */
export const html = (template, vars) => fill(escapeHtml(template).replace(/\n/g, "<br>"), vars, escapeHtml);

/** A mailer email's paragraph blocks: one for each line of the template that has words (the mailer escapes them). */
export const paragraphs = (template, vars) =>
  String(template ?? "")
    .split("\n")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({ type: "paragraph", text: fill(p, vars) }));

/**
 * Template fields that share their placeholders: `vars` is { placeholder: [what it is, an example] } (the example fills
 * the preview in Admin), `fields` the templates ({ key, label, help, default, max, required }).
 */
export function templates(vars, fields) {
  const entries = Object.entries(vars);
  const placeholders = entries.map(([name]) => name);
  const placeholderHelp = Object.fromEntries(entries.map(([name, [help]]) => [name, help]));
  const sample = Object.fromEntries(entries.map(([name, [, example]]) => [name, example]));
  return fields.map((f) => ({ type: "template", max: 600, placeholders, placeholderHelp, sample, ...f }));
}

/** A group of message templates in Admin › Messages: only the server reads them, and the next message uses them. */
export const defineMessages = (group) => settings.define({ area: "Messages", read: "admin", apply: "live", editions: null, ...group });
