import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, CloudOff, LoaderCircle, Plus, ReceiptText, RotateCcw, Search, SearchCheck, Trash2, TriangleAlert, X } from "lucide-react";
import { api } from "../../../../api.js";
import { settingsStore } from "../../../shell/settingsStore.js";
import { aiApi, money } from "./aiApi.js";
import { Card, Chip, Field, LoadState, SaveBar, currencyOf, failure, savedLine, useAdmin, useAiData, useConfirm, useDraft, useReveal, useSaver } from "./configKit.jsx";

/**
 * Admin › AI control center › Prices: what each model costs per million tokens (the group ai.prices), the models of the
 * catalog that have no price, and Azure's list prices for a model and region (the Azure Retail Prices API) to fill a
 * row in a click.
 */

const PRICE_KEYS = [
  ["input", "Input"],
  ["cachedInput", "Cached input"],
  ["output", "Output"],
  ["audioInput", "Audio in"],
  ["audioOutput", "Audio out"],
];
const BLANK = { model: "", label: "", input: 0, cachedInput: 0, output: 0, audioInput: 0, audioOutput: 0, source: "" };
const TYPE = [
  ["input", "Input", "input"],
  ["cached", "Cached input", "cachedInput"],
  ["output", "Output", "output"],
  ["audio-input", "Audio input", "audioInput"],
  ["audio-output", "Audio output", "audioOutput"],
  ["other", "Other meters", null],
];
const DEPLOYMENT = { global: "Global", datazone: "Data zone", regional: "Regional", other: "Other" };
const ORDER = ["global", "datazone", "regional", "other"];
const usd = { code: "USD", qarPerUsd: 1 };
const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, " ")
    .trim();
// Words a meter's name goes on with after its model: the kind of token, the deployment, the unit.
const METER_WORD = /^(inp|in|input|outp|out|output|opt|cached|cchd|cd|aud|audio|txt|text|glbl|gl|global|dz|dzone|data|regional|rgnl|batch|pp|tokens?|1m|1k)\b/;

/** How closely a meter is the model asked for: 3 the model itself, 2 a sibling (mini, nano), 1 a mention, 0 another model. */
function relevance(item, asked) {
  const name = norm(item.meterName);
  const q = norm(asked);
  let best = 0;
  for (const v of new Set([q, q.replace(/^gpt\s+/, "")])) {
    if (!v) continue;
    if (name === v || name.startsWith(`${v} `)) {
      const rest = name.slice(v.length).trim();
      best = Math.max(best, !rest || METER_WORD.test(rest) ? 3 : 2);
    } else if (name.includes(v)) best = Math.max(best, 1);
  }
  return best;
}

/** A meter's model, for a summary: its name up to the first meter word ("gpt 4.1 mini Inp glbl Tokens" → "gpt 4.1 mini"). */
function modelOf(meterName) {
  const words = String(meterName ?? "").split(/\s+/);
  const at = words.findIndex((w, i) => i > 0 && METER_WORD.test(w.toLowerCase()));
  return (at > 0 ? words.slice(0, at) : words.slice(0, 3)).join(" ");
}

/** The price row that prices a name (the longest model name it starts with), as the server finds it. */
function bestRow(rows, name) {
  const target = String(name ?? "").toLowerCase();
  let best = -1;
  rows.forEach((p, i) => {
    const key = String(p.model ?? "").toLowerCase();
    if (key && target.startsWith(key) && (best < 0 || key.length > rows[best].model.length)) best = i;
  });
  return best;
}

/** A price per million tokens: a number that may be emptied while it is typed. */
function PriceInput({ value, onChange, label, disabled, filled }) {
  const [text, setText] = useState(String(value ?? 0));
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(String(value ?? 0));
  }, [value]);
  const n = Number(text);
  const bad = text !== "" && (!Number.isFinite(n) || n < 0 || n > 10000);
  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      max={10000}
      step="any"
      value={text}
      disabled={disabled}
      aria-label={label}
      aria-invalid={bad || undefined}
      className={filled ? "is-filled" : undefined}
      onFocus={() => (editing.current = true)}
      onBlur={() => {
        editing.current = false;
        if (text.trim() === "") setText(String(value ?? 0));
      }}
      onChange={(e) => {
        setText(e.target.value);
        const next = Number(e.target.value);
        if (e.target.value !== "" && Number.isFinite(next)) onChange(next);
      }}
    />
  );
}

