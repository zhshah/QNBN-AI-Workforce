import { Fragment, useEffect, useId, useRef, useState } from "react";
import { CircleAlert, CircleCheck, CircleX, LoaderCircle, Plus, Search, Send, Trash2, X } from "lucide-react";
import { monitoringApi, remember, useRecipients } from "../../monitoring/monitoringApi.js";
import "../areas/monitoring-alerts.css";

const ADMINS = { ref: "admins", kind: "admins", name: "Global Administrators", detail: "Whoever Access management names at the time of the alert" };
// Which of a recipient's channels each alert channel needs.
const REACH = { email: "email", teams: "teams", sms: "phone", whatsapp: "phone" };
const CHANNEL_WORD = { email: "email", teams: "Microsoft Teams", sms: "SMS", whatsapp: "WhatsApp" };
const CHANNEL_LABEL = { email: "Email", teams: "Teams", sms: "SMS", whatsapp: "WhatsApp" };
const reachText = (r) => (r && "email" in r ? [r.email && "email", r.teams && "Teams", r.phone && "texts"].filter(Boolean).join(", ") || (r.missing ? "" : "no channel") : "");
const defaults = (field) => Object.fromEntries(field.fields.map((f) => [f.key, structuredClone(f.default)]));

/** What stops a rule from reaching anyone (the server refuses to save these). */
function problems(r) {
  if (!r.enabled) return [];
  const out = [];
  if (!r.services.length) out.push("Choose the services it watches");
  if (!r.recipients.length) out.push("Choose who is alerted");
  if (!r.channels.length) out.push("Choose at least one channel");
  if (Boolean(r.quietFrom) !== Boolean(r.quietTo)) out.push("Quiet hours need a start and an end");
  else if (r.quietFrom && r.quietFrom === r.quietTo) out.push("Quiet hours start and end at the same time");
  return out;
}

/** What would stop an alert on a channel: the channel not ready, or nobody here it can reach. */
function gaps(rule, lookup, channels) {
  const out = [];
  const known = rule.recipients.map(lookup);
  for (const c of rule.channels) {
    const ch = channels?.find((x) => x.key === c);
    if (ch && !ch.ready) out.push(`${ch.label}: ${ch.detail}`);
    else if (known.length && known.every(Boolean) && !known.some((p) => p[REACH[c]])) out.push(`Nobody here can be reached by ${CHANNEL_WORD[c]}`);
  }
  for (const p of known) if (p?.missing) out.push(`${p.detail || p.ref}: no longer in the directory`);
  return out;
}

/** Which services a rule is about: every one, whole groups, or single services. */
function ServicesPicker({ options, value, onChange, disabled }) {
  const groups = options.filter((o) => o.value.startsWith("group:")).map((g) => ({ ...g, name: g.label.replace(/ \(all\)$/, "") }));
  const checks = options.filter((o) => o.value !== "all" && !o.value.startsWith("group:"));
  const all = value.includes("all");
  const toggle = (v, on) => onChange(on ? [...new Set([...value, v])] : value.filter((x) => x !== v));
  const inGroup = (g, v) => checks.some((c) => c.value === v && c.label.startsWith(`${g.name} › `));
  // A whole group stands for its services: choosing it drops them one by one.
  const setGroup = (g, on) => {
    const rest = value.filter((v) => v !== g.value && !inGroup(g, v));
    onChange(on ? [...rest, g.value] : rest);
  };
  const chosen = all ? "Every service" : options.filter((o) => value.includes(o.value)).map((o) => (o.value.startsWith("group:") ? o.label : o.label.split(" › ").at(-1))).join(", ") || "None chosen";
  return (
    <details className="mon-services">
      <summary>{chosen}</summary>
      <label className="adm-check">
        <input type="checkbox" checked={all} disabled={disabled} onChange={(e) => onChange(e.target.checked ? ["all"] : [])} /> Every service
      </label>
      {groups.map((g) => {
        const whole = value.includes(g.value);
        return (
          <fieldset key={g.value} disabled={disabled || all}>
            <legend>
              <label className="adm-check">
                <input type="checkbox" checked={all || whole} onChange={(e) => setGroup(g, e.target.checked)} /> {g.name}
              </label>
            </legend>
            <div className="mon-checks">
              {checks
                .filter((c) => c.label.startsWith(`${g.name} › `))
                .map((c) => (
                  <label key={c.value} className="adm-check">
                    <input type="checkbox" checked={all || whole || value.includes(c.value)} disabled={whole} onChange={(e) => toggle(c.value, e.target.checked)} /> {c.label.split(" › ").at(-1)}
                  </label>
                ))}
            </div>
          </fieldset>
        );
      })}
    </details>
  );
}

