import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Clock3, Film, Info, KeyRound, LibraryBig, Lightbulb, Link2, PlayCircle, Printer, Search, TriangleAlert, X } from "lucide-react";
import FilmPlayer from "./FilmPlayer.jsx";
import { FILM, clock, sectionAt } from "./film.js";
import { PARTS, SECTIONS } from "./content.js";
import { useBranding } from "../../branding.jsx";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";
import "./docs.css";

const NOTE = {
  tip: { icon: Lightbulb, label: "Tip" },
  info: { icon: Info, label: "Good to know" },
  warn: { icon: TriangleAlert, label: "Watch out" },
  key: { icon: KeyRound, label: "Key point" },
};
const MAX_HITS = 600;
// A tutorial is titled as one: "Tutorial: …" in a version's part, "3 · …" in Tutorials.
const TUTORIAL_COUNT = SECTIONS.filter((s) => /^(Tutorial\b|\d+ ·)/.test(s.title)).length;

/** **bold**, *emphasis* and `code` in the manual's text, rendered as elements (never as HTML). */
function Rich({ text }) {
  return String(text ?? "")
    .split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s](?:[^*]*[^*\s])?\*)/)
    .map((part, i) => {
      if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
      if (/^`[^`]+`$/.test(part)) return <code key={i}>{part.slice(1, -1)}</code>;
      if (/^\*[^*].*\*$/.test(part)) return <em key={i}>{part.slice(1, -1)}</em>;
      return part;
    });
}

function Copy({ text }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="docs-code-copy"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          },
          () => {},
        )
      }
      aria-label="Copy the command"
      title="Copy"
    >
      {done ? <Check size={13} aria-hidden="true" /> : "Copy"}
    </button>
  );
}

function Block({ b, onOpen, canOpen }) {
  switch (b.t) {
    case "p":
      return (
        <p className="docs-p">
          <Rich text={b.text} />
        </p>
      );
    case "h":
      return <h4 className="docs-h">{b.text}</h4>;
    case "ul":
    case "ol": {
      const Tag = b.t;
      return (
        <Tag className="docs-list">
          {b.items.map((item) => (
            <li key={item}>
              <Rich text={item} />
            </li>
          ))}
        </Tag>
      );
    }
    case "steps":
      return (
        <ol className="docs-steps">
          {b.items.map((s, i) => (
            <li key={s.title}>
              <span className="docs-step-no" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <strong className="docs-step-title">{s.title}</strong>
                <p>
                  <Rich text={s.text} />
                </p>
              </div>
            </li>
          ))}
        </ol>
      );
    case "table":
      return (
        <div className="docs-table-wrap">
          <table className="docs-table">
            <thead>
              <tr>
                {b.cols.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row) => (
                <tr key={row.join("|")}>
                  {row.map((cell, i) => (i === 0 ? <th key={i} scope="row"><Rich text={cell} /></th> : <td key={i}><Rich text={cell} /></td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "note": {
      const kind = NOTE[b.tone] ?? NOTE.info;
      const Icon = kind.icon;
      return (
        <aside className={`docs-note tone-${b.tone}`}>
          <Icon size={17} aria-hidden="true" />
          <div>
            <strong className="docs-note-title">{b.title ?? kind.label}</strong>
            <p>
              <Rich text={b.text} />
            </p>
          </div>
        </aside>
      );
    }
    case "cards":
      return (
        <div className="docs-cards">
          {b.items.map((c) => (
            <div key={c.title} className="docs-card">
              {c.tag && <span className="docs-card-tag">{c.tag}</span>}
              <strong className="docs-card-title">{c.title}</strong>
              <p>
                <Rich text={c.text} />
              </p>
            </div>
          ))}
        </div>
      );
    case "flow":
      return (
        <ol className="docs-flow" style={{ "--n": b.items.length }}>
          {b.items.map((f, i) => (
            <li key={f.title}>
              <span className="docs-flow-no">{i + 1}</span>
              <strong>{f.title}</strong>
              {f.sub && <small>{f.sub}</small>}
            </li>
          ))}
        </ol>
      );
    case "dl":
      return (
        <dl className="docs-dl">
          {b.items.map(([term, text]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>
                <Rich text={text} />
              </dd>
            </div>
          ))}
        </dl>
      );
    case "code":
      return (
        <div className="docs-code">
          <pre>
            <code>{b.text}</code>
          </pre>
          <Copy text={b.text} />
        </div>
      );
    case "meta":
      return (
        <dl className="docs-meta">
          {b.items.map(([label, text]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <Rich text={text} />
              </dd>
            </div>
          ))}
        </dl>
      );
    case "go": {
      const items = b.items.filter((g) => canOpen(g.view));
      if (!items.length) return null;
      return (
        <div className="docs-go">
          {items.map((g) => (
            <button key={g.label} type="button" className="btn-secondary btn-small" onClick={() => onOpen(g.view, g.section)}>
              {g.label} <ArrowRight size={13} aria-hidden="true" />
            </button>
          ))}
        </div>
      );
    }
    default:
      return null;
  }
}

/** The parts and their sections; memoised, so scrolling and typing in the search do not redraw the whole manual. */
const Manual = memo(function Manual({ matches, copied, canOpen, onOpen, onWatch, onCopy }) {
  return PARTS.map((part) => (
    <div key={part.id} className="docs-part">
      <header className="docs-part-head">
        <span>Part {part.n}</span>
        <h2>{part.title}</h2>
        <p>{part.intro}</p>
      </header>
      {part.sections.map((s) => (
        <section key={s.id} id={`docs-${s.id}`} data-section={s.id} className={`panel docs-section${matches && !matches.has(s.id) ? " is-dim" : ""}`}>
          <header className="docs-section-head">
            <span className="docs-section-no">{s.n}</span>
            <div>
              <h3>{s.title}</h3>
              <p className="docs-lead">
                <Rich text={s.summary} />
              </p>
            </div>
          </header>
          <div className="docs-section-actions">
            {sectionAt(s.id) != null && (
              <button type="button" className="docs-watch" onClick={() => onWatch(sectionAt(s.id))} title="Play the film from the chapter that covers this">
                <PlayCircle size={15} aria-hidden="true" /> Watch in the film <span>{clock(sectionAt(s.id))}</span>
              </button>
            )}
            {s.open && canOpen(s.open[0]) && (
              <button type="button" className="btn-secondary btn-small" onClick={() => onOpen(s.open[0], s.open[1])}>
                Open {s.open[2]} <ArrowRight size={13} aria-hidden="true" />
              </button>
            )}
            <button type="button" className="icon-link docs-copy-link" onClick={() => onCopy(s.id)} title="Copy a link to this topic" aria-label={`Copy a link to ${s.title}`}>
              {copied === s.id ? <Check size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
            </button>
          </div>
          <div className="docs-blocks">
            {s.blocks.map((b, i) => (
              <Block key={i} b={b} onOpen={onOpen} canOpen={canOpen} />
            ))}
          </div>
        </section>
      ))}
    </div>
  ));
});

/** Marks every match of the search in the manual with the CSS Custom Highlight API, where the browser has it. */
function useHighlight(root, query) {
  useEffect(() => {
    const registry = globalThis.CSS?.highlights;
    if (!registry || typeof Highlight === "undefined") return;
    registry.delete("docs-hit");
    const node = root.current;
    const q = query.trim().toLowerCase();
    if (!node || q.length < 2) return;
    const ranges = [];
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode() && ranges.length < MAX_HITS) {
      const text = walker.currentNode.nodeValue.toLowerCase();
      for (let at = text.indexOf(q); at >= 0 && ranges.length < MAX_HITS; at = text.indexOf(q, at + q.length)) {
        const range = new Range();
        range.setStart(walker.currentNode, at);
        range.setEnd(walker.currentNode, at + q.length);
        ranges.push(range);
      }
    }
    registry.set("docs-hit", new Highlight(...ranges));
    return () => registry.delete("docs-hit");
  }, [root, query]);
}

/**
 * Documentation: the product manual. The complete walkthrough film at the top (FilmPlayer), then the parts from "what it is"
 * and the administrator's guide to the reference, with tutorials; a contents rail with search, the section in view highlighted, links into the
 * console and into the film at the moment that covers the same ground, and a print layout. `section` opens a section
 * ("tut-teams"), the film ("film") or a moment in it ("film:754"), then `onSectionDone` clears it.
 */
function Documentation({ section, onSectionDone, onNavigate, canOpen, agents = 7 }) {
  const { identity } = useBranding();
  const content = useRef(null);
  const body = useRef(null);
  const nav = useRef(null);
  const player = useRef(null);
  const [active, setActive] = useState("film");
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => setQuery(typed), 160);
    return () => clearTimeout(t);
  }, [typed]);
  useHighlight(body, query);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q.length >= 2 ? new Set(SECTIONS.filter((s) => s.search.includes(q)).map((s) => s.id)) : null;
  }, [query]);

  const jump = useCallback((id, smooth = true) => {
    const box = content.current;
    const target = box?.querySelector(`#docs-${id}`);
    if (box && target) box.scrollTo({ top: Math.max(0, target.offsetTop - 10), behavior: smooth ? "smooth" : "auto" });
  }, []);

  // The section at the top of the reading area is the one highlighted in the contents.
  const frame = useRef(0);
  const onScroll = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const box = content.current;
      if (!box) return;
      const nodes = [...box.querySelectorAll("[data-section]")];
      let current = nodes[0]?.dataset.section;
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4) current = nodes.at(-1)?.dataset.section;
      else for (const node of nodes) if (node.offsetTop <= box.scrollTop + 110) current = node.dataset.section;
      if (current) setActive(current);
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // The contents keep the highlighted entry in view.
  useEffect(() => {
    const holder = nav.current;
    const item = holder?.querySelector(`[data-toc="${active}"]`);
    if (!holder || !item) return;
    const top = item.offsetTop - holder.offsetTop;
    if (top < holder.scrollTop + 60 || top > holder.scrollTop + holder.clientHeight - 60) holder.scrollTo({ top: Math.max(0, top - holder.clientHeight / 3) });
  }, [active]);

  /** Plays the film from a moment: in place when it is in view, else in the corner while the page stays where it is. */
  const watch = useCallback((at) => player.current?.seek(at, { play: true }) || jump("film"), [jump]);

  // A link (?view=docs&section=…) opens its section, the film, or a moment in the film.
  useEffect(() => {
    if (!section) return;
    const id = requestAnimationFrame(() => {
      const [what, at] = section.split(":");
      if (what === "film") {
        jump("film", false);
        if (at && Number.isFinite(Number(at))) player.current?.seek(Number(at));
      } else if (SECTIONS.some((s) => s.id === section)) jump(section, false);
      onSectionDone?.();
    });
    return () => cancelAnimationFrame(id);
  }, [section, jump, onSectionDone]);

  const copyLink = useCallback((id) => {
    const url = `${location.origin}${location.pathname}?view=docs&section=${id}`;
    navigator.clipboard.writeText(url).then(
      () => {
        setCopied(id);
        setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
      },
      () => {},
    );
  }, []);

  const firstMatch = matches && SECTIONS.find((s) => matches.has(s.id));

  return (
    <div className="docs" data-raw>
      <nav className="panel docs-nav" aria-label="Documentation contents" ref={nav}>
        <div className="docs-nav-head">
          <LibraryBig size={20} aria-hidden="true" />
          <div>
            <strong>Documentation</strong>
            <small>Product manual</small>
          </div>
          <button type="button" className="icon-link docs-print" onClick={() => window.print()} title="Print or save as PDF" aria-label="Print or save as PDF">
            <Printer size={15} aria-hidden="true" />
          </button>
        </div>

        <label className="docs-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && firstMatch) jump(firstMatch.id);
              if (e.key === "Escape") setTyped("");
            }}
            placeholder="Search the manual"
            aria-label="Search the manual"
          />
          {typed && (
            <button type="button" className="docs-search-clear" onClick={() => setTyped("")} aria-label="Clear the search">
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </label>
        <DemoText texts={DEMO.docsSearch} onFill={setTyped} className="docs-demo-text" />
        {matches && (
          <p className="docs-search-count" role="status">
            {matches.size ? `${matches.size} topic${matches.size === 1 ? "" : "s"} mention “${query.trim()}”` : `Nothing mentions “${query.trim()}”`}
          </p>
        )}

        {!matches && (
          <button type="button" data-toc="film" className={`docs-toc-film${active === "film" ? " is-active" : ""}`} onClick={() => jump("film")}>
            <Film size={15} aria-hidden="true" />
            <span>
              <b>The complete walkthrough film</b>
              <small>
                {clock(FILM.duration)} · {FILM.chapters.length} chapters
              </small>
            </span>
          </button>
        )}

        {PARTS.map((part) => {
          const shown = part.sections.filter((s) => !matches || matches.has(s.id));
          if (!shown.length) return null;
          return (
            <div key={part.id} className="docs-toc-part">
              <span>
                {part.n}. {part.title}
              </span>
              {shown.map((s) => (
                <button key={s.id} type="button" data-toc={s.id} className={active === s.id ? "is-active" : undefined} aria-current={active === s.id ? "true" : undefined} onClick={() => jump(s.id)}>
                  <small>{s.n}</small> {s.title}
                </button>
              ))}
            </div>
          );
        })}
      </nav>

      <div className="docs-content" ref={content} onScroll={onScroll}>
        <header className="docs-hero">
          <div>
            <small>Documentation · Product manual</small>
            <h1>{identity.productName}</h1>
          </div>
          <div className="docs-hero-stats">
            {[
              [String(agents), "AI agents"],
              [String(PARTS.length), "parts"],
              [String(SECTIONS.length), "topics"],
              [String(TUTORIAL_COUNT), "tutorials"],
              [clock(FILM.duration), "film"],
            ].map(([value, label]) => (
              <span key={label}>
                <strong>{value}</strong>
                {label}
              </span>
            ))}
          </div>
        </header>

        <div data-section="film">
          <FilmPlayer ref={player} scrollRoot={content} onRead={(id) => jump(id)} />
          <div className="docs-film-print">
            <h2>
              {FILM.title} ({clock(FILM.duration)}), in the Documentation tab
            </h2>
            <ol>
              {FILM.chapters.map((c) => (
                <li key={c.n}>
                  {clock(c.t)} · {c.title}
                </li>
              ))}
            </ol>
          </div>
        </div>

        <section className="panel docs-contents" aria-labelledby="docs-contents-title">
          <h2 id="docs-contents-title">Contents</h2>
          <p className="docs-contents-lead">
            What the platform is, how an administrator sets it up and runs it in the app, what each version added, how it works, how each Microsoft integration is built, every page of the console, {TUTORIAL_COUNT} hands-on tutorials, governance, reuse and operations. Watch the complete walkthrough above, every page recorded live on the production system, or jump to its chapter for the page you need, then open any part. Topics covered by a chapter link to that moment in the film.
          </p>
          <ol>
            {PARTS.map((part) => (
              <li key={part.id}>
                <button type="button" onClick={() => jump(part.sections[0].id)}>
                  <span className="docs-contents-no">{part.n}</span>
                  <span>
                    <b>{part.title}</b>
                    <small>{part.intro}</small>
                    <em>
                      {part.sections.length} topic{part.sections.length === 1 ? "" : "s"}
                    </em>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>

        <div className="docs-body" ref={body}>
          <Manual matches={matches} copied={copied} canOpen={canOpen} onOpen={onNavigate} onWatch={watch} onCopy={copyLink} />
        </div>

        <p className="docs-end">
          <Clock3 size={13} aria-hidden="true" /> {identity.productName} · Documentation of the platform, its Telecommunications edition (QNBN) and the Hospitality reference edition, whose hotel the examples use. In another industry edition the agents&apos; names, words and processes follow its pack.
        </p>
      </div>
    </div>
  );
}

// Memoised: the console redraws often (calls, missions); the manual only when its own props change.
export default memo(Documentation);
