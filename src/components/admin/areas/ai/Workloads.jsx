import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, Ban, Binary, Boxes, ChevronDown, CircleAlert, Gauge, RotateCcw, Scissors, Search, Shield, ShieldCheck, Sparkles, Wallet, X } from "lucide-react";
import { aiApi, count, ms, tokens } from "./aiApi.js";
import { Chip, Field, LoadState, NumberBox, SaveBar, Stat, Switch, cash as money, currencyOf, same, savedLine, useAdmin, useAiData, useConfirm, useDraft, useReveal, useSaver } from "./configKit.jsx";

/**
 * Admin › AI control center › Workloads: every part of the app that uses AI, by group, each set in place: AI on or off,
 * its model and the one for when that model is busy or failing, the output limit, the reasoning effort or temperature,
 * a daily token cap and whether it is essential. Today's and this month's figures beside each, and why a part is refused
 * now. One Save for the tab: the group ai.workloads keeps a row only for the parts that differ from their defaults.
 */

const KEYS = ["enabled", "model", "fallback", "maxOutputTokens", "reasoningEffort", "temperature", "dailyTokens", "essential"];
const REASON = { off: "Switched off", paused: "Paused", budget: "Budget spent", "daily-cap": "Daily cap reached", "daily-total": "Platform's daily cap reached" };
const EFFORTS = [{ value: "", label: "The model's default" }, ...["minimal", "low", "medium", "high"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))];
const TEMPERATURES = [{ value: "", label: "The model's default" }, ...["0", "0.2", "0.4", "0.6", "0.8", "1"].map((v) => ({ value: v, label: v }))];
const SHOW = [
  ["all", "All"],
  ["changed", "Changed"],
  ["refused", "Refused now"],
  ["off", "Off"],
];
const KIND_ICON = { text: Sparkles, embeddings: Binary, voice: AudioLines };

