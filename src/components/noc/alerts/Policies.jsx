import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CircleCheck, CircleX, FlaskConical, ListTree, Lock, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useLive } from "../../../api.js";
import { can } from "../../access/accessStore.js";
import { alertsApi } from "./alertsApi.js";
import { AgentAvatar, agentName, Btn, Card, CHANNEL, Confirm, Empty, ErrorNote, Field, isGuid, mins, Modal, Note, num, PersonAvatar, SEVERITIES, SEVERITY, Skeleton, Toggle, useCoalesced, useGate, useRead } from "./alertsKit.jsx";

const BUILT_IN_SOURCES = [
  { id: "network-twin", name: "Network twin" },
  { id: "network-alarms", name: "Runbook alarms" },
  { id: "tmf642", name: "TMF642 alarms" },
  { id: "manual", name: "Raised by hand" },
  { id: "platform", name: "Platform health" },
];
const KIND_FALLBACK = [
  { kind: "oncall", label: "On-call engineer" },
  { kind: "duty-manager", label: "Duty manager" },
  { kind: "role", label: "Role" },
  { kind: "person", label: "Person" },
  { kind: "group", label: "Group" },
  { kind: "email", label: "Email address" },
  { kind: "phone", label: "Phone number" },
  { kind: "agent", label: "AI agent" },
];
const REF_HINT = { role: "e.g. noc-manager", group: "Group object ID", email: "name@althuraya.example", phone: "+974 …" };
const NEEDS_REF = new Set(["role", "person", "group", "email", "phone", "agent"]);
const blankLevel = (n) => ({ name: n === 1 ? "On-call NOC engineer" : n === 2 ? "Duty manager" : `Level ${n}`, afterMinutes: n === 1 ? 0 : (n - 1) * 15, notify: [n === 2 ? { kind: "duty-manager", ref: null, label: "Duty manager" } : { kind: "oncall", ref: "engineer", label: "On-call engineer" }], channels: ["teams", "email"], repeatMinutes: 0 });
const blankPolicy = (order) => ({ name: "", enabled: true, order, match: { severities: [], sources: [], tags: [], services: [] }, autoTriage: true, assignOnCall: true, agentAck: false, quietHours: null, ackMinutes: 15, resolveMinutes: 240, levels: [blankLevel(1), blankLevel(2)] });
const words = (list) => (list ?? []).filter(Boolean).join(", ");
const slaText = (p) => (p.ackMinutes || p.resolveMinutes ? `Ack ${p.ackMinutes ? mins(p.ackMinutes) : "by severity"} · resolve ${p.resolveMinutes ? mins(p.resolveMinutes) : "by severity"}` : "SLA by severity");
/** Empty means the NOC alert settings' time for each severity: say what those are. */
const sevHint = (severities, key) => (severities?.length ? `Empty: by severity, as the NOC alert settings say (${severities.filter((s) => s[key]).map((s) => `${s.label} ${mins(s[key])}`).join(", ")})` : "Empty: by severity, as the NOC alert settings say");

/** What a policy matches, in a line: "Critical and major · any source · tags power, cooling". */
function matchText(m, sourceName) {
  const parts = [];
  parts.push(m?.severities?.length ? m.severities.map((s) => SEVERITY[s]?.label ?? s).join(", ") : "Any severity");
  parts.push(m?.sources?.length ? m.sources.map(sourceName).join(", ") : "any source");
  if (m?.tags?.length) parts.push(`tags ${words(m.tags)}`);
  if (m?.services?.length) parts.push(`services ${words(m.services)}`);
  return parts.join(" · ");
}