/** Azure's list prices for a model: the meters by type and deployment, a click fills the row. */
function Lookup({ row, index, onPick, onClose, currency }) {
  const [q, setQ] = useState(row.model || row.label || "");
  const [region, setRegion] = useState("");
  const [state, setState] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const ran = useRef(false);

  async function search(e) {
    e?.preventDefault();
    if (!q.trim()) return;
    setState("running");
    try {
      setState(await aiApi.lookupPrices(q.trim(), region.trim()));
    } catch (err) {
      setState({ ok: false, error: failure(err), items: [] });
    }
  }
  useEffect(() => {
    // The row being filled at the top, its price list under it.
    document.querySelector(`tr[data-row="${index}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    if (ran.current || !q.trim()) return;
    ran.current = true;
    search();
    // The first search runs once, with the row's model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const result = state && state !== "running" ? state : null;
  const items = result?.items ?? [];
  // Azure's search also returns the model's siblings and other vendors' models: the closest matches come first.
  const asked = result?.q ?? q;
  const scored = items.map((it) => ({ ...it, score: relevance(it, asked) }));
  const top = Math.max(0, ...scored.map((it) => it.score));
  const main = top > 0 ? scored.filter((it) => it.score === top) : scored;
  const others = top > 0 ? scored.filter((it) => it.score < top) : [];
  const groupsOf = (list) => TYPE.map(([type, label, key]) => ({ type, label, key, items: list.filter((it) => (it.type ?? "other") === type).sort((a, b) => ORDER.indexOf(a.deployment) - ORDER.indexOf(b.deployment) || a.perMillionUsd - b.perMillionUsd) })).filter((g) => g.items.length);
  const meters = (list, prefix) => (
    <div className="aicf-meters">
      {groupsOf(list).map((g) => (
        <section key={g.type} className="aicf-meter-group" aria-label={g.label}>
          <h4>
            {g.label}
            {g.key ? "" : <small className="aicf-muted"> (not a token price)</small>}
          </h4>
          <ul>
            {g.items.map((it, i) => {
              const id = `${prefix}-${g.type}-${it.meterName}-${it.skuName}-${i}`;
              const kind = DEPLOYMENT[it.deployment] ?? "Other";
              const first = i === 0 || g.items[i - 1].deployment !== it.deployment;
              return (
                <li key={id}>
                  {first && <span className="aicf-meter-kind">{kind}</span>}
                  <button
                    type="button"
                    className={`aicf-meter${picked.has(id) ? " is-picked" : ""}`}
                    disabled={!g.key}
                    title={g.key ? `Fill ${g.label.toLowerCase()} with ${money(it.perMillionUsd, usd)} per 1M tokens` : `${it.retailPrice} USD per ${it.unit}`}
                    onClick={() => {
                      onPick(g.key, Number(Number(it.perMillionUsd).toPrecision(6)), `Azure list price, ${result.region || "Global"}, ${it.meterName}`);
                      setPicked((p) => new Set(p).add(id));
                    }}
                  >
                    <span>{it.meterName}</span>
                    <b>{g.key ? money(it.perMillionUsd, usd) : `${it.retailPrice} / ${it.unit}`}</b>
                    <small>
                      {kind} deployment
                      {it.context ? ` · ${it.context} context` : ""}
                      {it.productName ? ` · ${it.productName}` : ""}
                      {g.key && currency.code === "QAR" ? ` · ≈ ${money(it.perMillionUsd, currency)}` : ""}
                    </small>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
  return (
    <Card
      icon={SearchCheck}
      title="Find in Azure's price list"
      sub={`Azure's list prices (pay as you go) for a model, from the Azure Retail Prices API. A click fills row ${index + 1}${row.model ? ` (${row.model})` : ""} and its source.`}
      className="aicf-lookup"
      actions={
        <button type="button" className="aicf-icon" onClick={onClose} aria-label="Close the price list" title="Close">
          <X size={15} aria-hidden="true" />
        </button>
      }
    >
      <form className="aicf-lookup-form" onSubmit={search} role="search">
        <Field label="Model" hint="A model name, e.g. gpt-4.1-mini or gpt-realtime.">
          {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} value={q} maxLength={80} spellCheck={false} onChange={(e) => setQ(e.target.value)} />}
        </Field>
        <Field label="Region" hint="Empty: the AI resource's region.">
          {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} value={region} maxLength={40} placeholder="swedencentral" spellCheck={false} onChange={(e) => setRegion(e.target.value)} />}
        </Field>
        <button type="submit" className="btn-primary" disabled={state === "running" || !q.trim()}>
          {state === "running" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Search size={14} aria-hidden="true" />} Search
        </button>
      </form>
      {state === "running" && (
        <p className="aicf-muted" role="status">
          <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading Azure's price list…
        </p>
      )}
      {result && result.ok === false && (
        <div className="aicf-callout is-warn" role="status">
          <CloudOff size={15} aria-hidden="true" />
          <div>
            <strong>Azure's price list couldn't be read.</strong> <span>{result.error}</span>
            <small>The app reads it at prices.azure.com: the deployment's network has to reach it. The prices can still be typed in the row.</small>
          </div>
        </div>
      )}
      {result && result.ok !== false && !items.length && <p className="aicf-empty">Nothing in Azure's price list for “{asked}”{result.region ? ` in ${result.region}` : ""}. Try the model's family name, e.g. gpt-4.1 or gpt-realtime.</p>}
      {main.length > 0 && (
        <>
          <p className="aicf-muted" role="status">
            {main.length} meter{main.length === 1 ? "" : "s"} for “{asked}” in {result.region || "the AI resource's region"}, in US dollars per million tokens{others.length ? `; ${others.length} for other models below` : ""}.
          </p>
          {meters(main, "m")}
          {others.length > 0 && (
            <details className="aicf-more-meters">
              <summary>
                Other models in Azure's results ({others.length}): {[...new Set(others.map((it) => modelOf(it.meterName)))].slice(0, 6).join(", ")}
                {new Set(others.map((it) => modelOf(it.meterName))).size > 6 ? "…" : ""}
              </summary>
              {meters(others, "o")}
            </details>
          )}
        </>
      )}
    </Card>
  );
}

