import { SettingField } from "../admin/SettingsForm.jsx";
import "./value.css";

/**
 * A value model settings group in sections (Admin › AI value & ROI): each section's fields, in the order given; a field no
 * section names comes last, so a new field always shows. Props as a settings editor's, plus `sections`: [[title, keys, note]].
 */
export default function ValueSections({ group, draft, set, disabled, sections }) {
  const named = new Set(sections.flatMap(([, keys]) => keys));
  const rest = group.fields.filter((f) => !named.has(f.key)).map((f) => f.key);
  const all = rest.length ? [...sections, ["More", rest]] : sections;
  const fieldOf = Object.fromEntries(group.fields.map((f) => [f.key, f]));
  return (
    <div className="vm-sections">
      {all.map(([title, keys, note]) => {
        const fields = keys.map((k) => fieldOf[k]).filter(Boolean);
        if (!fields.length) return null;
        return (
          <fieldset key={title} className="vm-section">
            <legend>{title}</legend>
            {note && <p className="vm-section-note">{note}</p>}
            <div className="set-fields">
              {fields.map((f) => (
                <SettingField key={f.key} field={f} value={draft[f.key]} disabled={disabled} onChange={(v) => set(f.key, v)} />
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
