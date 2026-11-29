import { useCallback, useEffect, useState } from "react";
import { ExternalLink, FileText, Globe, Library, LoaderCircle, Plus, RefreshCw, Search, Settings2, StickyNote, Trash2, Users } from "lucide-react";
import { api } from "../../api.js";
import { ago, Note, plural, useAgentic } from "./agenticKit.jsx";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";
import "./agentic.css";
import "./knowledgeSources.css";

/**
 * Knowledge sources: the websites, documents and notes the agents learn from, indexed in Azure AI Search. The full view
 * (Admin) adds, refreshes, re-scopes and removes them and tries a question; the compact one (Agent Knowledge) lists them.
 * Only people with the "Knowledge sources" permission manage them; the server enforces it on every change.
 */

const KIND_ICON = { website: Globe, file: FileText, text: StickyNote };
const KIND_LABEL = { website: "Website", file: "Document", text: "Note" };
const AUDIENCE_LABEL = { internal: "Internal", public: "Customer-facing" };
const STATUS = { indexing: ["is-info", "Reading"], ready: ["is-ok", "Ready"], failed: ["is-bad", "Failed"] };
const PAGES = [1, 3, 5, 8, 12, 20];

const where = (s) => (s.kind === "website" ? s.url?.replace(/^https?:\/\//, "") : s.kind === "file" ? `${s.fileName}${s.fileType ? ` · ${s.fileType}` : ""}` : s.description || "Written in the console");

function base64Of(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(new Error("The file could not be read"));
    reader.readAsDataURL(file);
  });
}

function StatusBadge({ status }) {
  const [tone, label] = STATUS[status] ?? ["is-muted", status];
  return (
    <span className={`aur-badge ${tone}`}>
      {status === "indexing" && <LoaderCircle size={11} className="spin" aria-hidden="true" />} {label}
    </span>
  );
}

function SourceDetail({ id }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api.knowledgeSource(id).then(setDetail, (e) => setError(e.message));
  }, [id]);
  if (error) return <Note tone="bad">{error}</Note>;
  if (!detail) return <div className="ks-detail aur-muted">Loading…</div>;
  return (
    <div className="ks-detail" data-raw>
      {detail.pages.length > 0 && (
        <div className="ks-pages">
          <span className="ag-label">Read from</span>
          <ul>
            {detail.pages.slice(0, 20).map((p) => (
              <li key={`${p.url ?? ""}${p.title}`}>
                {p.url ? (
                  <a href={p.url} target="_blank" rel="noreferrer">
                    {p.title} <ExternalLink size={11} aria-hidden="true" />
                  </a>
                ) : (
                  <span>{p.title}</span>
                )}
                <small>
                  {plural(p.passages, "passage")} · {Math.round(p.chars / 100) / 10}k characters
                </small>
              </li>
            ))}
          </ul>
        </div>
      )}
      {detail.skipped?.length > 0 && <p className="aur-muted ks-small">Not read: {detail.skipped.slice(0, 6).join("; ")}</p>}
      {detail.preview[0] && (
        <div>
          <span className="ag-label">What the agents read</span>
          <pre className="ks-preview">{detail.preview[0].text}</pre>
        </div>
      )}
    </div>
  );
}