export default function Prices({ groups = [], focus }) {
  const group = groups.find((g) => g.id === "ai.prices");
  const admin = useAdmin();
  const work = useAiData(() => aiApi.workloads());
  const saver = useSaver();
  const [dialog, ask] = useConfirm();
  const base = useMemo(() => (group ? group.values.prices : null), [group]);
  const { draft, setDraft, dirty, discard } = useDraft(base);
  const [target, setTarget] = useState(null);
  const [filled, setFilled] = useState(null);
  const [resetting, setResetting] = useState(false);
  const focusKey = focus?.model ? `price:${focus.model}` : null;
  const lit = useReveal(Boolean(draft), focusKey);
  const handled = useRef(null);

  // Opened for a model (Models' “No price”): its row, else a new one with the price list open.
  useEffect(() => {
    if (!draft || !focus?.model || handled.current === focus) return;
    handled.current = focus;
    const i = bestRow(draft, focus.model);
    if (i >= 0) return;
    setDraft((d) => [...d, { ...BLANK, model: focus.model }]);
    setTarget(draft.length);
  }, [focus, draft, setDraft]);

  useEffect(() => {
    if (!filled) return undefined;
    const timer = setTimeout(() => setFilled(null), 1600);
    return () => clearTimeout(timer);
  }, [filled]);

  if (!group || !draft) return <LoadState error={{ message: "the prices are not available to you" }} what="the prices" />;

  const currency = currencyOf(work.data?.currency);
  const catalog = (work.data?.models ?? []).filter((m) => m.enabled && m.deployment);
  const missing = (work.data?.notes ?? []).filter((n) => n.kind === "no-price").map((n) => ({ note: n, model: catalog.find((m) => m.id === n.model) }));
  const covers = (i) => catalog.filter((m) => bestRow(draft, m.model) === i || (bestRow(draft, m.model) < 0 && bestRow(draft, m.deployment) === i));
  const set = (i, patch) => setDraft((d) => d.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const errorRows = new Set(saver.errors.map((e) => Number(/row (\d+)/i.exec(e)?.[1]) - 1).filter((n) => n >= 0));

  function addRow(model = "", label = "") {
    setDraft((d) => [...d, { ...BLANK, model, label }]);
    setTarget(model ? draft.length : null);
    setTimeout(() => document.querySelector(`[data-row="${draft.length}"] input`)?.focus(), 50);
  }
  function removeRow(i) {
    setDraft((d) => d.filter((_r, j) => j !== i));
    if (target === i) setTarget(null);
    else if (target != null && target > i) setTarget(target - 1);
  }
  async function reset() {
    const yes = await ask({
      title: "Back to the starting prices?",
      tone: "danger",
      icon: RotateCcw,
      confirm: "Put them back",
      body: <p>Every price here goes back to Azure's list prices the app started with. Prices entered for the organisation (an Enterprise Agreement's) are lost.</p>,
    });
    if (!yes) return;
    setResetting(true);
    try {
      settingsStore.put(await api.resetSettings("ai.prices"));
      saver.setToast("Back to the starting prices.");
      setTarget(null);
    } catch (e) {
      saver.setErrors(e.errors ?? [e.message]);
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="aicf" data-raw>
      {missing.length > 0 && (
        <div className="aicf-callout is-warn" role="status">
          <TriangleAlert size={15} aria-hidden="true" />
          <div>
            <strong>
              {missing.length === 1 ? "A model has no price" : `${missing.length} models have no price`}: their spend isn't counted.
            </strong>
            <ul className="aicf-notes">
              {missing.map(({ note, model }) => (
                <li key={note.model ?? note.text}>
                  <span>{note.text}</span>
                  {admin && model && (
                    <button type="button" className="btn-secondary btn-small" onClick={() => addRow(model.model || model.deployment, model.label !== model.deployment ? model.label : "")}>
                      <Plus size={13} aria-hidden="true" /> Add its price
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <Card
        icon={ReceiptText}
        title={group.title}
        sub="What each model costs, in US dollars per million tokens, to estimate the spend of every part of the app. A model is matched by the start of its name: gpt-realtime prices gpt-realtime-1.5. Azure's list prices to start with: set the organisation's own."
        actions={
          admin && (
            <>
              {(group.changed?.length > 0 || group.updatedAt) && (
                <button type="button" className="btn-secondary btn-small" disabled={resetting || saver.saving} onClick={reset}>
                  {resetting ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <RotateCcw size={13} aria-hidden="true" />} Back to the starting prices
                </button>
              )}
              <button type="button" className="btn-primary" disabled={draft.length >= 40} onClick={() => addRow()}>
                <Plus size={14} aria-hidden="true" /> Add a price
              </button>
            </>
          )
        }
      >
        <div className="aicf-tablewrap">
          <table className="aicf-prices">
            <caption className="aicf-sr">Prices in US dollars per million tokens</caption>
            <thead>
              <tr>
                <th scope="col">Model and name</th>
                {PRICE_KEYS.map(([key, label]) => (
                  <th key={key} scope="col" className="is-num">
                    {label}
                  </th>
                ))}
                <th scope="col">Source</th>
                <th scope="col">
                  <span className="aicf-sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {draft.map((row, i) => {
                const covered = covers(i);
                const name = row.model || `row ${i + 1}`;
                return (
                  <Fragment key={i}>
                  <tr data-row={i} data-reveal={focus?.model && bestRow(draft, focus.model) === i ? focusKey : undefined} className={`aicf-price${target === i ? " is-target" : ""}${errorRows.has(i) ? " has-error" : ""}${lit && bestRow(draft, focus?.model) === i ? " is-lit" : ""}`}>
                    <td>
                      <div className="aicf-price-model">
                        <input value={row.model} maxLength={64} placeholder="gpt-4.1-mini" spellCheck={false} disabled={!admin} aria-label={`Model of row ${i + 1}`} onChange={(e) => set(i, { model: e.target.value })} />
                        <input value={row.label} maxLength={80} placeholder="Its name" disabled={!admin} aria-label={`Name of ${name}`} onChange={(e) => set(i, { label: e.target.value })} />
                        {covered.length > 0 && (
                          <span className="aicf-covers">
                            {covered.map((m) => (
                              <Chip key={m.id} tone="info" title={`${m.label}: ${m.deployment}`}>
                                {m.label}
                              </Chip>
                            ))}
                          </span>
                        )}
                      </div>
                    </td>
                    {PRICE_KEYS.map(([key, label]) => (
                      <td key={key} className="aicf-num" data-label={label}>
                        <PriceInput value={row[key]} label={`${label} price of ${name}, USD per 1M tokens`} disabled={!admin} filled={filled === `${i}:${key}`} onChange={(v) => set(i, { [key]: v })} />
                      </td>
                    ))}
                    <td>
                      <textarea value={row.source} maxLength={160} rows={2} placeholder="Where the price is from" disabled={!admin} aria-label={`Source of ${name}`} onChange={(e) => set(i, { source: e.target.value.replace(/[\r\n\t]+/g, " ") })} />
                    </td>
                    <td>
                      {admin && (
                        <div className="aicf-row-actions">
                          <button type="button" className="aicf-icon" aria-label={`Find ${name} in Azure's price list`} title="Find in Azure's price list" aria-pressed={target === i} onClick={() => setTarget(target === i ? null : i)}>
                            <SearchCheck size={14} aria-hidden="true" />
                          </button>
                          <button type="button" className="aicf-icon aicf-danger" aria-label={`Remove ${name}`} title="Remove" onClick={() => removeRow(i)}>
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                  {target === i && (
                    <tr className="aicf-price-lookup">
                      <td colSpan={PRICE_KEYS.length + 3}>
                        <Lookup
                          key={i}
                          row={row}
                          index={i}
                          currency={currency}
                          onClose={() => setTarget(null)}
                          onPick={(key, value, source) => {
                            set(i, { [key]: value, source: source.slice(0, 160) });
                            setFilled(`${i}:${key}`);
                          }}
                        />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
              {!draft.length && (
                <tr>
                  <td colSpan={PRICE_KEYS.length + 3}>
                    <p className="aicf-empty">
                      <CircleAlert size={15} aria-hidden="true" /> No price: no spend is counted. Add one, or go back to the starting prices.
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="aicf-muted">Cached input: input Azure served from its cache (empty or 0: the input price). Output includes a reasoning model's thinking. Audio: what callers say and what the agents say on Voice Live.</p>
      </Card>

      <SaveBar
        admin={admin}
        dirty={dirty}
        saving={saver.saving}
        errors={saver.errors}
        toast={saver.toast}
        changes="Unsaved changes to the prices"
        saved={savedLine(group)}
        onSave={() => {
          // As the server keeps them: trimmed, so the saved prices and the form agree.
          const prices = draft.map((r) => ({ ...r, model: r.model.trim(), label: r.label.trim(), source: r.source.trim() }));
          setDraft(prices);
          saver.save([["ai.prices", { prices }]]);
        }}
        onDiscard={() => {
          discard();
          setTarget(null);
          saver.setErrors([]);
        }}
      />
      {dialog}
    </div>
  );
}