/**
 * Who a rule alerts, found by typing: people of Microsoft Entra ID by name, account, job title or department (the app's
 * directory, then Microsoft Graph), its groups, the organisation's own contacts, an email address or distribution list,
 * a mobile number; and the Global Administrators.
 */
function RecipientPicker({ value, onChange, disabled }) {
  const lookup = useRecipients(value);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef(null);
  const listId = useId();
  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) {
      setFound(null);
      return undefined;
    }
    let stale = false;
    setSearching(true);
    const timer = setTimeout(() => {
      monitoringApi
        .find(q)
        .then(
          (r) => {
            if (stale) return;
            remember([...r.typed, ...r.people, ...r.groups]);
            setFound(r);
          },
          (e) => !stale && setFound({ people: [], groups: [], typed: [], error: e.message }),
        )
        .finally(() => !stale && setSearching(false));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [q]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => !box.current?.contains(e.target) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const chosen = new Set(value);
  const sections = [
    ["", !q || "global administrators".includes(q.toLowerCase()) ? [ADMINS] : []],
    ["Address or number", found?.typed ?? []],
    ["People", found?.people ?? []],
    ["Groups", found?.groups ?? []],
  ]
    .map(([title, items]) => [title, items.filter((i) => !chosen.has(i.ref))])
    .filter(([, items]) => items.length);
  const options = sections.flatMap(([, items]) => items);
  const choose = (item) => {
    remember([item]);
    onChange([...value, item.ref]);
    setQuery("");
    setActive(0);
  };
  const onKey = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (options.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (options[active]) choose(options[active]);
    } else if (e.key === "Escape") setOpen(false);
  };
  return (
    <div className="mon-field">
      <span>Who is alerted</span>
      {value.length > 0 ? (
        <ul className="mon-who">
          {value.map((ref) => {
            const r = lookup(ref) ?? (ref === "admins" ? ADMINS : null);
            const reach = reachText(r);
            return (
              <li key={ref} className={r?.missing ? "is-missing" : undefined} title={r?.detail ?? ref}>
                <span>{r?.missing ? `${r.name} (${r.detail})` : (r?.name ?? ref.replace(/^(email|phone):/, ""))}</span>
                {reach && <small>{reach}</small>}
                {!disabled && (
                  <button type="button" aria-label={`Remove ${r?.name ?? ref}`} onClick={() => onChange(value.filter((x) => x !== ref))}>
                    <X size={12} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <small>Nobody yet.</small>
      )}
      {!disabled && (
        <div className="mon-picker" ref={box}>
          <input
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-label="Add who is alerted: search people and groups, or type an email address or mobile number"
            value={query}
            placeholder="Add a person or group, an email address or a mobile number (+974…)"
            autoComplete="off"
            spellCheck={false}
            onFocus={() => {
              setOpen(true);
              setActive(0);
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
          {searching ? <LoaderCircle size={14} className="spin mon-picker-icon" aria-hidden="true" /> : <Search size={14} className="mon-picker-icon" aria-hidden="true" />}
          {open && (
            <ul className="mon-picker-list" id={listId} role="listbox" aria-label="Who is alerted">
              {sections.map(([title, items]) => (
                <Fragment key={title || "role"}>
                  {title && (
                    <li className="mon-picker-head" role="presentation">
                      {title}
                    </li>
                  )}
                  {items.map((item) => {
                    const i = options.indexOf(item);
                    return (
                      <li key={item.ref} role="option" aria-selected={i === active} className={i === active ? "is-active" : undefined} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(item)} onPointerEnter={() => setActive(i)}>
                        <strong>{item.name}</strong>
                        <small>{[item.detail, reachText(item)].filter(Boolean).join(" · ")}</small>
                      </li>
                    );
                  })}
                </Fragment>
              ))}
              {q.length >= 2 && !searching && found && !options.length && <li className="mon-picker-note">Nobody in Microsoft Entra ID matches “{q}”.</li>}
              {found?.graph === "unavailable" && <li className="mon-picker-note">Microsoft Graph couldn't be searched: showing the app's copy of the directory.</li>}
              {found?.error && <li className="mon-picker-note">{found.error}</li>}
              {q.length < 2 && <li className="mon-picker-note">Type two letters or more to search Microsoft Entra ID, or an email address or a mobile number in international form.</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** One rule: its services and severity, its people and channels, how often and when, and a test alert through it. */
function RuleCard({ rule, fields, channels, onChange, onRemove, disabled }) {
  const lookup = useRecipients(rule.recipients);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);
  const f = Object.fromEntries(fields.map((x) => [x.key, x]));
  const set = (patch) => onChange({ ...rule, ...patch });
  const notes = [...problems(rule), ...(rule.enabled ? gaps(rule, lookup, channels) : [])];
  async function sendTest() {
    setTesting(true);
    setTest(null);
    try {
      setTest(await monitoringApi.test(rule));
    } catch (e) {
      setTest({ error: e.message });
    } finally {
      setTesting(false);
    }
  }
  return (
    <article className={`mon-rule${rule.enabled ? "" : " is-off"}`} aria-label={`Alert rule ${rule.name}`}>
      <div className="mon-rule-head">
        <input type="text" aria-label="The rule's name" value={rule.name} maxLength={60} disabled={disabled} onChange={(e) => set({ name: e.target.value })} />
        <label className="adm-check">
          <input type="checkbox" checked={rule.enabled} disabled={disabled} onChange={(e) => set({ enabled: e.target.checked })} /> On
        </label>
        {!disabled && (
          <button type="button" className="btn-small" onClick={onRemove}>
            <Trash2 size={13} aria-hidden="true" /> Remove
          </button>
        )}
      </div>
      <div className="mon-rule-grid">
        <div className="mon-field">
          <span>Services</span>
          <ServicesPicker options={f.services.options} value={rule.services} disabled={disabled} onChange={(services) => set({ services })} />
        </div>
        <label className="mon-field">
          <span>From severity</span>
          <select value={rule.severity} disabled={disabled} onChange={(e) => set({ severity: e.target.value })}>
            {f.severity.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <small>A service that stops answering is interrupted (critical); a slow one, or one whose calls partly fail, is degraded (a warning).</small>
        </label>
        <div className="mon-field">
          <span>Channels</span>
          <div className="mon-checks">
            {f.channels.options.map((o) => {
              const ch = channels?.find((c) => c.key === o.value);
              return (
                <label key={o.value} className="adm-check" title={ch?.detail}>
                  <input type="checkbox" checked={rule.channels.includes(o.value)} disabled={disabled} onChange={(e) => set({ channels: e.target.checked ? [...rule.channels, o.value] : rule.channels.filter((c) => c !== o.value) })} /> {o.label}
                  {ch && !ch.ready ? " (not ready)" : ""}
                </label>
              );
            })}
          </div>
        </div>
        <div className="mon-field">
          <span>While it lasts</span>
          <label className="mon-inline">
            Repeat every
            <input type="number" min={0} max={1440} step={5} value={rule.repeatMinutes} disabled={disabled} aria-label="Repeat every, in minutes" onChange={(e) => set({ repeatMinutes: e.target.value === "" ? 0 : Number(e.target.value) })} />
            minutes
          </label>
          <small>Until someone acknowledges it; 0 tells once.</small>
          <label className="adm-check">
            <input type="checkbox" checked={rule.recovery} disabled={disabled} onChange={(e) => set({ recovery: e.target.checked })} /> Tell them when it works again
          </label>
        </div>
        <div className="mon-field">
          <span>Quiet hours</span>
          <div className="mon-inline">
            <input type="time" aria-label="Quiet from" value={rule.quietFrom} disabled={disabled} onChange={(e) => set({ quietFrom: e.target.value })} />
            to
            <input type="time" aria-label="Quiet until" value={rule.quietTo} disabled={disabled} onChange={(e) => set({ quietTo: e.target.value })} />
            {(rule.quietFrom || rule.quietTo) && !disabled && (
              <button type="button" className="adm-link" onClick={() => set({ quietFrom: "", quietTo: "" })}>
                None
              </button>
            )}
          </div>
          <small>Warnings wait until they end; an interruption alerts at any hour.</small>
        </div>
        <div className="mon-field">
          <span>Daily summary</span>
          <label className="adm-check">
            <input type="checkbox" checked={rule.dailySummary} disabled={disabled} onChange={(e) => set({ dailySummary: e.target.checked })} /> The last 24 hours, every day
          </label>
          <small>At the time set in “How the checks decide”, below.</small>
        </div>
      </div>
      <RecipientPicker value={rule.recipients} disabled={disabled} onChange={(recipients) => set({ recipients })} />
      {notes.length > 0 && (
        <ul className="mon-gaps">
          {notes.map((t) => (
            <li key={t}>
              <CircleAlert size={13} aria-hidden="true" /> {t}
            </li>
          ))}
        </ul>
      )}
      <div className="mon-test">
        <div className="mon-test-row">
          <button type="button" className="btn-secondary" disabled={disabled || testing || !rule.recipients.length || !rule.channels.length} onClick={sendTest}>
            {testing ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />} Send a test alert
          </button>
          <small>To the people above, on the channels above, now: saved or not.</small>
        </div>
        {test?.error && (
          <div className="adm-int-test is-bad" role="status">
            <div className="adm-int-check">
              <CircleX size={15} aria-hidden="true" />
              <span>{test.error}</span>
            </div>
          </div>
        )}
        {test?.results && (
          <ul className="mon-deliveries" role="status" aria-label="Test alert results">
            {test.results.map((r, i) => (
              <li key={`${r.channel}-${r.to}-${i}`} className={r.ok ? "is-ok" : "is-bad"}>
                {r.ok ? <CircleCheck size={13} aria-hidden="true" /> : <CircleX size={13} aria-hidden="true" />}
                <span>
                  <b>{CHANNEL_LABEL[r.channel] ?? "Recipient"}</b>
                  {r.to ? ` → ${r.to}` : ""}
                  <small>{r.detail}</small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

/**
 * Admin › Monitoring & alerts › Alert rules: who is told about which services, from which severity, on which channels,
 * how often, when to keep quiet, and a daily summary. Saved with the card's Save (Global Administrators only).
 */
export default function MonitoringRules({ group, draft, set, disabled }) {
  const field = group.fields.find((f) => f.key === "rules");
  const rules = draft.rules ?? [];
  const [channels, setChannels] = useState(null);
  useEffect(() => {
    let stale = false;
    monitoringApi.view().then(
      (v) => {
        if (stale) return;
        setChannels(v.channels);
        remember(v.rules.flatMap((r) => r.recipients));
      },
      () => {},
    );
    return () => {
      stale = true;
    };
  }, []);
  const add = () => {
    const names = new Set(rules.map((r) => r.name.toLowerCase()));
    let name = "New rule";
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `New rule ${n}`;
    set("rules", [...rules, { ...defaults(field), name }]);
  };
  return (
    <div className="mon-rules">
      {rules.length === 0 && <p className="mon-muted">No rule: nobody is told when a service is interrupted. Add one, or reset to the defaults (critical interruptions to the Global Administrators by email).</p>}
      {rules.map((rule, i) => (
        <RuleCard key={i} rule={rule} fields={field.fields} channels={channels} disabled={disabled} onChange={(next) => set("rules", rules.map((r, j) => (j === i ? next : r)))} onRemove={() => set("rules", rules.filter((_, j) => j !== i))} />
      ))}
      {!disabled && rules.length < (field.max ?? 20) && (
        <button type="button" className="btn-small" onClick={add}>
          <Plus size={13} aria-hidden="true" /> Add a rule
        </button>
      )}
    </div>
  );
}
