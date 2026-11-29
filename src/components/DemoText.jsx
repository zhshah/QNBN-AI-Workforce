import { useState } from "react";
import { Info } from "lucide-react";
import { useBranding } from "../branding.jsx";
import "./demoText.css";

const preview = (text) => (text.length > 140 ? `${text.slice(0, 139)}…` : text);

/**
 * The (i) under a text box: it fills the box with the words used in the recorded live walkthrough (demoTexts.js), so a
 * presenter repeats a demo known to work on this data, then presses the box's own button. One text fills at a click;
 * several open a short list to choose from. Nothing is sent. Shown in the telecom (QNBN) edition only, whose clients,
 * circuits and people the texts name. `texts`: a string, or { text, label?, ...extra } items; onFill(text, item).
 */
export default function DemoText({ texts, onFill, disabled = false, inline = false, className = "" }) {
  const edition = useBranding()?.edition?.id;
  const [open, setOpen] = useState(false);
  const list = (Array.isArray(texts) ? texts : [texts]).filter(Boolean).map((t) => (typeof t === "string" ? { text: t } : t));
  if (edition !== "telecom" || !list.length) return null;
  const single = list.length === 1;
  const fill = (item) => {
    onFill(item.text, item);
    setOpen(false);
  };
  const title = single ? `Demo text from the walkthrough: “${preview(list[0].label ?? list[0].text)}”. Click to fill it in.` : "Demo texts from the walkthrough: choose one to fill it in";
  return (
    <div className={`demo-text${inline ? " is-inline" : ""}${className ? ` ${className}` : ""}`}>
      <button
        type="button"
        className="demo-text-i"
        disabled={disabled}
        onClick={() => (single ? fill(list[0]) : setOpen((o) => !o))}
        title={title}
        aria-label={single ? "Fill in the demo text" : "Demo texts"}
        aria-expanded={single ? undefined : open}
      >
        <Info size={14} aria-hidden="true" />
      </button>
      {!single && open && (
        <div className="demo-text-list" role="group" aria-label="Demo texts from the walkthrough">
          {list.map((item) => (
            <button key={item.label ?? item.text} type="button" className="demo-text-opt" disabled={disabled} title={preview(item.text)} onClick={() => fill(item)}>
              {item.label ?? preview(item.text)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
