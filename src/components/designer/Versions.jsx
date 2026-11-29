// A saved process's versions: every save keeps one. Open a version to see its steps and, in plain words, what differs
// from the current one (steps added, removed or changed, how it starts), and restore it.
import { useCallback, useEffect, useState } from "react";
import { ArchiveRestore, CloudOff, History, LoaderCircle, X } from "lucide-react";
import { dateTime } from "../../format.js";
import { designerApi } from "./designerApi.js";
import { triggerWords } from "./powerRules.js";
import "./designerV7.css";

// What a changed part of a step is called, for "what differs".
const FIELD_WORDS = {
  type: "its kind",
  title: "its name",
  agent: "who does it",
  next: "where it goes next",
  otherwise: "its other route",
  noAnswer: "its no-answer route",
  timeout: "its time-out route",
  onError: "where it goes if it fails",
  retry: "its retries",
  sla: "its time limit",
  message: "the message",
  subject: "the subject",
  to: "who it goes to",
  contact: "who it calls",
  goal: "the goal",
  facts: "what the agent knows",
  script: "how the call runs",
  behaviour: "the rehearsal answers",
  outcomes: "the outcomes",
  capture: "what it keeps",
  outputs: "what it keeps",
  inputs: "what the action gets",
  action: "the action",
  actions: "its tools",
  knowledge: "the knowledge",
  maxSteps: "how many steps it may take",
  values: "the values",
  question: "the question",
  routes: "the routes",
  filters: "the conditions",
  source: "the list it reads",
  fields: "the fields",
  match: "which record",
  table: "the kind of record",
  op: "what it does",
  branches: "the branches",
  join: "when it carries on",
  for: "what it waits for",
  from: "whose reply",
  minutes: "how long it waits",
  until: "the condition",
  operator: "how it compares",
  field: "what it checks",
  value: "the value",
  timeoutMinutes: "when it gives up",
  scenario: "the process it runs",
  amount: "the amount",
  signOff: "who decides",
  detail: "the details",
  status: "the result",
  summary: "the summary",
  partner: "the partner",
  channel: "the channel",
  list: "the records",
  category: "the kind of vendor",
  strategy: "how it chooses",
};
const TRIGGER_WORDS = { type: "what starts it", at: "the time", every: "how often", days: "the days", armed: "the On/Off switch", events: "what starts it", where: "the conditions", perHour: "runs an hour", record: "the records it watches", signal: "the signal", when: "the request", d365: "the Dynamics 365 event" };

const words = (keys, dict) => {
  const list = [...new Set(keys.map((k) => dict[k] ?? k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()))];
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? "");
};

// Compared as values: key order, empty values and missing ones don't count as a difference.
const empty = (v) => v === "" || v === null || v === undefined || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);
const stable = (v) => JSON.stringify(v ?? null, (_, val) => (val && typeof val === "object" && !Array.isArray(val) ? Object.fromEntries(Object.keys(val).sort().filter((k) => !empty(val[k])).map((k) => [k, val[k]])) : val));
const changedKeys = (a = {}, b = {}, skip = []) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !skip.includes(k) && !(empty(a[k]) && empty(b[k])) && stable(a[k]) !== stable(b[k]));

/** What differs between a version (`older`) and the current process. */
export function differences(older, current) {
  const a = older?.steps ?? [];
  const b = current?.steps ?? [];
  const inA = new Map(a.map((s) => [s.id, s]));
  const inB = new Map(b.map((s) => [s.id, s]));
  const common = b.filter((s) => inA.has(s.id)).map((s) => s.id);
  return {
    onlyHere: a.filter((s) => !inB.has(s.id)),
    addedSince: b.filter((s) => !inA.has(s.id)),
    changed: b
      .filter((s) => inA.has(s.id))
      .map((s) => ({ step: s, fields: changedKeys(inA.get(s.id), s, ["id"]) }))
      .filter((c) => c.fields.length),
    reordered: stable(a.filter((s) => inB.has(s.id)).map((s) => s.id)) !== stable(common),
    trigger: changedKeys(older?.trigger, current?.trigger),
    name: (older?.name ?? "") !== (current?.name ?? ""),
    lead: (older?.leadAgent ?? "") !== (current?.leadAgent ?? ""),
    description: (older?.description ?? "").trim() !== (current?.description ?? "").trim(),
    subject: changedKeys(older?.subject, current?.subject).length > 0,
  };
}

