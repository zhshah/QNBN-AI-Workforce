// Admin › Skills › The organisation's own skills (the settings group agents.skills): each skill's name and key, what it
// lets an agent do, guidance for the AI, and the platform actions it grants, picked from this edition's catalog by
// module with their risk. Saved with the group's Save; agents get them in Admin › Agents or the Agent Studio.
import { useEffect, useMemo, useState } from "react";
import { Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { apiRequest } from "../../../api.js";
import "./agents.skills.css";

const RISK = { read: "Reads", write: "Changes records", send: "Sends", money: "Commits money" };
const slug = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 40);

/** A platform action's risk as a small badge. */
export function RiskBadge({ risk }) {
  return <span className={`sk-risk is-${risk}`}>{RISK[risk] ?? risk}</span>;
}

/** The catalog's actions by module, each with a box to tick; actions saved that this edition doesn't offer stay listed. */
function ActionPicker({ catalog, chosen, onChange, disabled, filter }) {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = catalog.filter((a) => words.every((w) => `${a.title} ${a.module} ${a.id} ${a.description}`.toLowerCase().includes(w)));
  const groups = useMemo(() => {
    const map = new Map();
    for (const a of shown) map.set(a.module, [...(map.get(a.module) ?? []), a]);
    return [...map];
  }, [shown]);
  const known = new Set(catalog.map((a) => a.id));
  const elsewhere = chosen.filter((id) => !known.has(id));
  const toggle = (id) => onChange(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  return (
    <div className="sk-picker">
      {groups.map(([module, list]) => (
        <fieldset key={module} disabled={disabled}>
          <legend>{module}</legend>
          {list.map((a) => (
            <label key={a.id} title={a.description}>
              <input type="checkbox" checked={chosen.includes(a.id)} onChange={() => toggle(a.id)} />
              <span>{a.title}</span>
              <RiskBadge risk={a.risk} />
            </label>
          ))}
        </fieldset>
      ))}
      {!groups.length && <p className="aur-muted">No action matches “{filter}”.</p>}
      {elsewhere.length > 0 && (
        <p className="sk-elsewhere">
          Also granted, outside this edition: {elsewhere.join(", ")}
          {!disabled && (
            <button type="button" className="adm-link" onClick={() => onChange(chosen.filter((id) => known.has(id)))}>
              Remove them
            </button>
          )}
        </p>
      )}
    </div>
  );
}

function SkillCard({ row, index, catalog, taken, disabled, update, remove }) {
  const [filter, setFilter] = useState("");
  const setLabel = (label) => update({ label, ...(!row.key || row.key === slug(row.label) ? { key: slug(label) } : {}) });
  const clash = row.key && taken.has(row.key);
  return (
    <section className="sk-card" aria-label={row.label || `Skill ${index + 1}`}>
      <header>
        <Sparkles size={15} aria-hidden="true" />
        <strong>{row.label || "A new skill"}</strong>
        <span className="chip chip-info">{row.actions.length} action{row.actions.length === 1 ? "" : "s"}</span>
        {!disabled && (
          <button type="button" className="sk-icon" onClick={remove} aria-label={`Remove ${row.label || "this skill"}`}>
            <Trash2 size={14} aria-hidden="true" />
          </button>
        )}
      </header>
      <div className="sk-fields">
        <label>
          <span>Name</span>
          <input value={row.label} maxLength={60} disabled={disabled} placeholder="e.g. Vendor claims" onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label>
          <span>Key</span>
          <input value={row.key} maxLength={40} disabled={disabled} placeholder="vendor_claims" onChange={(e) => update({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 40) })} aria-invalid={clash || undefined} />
          {clash && <small className="sk-warn">One of the platform's own skills has this key: choose another</small>}
        </label>
        <label className="is-wide">
          <span>What it lets an agent do</span>
          <textarea rows={2} value={row.detail} maxLength={300} disabled={disabled} placeholder="e.g. Chases contractors' damage claims and keeps the claim records current" onChange={(e) => update({ detail: e.target.value })} />
        </label>
        <label className="is-wide">
          <span>Guidance for the AI: how and when it uses these tools</span>
          <textarea rows={3} value={row.guidance} maxLength={1500} disabled={disabled} placeholder="e.g. Read the claim before you chase anyone, and never promise a payment date." onChange={(e) => update({ guidance: e.target.value })} />
        </label>
      </div>
      <div className="sk-actions-head">
        <b>Platform actions it grants</b>
        <span className="sk-search">
          <Search size={13} aria-hidden="true" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find an action" aria-label="Find an action" />
        </span>
      </div>
      {catalog ? <ActionPicker catalog={catalog} chosen={row.actions} disabled={disabled} filter={filter} onChange={(actions) => update({ actions })} /> : <p className="aur-muted">Reading the actions…</p>}
    </section>
  );
}

export default function SkillsEditor({ draft, set, disabled }) {
  const [catalog, setCatalog] = useState(null);
  const [platform, setPlatform] = useState([]);
  const [error, setError] = useState(null);
  useEffect(() => {
    apiRequest("/api/skills/actions").then((r) => setCatalog(r.actions ?? []), (e) => setError(e.message));
    apiRequest("/api/skills").then((list) => setPlatform(list.filter((s) => !s.custom).map((s) => s.key)), () => {});
  }, []);
  const rows = (draft.skills ?? []).map((r) => ({ key: "", label: "", detail: "", guidance: "", ...r, actions: Array.isArray(r.actions) ? r.actions : [] }));
  const taken = useMemo(() => new Set(platform), [platform]);
  const update = (i, patch) => set("skills", rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="sk-editor">
      {error && (
        <div className="banner-error" role="alert">
          Could not read the platform's actions: {error}
        </div>
      )}
      {rows.map((row, i) => (
        <SkillCard key={i} row={row} index={i} catalog={catalog} taken={taken} disabled={disabled} update={(patch) => update(i, patch)} remove={() => set("skills", rows.filter((_r, j) => j !== i))} />
      ))}
      {!rows.length && <p className="aur-muted">No skill of your own yet: the platform's skills above are what the agents have.</p>}
      {!disabled && rows.length < 40 && (
        <button type="button" className="btn-small" onClick={() => set("skills", [...rows, { key: "", label: "", detail: "", guidance: "", actions: [] }])}>
          <Plus size={13} aria-hidden="true" /> Add a skill
        </button>
      )}
    </div>
  );
}
