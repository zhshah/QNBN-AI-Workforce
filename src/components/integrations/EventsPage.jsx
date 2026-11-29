import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, Check, CirclePause, CirclePlay, Copy, ExternalLink, FileJson, Layers, Link2, LoaderCircle, Radio, Search, Send, Workflow, X } from "lucide-react";
import { useLive } from "../../api.js";
import { HUB_SECTIONS, MISSION_ID, clockOf, eventsApi, eventsHandoff, sinceOf } from "./eventsApi.js";
import "./EventsPage.css";

/**
 * Integration Hub › Events: every module's notable moments as typed events. The live stream (newest first, paused at
 * will, filtered by module, type or words; an event opens on its envelope, with the rest of its mission's events), and
 * the catalog of event types with their fields and a sample: what designed processes start on and what outside systems
 * subscribe to (Outbound webhooks).
 */

const KEEP = 500;

function CopyButton({ value, label }) {
  const [done, setDone] = useState(false);
  const copy = () =>
    navigator.clipboard
      ?.writeText(value)
      .then(() => {
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      })
      .catch(() => {});
  return (
    <button type="button" className="evp-icon" onClick={copy} aria-label={label} title={label}>
      {done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
  );
}

const moduleOfType = (moduleOf, type) => moduleOf.get(type) ?? String(type ?? "").split(".")[0];
const who = (party) => (party?.name ? `${party.name}${party.kind ? ` (${party.kind === "agent" ? "AI agent" : party.kind})` : ""}` : null);

/** One event, opened: its facts, its envelope as JSON, and the rest of its mission's events. */
function EventDetail({ id, known, onClose, onOpen, onOpenMission }) {
  const [event, setEvent] = useState(known?.data !== undefined ? known : null);
  const [error, setError] = useState(null);
  const [story, setStory] = useState(null);
  const panel = useRef(null);

  useEffect(() => {
    setError(null);
    if (known?.data !== undefined) return setEvent(known);
    setEvent(null);
    let live = true;
    eventsApi.event(id).then(
      (r) => live && setEvent(r.event),
      (e) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [id, known]);
  const correlationId = event?.correlationId ?? null;
  useEffect(() => {
    if (!correlationId) return setStory(null);
    let live = true;
    eventsApi.recent({ correlationId, limit: 100 }).then(
      (r) => live && setStory(r.events.toReversed()),
      () => live && setStory([]),
    );
    return () => {
      live = false;
    };
  }, [correlationId]);
  useEffect(() => panel.current?.focus(), [id]);

  const json = event ? JSON.stringify(event, null, 2) : "";
  return (
    <aside className="evp-detail aur-card" aria-label="The event" tabIndex={-1} ref={panel} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <header className="evp-detail-head">
        <FileJson size={16} aria-hidden="true" />
        <code>{event?.type ?? known?.type ?? id}</code>
        <button type="button" className="evp-icon" onClick={onClose} aria-label="Close the event" title="Close (Esc)">
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      {error && <p className="evp-note is-bad">{error}</p>}
      {!event && !error && (
        <p className="evp-note">
          <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the event…
        </p>
      )}
      {event && (
        <>
          <p className="evp-detail-summary">{event.summary}</p>
          <dl className="evp-facts">
            <dt>When</dt>
            <dd>
              {clockOf(event.occurredAt)} · {sinceOf(event.occurredAt)}
            </dd>
            <dt>From</dt>
            <dd>{event.source}</dd>
            {event.subject?.name || event.subject?.id ? (
              <>
                <dt>About</dt>
                <dd>{[event.subject.kind, event.subject.name ?? event.subject.id].filter(Boolean).join(": ")}</dd>
              </>
            ) : null}
            {who(event.actor) && (
              <>
                <dt>Done by</dt>
                <dd>{who(event.actor)}</dd>
              </>
            )}
            {correlationId && (
              <>
                <dt>Mission</dt>
                <dd>
                  <code>{correlationId}</code>
                </dd>
              </>
            )}
            {event.causationId && (
              <>
                <dt>Caused by</dt>
                <dd>
                  <button type="button" className="link-button" onClick={() => onOpen(event.causationId)}>
                    <code>{event.causationId.slice(0, 15)}…</code>
                  </button>
                </dd>
              </>
            )}
          </dl>
          <div className="evp-json">
            <div className="evp-json-head">
              <span>The envelope</span>
              <CopyButton value={json} label="Copy the event's JSON" />
            </div>
            <pre tabIndex={0} aria-label="The event's JSON">
              {json}
            </pre>
          </div>
          {correlationId && (
            <section className="evp-story" aria-label="This mission's events">
              <header>
                <Link2 size={14} aria-hidden="true" />
                <b>{MISSION_ID.test(correlationId) ? `Mission ${correlationId}` : correlationId}: its events</b>
                {MISSION_ID.test(correlationId) && (
                  <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenMission(correlationId)}>
                    <ExternalLink size={13} aria-hidden="true" /> Open the mission
                  </button>
                )}
              </header>
              {!story ? (
                <p className="evp-note">
                  <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading its events…
                </p>
              ) : (
                <ol>
                  {story.map((e) => (
                    <li key={e.id} className={e.id === event.id ? "is-here" : undefined}>
                      <button type="button" onClick={() => onOpen(e.id)} aria-current={e.id === event.id ? "true" : undefined}>
                        <time>{clockOf(e.occurredAt)}</time>
                        <code>{e.type}</code>
                        <span>{e.summary}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </>
      )}
    </aside>
  );
}

function Stream({ catalog, moduleOf, onOpenMission }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [paused, setPaused] = useState(false);
  const [missed, setMissed] = useState(0);
  const [module, setModule] = useState("");
  const [type, setType] = useState("");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState(null);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  const load = useCallback(
    () =>
      eventsApi
        .recent({ limit: 300 })
        .then(
          (r) => {
            setEvents(r.events);
            setMissed(0);
            setError(null);
          },
          (e) => setError(e.message),
        )
        .finally(() => setLoading(false)),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  // The live push carries each event's headline; opening one reads its envelope.
  const onEvent = useCallback((message) => {
    const e = message?.event;
    if (!e?.id) return;
    if (pausedRef.current) return setMissed((n) => n + 1);
    setEvents((list) => (list.some((x) => x.id === e.id) ? list : [e, ...list].slice(0, KEEP)));
  }, []);
  useLive("platform.event", onEvent);
  const onResync = useCallback(() => !pausedRef.current && load(), [load]);
  useLive("resync", onResync);

  const resume = () => {
    setPaused(false);
    if (missed) load();
  };
  const modules = useMemo(() => [...new Set(catalog.map((t) => t.module))].sort((a, b) => a.localeCompare(b)), [catalog]);
  const types = useMemo(() => catalog.filter((t) => !module || t.module === module), [catalog, module]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((e) => (!module || moduleOfType(moduleOf, e.type) === module) && (!type || e.type === type) && (!q || [e.type, e.summary, e.source, e.correlationId, e.id].some((v) => String(v ?? "").toLowerCase().includes(q))));
  }, [events, module, type, query, moduleOf]);
  const opened = openId ? (events.find((e) => e.id === openId) ?? null) : null;

  return (
    <div className={`evp-stream${openId ? " has-detail" : ""}`}>
      <section className="aur-card evp-list-card" aria-label="The live stream">
        <div className="evp-filters">
          <label className="evp-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the summaries, types and mission IDs" aria-label="Search the events" />
          </label>
          <select value={module} onChange={(e) => (setModule(e.target.value), setType(""))} aria-label="Module">
            <option value="">Every module</option>
            {modules.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Event type">
            <option value="">Every type</option>
            {types.map((t) => (
              <option key={t.type} value={t.type}>
                {t.title} ({t.type})
              </option>
            ))}
          </select>
          <button type="button" className={`aur-btn is-small ${paused ? "" : "is-ghost"}`} onClick={() => (paused ? resume() : setPaused(true))} aria-pressed={paused}>
            {paused ? <CirclePlay size={14} aria-hidden="true" /> : <CirclePause size={14} aria-hidden="true" />}
            {paused ? `Resume${missed ? ` (${missed} new)` : ""}` : "Pause"}
          </button>
        </div>
        <p className="evp-status" role="status">
          {paused ? (
            <>
              <CirclePause size={13} aria-hidden="true" /> Paused: new events wait{missed ? ` (${missed} so far)` : ""}
            </>
          ) : (
            <>
              <Radio size={13} className="evp-live" aria-hidden="true" /> Live · {shown.length === events.length ? `${events.length} events` : `${shown.length} of ${events.length} events`}
            </>
          )}
        </p>
        {error && <p className="evp-note is-bad">Could not read the events: {error}</p>}
        {loading ? (
          <p className="evp-note">
            <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the events…
          </p>
        ) : (
          <ol className="evp-rows">
            {shown.map((e) => (
              <li key={e.id}>
                <button type="button" className={`evp-row${openId === e.id ? " is-open" : ""}`} aria-pressed={openId === e.id} onClick={() => setOpenId(openId === e.id ? null : e.id)}>
                  <time dateTime={e.occurredAt}>{clockOf(e.occurredAt)}</time>
                  <code className="evp-type">{e.type}</code>
                  <span className="evp-summary">{e.summary}</span>
                  <span className="evp-meta">
                    {moduleOfType(moduleOf, e.type)}
                    {e.correlationId ? ` · ${e.correlationId}` : ""}
                  </span>
                </button>
              </li>
            ))}
            {!shown.length && <li className="evp-empty">{events.length ? "No event matches the filters." : "No events yet: missions, messages, calls and alarms publish them as they happen."}</li>}
          </ol>
        )}
      </section>
      {openId && <EventDetail id={openId} known={opened} onClose={() => setOpenId(null)} onOpen={setOpenId} onOpenMission={onOpenMission} />}
    </div>
  );
}

function TypeCard({ t, onUse, onSend }) {
  const sample = JSON.stringify(t.sample ?? {}, null, 2);
  return (
    <article className="evp-card" aria-labelledby={`evp-${t.type}`}>
      <header>
        <div>
          <b id={`evp-${t.type}`}>{t.title}</b>
          <code>{t.type}</code>
        </div>
        <span className={`aur-badge ${t.count ? "is-info" : "is-muted"}`} title="Since the platform started">
          {t.count ? `${t.count.toLocaleString("en-US")} · last ${sinceOf(t.last)}` : "None yet"}
        </span>
      </header>
      {t.description && <p>{t.description}</p>}
      {t.dropped > 0 && <p className="evp-note is-warn">{t.dropped.toLocaleString("en-US")} held back: more than 240 a minute, or a loop between processes</p>}
      {t.fields.length > 0 && (
        <table className="evp-fields">
          <caption className="evp-sr">Its fields</caption>
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">What it is</th>
              <th scope="col">Type</th>
            </tr>
          </thead>
          <tbody>
            {t.fields.map((f) => (
              <tr key={f.key}>
                <td>
                  <code>{f.key}</code>
                </td>
                <td>{f.label}</td>
                <td>{f.type}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <details className="evp-sample">
        <summary>A sample of its data</summary>
        <div className="evp-json">
          <div className="evp-json-head">
            <span>data</span>
            <CopyButton value={sample} label={`Copy the sample of ${t.type}`} />
          </div>
          <pre tabIndex={0}>{sample}</pre>
        </div>
      </details>
      <footer>
        <button type="button" className="aur-btn is-ghost is-small" onClick={() => onUse(t.type)} data-perm="designer.processes">
          <Workflow size={13} aria-hidden="true" /> Use it in a process
        </button>
        <button type="button" className="aur-btn is-ghost is-small" onClick={() => onSend(t.type)} data-perm="*">
          <Send size={13} aria-hidden="true" /> Send it to a webhook
        </button>
      </footer>
    </article>
  );
}

function Catalog({ catalog, onUse, onSend }) {
  const [query, setQuery] = useState("");
  const [module, setModule] = useState("");
  const modules = useMemo(() => [...new Set(catalog.map((t) => t.module))].sort((a, b) => a.localeCompare(b)), [catalog]);
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map();
    for (const t of catalog) {
      if (module && t.module !== module) continue;
      if (q && ![t.type, t.title, t.description, ...t.fields.map((f) => `${f.key} ${f.label}`)].some((v) => String(v ?? "").toLowerCase().includes(q))) continue;
      map.set(t.module, [...(map.get(t.module) ?? []), t]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [catalog, query, module]);
  return (
    <div className="evp-catalog">
      <div className="evp-filters">
        <label className="evp-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the event types and their fields" aria-label="Search the event types" />
        </label>
        <select value={module} onChange={(e) => setModule(e.target.value)} aria-label="Module">
          <option value="">Every module</option>
          {modules.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>
      {groups.map(([name, types]) => (
        <section key={name} className="evp-module" aria-label={name}>
          <h3>
            <Layers size={15} aria-hidden="true" /> {name}
            <small>
              {types.length} type{types.length === 1 ? "" : "s"}
            </small>
          </h3>
          <div className="evp-cards">
            {types.map((t) => (
              <TypeCard key={t.type} t={t} onUse={onUse} onSend={onSend} />
            ))}
          </div>
        </section>
      ))}
      {!groups.length && <p className="evp-note">No event type matches.</p>}
    </div>
  );
}

const TABS = [
  { id: "stream", label: "Live stream", icon: Radio },
  { id: "catalog", label: "Event types", icon: Layers },
];

export default function EventsPage({ onNavigate, onOpenWorkflow = null }) {
  const [tab, setTab] = useState("stream");
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState(null);
  const tabs = useRef([]);
  const loadCatalog = useCallback(
    () =>
      eventsApi.catalog().then(
        (r) => {
          setCatalog(r.types);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);
  // The counts move as events arrive: the catalog is read again when its page is opened.
  useEffect(() => {
    if (tab === "catalog") loadCatalog();
  }, [tab, loadCatalog]);
  const moduleOf = useMemo(() => new Map((catalog ?? []).map((t) => [t.type, t.module])), [catalog]);
  const total = useMemo(() => (catalog ?? []).reduce((n, t) => n + (t.count ?? 0), 0), [catalog]);

  const openMission = (id) => (onOpenWorkflow ? onOpenWorkflow(id) : onNavigate?.("operations", "ledger"));
  const useInProcess = (type) => {
    eventsHandoff.set({ process: { trigger: type } });
    onNavigate?.("designer", "scenarios");
  };
  const sendToWebhook = (type) => {
    eventsHandoff.set({ webhook: { events: [type] } });
    onNavigate?.("integrations", HUB_SECTIONS.webhooks);
  };
  const onTabKey = (e, index) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (index + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
    setTab(TABS[next].id);
    tabs.current[next]?.focus();
  };

  return (
    <div className="evp">
      <header className="aur-card evp-head">
        <span className="evp-head-mark" aria-hidden="true">
          <Activity size={22} />
        </span>
        <div>
          <h2>Platform events</h2>
          <p>Every module's notable moments as typed events: designed processes start on them, outside systems subscribe to them, and a mission's events read as one story.</p>
        </div>
        <div className="evp-kpis">
          <span>
            <strong>{catalog ? catalog.length : "–"}</strong> event types
          </span>
          <span>
            <strong>{catalog ? total.toLocaleString("en-US") : "–"}</strong> since the platform started
          </span>
        </div>
      </header>
      <div className="evp-tabs" role="tablist" aria-label="Platform events">
        {TABS.map((t, i) => (
          <button key={t.id} ref={(el) => (tabs.current[i] = el)} type="button" role="tab" id={`evp-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`evp-panel-${t.id}`} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)} onKeyDown={(e) => onTabKey(e, i)}>
            <t.icon size={14} aria-hidden="true" /> {t.label}
          </button>
        ))}
      </div>
      {error && !catalog && <p className="evp-note is-bad">Could not read the event types: {error}</p>}
      {!catalog && !error && (
        <p className="evp-note">
          <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the event types…
        </p>
      )}
      {catalog && (
        <div role="tabpanel" id={`evp-panel-${tab}`} aria-labelledby={`evp-tab-${tab}`}>
          {tab === "stream" ? <Stream catalog={catalog} moduleOf={moduleOf} onOpenMission={openMission} /> : <Catalog catalog={catalog} onUse={useInProcess} onSend={sendToWebhook} />}
        </div>
      )}
    </div>
  );
}