const only = (o) => Object.fromEntries(KEYS.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
const policyOf = (w, row) => ({ ...only(w.defaults), ...only(row) });
const tokensIn = (b) => (b ? (b.input || 0) + (b.output || 0) + (b.audioIn || 0) + (b.audioOut || 0) : 0);
// "default" and empty both name the default text model.
const ref = (id) => (!id || id === "default" ? "" : id);

/** A workload's figures: today, and this month so far. */
function Figures({ w, currency }) {
  const t = w.today ?? {};
  const m = w.month ?? {};
  const rows = [
    ["Calls", count(t.calls), count(m.calls)],
    ["Tokens", tokens(tokensIn(t)), tokens(tokensIn(m))],
    ...(w.kind === "voice" ? [["Minutes", count(Math.round(t.minutes || 0)), count(Math.round(m.minutes || 0))]] : []),
    ["Cost", money(t.cost, currency), money(m.cost, currency)],
    ["Answers cut short", count(t.truncated), count(m.truncated)],
    ["Refused by a policy", count(t.blocked), count(m.blocked)],
    ["Refused by the content filter", count(t.filtered), count(m.filtered)],
    ["Failed or throttled", count((t.errors || 0) + (t.throttled || 0)), count((m.errors || 0) + (m.throttled || 0))],
    [w.kind === "voice" ? "Average conversation" : "Average time", t.timed ? ms(Math.round(t.ms / t.timed)) : "—", m.timed ? ms(Math.round(m.ms / m.timed)) : "—"],
  ];
  return (
    <table className="aicf-figs">
      <caption className="aicf-sr">The figures of {w.label}</caption>
      <thead>
        <tr>
          <th scope="col">
            <span className="aicf-sr">Figure</span>
          </th>
          <th scope="col">Today</th>
          <th scope="col">This month</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, today, month]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{today}</td>
            <td>{month}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Today's tokens against the part's daily cap. */
function CapUse({ used, cap }) {
  if (!cap) return null;
  const share = Math.min(1, used / cap);
  const tone = share >= 1 ? "is-bad" : share >= 0.8 ? "is-warn" : "is-ok";
  return (
    <span className={`aicf-capuse ${tone}`}>
      <span className="aicf-bar" aria-hidden="true">
        <i style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
      {tokens(used)} of {tokens(cap)} today
    </span>
  );
}

/** One part of the app: its switch, model, figures and state; opened, the rest of its policy. */
function WorkloadRow({ w, policy, saved, open, lit, admin, currency, models, defaultModel, sub, notes, errors, go, onToggle, onChange, onOpen }) {
  const id = `aicf-wl-${w.id}`;
  const text = w.kind === "text";
  const changed = !same(policy, only(w.defaults));
  const dirty = !same(policy, saved);
  const chosen = models.find((m) => m.id === ref(policy.model));
  const kind = ref(policy.model) ? (chosen?.kind ?? defaultModel?.kind) : defaultModel?.kind;
  const KindIcon = KIND_ICON[w.kind] ?? Sparkles;
  const usedToday = tokensIn(w.today);
  const set = (patch) => onChange(w.id, patch);

  function chooseModel(model) {
    const next = models.find((m) => m.id === model);
    const k = model ? (next?.kind ?? kind) : defaultModel?.kind;
    const patch = { model };
    // What the new model doesn't take is cleared, and the fallback can't be the model itself.
    if (k === "standard" && policy.reasoningEffort) patch.reasoningEffort = "";
    if (k === "reasoning" && policy.temperature !== "") patch.temperature = "";
    if (policy.fallback && ref(policy.fallback) === ref(model)) patch.fallback = "";
    set(patch);
  }

  const modelLabel = (m) => `${m.label}${m.deployment && m.deployment !== m.label ? ` · ${m.deployment}` : ""}${m.enabled ? "" : " (off: the default is used)"}`;
  const missing = ref(policy.model) && !chosen;
  const fallbackMissing = ref(policy.fallback) !== "" && !models.some((m) => m.id === ref(policy.fallback));

  return (
    <li className={`aicf-wl${open ? " is-open" : ""}${policy.enabled ? "" : " is-off"}${lit ? " is-lit" : ""}${errors.length ? " has-error" : ""}`} data-reveal={w.id} tabIndex={-1} aria-labelledby={`${id}-name`}>
      <div className="aicf-wl-main">
        <div className="aicf-wl-switch">
          <Switch checked={policy.enabled} disabled={!admin} label={`AI for ${w.label}`} hideLabel onChange={(v) => onToggle(w, v)} />
        </div>
        <div className="aicf-wl-name">
          <span className="aicf-wl-title">
            <KindIcon size={14} aria-hidden="true" />
            <strong id={`${id}-name`}>{w.label}</strong>
            {!policy.enabled && <Chip tone="muted">AI off</Chip>}
            {w.blocked && !(w.blocked.reason === "off" && !policy.enabled) && (
              <Chip tone="bad" icon={Ban} title={w.blocked.message}>
                {REASON[w.blocked.reason] ?? "Refused now"}
              </Chip>
            )}
            {dirty ? <Chip tone="warn">Unsaved</Chip> : changed && <Chip tone="info">Changed</Chip>}
          </span>
          <small title={w.description}>{w.description}</small>
        </div>
        <div className="aicf-wl-model">
          {text ? (
            <select aria-label={`Model for ${w.label}`} className="aicf-select" value={ref(policy.model)} disabled={!admin} onChange={(e) => chooseModel(e.target.value)}>
              <option value="">{defaultModel?.deployment ? `Default · ${defaultModel.deployment}` : "Default text model"}</option>
              {models
                .filter((m) => !m.builtIn)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {modelLabel(m)}
                  </option>
                ))}
              {missing && <option value={policy.model}>“{policy.model}” (not in Models: the default is used)</option>}
            </select>
          ) : w.kind === "voice" ? (
            <button type="button" className="aicf-modelref" onClick={() => go("voice")}>
              <AudioLines size={13} aria-hidden="true" /> Voice Live's model
            </button>
          ) : (
            <button type="button" className="aicf-modelref" onClick={() => go("models")}>
              <Binary size={13} aria-hidden="true" /> Embeddings model
            </button>
          )}
        </div>
        <div className="aicf-wl-fig is-today">
          <span className="aicf-wl-figlabel">Today</span>
          <b>{tokens(usedToday)}</b>
          <small>{money(w.today?.cost, currency)}</small>
        </div>
        <div className="aicf-wl-fig is-month">
          <span className="aicf-wl-figlabel">Month</span>
          <b>{money(w.month?.cost, currency)}</b>
          <small className="aicf-wl-flags">
            {w.month?.truncated ? (
              <span title="Answers cut short this month: the output limit was reached">
                <Scissors size={11} aria-hidden="true" /> {count(w.month.truncated)}
                <span className="aicf-sr"> cut short</span>
              </span>
            ) : null}
            {w.month?.blocked ? (
              <span title="Calls refused by a policy this month">
                <Ban size={11} aria-hidden="true" /> {count(w.month.blocked)}
                <span className="aicf-sr"> refused</span>
              </span>
            ) : null}
            {!w.month?.truncated && !w.month?.blocked ? `${count(w.month?.calls)} calls` : null}
          </small>
        </div>
        <button type="button" className={`aicf-pill${policy.essential ? " is-on" : ""}`} aria-pressed={policy.essential} aria-label={`Essential: ${w.label} keeps working when AI is paused or the budget is spent`} disabled={!admin} onClick={() => set({ essential: !policy.essential })} title="Essential parts keep working when AI is paused or the budget is spent">
          {policy.essential ? <ShieldCheck size={13} aria-hidden="true" /> : <Shield size={13} aria-hidden="true" />}
          <span aria-hidden="true">{policy.essential ? "Essential" : "Not essential"}</span>
        </button>
        <button type="button" className="aicf-expand" aria-expanded={open} aria-controls={`${id}-more`} aria-label={`${open ? "Hide" : "Show"} the rest of ${w.label}'s policy and figures`} title={open ? "Hide the details" : "Show the details"} onClick={() => onOpen(w.id)}>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      {errors.length > 0 && (
        <ul className="aicf-wl-errors">
          {errors.map((e) => (
            <li key={e}>
              <CircleAlert size={13} aria-hidden="true" /> {e}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div className="aicf-wl-more" id={`${id}-more`}>
          {w.blocked && (
            <p className="aicf-callout is-bad">
              <Ban size={14} aria-hidden="true" /> <span>{w.blocked.message}</span>
            </p>
          )}
          <div className="aicf-wl-fields">
            {text && (
              <Field label="When its model is busy or failing" hint="Used when its own model is throttled, failing or slow to answer.">
                {({ id: fid, describedBy }) => (
                  <select id={fid} className="aicf-select" aria-describedby={describedBy} value={policy.fallback} disabled={!admin} onChange={(e) => set({ fallback: e.target.value })}>
                    <option value="">None: it waits and tries again</option>
                    {(ref(policy.model) !== "" || policy.fallback === "default") && <option value="default">Default text model{defaultModel?.deployment ? ` · ${defaultModel.deployment}` : ""}</option>}
                    {models
                      .filter((m) => !m.builtIn && m.id !== ref(policy.model))
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {modelLabel(m)}
                        </option>
                      ))}
                    {fallbackMissing && <option value={policy.fallback}>“{policy.fallback}” (not in Models)</option>}
                  </select>
                )}
              </Field>
            )}
            {text && (
              <Field label="Output token limit" hint={policy.maxOutputTokens ? "The most one answer may use, its thinking included." : "0: as each feature asks."}>
                {({ id: fid, describedBy }) => <NumberBox id={fid} describedBy={describedBy} value={policy.maxOutputTokens} min={0} max={128000} step={100} unit="tokens" disabled={!admin} onChange={(v) => set({ maxOutputTokens: v })} />}
              </Field>
            )}
            {text && (
              <Field label="Reasoning effort" hint={kind === "standard" ? "Only reasoning models (GPT-5 family, o-series) take it." : "Higher thinks longer: slower, and more output tokens."}>
                {({ id: fid, describedBy }) => (
                  <select id={fid} className="aicf-select" aria-describedby={describedBy} value={kind === "standard" ? "" : policy.reasoningEffort} disabled={!admin || kind === "standard"} onChange={(e) => set({ reasoningEffort: e.target.value })}>
                    {(sub.reasoningEffort?.options ?? EFFORTS).map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            {text && (
              <Field label="Temperature" hint={kind === "reasoning" ? "Reasoning models take no temperature." : "Lower is steadier, higher more varied."}>
                {({ id: fid, describedBy }) => (
                  <select id={fid} className="aicf-select" aria-describedby={describedBy} value={kind === "reasoning" ? "" : policy.temperature} disabled={!admin || kind === "reasoning"} onChange={(e) => set({ temperature: e.target.value })}>
                    {(sub.temperature?.options ?? TEMPERATURES).map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <Field label="Tokens a day" hint={policy.dailyTokens ? "Beyond it, this part waits until tomorrow." : "0: no cap."}>
              {({ id: fid, describedBy }) => (
                <div className="aicf-stack">
                  <NumberBox id={fid} describedBy={describedBy} value={policy.dailyTokens} min={0} max={10_000_000_000} step={10000} unit="tokens" disabled={!admin} onChange={(v) => set({ dailyTokens: v })} />
                  <CapUse used={usedToday} cap={policy.dailyTokens} />
                </div>
              )}
            </Field>
          </div>
          {notes.length > 0 && (
            <ul className="aicf-notes">
              {notes.map((n) => (
                <li key={n}>
                  <CircleAlert size={13} aria-hidden="true" /> {n}
                </li>
              ))}
            </ul>
          )}
          <div className="aicf-wl-foot">
            <Figures w={w} currency={currency} />
            <div className="aicf-wl-about">
              <p>{w.description}</p>
              {changed && admin && (
                <button type="button" className="adm-link" onClick={() => onChange(w.id, only(w.defaults))}>
                  <RotateCcw size={12} aria-hidden="true" /> Back to its defaults
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

export default function Workloads({ groups = [], go, focus }) {
  const group = groups.find((g) => g.id === "ai.workloads");
  const admin = useAdmin();
  const { data, error, loading, reload } = useAiData(() => aiApi.workloads());
  const saver = useSaver();
  const [dialog, ask] = useConfirm();
  const [open, setOpen] = useState(() => new Set());
  const [query, setQuery] = useState("");
  const [part, setPart] = useState("all");
  const [show, setShow] = useState("all");
  const sent = useRef([]);
  const rows = group?.values?.workloads;
  const list = data?.workloads;
  const base = useMemo(() => (list ? Object.fromEntries(list.map((w) => [w.id, policyOf(w, (rows ?? []).find((r) => r.workload === w.id))])) : null), [list, rows]);
  const { draft, setDraft, dirty, discard } = useDraft(base);
  const lit = useReveal(Boolean(list), focus?.workload);
  const currency = currencyOf(data?.currency);
  const sub = Object.fromEntries((group?.fields?.find((f) => f.key === "workloads")?.fields ?? []).map((f) => [f.key, f]));

  useEffect(() => {
    if (!focus?.workload) return;
    setQuery("");
    setPart("all");
    setShow("all");
    setOpen((o) => new Set(o).add(focus.workload));
  }, [focus]);

  if (!group) return <LoadState error={{ message: "the Workloads settings are not available to you" }} what="the workloads" />;
  if (!list || !draft) return <LoadState error={error} loading={loading} what="the parts of the app that use AI" onRetry={reload} />;

  const models = (data.models ?? []).filter((m) => m.purpose === "text");
  const defaultModel = models.find((m) => m.id === "default");
  const policy = (w) => draft[w.id] ?? policyOf(w, null);
  const set = (id, patch) => setDraft((d) => ({ ...d, [id]: { ...d[id], ...patch } }));
  const changedIds = list.filter((w) => !same(policy(w), base[w.id])).map((w) => w.id);

  async function toggle(w, on) {
    if (!on && policy(w).essential) {
      const yes = await ask({
        title: `Switch AI off for “${w.label}”?`,
        icon: Ban,
        tone: "danger",
        confirm: "Switch AI off",
        body: (
          <>
            <p>It is essential: it keeps working when AI is paused or the budget is spent.</p>
            <p>Switched off, it does without AI until it is switched on again, and people are told that an administrator switched it off. It applies once saved.</p>
          </>
        ),
      });
      if (!yes) return;
    }
    set(w.id, { enabled: on });
  }

  async function save() {
    const out = list.filter((w) => !same(policy(w), only(w.defaults))).map((w) => ({ workload: w.id, ...policy(w) }));
    sent.current = out.map((r) => r.workload);
    await saver.save([["ai.workloads", { workloads: out }]]);
  }

  // The server names a part by its label, or a row by its number in what was sent.
  const errorsOf = (w) =>
    saver.errors.filter((e) => {
      if (e.startsWith(`${w.label}:`)) return true;
      const n = /row (\d+)/i.exec(e)?.[1];
      return n != null && sent.current[Number(n) - 1] === w.id;
    });
  const notesOf = (w) => {
    const p = policy(w);
    const out = (data.notes ?? []).filter((n) => n.workload === w.id).map((n) => n.text);
    const m = models.find((x) => x.id === (ref(p.model) || "default"));
    if (w.kind === "text" && m) for (const param of m.unsupported ?? []) out.push(`${m.deployment} doesn't take “${param}”: it is left out of its requests.`);
    return out;
  };

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = list.filter((w) => {
    if (part !== "all" && w.group !== part) return false;
    if (show === "changed" && same(policy(w), only(w.defaults)) && !changedIds.includes(w.id)) return false;
    if (show === "refused" && !w.blocked) return false;
    if (show === "off" && policy(w).enabled) return false;
    const hay = `${w.label} ${w.description} ${w.id}`.toLowerCase();
    return words.every((x) => hay.includes(x));
  });
  const on = list.filter((w) => policy(w).enabled).length;
  const essential = list.filter((w) => policy(w).essential).length;
  const refused = list.filter((w) => w.blocked).length;
  const today = list.reduce((s, w) => ({ tokens: s.tokens + tokensIn(w.today), cost: s.cost + (w.today?.cost || 0) }), { tokens: 0, cost: 0 });
  const month = list.reduce((s, w) => s + (w.month?.cost || 0), 0);
  const counts = Object.fromEntries((data.groups ?? []).map((g) => [g.id, list.filter((w) => w.group === g.id).length]));

  return (
    <div className="aicf" data-raw>
      <div className="aicf-hero">
        <Stat icon={Boxes} label="Parts using AI" value={`${on} of ${list.length}`} sub={on < list.length ? `${list.length - on} switched off` : "All on"} />
        <Stat icon={ShieldCheck} label="Essential" value={count(essential)} sub="Work on when AI is paused" />
        <Stat icon={Ban} label="Refused now" value={count(refused)} sub={refused ? "Open a part to see why" : "None"} tone={refused ? "bad" : undefined} />
        <Stat icon={Gauge} label="Tokens today" value={tokens(today.tokens)} sub={money(today.cost, currency)} />
        <Stat icon={Wallet} label="This month" value={money(month, currency)} sub={defaultModel?.deployment ? `Default model ${defaultModel.deployment}` : "No default text model"} />
      </div>

      <div className="aicf-toolbar" role="search" aria-label="Find parts of the app">
        <label className="aicf-search">
          <Search size={14} aria-hidden="true" />
          <span className="aicf-sr">Find a part of the app</span>
          <input type="search" value={query} placeholder="Find a part of the app" onChange={(e) => setQuery(e.target.value)} />
          {query && (
            <button type="button" aria-label="Clear the search" onClick={() => setQuery("")}>
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </label>
        <select className="aicf-select aicf-toolbar-select" aria-label="Group" value={part} onChange={(e) => setPart(e.target.value)}>
          <option value="all">Every group ({list.length})</option>
          {(data.groups ?? []).map((g) => (
            <option key={g.id} value={g.id}>
              {g.label} ({counts[g.id] ?? 0})
            </option>
          ))}
        </select>
        <div className="aicf-seg" role="group" aria-label="Show">
          {SHOW.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={show === value} className={show === value ? "is-on" : undefined} onClick={() => setShow(value)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {(data.groups ?? [])
        .filter((g) => shown.some((w) => w.group === g.id))
        .map((g) => {
          const mine = shown.filter((w) => w.group === g.id);
          const all = list.filter((w) => w.group === g.id);
          const cost = all.reduce((s, w) => s + (w.month?.cost || 0), 0);
          return (
            <section key={g.id} className="aicf-wlgroup" aria-labelledby={`aicf-g-${g.id}`}>
              <header>
                <h3 id={`aicf-g-${g.id}`}>{g.label}</h3>
                <small>
                  {all.length} part{all.length === 1 ? "" : "s"} · {money(cost, currency)} this month
                </small>
              </header>
              <ul className="aicf-wllist">
                {mine.map((w) => (
                  <WorkloadRow
                    key={w.id}
                    w={w}
                    policy={policy(w)}
                    saved={base[w.id]}
                    open={open.has(w.id)}
                    lit={lit === w.id}
                    admin={admin}
                    currency={currency}
                    models={models}
                    defaultModel={defaultModel}
                    sub={sub}
                    notes={notesOf(w)}
                    errors={errorsOf(w)}
                    go={go}
                    onToggle={toggle}
                    onChange={set}
                    onOpen={(id) =>
                      setOpen((o) => {
                        const next = new Set(o);
                        if (next.has(id)) next.delete(id);
                        else next.add(id);
                        return next;
                      })
                    }
                  />
                ))}
              </ul>
            </section>
          );
        })}
      {!shown.length && (
        <p className="aicf-empty">
          <Search size={15} aria-hidden="true" /> No part of the app matches.
          <button
            type="button"
            className="adm-link"
            onClick={() => {
              setQuery("");
              setPart("all");
              setShow("all");
            }}
          >
            Show them all
          </button>
        </p>
      )}
      {error && (
        <p className="aicf-muted" role="status">
          The figures could not be read again: {error.message}
        </p>
      )}

      <SaveBar
        admin={admin}
        dirty={dirty}
        saving={saver.saving}
        errors={saver.errors}
        toast={saver.toast}
        changes={`${changedIds.length} part${changedIds.length === 1 ? "" : "s"} changed`}
        saved={savedLine(group)}
        onSave={save}
        onDiscard={() => {
          discard();
          saver.setErrors([]);
        }}
      />
      {dialog}
    </div>
  );
}
