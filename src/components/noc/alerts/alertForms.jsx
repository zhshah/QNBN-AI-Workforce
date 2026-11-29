// Forms the Alert centre's queue and its drawer share: choose who takes an alert (on duty, AI agents, Microsoft Entra
// ID), resolve with a reason, suppress for planned works, and raise an alert by hand.
import { useEffect, useMemo, useState } from "react";
import { Bot, CircleX, Plus, Search, ShieldUser, UserRound, Users } from "lucide-react";
import { can, useAccess } from "../../access/accessStore.js";
import { alertsApi } from "./alertsApi.js";
import { agentName, AgentAvatar, Btn, Field, Modal, Note, PersonAvatar, RESOLUTIONS, SEVERITIES, SEVERITY, isGuid } from "./alertsKit.jsx";

const FALLBACK_AGENTS = [
  { key: "operations", name: "Yousef", role: "NOC Incident Agent" },
  { key: "aya", name: "Aya", role: "Network Twin & AIOps Agent" },
  { key: "hr", name: "Hana", role: "Workforce & On-call Agent" },
  { key: "it", name: "Sam", role: "Cyber & OSS Agent" },
];
const ROLE = { "duty-manager": "Duty manager", lead: "Shift lead", engineer: "NOC engineer" };
export const roleLabel = (role) => ROLE[role] ?? role ?? "";
/** A shift's people on call other than its duty manager (the API lists the duty manager first). */
export const onCallOf = (shift) => (shift?.onCall ?? []).filter((p) => p.role !== "duty-manager" && (!shift.dutyManager || (p.id ?? p.name) !== (shift.dutyManager.id ?? shift.dutyManager.name)));

/**
 * Who can take an alert, grouped: you, the crew on duty (on call first), the AI agents, the other crews.
 * `shifts` is GET /api/noc/shifts, `agents` GET /api/noc/escalation's agents.
 */
export function useCandidates(shifts, agents) {
  const { me } = useAccess();
  return useMemo(() => {
    const seen = new Set();
    const take = (p) => {
      const key = p.id ?? p.name;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    };
    const you = me?.identity?.id && me.identity.name ? [{ id: me.identity.id, name: me.identity.name, upn: me.identity.upn ?? null, sub: "You" }].filter(take) : [];
    const duty = shifts?.now;
    const onDuty = (duty?.members ?? [])
      .slice()
      .sort((a, b) => Number(Boolean(b.onCall)) - Number(Boolean(a.onCall)))
      .filter(take)
      .map((m) => ({ ...m, sub: [roleLabel(m.role), m.onCall ? "on call" : null].filter(Boolean).join(" · ") }));
    const others = (shifts?.crews ?? [])
      .filter((c) => c.id !== duty?.crew?.id)
      .flatMap((c) => c.members.map((m) => ({ ...m, sub: `${c.name} · ${roleLabel(m.role)}` })))
      .filter(take);
    const team = (agents?.length ? agents : FALLBACK_AGENTS).map((a) => ({ key: a.key, name: agentName(a.key) || a.name, role: a.role ?? FALLBACK_AGENTS.find((f) => f.key === a.key)?.role ?? "AI agent" }));
    return { you, onDuty, dutyLabel: duty?.crew ? `On duty now · ${duty.crew.name}` : "On duty now", others, agents: team };
  }, [me, shifts, agents]);
}