function Diff({ older, current, describe, agentName, d365Label }) {
  const d = differences(older, current);
  const label = (s) => {
    const x = describe(s);
    return `“${x.title}” (${x.kind})`;
  };
  const items = [];
  if (d.name) items.push(`Its name here is “${older.name}”; now “${current.name}”.`);
  if (d.lead) items.push(`Led by ${agentName(older.leadAgent)} here; by ${agentName(current.leadAgent)} now.`);
  if (d.trigger.length) {
    const was = triggerWords(older.trigger, null, d365Label);
    const now = triggerWords(current.trigger, null, d365Label);
    items.push(was !== now ? `Starts “${was}” here; “${now}” now.` : `Starts the same way, with other settings now: ${words(d.trigger, TRIGGER_WORDS)}.`);
  }
  if (d.subject) items.push("What it is about (a customer, a record) differs.");
  if (d.description) items.push("The description differs.");
  for (const s of d.onlyHere) items.push(`Only in this version: ${label(s)}.`);
  for (const s of d.addedSince) items.push(`Added since: ${label(s)}.`);
  for (const c of d.changed) items.push(`Changed since: ${label(c.step)}, ${words(c.fields, FIELD_WORDS)}.`);
  if (d.reordered) items.push("The steps are in another order now.");
  return (
    <div className="dw-ver-diff">
      <h4>Compared with the current version</h4>
      {items.length ? (
        <ul>
          {items.map((t, i) => (
            <li key={i} data-raw>
              {t}
            </li>
          ))}
        </ul>
      ) : (
        <p className="dz-muted">It is the same as the current version.</p>
      )}
    </div>
  );
}

const stepsCount = (v) => (Array.isArray(v.steps) ? v.steps.length : Number.isFinite(Number(v.steps)) ? Number(v.steps) : null);
const triggerOf = (v) => (typeof v.trigger === "string" ? { type: v.trigger } : v.trigger);