function SourceRow({ s, canManage, busy, onAct }) {
  const [open, setOpen] = useState(false);
  const Icon = KIND_ICON[s.kind] ?? FileText;
  return (
    <article className={`ks-source is-${s.status}`}>
      <span className="ks-kind" aria-hidden="true">
        <Icon size={16} />
      </span>
      <div className="ks-main">
        <div className="ks-title">
          <strong data-raw>{s.name}</strong>
          <span className={`aur-badge ${s.audience === "public" ? "is-info" : "is-muted"}`}>{AUDIENCE_LABEL[s.audience]}</span>
          <StatusBadge status={s.status} />
        </div>
        <div className="ks-meta">
          <span>{KIND_LABEL[s.kind]}</span>
          <span className="ks-where" data-raw title={where(s)}>
            {where(s)}
          </span>
          {s.passages > 0 && <span>{plural(s.passages, "passage")}{s.pages.length > 1 ? ` from ${plural(s.pages.length, "page")}` : ""}</span>}
          {s.refreshedAt && <span>read {ago(s.refreshedAt)}</span>}
          {s.autoRefresh && <span>read again daily</span>}
          <span>added by {s.addedBy?.name ?? "someone"}</span>
        </div>
        {s.error && <p className="ks-error">{s.error}</p>}
        {s.warnings.map((w) => (
          <p key={w} className="ks-warn">
            {w}
          </p>
        ))}
        <div className="ks-actions">
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? "Hide" : "Details"}
          </button>
          {canManage && (
            <>
              <button type="button" className="aur-btn is-ghost is-small" data-perm="knowledge.manage" disabled={busy || s.status === "indexing"} onClick={() => onAct("refresh", s)} title={s.kind === "website" ? "Read the website again" : "Write it to the index again"}>
                <RefreshCw size={13} aria-hidden="true" /> Refresh
              </button>
              <button type="button" className="aur-btn is-ghost is-small" data-perm="knowledge.manage" disabled={busy || s.status === "indexing"} onClick={() => onAct("audience", s)} title={s.audience === "public" ? "Keep it for staff-facing tools only" : "Let the customer-facing agents use it too"}>
                <Users size={13} aria-hidden="true" /> {s.audience === "public" ? "Make internal" : "Make customer-facing"}
              </button>
              <button type="button" className="aur-btn is-ghost is-small ks-danger" data-perm="knowledge.manage" disabled={busy} onClick={() => onAct("remove", s)}>
                <Trash2 size={13} aria-hidden="true" /> Remove
              </button>
            </>
          )}
        </div>
        {open && <SourceDetail id={s.id} />}
      </div>
    </article>
  );
}