/** Choose a person or an AI agent. `onPick({ kind, id, name })`. */
export function AssignPicker({ candidates, onPick, busy = false, current = null }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState({ q: "", people: [], state: "idle" });
  const canSearch = can("humanloop.manage");
  const q = query.trim().toLowerCase();
  useEffect(() => {
    if (!canSearch || q.length < 2) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      setFound((f) => ({ ...f, state: "searching" }));
      alertsApi.findPeople(q).then(
        (r) => live && setFound({ q, people: (r.people ?? []).filter((p) => p.kind !== "contact"), state: "done" }),
        () => live && setFound({ q, people: [], state: "failed" }),
      );
    }, 280);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, canSearch]);
  const match = (text) => !q || String(text ?? "").toLowerCase().includes(q);
  const groups = [
    { key: "you", label: "You", icon: UserRound, items: candidates.you.filter((p) => match(p.name)).map((p) => ({ kind: "person", ...p })) },
    { key: "duty", label: candidates.dutyLabel, icon: Users, items: candidates.onDuty.filter((p) => match(`${p.name} ${p.sub}`)).map((p) => ({ kind: "person", ...p })) },
    { key: "agents", label: "AI agents", icon: Bot, items: candidates.agents.filter((a) => match(`${a.name} ${a.role}`)).map((a) => ({ kind: "agent", id: a.key, name: a.name, sub: a.role })) },
    { key: "others", label: "Other crews", icon: Users, items: candidates.others.filter((p) => match(`${p.name} ${p.sub}`)).map((p) => ({ kind: "person", ...p })) },
  ];
  const listed = new Set(groups.flatMap((g) => g.items.map((i) => i.id)));
  const entra = canSearch && q.length >= 2 && found.q === q ? found.people.map((p) => ({ kind: "person", id: String(p.ref ?? "").replace(/^user:/, ""), name: p.name, sub: [p.role, p.department].filter(Boolean).join(" · ") })).filter((p) => isGuid(p.id) && !listed.has(p.id)) : [];
  if (entra.length || (canSearch && q.length >= 2)) groups.push({ key: "entra", label: "Microsoft Entra ID", icon: ShieldUser, items: entra, state: found.q === q ? found.state : "searching" });
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <div className="nal-picker">
      <label className="nal-search is-block">
        <Search size={14} aria-hidden="true" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={canSearch ? "Search people and agents, or anyone in Microsoft Entra ID" : "Search the crews and the AI agents"} aria-label="Search people and agents" data-autofocus />
      </label>
      <div className="nal-picker-list" role="listbox" aria-label="People and AI agents">
        {groups.map((g) =>
          g.items.length || g.state ? (
            <div key={g.key} className="nal-picker-group" role="group" aria-label={g.label}>
              <span className="nal-picker-label">
                <g.icon size={12} aria-hidden="true" /> {g.label}
              </span>
              {g.items.map((p) => {
                const isCurrent = current && current.kind === p.kind && current.id === p.id;
                return (
                  <button key={`${p.kind}:${p.id}`} type="button" role="option" aria-selected={Boolean(isCurrent)} className={`nal-picker-item${isCurrent ? " is-current" : ""}`} disabled={busy} onClick={() => onPick({ kind: p.kind, id: p.id, name: p.name })}>
                    {p.kind === "agent" ? <AgentAvatar agent={p.id} size={28} /> : <PersonAvatar id={p.id} name={p.name} size={28} />}
                    <span className="nal-picker-text">
                      <strong>{p.name}</strong>
                      {p.sub && <small>{p.sub}</small>}
                    </span>
                    {isCurrent && <em>Assigned</em>}
                  </button>
                );
              })}
              {g.key === "entra" && !g.items.length && <p className="nal-picker-none">{g.state === "searching" ? "Searching Microsoft Entra ID…" : g.state === "failed" ? "Microsoft Entra ID could not be searched." : "Nobody else matches in Microsoft Entra ID."}</p>}
            </div>
          ) : null,
        )}
        {!total && !(canSearch && q.length >= 2) && <p className="nal-picker-none">{q ? "Nobody on the crews or among the agents matches." : "No one to choose yet."}</p>}
      </div>
      {!canSearch && <p className="nal-field-hint">Searching all of Microsoft Entra ID needs the Human in the loop permission; the crews and the AI agents are always here.</p>}
    </div>
  );
}

/** Resolve with a reason code and a note. */
export function ResolveForm({ onSubmit, busy = false, error = null, count = 1, onCancel = null }) {
  const [code, setCode] = useState("fixed");
  const [note, setNote] = useState("");
  const needsNote = code === "other" && !note.trim();
  return (
    <form
      className="nal-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!needsNote) onSubmit(code, note.trim());
      }}
    >
      <fieldset className="nal-reasons">
        <legend>Reason</legend>
        {RESOLUTIONS.map((r) => (
          <label key={r.code} className={`nal-reason${code === r.code ? " is-on" : ""}`}>
            <input type="radio" name="resolution" value={r.code} checked={code === r.code} onChange={() => setCode(r.code)} />
            <strong>{r.label}</strong>
            <small>{r.note}</small>
          </label>
        ))}
      </fieldset>
      <Field label={code === "other" ? "Note (required)" : "Note (optional)"}>
        <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was done, for the record and the handover" />
      </Field>
      {error && (
        <Note tone="bad" icon={CircleX}>
          {error}
        </Note>
      )}
      <div className="nal-form-actions">
        {onCancel && (
          <button type="button" className="nal-btn is-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        <Btn type="submit" tone="ok" busy={busy} disabled={needsNote} title={needsNote ? "Say why in the note" : undefined}>
          {count > 1 ? `Resolve ${count} alerts` : "Resolve"}
        </Btn>
      </div>
    </form>
  );
}

const SUPPRESS = [
  [30, "30 min"],
  [60, "1 h"],
  [120, "2 h"],
  [240, "4 h"],
  [480, "8 h"],
  [1440, "24 h"],
];

