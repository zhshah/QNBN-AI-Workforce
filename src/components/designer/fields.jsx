/** Small form controls shared by the designer's editors. */

export function Field({ label, hint, children, wide = false }) {
  return (
    <label className={`dz-field${wide ? " dz-wide" : ""}`}>
      <span className="dz-label">{label}</span>
      {children}
      {hint && <small className="dz-hint">{hint}</small>}
    </label>
  );
}

export function TextInput({ value, onChange, placeholder, maxLength = 120, ...rest }) {
  return <input value={value ?? ""} placeholder={placeholder} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

export function TextArea({ value, onChange, placeholder, maxLength = 800, rows = 3 }) {
  return <textarea value={value ?? ""} placeholder={placeholder} maxLength={maxLength} rows={rows} onChange={(e) => onChange(e.target.value)} />;
}

/** A drop-down; options with a `group` are shown under that heading (ungrouped ones first). */
export function Select({ value, onChange, options, ...rest }) {
  const option = (o) => (
    <option key={o.value} value={o.value} disabled={o.disabled}>
      {o.label}
    </option>
  );
  const groups = options.some((o) => o.group) ? [...new Set(options.filter((o) => o.group).map((o) => o.group))] : [];
  return (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value)} {...rest}>
      {options.filter((o) => !o.group).map(option)}
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {options.filter((o) => o.group === g).map(option)}
        </optgroup>
      ))}
    </select>
  );
}

export function Seg({ value, onChange, options, label }) {
  return (
    <div className="seg seg-mini dz-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.icon && <o.icon size={13} aria-hidden="true" />} {o.label}
        </button>
      ))}
    </div>
  );
}

export function Problems({ errors, warnings }) {
  if (!errors?.length && !warnings?.length) return null;
  return (
    <div className="dz-problems" role="status">
      {errors?.map((e) => (
        <div key={e} className="dz-problem is-error">
          {e}
        </div>
      ))}
      {warnings?.map((w) => (
        <div key={w} className="dz-problem is-warning">
          {w}
        </div>
      ))}
    </div>
  );
}

/** Splits a server message ("a · b · c") back into the list of problems. */
export const problemsOf = (error) =>
  String(error?.message ?? error)
    .split(" · ")
    .map((s) => s.trim())
    .filter(Boolean);