/** The escalation policies: who is called for which alerts, how fast, on which channels (Global Administrator changes). */
export default function Policies({ crews = [] }) {
  const gate = useGate();
  const admin = gate("*");
  const esc = useRead(() => alertsApi.escalation(), []);
  const srcs = useRead(() => alertsApi.sources(), []);
  const reload = useCoalesced(esc.reload, 400);
  const reloadSlow = useCoalesced(esc.reload, 5000);
  useLive("noc.escalation.updated", reload);
  useLive("noc.alerts.updated", reloadSlow);
  const [editing, setEditing] = useState(null);
  const [testing, setTesting] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const policies = useMemo(() => [...(esc.data?.policies ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), [esc.data]);
  const sourceList = useMemo(() => [...(srcs.data?.sources ?? []).map((s) => ({ id: s.id, name: s.name })), ...BUILT_IN_SOURCES], [srcs.data]);
  const sourceName = (id) => sourceList.find((s) => s.id === id)?.name ?? id;
  const channels = esc.data?.channels ?? [];
  const off = channels.filter((c) => !c.available);
  const toggle = async (p) => {
    setBusy(p.id);
    setError(null);
    try {
      await alertsApi.updatePolicy(p.id, { ...p, enabled: !p.enabled });
      esc.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const test = async (p) => {
    setTesting({ policy: p, busy: true });
    try {
      const r = await alertsApi.testPolicy(p.id);
      setTesting({ policy: p, result: r.deliveries ?? [] });
    } catch (e) {
      setTesting({ policy: p, error: e.message });
    }
  };
  return (
    <Card
      icon={ListTree}
      title="Escalation policies"
      sub="The first enabled policy that matches an alert, in this order, sets its SLA and who is called"
      className="nal-policies-card"
      actions={
        <Btn tone="primary" icon={Plus} gate={admin} onClick={() => setEditing({ policy: blankPolicy(Math.max(1, (policies[0]?.order ?? 20) - 10)), isNew: true })}>
          New policy
        </Btn>
      }
    >
      {!admin.ok && (
        <p className="nal-readonly">
          <Lock size={13} aria-hidden="true" /> Only a Global Administrator can change the escalation policies; everyone on the NOC can read them.
        </p>
      )}
      {error && (
        <Note tone="bad" icon={CircleX}>
          {error}
        </Note>
      )}
      {esc.error && !esc.data ? (
        <ErrorNote error={esc.error} onRetry={esc.reload} compact title="The escalation policies could not be read" />
      ) : !esc.data ? (
        <Skeleton rows={4} />
      ) : policies.length ? (
        <ol className="nal-policies">
          {policies.map((p, i) => (
            <li key={p.id} className={`nal-policy${p.enabled ? "" : " is-disabled"}`}>
              <span className="nal-policy-order" aria-label={`Order ${i + 1}`}>
                {i + 1}
              </span>
              <div className="nal-policy-main">
                <div className="nal-policy-title">
                  <strong>{p.name}</strong>
                  {!p.enabled && <span className="nal-pill is-muted">Off</span>}
                  {p.builtIn && <span className="nal-pill is-muted">Built in</span>}
                  {p.autoTriage !== false && (
                    <span className="nal-pill is-ai" title={`${agentName("operations")} triages each new alert this policy matches${p.autoTriage == null ? " (as the NOC alert settings say)" : ""}`}>
                      <Sparkles size={11} aria-hidden="true" /> AI triage
                    </span>
                  )}
                  <span className="nal-policy-sla">{slaText(p)}</span>
                  {p.quietHours?.from && (
                    <span className="nal-pill is-info" title="SMS, WhatsApp and calls wait for the morning, except for critical alerts">
                      Quiet {p.quietHours.from}–{p.quietHours.to}
                    </span>
                  )}
                </div>
                <small className="nal-policy-match">{matchText(p.match, sourceName)}</small>
                <ol className="nal-policy-levels" aria-label="Levels">
                  {(p.levels ?? []).map((l, k) => (
                    <li key={k}>
                      {k > 0 && <ArrowRight size={12} aria-hidden="true" className="nal-policy-arrow" />}
                      <span className="nal-policy-level">
                        <b>L{k + 1}</b>
                        <span>{l.name}</span>
                        <small>{l.afterMinutes ? `+${mins(l.afterMinutes)}` : "at once"}</small>
                        <span className="nal-channels">
                          {(l.channels ?? []).map((c) => {
                            const C = CHANNEL[c]?.icon;
                            const why = channels.find((x) => x.id === c && !x.available)?.why;
                            return C ? (
                              <span key={c} className={`nal-channel${why ? " is-off" : ""}`} title={why ? `${CHANNEL[c].label}: ${why}` : CHANNEL[c].label}>
                                <C size={11} aria-hidden="true" />
                              </span>
                            ) : null;
                          })}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="nal-policy-actions">
                <Toggle label={p.enabled ? "On" : "Off"} checked={p.enabled} disabled={!admin.ok || busy === p.id} title={admin.ok ? (p.enabled ? "Turn the policy off" : "Turn the policy on") : admin.why} onChange={() => toggle(p)} />
                <Btn size="sm" icon={FlaskConical} gate={admin} busy={testing?.policy?.id === p.id && testing.busy} onClick={() => test(p)} title="Send a test notification to everyone on the ladder: nothing escalates">
                  Test
                </Btn>
                <Btn size="sm" icon={Pencil} onClick={() => setEditing({ policy: p })}>
                  {admin.ok ? "Edit" : "View"}
                </Btn>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <Empty compact title="No escalation policy" icon={ListTree}>
          The built-in default applies: critical and major alerts go to the on-call engineer, then the duty manager after 15 minutes and the NOC manager after 30.
        </Empty>
      )}
      {off.length > 0 && (
        <ul className="nal-channel-notes" aria-label="Channels not available">
          {off.map((c) => {
            const C = CHANNEL[c.id]?.icon ?? X;
            return (
              <li key={c.id}>
                <C size={12} aria-hidden="true" /> <strong>{c.label}</strong> is not available: {c.why ?? "not set up"}
              </li>
            );
          })}
        </ul>
      )}

      {editing && (
        <PolicyEditor
          initial={editing.policy}
          isNew={editing.isNew}
          readOnly={!admin.ok}
          data={esc.data}
          sources={sourceList}
          crews={crews}
          onClose={() => setEditing(null)}
          onSaved={() => (setEditing(null), esc.reload())}
          onTest={(p) => test(p)}
        />
      )}
      {testing && !testing.busy && <TestResult testing={testing} onClose={() => setTesting(null)} />}
    </Card>
  );
}

function TestResult({ testing, onClose }) {
  const list = testing.result ?? [];
  const ok = list.filter((d) => d.ok).length;
  return (
    <Modal title={`Test: ${testing.policy.name}`} sub="A test notification to everyone on the ladder. Nothing escalated." icon={FlaskConical} onClose={onClose} width={620} footer={<button type="button" className="nal-btn is-primary" onClick={onClose}>Done</button>}>
      {testing.error ? (
        <Note tone="bad" icon={CircleX}>
          {testing.error}
        </Note>
      ) : list.length ? (
        <>
          <p className="nal-panel-lead">
            <strong>
              {num(ok)} of {num(list.length)}
            </strong>{" "}
            delivered.
          </p>
          <ul className="nal-deliveries is-test">
            {list.map((d, i) => {
              const C = CHANNEL[d.channel]?.icon ?? ArrowRight;
              return (
                <li key={i} className={d.ok ? "is-ok" : "is-bad"}>
                  {d.ok ? <CircleCheck size={14} aria-hidden="true" /> : <CircleX size={14} aria-hidden="true" />}
                  <span>
                    <strong>{d.to}</strong>
                    <small>{d.detail}</small>
                  </span>
                  <span className="nal-channel-label">
                    <C size={12} aria-hidden="true" /> {CHANNEL[d.channel]?.label ?? d.channel}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <Note>Nobody to notify: add people to the levels first.</Note>
      )}
    </Modal>
  );
}

/** Add or change a policy; read-only for everyone but a Global Administrator. */
function PolicyEditor({ initial, isNew = false, readOnly, data, sources, crews, onClose, onSaved, onTest }) {
  const [p, setP] = useState(() => JSON.parse(JSON.stringify({ ...initial, match: { severities: [], sources: [], tags: [], services: [], ...(initial.match ?? {}) } })));
  const [tags, setTags] = useState(() => words(initial.match?.tags));
  const [services, setServices] = useState(() => words(initial.match?.services));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const channels = data?.channels ?? Object.keys(CHANNEL).map((id) => ({ id, label: CHANNEL[id].label, available: true }));
  const kinds = data?.notifyKinds?.length ? data.notifyKinds : KIND_FALLBACK;
  const agents = data?.agents ?? [];
  const set = (patch) => setP((x) => ({ ...x, ...patch }));
  const setMatch = (patch) => setP((x) => ({ ...x, match: { ...x.match, ...patch } }));
  const setLevel = (i, patch) => setP((x) => ({ ...x, levels: x.levels.map((l, k) => (k === i ? { ...l, ...patch } : l)) }));
  const split = (text) =>
    text
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  const problems = useMemo(() => {
    const out = [];
    const whole = (v, min, max) => v === "" || v == null || (Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max);
    if (String(p.name ?? "").trim().length < 2) out.push("Give the policy a name.");
    if (!whole(p.ackMinutes, 1, 10080) || !whole(p.resolveMinutes, 1, 43200)) out.push("The SLA times are whole minutes above zero (or empty: by severity).");
    else if (p.ackMinutes && p.resolveMinutes && Number(p.resolveMinutes) < Number(p.ackMinutes)) out.push("Resolve within at least the time to acknowledge.");
    if (p.quietHours && (!p.quietHours.from || !p.quietHours.to || p.quietHours.from === p.quietHours.to)) out.push("Quiet hours need a start and an end.");
    if (!p.levels?.length) out.push("Add at least one level.");
    p.levels?.forEach((l, i) => {
      if (!String(l.name ?? "").trim()) out.push(`Level ${i + 1} needs a name.`);
      if (!l.notify?.length) out.push(`Level ${i + 1} notifies nobody.`);
      if (l.notify?.some((t) => NEEDS_REF.has(t.kind) && !String(t.ref ?? "").trim())) out.push(`Level ${i + 1}: say who for each target.`);
      if (!l.channels?.length && !l.notify?.every((t) => t.kind === "agent")) out.push(`Level ${i + 1} has no channel.`);
      if (!whole(l.afterMinutes, 0, 1440)) out.push(`Level ${i + 1}: after 0 to 1,440 minutes.`);
      if (!whole(l.repeatMinutes, 0, 1440) || (Number(l.repeatMinutes) > 0 && Number(l.repeatMinutes) < 5)) out.push(`Level ${i + 1}: repeat every 5 minutes at least, or 0 for never.`);
      if (i > 0 && Number(l.afterMinutes) < Number(p.levels[i - 1].afterMinutes)) out.push(`Level ${i + 1} starts before level ${i}.`);
    });
    return out;
  }, [p]);
  const save = async () => {
    setBusy(true);
    setError(null);
    const minutes = (v) => (v === "" || v == null ? null : Number(v));
    const body = { ...p, name: p.name.trim(), order: Number(p.order) || 1, ackMinutes: minutes(p.ackMinutes), resolveMinutes: minutes(p.resolveMinutes), match: { ...p.match, tags: split(tags), services: split(services) }, levels: p.levels.map((l) => ({ ...l, name: l.name.trim(), afterMinutes: Number(l.afterMinutes) || 0, repeatMinutes: Number(l.repeatMinutes) || 0 })) };
    delete body.updatedAt;
    delete body.updatedBy;
    delete body.builtIn;
    try {
      if (isNew) await alertsApi.createPolicy(body);
      else await alertsApi.updatePolicy(p.id, body);
      onSaved();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await alertsApi.deletePolicy(p.id);
      onSaved();
    } catch (e) {
      setError(e.message);
      setConfirm(false);
      setBusy(false);
    }
  };
  const pickList = (list, value) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  return (
    <Modal
      title={isNew ? "New escalation policy" : readOnly ? p.name : `Edit ${p.name}`}
      sub={readOnly ? "Only a Global Administrator can change escalation policies." : "Levels escalate in order while nobody acknowledges the alert."}
      icon={ListTree}
      onClose={onClose}
      width={900}
      className="nal-policy-editor"
      footer={
        readOnly ? (
          <button type="button" className="nal-btn is-primary" onClick={onClose}>
            Close
          </button>
        ) : (
          <>
            {!isNew && !p.builtIn && (
              <button type="button" className="nal-btn is-quiet is-danger-text" onClick={() => setConfirm(true)}>
                <Trash2 size={14} aria-hidden="true" /> Delete
              </button>
            )}
            {!isNew && (
              <button type="button" className="nal-btn is-ghost" onClick={() => onTest(p)}>
                <FlaskConical size={14} aria-hidden="true" /> Test
              </button>
            )}
            <span className="nal-foot-hint">{problems[0] ?? (p.builtIn ? "A built-in policy can be changed or switched off, not deleted." : "")}</span>
            <button type="button" className="nal-btn is-ghost" onClick={onClose}>
              Cancel
            </button>
            <Btn tone="primary" busy={busy} disabled={problems.length > 0} onClick={save}>
              {isNew ? "Add the policy" : "Save"}
            </Btn>
          </>
        )
      }
    >
      <fieldset className="nal-form nal-plain" disabled={readOnly}>
        <div className="nal-form-grid is-4">
          <Field label="Name" className="is-span2">
            <input value={p.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} placeholder="e.g. Critical network alerts" data-autofocus />
          </Field>
          <Field label="Order" hint="Lower is checked first">
            <input type="number" min={0} max={9999} value={p.order} onChange={(e) => set({ order: e.target.value })} />
          </Field>
          <div className="nal-field">
            <span className="nal-field-label">State</span>
            <Toggle label={p.enabled ? "On" : "Off"} checked={p.enabled} disabled={readOnly} onChange={(on) => set({ enabled: on })} />
          </div>
          <Field label="Acknowledge within (min)" hint="Empty: by severity">
            <input type="number" min={1} max={10080} value={p.ackMinutes ?? ""} placeholder="By severity" title={sevHint(data?.severities, "ackMinutes")} onChange={(e) => set({ ackMinutes: e.target.value })} />
          </Field>
          <Field label="Resolve within (min)" hint="Empty: by severity">
            <input type="number" min={1} max={43200} value={p.resolveMinutes ?? ""} placeholder="By severity" title={sevHint(data?.severities, "resolveMinutes")} onChange={(e) => set({ resolveMinutes: e.target.value })} />
          </Field>
          <div className="nal-field is-span2">
            <span className="nal-field-label">Quiet hours</span>
            <div className="nal-quiet">
              <Toggle label={p.quietHours ? "SMS, WhatsApp and calls wait (critical alerts never do)" : "Off"} checked={Boolean(p.quietHours)} disabled={readOnly} onChange={(on) => set({ quietHours: on ? { from: "22:00", to: "06:00" } : null })} />
              {p.quietHours && (
                <span className="nal-inline">
                  from
                  <input type="time" aria-label="Quiet from" value={p.quietHours.from ?? ""} onChange={(e) => set({ quietHours: { ...p.quietHours, from: e.target.value } })} />
                  to
                  <input type="time" aria-label="Quiet to" value={p.quietHours.to ?? ""} onChange={(e) => set({ quietHours: { ...p.quietHours, to: e.target.value } })} />
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="nal-editor-ai">
          <Toggle label={`${agentName("operations")} triages each new alert this policy matches${p.autoTriage == null ? " (now as the NOC alert settings say)" : ""}`} checked={p.autoTriage !== false} disabled={readOnly} onChange={(on) => set({ autoTriage: on })} />
          <Toggle label="After the triage, assign the alert to the on-call engineer when nobody has it" checked={Boolean(p.assignOnCall)} disabled={readOnly || p.autoTriage === false} onChange={(on) => set({ assignOnCall: on })} />
          <Toggle label={`After the triage, ${agentName("operations")} acknowledges the alert (its escalation stops)`} checked={Boolean(p.agentAck)} disabled={readOnly || p.autoTriage === false} onChange={(on) => set({ agentAck: on })} />
        </div>

        <section className="nal-editor-section">
          <h3>Matches</h3>
          <p className="nal-field-hint">Leave a list empty to match any.</p>
          <div className="nal-field">
            <span className="nal-field-label">Severities</span>
            <div className="nal-chips">
              {SEVERITIES.map((s) => {
                const Icon = SEVERITY[s].icon;
                return (
                  <button key={s} type="button" className={`nal-chip is-sev is-${s}`} aria-pressed={p.match.severities.includes(s)} onClick={() => setMatch({ severities: pickList(p.match.severities, s) })}>
                    <Icon size={13} aria-hidden="true" /> {SEVERITY[s].label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="nal-field">
            <span className="nal-field-label">Sources</span>
            <div className="nal-chips">
              {sources.map((s) => (
                <button key={s.id} type="button" className="nal-chip" aria-pressed={p.match.sources.includes(s.id)} onClick={() => setMatch({ sources: pickList(p.match.sources, s.id) })}>
                  {s.name}
                </button>
              ))}
            </div>
          </div>
          <div className="nal-form-grid">
            <Field label="Tags" hint="Separated by commas">
              <input value={tags} onChange={(e) => setTags(e.target.value)} maxLength={300} placeholder="power, cooling" />
            </Field>
            <Field label="Services" hint="Separated by commas">
              <input value={services} onChange={(e) => setServices(e.target.value)} maxLength={300} placeholder="FTTH Lusail, IP core" />
            </Field>
          </div>
        </section>

        <section className="nal-editor-section">
          <h3>Levels</h3>
          <ol className="nal-level-editor">
            {p.levels.map((l, i) => (
              <li key={i}>
                <header>
                  <span className="nal-ladder-mark is-current" aria-hidden="true">
                    {i + 1}
                  </span>
                  <input aria-label={`Level ${i + 1} name`} value={l.name} maxLength={60} onChange={(e) => setLevel(i, { name: e.target.value })} />
                  <label className="nal-inline">
                    after
                    <input type="number" min={0} max={10080} value={l.afterMinutes} onChange={(e) => setLevel(i, { afterMinutes: e.target.value })} aria-label={`Level ${i + 1}: minutes after the alert is raised`} />
                    min
                  </label>
                  <label className="nal-inline">
                    repeat every
                    <input type="number" min={0} max={1440} value={l.repeatMinutes} onChange={(e) => setLevel(i, { repeatMinutes: e.target.value })} aria-label={`Level ${i + 1}: repeat every so many minutes (0 = never)`} />
                    min
                  </label>
                  {!readOnly && (
                    <button type="button" className="nal-icon-btn" aria-label={`Remove level ${i + 1}`} disabled={p.levels.length < 2} onClick={() => set({ levels: p.levels.filter((_, k) => k !== i) })}>
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  )}
                </header>
                <div className="nal-targets">
                  {l.notify.map((t, k) => (
                    <Target key={k} t={t} kinds={kinds} agents={agents} roles={data?.roles ?? []} crews={crews} readOnly={readOnly} onChange={(patch) => setLevel(i, { notify: l.notify.map((x, n) => (n === k ? { ...x, ...patch } : x)) })} onRemove={() => setLevel(i, { notify: l.notify.filter((_, n) => n !== k) })} />
                  ))}
                  {!readOnly && (
                    <button type="button" className="nal-link" onClick={() => setLevel(i, { notify: [...l.notify, { kind: "oncall", ref: "engineer", label: "On-call engineer" }] })}>
                      <Plus size={13} aria-hidden="true" /> Notify someone else
                    </button>
                  )}
                </div>
                <div className="nal-channel-pick" role="group" aria-label={`Level ${i + 1} channels`}>
                  {channels.map((c) => {
                    const C = CHANNEL[c.id]?.icon ?? ArrowRight;
                    const on = l.channels.includes(c.id);
                    return (
                      <button key={c.id} type="button" className={`nal-chip${c.available ? "" : " is-unavailable"}`} aria-pressed={on} disabled={readOnly || (!c.available && !on)} title={c.available ? (c.detail ? `${c.label}: ${c.detail}` : c.label) : `${c.label}: ${c.why ?? "not available"}`} onClick={() => setLevel(i, { channels: pickList(l.channels, c.id) })}>
                        <C size={13} aria-hidden="true" /> {c.label}
                        {!c.available && <small>not set up</small>}
                      </button>
                    );
                  })}
                </div>
              </li>
            ))}
          </ol>
          {!readOnly && (
            <button type="button" className="nal-btn is-ghost is-sm nal-add" onClick={() => set({ levels: [...p.levels, blankLevel(p.levels.length + 1)] })}>
              <Plus size={13} aria-hidden="true" /> Add a level
            </button>
          )}
        </section>
        {error && (
          <Note tone="bad" icon={CircleX}>
            {error}
          </Note>
        )}
      </fieldset>
      {confirm && (
        <Confirm title={`Delete ${p.name}?`} confirm="Delete the policy" busy={busy} onConfirm={remove} onClose={() => setConfirm(false)} icon={Trash2}>
          Alerts it matched follow the next matching policy, or the built-in default. Open alerts keep the level they reached.
        </Confirm>
      )}
    </Modal>
  );
}

/** One target on a level: what kind, who, and how it is shown. */
function Target({ t, kinds, agents, roles = [], crews, readOnly, onChange, onRemove }) {
  const setKind = (kind) => {
    const label = kinds.find((k) => k.kind === kind)?.label ?? kind;
    if (kind === "oncall") onChange({ kind, ref: "engineer", label: "On-call engineer" });
    else if (kind === "duty-manager") onChange({ kind, ref: null, label: "Duty manager" });
    else if (kind === "agent") onChange({ kind, ref: agents[0]?.key ?? "operations", label: agents[0]?.name ?? agentName("operations") });
    else if (kind === "role" && roles.length) onChange({ kind, ref: roles[0].id, label: roles[0].label });
    else onChange({ kind, ref: "", label: kind === "role" ? "" : label });
  };
  return (
    <div className="nal-target-row">
      <select aria-label="Who" value={t.kind} onChange={(e) => setKind(e.target.value)}>
        {kinds.map((k) => (
          <option key={k.kind} value={k.kind}>
            {k.label}
          </option>
        ))}
      </select>
      {t.kind === "oncall" ? (
        <select aria-label="Which on-call role" value={t.ref} onChange={(e) => onChange({ ref: e.target.value, label: e.target.value === "lead" ? "On-call shift lead" : "On-call engineer" })}>
          <option value="engineer">The on-call engineer</option>
          <option value="lead">The on-call shift lead</option>
        </select>
      ) : t.kind === "duty-manager" ? (
        <span className="nal-target-fixed">The crew's duty manager on shift</span>
      ) : t.kind === "agent" ? (
        <span className="nal-target-agent">
          <AgentAvatar agent={t.ref} size={22} />
          <select aria-label="AI agent" value={t.ref} onChange={(e) => onChange({ ref: e.target.value, label: agentName(e.target.value) })}>
            {(agents.length ? agents : [{ key: "operations", name: agentName("operations") }]).map((a) => (
              <option key={a.key} value={a.key}>
                {agentName(a.key) || a.name}
              </option>
            ))}
          </select>
        </span>
      ) : t.kind === "person" ? (
        <PersonRef t={t} crews={crews} readOnly={readOnly} onChange={onChange} />
      ) : t.kind === "role" && roles.length ? (
        <select aria-label="Role" value={t.ref ?? ""} onChange={(e) => onChange({ ref: e.target.value, label: roles.find((r) => r.id === e.target.value)?.label ?? e.target.value })}>
          {!roles.some((r) => r.id === t.ref) && <option value={t.ref ?? ""}>{t.label || t.ref || "Choose a role"}</option>}
          {roles.map((r) => (
            <option key={`${r.kind}-${r.id}`} value={r.id}>
              {r.label}
              {r.kind === "rota" ? " (on the shift)" : r.kind === "access" ? " (Access management)" : ""}
            </option>
          ))}
        </select>
      ) : (
        <>
          <input aria-label={t.kind === "email" ? "Email address" : t.kind === "phone" ? "Phone number" : t.kind === "group" ? "Group object ID" : "Role"} value={t.ref} maxLength={120} placeholder={REF_HINT[t.kind] ?? ""} type={t.kind === "email" ? "email" : t.kind === "phone" ? "tel" : "text"} onChange={(e) => onChange({ ref: e.target.value })} />
          <input aria-label="Shown as" value={t.label ?? ""} maxLength={60} placeholder="Shown as, e.g. NOC leads" onChange={(e) => onChange({ label: e.target.value })} />
        </>
      )}
      {!readOnly && (
        <button type="button" className="nal-icon-btn" aria-label="Remove" onClick={onRemove}>
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** A person from the crews or Microsoft Entra ID (their object ID is kept). */
function PersonRef({ t, crews, readOnly, onChange }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState([]);
  const canSearch = can("humanloop.manage");
  const local = crews.flatMap((c) => c.members).filter((m) => isGuid(m.id));
  useEffect(() => {
    const text = q.trim();
    if (!canSearch || text.length < 2) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      alertsApi.findPeople(text).then(
        (r) => live && setFound((r.people ?? []).filter((p) => String(p.ref ?? "").startsWith("user:")).map((p) => ({ id: p.ref.slice(5), name: p.name, sub: p.role }))),
        () => live && setFound([]),
      );
    }, 280);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, canSearch]);
  const text = q.trim().toLowerCase();
  const options = text ? [...local.filter((m) => m.name.toLowerCase().includes(text)).map((m) => ({ id: m.id, name: m.name, sub: "Crew" })), ...found.filter((f) => !local.some((m) => m.id === f.id))].slice(0, 8) : [];
  if (t.ref && !q)
    return (
      <span className="nal-target-person">
        <PersonAvatar id={t.ref} name={t.label} size={22} />
        <strong>{t.label || t.ref}</strong>
        {!readOnly && (
          <button type="button" className="nal-link" onClick={() => onChange({ ref: "", label: "" })}>
            Change
          </button>
        )}
      </span>
    );
  return (
    <span className="nal-person-ref">
      <input aria-label="Find a person" value={q} onChange={(e) => setQ(e.target.value)} placeholder={canSearch ? "Search the crews or Microsoft Entra ID" : "Search the crews"} />
      {options.length > 0 && (
        <span className="nal-person-options" role="listbox">
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="option"
              aria-selected="false"
              onClick={() => {
                onChange({ ref: o.id, label: o.name });
                setQ("");
              }}
            >
              <PersonAvatar id={o.id} name={o.name} size={20} /> {o.name} <small>{o.sub}</small>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
