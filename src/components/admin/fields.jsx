import { useId } from "react";
import { RotateCcw } from "lucide-react";

/** Admin's form fields: a text field with its default and length, and an on/off switch. */
export function TextField({ label, hint, value, fallback, max, multiline = false, onChange }) {
  const id = useId();
  const Input = multiline ? "textarea" : "input";
  return (
    <div className="adm-field">
      <div className="adm-field-top">
        <label htmlFor={id}>{label}</label>
        {fallback !== undefined && value !== fallback && (
          <button type="button" className="adm-link" onClick={() => onChange(fallback)} title={`Default: ${fallback || "(empty)"}`}>
            <RotateCcw size={12} aria-hidden="true" /> Default
          </button>
        )}
      </div>
      <Input id={id} value={value} maxLength={max} placeholder={fallback} rows={multiline ? 3 : undefined} spellCheck={multiline} onChange={(e) => onChange(e.target.value)} />
      <div className="adm-field-foot">
        {hint ? <small>{hint}</small> : <span />}
        <small className={value.length > max * 0.9 ? "is-near" : undefined}>
          {value.length}/{max}
        </small>
      </div>
    </div>
  );
}

export function Toggle({ label, hint, checked, onChange }) {
  return (
    <label className="adm-toggle">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
      <span>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}
