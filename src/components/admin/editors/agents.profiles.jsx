import { useCallback, useEffect, useMemo, useState } from "react";
import { ImagePlus, RotateCcw, Search, Wrench } from "lucide-react";
import { api, apiRequest, useLive } from "../../../api.js";
import { brandingStore, useBranding } from "../../../branding.jsx";
import Avatar, { agentLook } from "../../Avatar.jsx";
import FaceGallery from "../../FaceGallery.jsx";
import { RiskBadge } from "./agents.skills.jsx";
import "./agents.skills.css";

/**
 * Admin › Agents: every agent of the running edition, its picture and its profile (name, job, instructions, voice,
 * skills, languages), with the tools its skills give it (read only, by module). An empty field keeps the edition's own
 * (shown as the placeholder). Pictures save at once (they are the edition's branding); the rest with the card's Save.
 * Other editions' profiles are kept as they are.
 */

const TEXT = ["name", "title", "department", "summary", "persona", "voice", "autonomy", "spendLimitQar", "memory"];
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** The platform actions an agent's skills grant in this edition, by module: what it works with in a job. */
function SkillTools({ skills, toolsOf }) {
  const groups = useMemo(() => {
    const seen = new Set();
    const map = new Map();
    for (const key of skills)
      for (const t of toolsOf.get(key) ?? []) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        map.set(t.module, [...(map.get(t.module) ?? []), t]);
      }
    return [...map].sort((a, b) => a[0].localeCompare(b[0]));
  }, [skills, toolsOf]);
  return (
    <div className="agp-tools is-wide">
      <span className="agp-tools-head">
        <Wrench size={13} aria-hidden="true" /> Tools its skills give it
        <small>every one still checked against its permissions</small>
      </span>
      {groups.length ? (
        <dl>
          {groups.map(([module, list]) => (
            <div key={module}>
              <dt>{module}</dt>
              <dd>
                {list.map((t) => (
                  <span key={t.id} className="sk-tool" title={t.id}>
                    {t.title} <RiskBadge risk={t.risk} />
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <small className="sk-none">No platform action in this edition: it works through the processes' steps, and the platform's open reads in a job.</small>
      )}
    </div>
  );
}

export default function AgentProfiles({ draft, set, disabled }) {
  useBranding();
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [picking, setPicking] = useState(null);
  const [pictureError, setPictureError] = useState(null);
  const [filter, setFilter] = useState("");
  const [toolsOf, setToolsOf] = useState(new Map());
  const load = useCallback(() => apiRequest("/api/admin/agent-profiles").then(setView, (e) => setError(e.message)), []);
  const loadTools = useCallback(() => apiRequest("/api/skills").then((list) => setToolsOf(new Map(list.map((s) => [s.key, s.tools ?? []]))), () => {}), []);
  useEffect(() => {
    load();
    loadTools();
  }, [load, loadTools]);
  useLive("designer.updated", load);
  // The organisation's own skills (Admin › Skills) join the list as soon as they are saved.
  const onSettings = useCallback(
    (e) => {
      if (e.id !== "agents.skills") return;
      load();
      loadTools();
    },
    [load, loadTools],
  );
  useLive("settings.updated", onSettings);
  if (!view) return <div className="aur-muted">{error ? `Could not load the agents: ${error}` : "Loading the agents…"}</div>;

  const edition = view.edition.id;
  const rows = draft.profiles ?? [];
  const rowOf = (key) => rows.find((r) => r.ref === `${edition}:${key}`) ?? null;
  const blank = (key) => ({ ref: `${edition}:${key}`, name: "", title: "", department: "", summary: "", persona: "", voice: "", skills: [], languages: [], autonomy: "", spendLimitQar: "", memory: "" });
  const update = (key, patch) => {
    const next = { ...(rowOf(key) ?? blank(key)), ...patch };
    const others = rows.filter((r) => r.ref !== next.ref);
    const empty = TEXT.every((f) => !next[f]) && !next.skills.length && !next.languages.length;
    set("profiles", empty ? others : [...others, next]);
  };
  const toggle = (a, list, value) => {
    const row = rowOf(a.key);
    const current = row?.[list]?.length ? row[list] : a.base[list];
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    update(a.key, { [list]: same(next, a.base[list]) ? [] : next });
  };
  const setPicture = async (key, url) => {
    setPicking(null);
    setPictureError(null);
    try {
      brandingStore.set(await api.setAgentPicture(key, url));
    } catch (e) {
      setPictureError(e.message);
    }
  };
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = view.agents.filter((a) => words.every((w) => [a.key, a.base.name, a.base.title, a.base.department, rowOf(a.key)?.name].filter(Boolean).join(" ").toLowerCase().includes(w)));
  const others = rows.filter((r) => !r.ref.startsWith(`${edition}:`)).length;

  return (
    <div className="agp">
      <div className="agp-bar">
        <span className="agp-search">
          <Search size={14} aria-hidden="true" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find an agent" aria-label="Find an agent" />
        </span>
        <small>
          {view.agents.length} agents in the {view.edition.name} edition · {rows.filter((r) => r.ref.startsWith(`${edition}:`)).length} with your profile
          {others ? ` · ${others} profiles kept for other editions` : ""}
        </small>
      </div>
      {pictureError && (
        <div className="banner-error" role="alert">
          {pictureError}
        </div>
      )}
      <div className="agp-grid">
        {shown.map((a) => {
          const row = rowOf(a.key);
          const value = (f) => row?.[f] ?? "";
          const name = value("name") || a.base.name;
          const skills = row?.skills?.length ? row.skills : a.base.skills;
          const languages = row?.languages?.length ? row.languages : a.base.languages;
          return (
            <section key={a.key} className={`agp-card${row ? " is-custom" : ""}`} aria-label={name}>
              <header>
                <button type="button" className={`agp-photo tone-${a.tone}`} disabled={disabled} onClick={() => setPicking(a.key)} title="Choose its picture">
                  <Avatar look={agentLook({ key: a.key, name, title: value("title") || a.base.title, department: value("department") || a.base.department, portrait: a.portrait })} />
                  <ImagePlus size={13} aria-hidden="true" />
                </button>
                <div>
                  <strong>{name}</strong>
                  <small>
                    {value("title") || a.base.title}
                    {(value("department") || a.base.department) && ` · ${value("department") || a.base.department}`}
                  </small>
                </div>
                <span className={`chip ${row ? "chip-info" : "chip-muted"}`}>{row ? "Your profile" : a.custom ? "Agent Studio" : "The edition's"}</span>
              </header>
              <div className="agp-fields">
                <label>
                  <span>Name</span>
                  <input value={value("name")} maxLength={40} placeholder={a.base.name} disabled={disabled} onChange={(e) => update(a.key, { name: e.target.value })} />
                </label>
                <label>
                  <span>Title</span>
                  <input value={value("title")} maxLength={80} placeholder={a.base.title} disabled={disabled} onChange={(e) => update(a.key, { title: e.target.value })} />
                </label>
                <label>
                  <span>Department</span>
                  <input value={value("department")} maxLength={80} placeholder={a.base.department} disabled={disabled} onChange={(e) => update(a.key, { department: e.target.value })} />
                </label>
                <label className="is-wide">
                  <span>What it does</span>
                  <textarea rows={2} value={value("summary")} maxLength={300} placeholder={a.base.summary} disabled={disabled} onChange={(e) => update(a.key, { summary: e.target.value })} />
                </label>
                <label className="is-wide">
                  <span>How it works: its expertise, manner and rules</span>
                  <textarea rows={4} value={value("persona")} maxLength={2000} placeholder={a.base.persona || "Its own instructions, added to every prompt, call and message it handles. E.g. You are the first line for enterprise clients: confirm the circuit ID first, never promise a restore time the NOC hasn't given, and hand anything about billing to Finance."} disabled={disabled} onChange={(e) => update(a.key, { persona: e.target.value })} />
                </label>
                <label className="is-wide">
                  <span>Voice on calls</span>
                  <select value={value("voice")} disabled={disabled} onChange={(e) => update(a.key, { voice: e.target.value })}>
                    <option value="">The edition's: {view.voices.find((v) => v.value === a.base.voice)?.label ?? (a.base.voice || "default")}</option>
                    {view.voices.map((v) => (
                      <option key={v.value} value={v.value}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Autonomy</span>
                  <select value={value("autonomy")} disabled={disabled} onChange={(e) => update(a.key, { autonomy: e.target.value })}>
                    <option value="">The edition's: {view.autonomyModes.find((m) => m.value === a.base.autonomy.mode)?.label ?? a.base.autonomy.mode}</option>
                    {view.autonomyModes.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Spend limit on its own (QAR)</span>
                  <input inputMode="numeric" value={value("spendLimitQar")} maxLength={7} placeholder={String(a.base.autonomy.spendLimitQar ?? 0)} disabled={disabled} onChange={(e) => update(a.key, { spendLimitQar: e.target.value.replace(/\D/g, "") })} />
                </label>
                <label>
                  <span>Memory</span>
                  <select value={value("memory")} disabled={disabled} onChange={(e) => update(a.key, { memory: e.target.value })}>
                    <option value="">The edition's: {a.base.memory ? "remembers" : "remembers nothing"}</option>
                    <option value="on">Remembers people and lessons</option>
                    <option value="off">Remembers nothing</option>
                  </select>
                </label>
                <fieldset className="is-wide" disabled={disabled}>
                  <legend>Skills</legend>
                  {view.skills.map((s) => (
                    <label key={s.value} className="agp-chip" title={s.detail}>
                      <input type="checkbox" checked={skills.includes(s.value)} onChange={() => toggle(a, "skills", s.value)} /> {s.label}
                    </label>
                  ))}
                </fieldset>
                <SkillTools skills={skills} toolsOf={toolsOf} />
                <fieldset className="is-wide" disabled={disabled}>
                  <legend>Languages</legend>
                  {view.languages.map((l) => (
                    <label key={l} className="agp-chip">
                      <input type="checkbox" checked={languages.includes(l)} onChange={() => toggle(a, "languages", l)} /> {l}
                    </label>
                  ))}
                </fieldset>
              </div>
              {row && !disabled && (
                <footer>
                  <button type="button" className="adm-link" onClick={() => set("profiles", rows.filter((r) => r.ref !== row.ref))}>
                    <RotateCcw size={12} aria-hidden="true" /> Back to the edition's own {a.base.name}
                  </button>
                </footer>
              )}
              {picking === a.key && <FaceGallery current="" onClose={() => setPicking(null)} onPick={(url) => setPicture(a.key, url)} />}
            </section>
          );
        })}
      </div>
    </div>
  );
}
