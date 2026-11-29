import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Copy } from "lucide-react";

/** Copies a text: the Clipboard API, else a hidden text area (a page without clipboard access). */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:-1000px;left:0;opacity:0";
    document.body.append(area);
    area.select();
    let done = false;
    try {
      done = document.execCommand("copy");
    } catch {
      done = false;
    }
    area.remove();
    return done;
  }
}

/** A Copy button; what happened is said in a polite live region beside it. */
export function CopyButton({ text, what = "the commands" }) {
  const [state, setState] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    const done = await copyText(text);
    setState(done ? "done" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(null), 1800);
  };
  return (
    <>
      <button type="button" className={`dep-copy${state === "done" ? " is-done" : ""}`} onClick={copy} aria-label={`Copy ${what}`}>
        {state === "done" ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
        <span>{state === "done" ? "Copied" : state === "failed" ? "Select to copy" : "Copy"}</span>
      </button>
      <span className="dep-sr" aria-live="polite">
        {state === "done" ? "Copied to the clipboard" : state === "failed" ? "Copying was refused: select the text to copy it" : ""}
      </span>
    </>
  );
}

// A placeholder to replace (<tenant-id>), and a comment line (# … in PowerShell and bash, // … in KQL).
const PLACEHOLDER = /(<[A-Za-z0-9][^<>\n]*?>)/;
const COMMENT = /^\s*(#|\/\/)/;

// Each word of a command stays whole (a line breaks between words, never after the "--" of a switch); only a word longer
// than the line breaks inside.
function Words({ text }) {
  return text.split(/(\s+)/).map((part, i) =>
    !part || /^\s+$/.test(part) ? (
      part
    ) : (
      <span key={i} className="dep-word">
        {part.split(PLACEHOLDER).map((bit, j) => (j % 2 ? <span key={j} className="dep-ph">{bit}</span> : bit))}
      </span>
    ),
  );
}

function Line({ text }) {
  if (COMMENT.test(text)) return <span className="dep-line is-comment">{text}</span>;
  return <span className="dep-line">{text ? <Words text={text} /> : " "}</span>;
}

/** Commands to copy: a bar with their language and Copy, then the lines (long ones wrap under their own start). */
export default function CodeBlock({ code, lang, title = null, collapsed = false }) {
  const block = (
    <div className="dep-code">
      <div className="dep-code-bar">
        <span className="dep-code-lang">{lang}</span>
        {title && !collapsed && <span className="dep-code-title">{title}</span>}
        <CopyButton text={code} what={title ? `the commands: ${title}` : `the ${lang} commands`} />
      </div>
      <pre className="dep-pre" tabIndex={0} aria-label={title ?? `${lang} commands`}>
        <code>
          {code.split("\n").map((line, i) => (
            <Line key={i} text={line} />
          ))}
        </code>
      </pre>
    </div>
  );
  if (!collapsed) return block;
  const count = code.split("\n").filter((line) => line.trim() && !COMMENT.test(line)).length;
  return (
    <details className="dep-more">
      <summary>
        <ChevronRight size={15} aria-hidden="true" />
        <span>{title}</span>
        <small>{count} commands</small>
      </summary>
      {block}
    </details>
  );
}