/** The Versions panel of a saved process: its versions, one opened with what differs, and Restore. */
export default function VersionsPanel({ scenario, describe, agentName, dirty, onRestored, onClose, d365Label }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [openVersion, setOpenVersion] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = useCallback(
    () =>
      designerApi.versions(scenario.id).then(
        (out) => {
          setList((Array.isArray(out) ? out : (out?.versions ?? [])).slice().sort((x, y) => Number(y.version) - Number(x.version)));
          setError(null);
        },
        (err) => setError(err),
      ),
    [scenario.id],
  );
  useEffect(() => {
    load();
  }, [load, scenario.version]);

  async function open(version) {
    if (openVersion === version) {
      setOpenVersion(null);
      return;
    }
    setOpenVersion(version);
    setDetail(null);
    setDetailError(null);
    try {
      const out = await designerApi.version(scenario.id, version);
      setDetail({ ...out, definition: out?.definition ?? out?.scenario ?? null });
    } catch (err) {
      setDetailError(err);
    }
  }

  async function restore(version) {
    if (!window.confirm(`Restore version ${version} of “${scenario.name}”? It is saved again as the newest version and becomes the one that runs; the versions in between are kept${dirty ? ". Your unsaved changes are lost" : ""}.`)) return;
    setBusy(version);
    setDetailError(null);
    try {
      const out = await designerApi.restoreVersion(scenario.id, version);
      const restored = out?.scenario ?? (out?.steps ? out : out?.definition ? { ...out.definition, id: scenario.id } : null);
      await onRestored(restored, out?.warnings ?? []);
      setOpenVersion(null);
      setDetail(null);
      await load();
    } catch (err) {
      setDetailError(err);
    } finally {
      setBusy(null);
    }
  }

  const def = detail?.definition;
  return (
    <section className="dw-versions" aria-label="Versions">
      <header className="dw-versions-head">
        <History size={15} aria-hidden="true" />
        <strong>Versions</strong>
        <small>Every save keeps a version. Open one to see its steps and what differs; restoring one saves it again as the newest.</small>
        <button type="button" className="icon-link" title="Close the versions" aria-label="Close the versions" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      {error &&
        (error.missing ? (
          <div className="dv-calm" role="status">
            <CloudOff size={18} aria-hidden="true" />
            <span>
              <strong>Saved versions can't be listed yet.</strong>
              They arrive with the platform's next update; saving works as usual.
            </span>
          </div>
        ) : (
          <div className="dz-problem is-error">{error.message}</div>
        ))}
      {!list && !error && (
        <p className="dz-muted">
          <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading the versions…
        </p>
      )}
      {list && (
        <div className="dw-versions-body">
          <ol className="dw-ver-list" aria-label="Saved versions">
            {list.map((v) => {
              const current = typeof v.current === "boolean" ? v.current : Number(v.version) === Number(scenario.version);
              const n = stepsCount(v);
              return (
                <li key={v.version}>
                  <button type="button" className={`dw-ver-item${openVersion === v.version ? " is-open" : ""}`} aria-pressed={openVersion === v.version} onClick={() => open(v.version)}>
                    <span className="dw-ver-top">
                      <b>v{v.version}</b>
                      {current && <span className="chip chip-ok">Current</span>}
                      <time dateTime={v.savedAt}>{v.savedAt ? dateTime(v.savedAt) : ""}</time>
                    </span>
                    <small data-raw>
                      {v.savedBy ? `${v.savedBy} · ` : ""}
                      {n != null ? `${n} ${n === 1 ? "step" : "steps"} · ` : ""}
                      {triggerWords(triggerOf(v), null, d365Label)}
                      {v.name && v.name !== scenario.name ? ` · “${v.name}”` : ""}
                    </small>
                  </button>
                </li>
              );
            })}
            {!list.length && <li className="dz-muted">No versions yet: each save keeps one.</li>}
          </ol>
          {openVersion != null && (
            <div className="dw-ver-detail" aria-live="polite">
              {detailError && <div className="dz-problem is-error">{detailError.missing ? "This version can't be opened yet: it comes with the platform's next update." : detailError.message}</div>}
              {!def && !detailError && (
                <p className="dz-muted">
                  <LoaderCircle size={13} className="spin" aria-hidden="true" /> Opening version {openVersion}…
                </p>
              )}
              {def && (
                <>
                  <div className="dw-ver-title">
                    <strong data-raw>
                      Version {detail.version ?? openVersion}: {def.name}
                    </strong>
                    <small>
                      {detail.savedAt ? `Saved ${dateTime(detail.savedAt)}` : "Saved"}
                      {detail.savedBy ? ` by ${detail.savedBy}` : ""} · {triggerWords(def.trigger, null, d365Label)} · led by {agentName(def.leadAgent)}
                    </small>
                  </div>
                  <Diff older={def} current={scenario} describe={describe} agentName={agentName} d365Label={d365Label} />
                  <h4 className="dw-ver-h">Its steps</h4>
                  <ol className="dw-ver-steps">
                    {(def.steps ?? []).map((s, i) => {
                      const x = describe(s);
                      const Icon = x.Icon;
                      return (
                        <li key={s.id ?? i}>
                          <span className="dw-ver-n">{i + 1}</span>
                          {Icon && <Icon size={13} aria-hidden="true" />}
                          <span className="dw-ver-step" data-raw>
                            <b>{x.kind}</b> {x.title}
                          </span>
                          {x.who && <small data-raw>{x.who}</small>}
                        </li>
                      );
                    })}
                  </ol>
                  {!(list.find((v) => Number(v.version) === Number(detail.version ?? openVersion))?.current ?? Number(detail.version ?? openVersion) === Number(scenario.version)) && (
                    <div className="dw-ver-actions">
                      <button type="button" className="btn-primary" disabled={busy != null} onClick={() => restore(detail.version ?? openVersion)} data-perm="designer.processes">
                        {busy != null ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <ArchiveRestore size={14} aria-hidden="true" />} Restore version {detail.version ?? openVersion}
                      </button>
                      <small>It is saved again as the newest version.</small>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