function AddSource({ data, onAdded }) {
  const [kind, setKind] = useState("website");
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [pages, setPages] = useState(data.limits.defaultPages);
  const [daily, setDaily] = useState(true);
  const [audience, setAudience] = useState("internal");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const ready = kind === "website" ? /^https?:\/\/\S+\.\S+/.test(url.trim()) : kind === "file" ? Boolean(file) : text.trim().length >= 40;

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      let body = { kind, name: name.trim(), audience };
      if (kind === "website") body = { ...body, url: url.trim(), maxPages: pages, autoRefresh: daily };
      else if (kind === "text") body = { ...body, text };
      else {
        if (file.size > data.limits.fileMb * 1048576) throw new Error(`Files can be up to ${data.limits.fileMb} MB`);
        body = { ...body, fileName: file.name, content: await base64Of(file) };
      }
      await api.addKnowledgeSource(body);
      setUrl("");
      setName("");
      setText("");
      setFile(null);
      onAdded();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="aur-card">
      <header className="aur-card-head">
        <Plus size={17} />
        <h2>Add a source</h2>
      </header>
      <form className="aur-card-body ag-form" onSubmit={submit}>
        <div className="aur-tabs" role="tablist" aria-label="Kind of source">
          {Object.entries(KIND_LABEL).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={kind === key} onClick={() => setKind(key)}>
              {label}
            </button>
          ))}
        </div>
        {kind === "website" && (
          <>
            <label className="ag-field">
              <span className="ag-label">Address</span>
              <input className="ag-input" type="url" placeholder="https://www.example.com/services" value={url} onChange={(e) => setUrl(e.target.value)} />
            </label>
            <div className="ag-form-row">
              <label className="ag-field">
                <span className="ag-label">Pages to read</span>
                <select className="ag-select" value={pages} onChange={(e) => setPages(Number(e.target.value))}>
                  {PAGES.filter((n) => n <= data.limits.pages).map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? "This page only" : `Up to ${n} pages`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ks-check">
                <input type="checkbox" checked={daily} onChange={(e) => setDaily(e.target.checked)} /> Read again daily
              </label>
            </div>
          </>
        )}
        {kind === "file" && (
          <label className="ag-field">
            <span className="ag-label">File</span>
            <input className="ag-input ks-file" type="file" accept={data.limits.types.map((t) => `.${t}`).join(",")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <small className="aur-muted ks-small">
              PDF, Word, PowerPoint, Excel, images, HTML, text, Markdown, CSV or JSON, up to {data.limits.fileMb} MB.{data.limits.readsDocuments ? " Azure AI Document Intelligence reads documents and images." : " Only text files can be read here: Document Intelligence is not connected."}
            </small>
          </label>
        )}
        {kind === "text" && (
          <label className="ag-field">
            <span className="ag-label">Note</span>
            <textarea className="ag-textarea ks-note" placeholder="Facts, rules or answers the agents should know, in plain words." value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        )}
        {kind === "text" && (
          <DemoText
            texts={DEMO.knowledgeNote}
            disabled={busy}
            onFill={(note, item) => {
              setText(note);
              setName(item.name);
            }}
          />
        )}
        <label className="ag-field">
          <span className="ag-label">Name (optional)</span>
          <input className="ag-input" value={name} maxLength={80} placeholder={kind === "website" ? "The site's name" : kind === "file" ? "The file's name" : "A short title"} onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset className="ks-audience">
          <legend className="ag-label">Who may use it</legend>
          {Object.entries(data.audiences).map(([key, label]) => (
            <label key={key} className={audience === key ? "is-on" : undefined}>
              <input type="radio" name="ks-audience" value={key} checked={audience === key} onChange={() => setAudience(key)} />
              <span>
                <strong>{AUDIENCE_LABEL[key]}</strong>
                <small>{label.replace(/^[^:]+:\s*/, "")}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {problem && <Note tone="bad">{problem}</Note>}
        <div className="aur-actions">
          <button type="submit" className="aur-btn" data-perm="knowledge.manage" disabled={busy || !ready}>
            {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />} {kind === "file" ? "Upload and index" : "Read and index"}
          </button>
        </div>
      </form>
    </section>
  );
}

function TrySearch() {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const run = async (event) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      setResult(await api.searchKnowledgeSources(query));
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="aur-card">
      <header className="aur-card-head">
        <Search size={17} />
        <h2>Try a question</h2>
        <span className="aur-card-sub">The passages the agents would read</span>
      </header>
      <div className="aur-card-body ag-form">
        <form className="ks-search" onSubmit={run}>
          <input className="ag-input" value={query} placeholder="What does the service level guarantee?" onChange={(e) => setQuery(e.target.value)} />
          <button type="submit" className="aur-btn is-small" disabled={busy || query.trim().length < 3}>
            {busy ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Search size={13} aria-hidden="true" />} Search
          </button>
        </form>
        <DemoText texts={DEMO.knowledgeQuestion} disabled={busy} onFill={setQuery} />
        {problem && <Note tone="bad">{problem}</Note>}
        {result && (
          <ol className="ks-hits" data-raw>
            {result.hits.length ? (
              result.hits.map((h, i) => (
                <li key={`${h.title}-${i}`}>
                  <div className="ks-hit-head">
                    <span className={`aur-badge ${h.from ? "is-info" : "is-muted"}`}>{h.from ? `Source · ${h.from.name}` : h.kind}</span>
                    {h.from?.url && (
                      <a href={h.from.url} target="_blank" rel="noreferrer" aria-label="Open the page">
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                  <strong>{h.title}</strong>
                  <p>{h.text.slice(0, 260)}{h.text.length > 260 ? "…" : ""}</p>
                </li>
              ))
            ) : (
              <li className="aur-empty">Nothing matches.</li>
            )}
          </ol>
        )}
      </div>
    </section>
  );
}

export default function KnowledgeSources({ variant = "full", onManage = null }) {
  const load = useCallback(() => api.knowledgeSources(), []);
  const { data, error, refresh } = useAgentic("knowledge", load, { every: 20_000 });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const reading = Boolean(data?.sources.some((s) => s.status === "indexing"));
  // While a source is being read, its progress shows within seconds.
  useEffect(() => {
    if (!reading) return undefined;
    const timer = setInterval(refresh, 2500);
    return () => clearInterval(timer);
  }, [reading, refresh]);

  const act = async (what, s) => {
    if (what === "remove" && !window.confirm(`Remove “${s.name}”? Its ${plural(s.passages, "passage")} leave Azure AI Search and the agents stop using it.`)) return;
    setBusy(true);
    setProblem(null);
    try {
      if (what === "refresh") await api.refreshKnowledgeSource(s.id);
      else if (what === "audience") await api.updateKnowledgeSource(s.id, { audience: s.audience === "public" ? "internal" : "public" });
      else await api.removeKnowledgeSource(s.id);
      await refresh();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) return <Note tone="bad">{error}</Note>;
  if (!data) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Loading the knowledge sources…</div>;
  const { stats } = data;

  if (variant === "compact") {
    return (
      <section className="aur-card ks-compact">
        <header className="aur-card-head">
          <Library size={17} />
          <h2>Knowledge sources</h2>
          {data.canManage && onManage && (
            <div className="aur-actions">
              <button type="button" className="aur-btn is-ghost is-small" onClick={onManage}>
                <Settings2 size={13} aria-hidden="true" /> Manage
              </button>
            </div>
          )}
        </header>
        <div className="aur-card-body ag-stack">
          <div className="ks-figures">
            <span>
              <strong>{stats.ready}</strong> ready
            </span>
            <span>
              <strong>{stats.passages.toLocaleString("en-US")}</strong> passages
            </span>
            <span>
              <strong>{stats.public}</strong> customer-facing
            </span>
          </div>
          {data.sources.length ? (
            <ul className="ks-list">
              {data.sources.slice(0, 6).map((s) => {
                const Icon = KIND_ICON[s.kind] ?? FileText;
                return (
                  <li key={s.id}>
                    <Icon size={14} aria-hidden="true" />
                    <span className="ks-list-name" data-raw>
                      {s.name}
                    </span>
                    <span className="aur-muted">{s.passages ? plural(s.passages, "passage") : ""}</span>
                    <StatusBadge status={s.status} />
                  </li>
                );
              })}
              {data.sources.length > 6 && <li className="aur-muted">and {data.sources.length - 6} more</li>}
            </ul>
          ) : (
            <div className="aur-empty">{data.canManage ? "No sources yet: add websites, documents and notes for the agents to read." : "No sources yet. Administrators add them in Admin › Knowledge sources."}</div>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="ks">
      <div className="ks-kpis">
        <div>
          <span className="ag-label">Sources ready</span>
          <strong>{stats.ready}</strong>
          <small>{stats.sources > stats.ready ? `${stats.sources - stats.ready} being read or failed` : "all read"}</small>
        </div>
        <div>
          <span className="ag-label">Passages indexed</span>
          <strong>{stats.passages.toLocaleString("en-US")}</strong>
          <small data-raw>Azure AI Search · {data.limits.index}</small>
        </div>
        <div>
          <span className="ag-label">Customer-facing</span>
          <strong>{stats.public}</strong>
          <small>phone, WhatsApp, SMS and email agents</small>
        </div>
        <div>
          <span className="ag-label">Internal</span>
          <strong>{stats.internal}</strong>
          <small>Ask, the AI Orchestrator, staff work</small>
        </div>
      </div>
      {!data.canManage && <Note>You can see the sources the agents read. Adding, refreshing or removing them needs the Knowledge sources permission (Global Administrator).</Note>}
      {problem && <Note tone="bad">{problem}</Note>}
      <div className="ks-grid">
        <section className="aur-card ks-sources">
          <header className="aur-card-head">
            <Library size={17} />
            <h2>Sources</h2>
            <span className="aur-card-sub">{stats.otherEditions ? `${plural(stats.otherEditions, "source")} of other editions kept aside` : "This edition's sources"}</span>
          </header>
          <div className="aur-card-body ag-stack">
            {data.sources.length ? data.sources.map((s) => <SourceRow key={s.id} s={s} canManage={data.canManage} busy={busy} onAct={act} />) : <div className="aur-empty">No sources yet. Add a website, a document or a note: the agents cite it in their answers.</div>}
          </div>
        </section>
        <div className="ag-stack ks-side">
          {data.canManage && <AddSource data={data} onAdded={refresh} />}
          <TrySearch />
        </div>
      </div>
    </div>
  );
}