/** Suppress for planned works: repeats are counted, nobody is notified. */
export function SuppressForm({ onSubmit, busy = false, error = null, onCancel = null }) {
  const [minutes, setMinutes] = useState(120);
  const [reason, setReason] = useState("");
  return (
    <form
      className="nal-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim()) onSubmit(minutes, reason.trim());
      }}
    >
      <div className="nal-field">
        <span className="nal-field-label">For</span>
        <div className="nal-chips" role="radiogroup" aria-label="How long">
          {SUPPRESS.map(([m, label]) => (
            <button key={m} type="button" role="radio" aria-checked={minutes === m} className="nal-chip" onClick={() => setMinutes(m)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <Field label="Reason" hint="Repeats are still counted; nobody is notified until it ends.">
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Planned works CR-2611-044 on IX-QA-01" required />
      </Field>
      {error && (
        <Note tone="bad" icon={CircleX}>
          {error}
        </Note>
      )}
      <div className="nal-form-actions">
        {onCancel && (
          <button type="button" className="nal-btn is-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        <Btn type="submit" tone="primary" busy={busy} disabled={!reason.trim()} title={!reason.trim() ? "Give a reason" : undefined}>
          Suppress
        </Btn>
      </div>
    </form>
  );
}

const TYPES = [
  ["", "Not set"],
  ["olt", "OLT"],
  ["segment", "Fibre segment"],
  ["site", "Site"],
  ["service", "Service"],
  ["host", "Host"],
  ["app", "Application"],
];

/** Raise an alert by hand (source "Raised by hand"): it follows the escalation policies like any other. */
export function NewAlertDialog({ onClose, onCreated }) {
  const [form, setForm] = useState({ title: "", severity: "major", description: "", name: "", type: "", site: "", segment: "", service: "", tags: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const resource = form.name.trim() ? { name: form.name.trim(), type: form.type || null, site: form.site.trim() || null, segment: form.segment.trim() || null } : undefined;
      const tags = form.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const r = await alertsApi.create({ title: form.title.trim(), severity: form.severity, ...(form.description.trim() ? { description: form.description.trim() } : {}), ...(resource ? { resource } : {}), ...(form.service.trim() ? { service: form.service.trim() } : {}), ...(tags.length ? { tags } : {}) });
      onCreated?.(r.alert);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="New alert"
      sub="Raised by hand, it follows the escalation policies like any other alert."
      icon={Plus}
      onClose={onClose}
      width={600}
      footer={
        <>
          <button type="button" className="nal-btn is-ghost" onClick={onClose}>
            Cancel
          </button>
          <Btn tone="primary" busy={busy} disabled={!form.title.trim()} onClick={submit} title={!form.title.trim() ? "Give the alert a title" : undefined}>
            Raise the alert
          </Btn>
        </>
      }
    >
      <form className="nal-form" onSubmit={submit}>
        <Field label="Title" wide>
          <input value={form.title} onChange={set("title")} maxLength={200} placeholder="e.g. Customer reports no light at Lusail Marina tower 7" required data-autofocus />
        </Field>
        <div className="nal-field is-wide">
          <span className="nal-field-label">Severity</span>
          <div className="nal-chips" role="radiogroup" aria-label="Severity">
            {SEVERITIES.map((s) => {
              const Icon = SEVERITY[s].icon;
              return (
                <button key={s} type="button" role="radio" aria-checked={form.severity === s} className={`nal-chip is-sev is-${s}`} onClick={() => setForm((f) => ({ ...f, severity: s }))}>
                  <Icon size={13} aria-hidden="true" /> {SEVERITY[s].label}
                </button>
              );
            })}
          </div>
        </div>
        <Field label="Description (optional)" wide>
          <textarea rows={3} maxLength={2000} value={form.description} onChange={set("description")} placeholder="What you see, since when, and who reported it" />
        </Field>
        <div className="nal-form-grid">
          <Field label="Resource">
            <input value={form.name} onChange={set("name")} maxLength={120} placeholder="e.g. OLT-LUS-03" />
          </Field>
          <Field label="Type">
            <select value={form.type} onChange={set("type")}>
              {TYPES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Site">
            <input value={form.site} onChange={set("site")} maxLength={120} placeholder="e.g. Lusail CO" />
          </Field>
          <Field label="Segment">
            <input value={form.segment} onChange={set("segment")} maxLength={60} placeholder="e.g. LUS-WB-02" />
          </Field>
          <Field label="Service">
            <input value={form.service} onChange={set("service")} maxLength={120} placeholder="e.g. FTTH Lusail" />
          </Field>
          <Field label="Tags" hint="Separated by commas">
            <input value={form.tags} onChange={set("tags")} maxLength={200} placeholder="fibre, lusail" />
          </Field>
        </div>
        {error && (
          <Note tone="bad" icon={CircleX}>
            {error}
          </Note>
        )}
      </form>
    </Modal>
  );
}
