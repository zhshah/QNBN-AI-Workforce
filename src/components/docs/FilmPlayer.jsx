import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ArrowUp, BookOpen, Captions, Check, Film, Link2, ListVideo, LoaderCircle, Play, RotateCcw, Search, X } from "lucide-react";
import { FILM, chapterAt, clock } from "./film.js";

const QUALITY_KEY = "docs.film.quality";
// Where each film was left (another film's position means nothing in this one).
const RESUME_KEY = `docs.film.position.${FILM.id ?? "film"}`;
const SPEEDS = [1, 1.25, 1.5, 1.75, 2];
// The transcript follows the film unless the reader scrolled it in the last few seconds.
const READER_SCROLL_MS = 4000;

const saved = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(value));
    } catch {
      // Private browsing: nothing is remembered.
    }
  },
};

const dataSaver = () => Boolean(globalThis.navigator?.connection?.saveData);

/** Where each chapter starts and ends, the first one from the very start (the title card). */
function spans(duration) {
  return FILM.chapters.map((c, i) => ({ ...c, start: i === 0 ? 0 : c.t, end: FILM.chapters[i + 1]?.t ?? duration }));
}

/** Copies text and briefly says so. */
function useCopy() {
  const [copied, setCopied] = useState(null);
  const copy = useCallback(async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((k) => (k === key ? null : k)), 1600);
    } catch {
      setCopied(null);
    }
  }, []);
  return [copied, copy];
}

/**
 * The documentation's film (film.js), the way a video site plays it: the renditions on the app's file share (HD, or a lighter
 * 720p copy), a chapter bar that is also the progress bar, chapters with what each teaches, a transcript that follows
 * the narration and can be searched, speed, a link to the current moment, resume where you left off, and a small
 * player in the corner while you read on. `ref` exposes seek(t, { play }) and show() for the rest of the page.
 */
const FilmPlayer = forwardRef(function FilmPlayer({ scrollRoot, onRead }, ref) {
  const video = useRef(null);
  const frame = useRef(null);
  const box = useRef(null);
  const list = useRef(null);
  const readerScroll = useRef(0);
  const pending = useRef(null);
  const pendingPlay = useRef(false);
  const lastSaved = useRef(0);
  const [media, setMedia] = useState({ status: "loading", files: [] });
  const [quality, setQuality] = useState(() => saved.get(QUALITY_KEY) ?? (dataSaver() ? "sd" : "hd"));
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(FILM.duration);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [started, setStarted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [notice, setNotice] = useState(null);
  const [tab, setTab] = useState("chapters");
  const [lines, setLines] = useState(null);
  const [query, setQuery] = useState("");
  const [inView, setInView] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const [hover, setHover] = useState(null);
  const [resumeAt] = useState(() => {
    const t = Number(saved.get(RESUME_KEY));
    return Number.isFinite(t) && t > 20 && t < FILM.duration - 20 ? t : null;
  });
  const [copied, copy] = useCopy();

  // The renditions this server has: missing files are simply not offered.
  useEffect(() => {
    let live = true;
    fetch("/api/docs/media", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((body) => {
        if (!live) return;
        const names = new Map((body.files ?? []).map((f) => [f.name, f]));
        const files = FILM.renditions.filter((r) => names.has(r.file)).map((r) => ({ ...r, url: names.get(r.file).url, bytes: names.get(r.file).bytes }));
        setMedia({ status: files.length ? "ready" : "missing", files });
      })
      .catch(() => live && setMedia({ status: "missing", files: [] }));
    return () => {
      live = false;
    };
  }, []);

  const rendition = media.files.find((f) => f.id === quality) ?? media.files[0] ?? null;
  const chapters = useMemo(() => spans(duration), [duration]);
  const current = chapterAt(time);
  const mediaStatus = useRef(media.status);
  mediaStatus.current = media.status;

  // The transcript is fetched the first time it is wanted.
  useEffect(() => {
    if (tab !== "transcript" || lines) return;
    let live = true;
    fetch(FILM.transcript)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((body) => live && setLines(Array.isArray(body.lines) ? body.lines : []))
      .catch(() => live && setLines([]));
    return () => {
      live = false;
    };
  }, [tab, lines]);

  // Off screen while playing: the film carries on in a small player in the corner.
  useEffect(() => {
    const node = frame.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { root: scrollRoot?.current ?? null, threshold: 0.15 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [scrollRoot]);
  const mini = started && playing && !inView && !dismissed;

  const play = useCallback(() => {
    const v = video.current;
    if (!v) return;
    setStarted(true);
    setDismissed(false);
    v.play().catch(() => setNotice("Press play to start the film."));
  }, []);

  // A moment asked for before the film has loaded (a link, or a click while the renditions are still being listed) waits
  // for it. Returns false only when there is no film to play.
  const seek = useCallback(
    (t, { play: andPlay = false } = {}) => {
      const v = video.current;
      if (!v && mediaStatus.current === "missing") return false;
      const at = Math.max(0, Math.min(t, (v && Number.isFinite(v.duration) ? v.duration : duration) - 0.5));
      if (!v || v.readyState < 1) pending.current = at;
      else v.currentTime = at;
      setTime(at);
      if (andPlay && v) play();
      else if (andPlay) pendingPlay.current = true;
      return true;
    },
    [duration, play],
  );

  useImperativeHandle(ref, () => ({ seek, show: () => frame.current }), [seek]);

  // Switching quality keeps the position and whether it was playing (the new source picks both up once it has loaded).
  const changeQuality = (next) => {
    const v = video.current;
    if (v) pending.current = v.currentTime;
    pendingPlay.current = Boolean(v && !v.paused);
    setQuality(next);
    saved.set(QUALITY_KEY, next);
  };

  const onLoaded = () => {
    const v = video.current;
    if (!v) return;
    if (Number.isFinite(v.duration)) setDuration(v.duration);
    v.playbackRate = speed;
    if (pending.current != null) {
      v.currentTime = pending.current;
      pending.current = null;
    }
    if (pendingPlay.current) {
      pendingPlay.current = false;
      v.play().catch(() => {});
    }
  };

  const onTime = () => {
    const v = video.current;
    if (!v) return;
    setTime(v.currentTime);
    if (Math.abs(v.currentTime - lastSaved.current) >= 5) {
      lastSaved.current = v.currentTime;
      saved.set(RESUME_KEY, Math.floor(v.currentTime));
    }
  };

  // HD that cannot be played falls back to the lighter copy once.
  const onError = () => {
    const other = media.files.find((f) => f.id !== rendition?.id);
    if (rendition?.id === "hd" && other) {
      setNotice("HD could not be played here: switched to the data saver copy.");
      changeQuality(other.id);
    } else setNotice("The film could not be played in this browser.");
  };

  const changeSpeed = (next) => {
    setSpeed(next);
    if (video.current) video.current.playbackRate = next;
  };

  // The chapter bar is the progress bar: a click or a key moves the film.
  const barTime = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * duration;
  };
  const onBarKey = (event) => {
    const step = { ArrowLeft: -10, ArrowRight: 10, PageDown: -60, PageUp: 60 }[event.key];
    if (step != null) seek(time + step);
    else if (event.key === "Home") seek(0);
    else if (event.key === "End") seek(duration - 1);
    else return;
    event.preventDefault();
  };

  // The transcript keeps the line being spoken in view, unless the reader is scrolling it.
  const indexed = useMemo(() => (lines ?? []).map(([start, end, text], i) => ({ start, end, text, i })), [lines]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? indexed.filter((l) => l.text.toLowerCase().includes(q)) : indexed;
  }, [indexed, query]);
  const speaking = indexed.findIndex((l) => time >= l.start && time < l.end);
  useEffect(() => {
    if (tab !== "transcript" || query || speaking < 0 || Date.now() - readerScroll.current < READER_SCROLL_MS) return;
    const holder = list.current;
    const row = holder?.querySelector(`[data-line="${speaking}"]`);
    if (!holder || !row) return;
    const top = row.offsetTop - holder.clientHeight / 2 + row.offsetHeight / 2;
    holder.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }, [speaking, tab, query]);

  // The chapter in play is kept in view in the list.
  useEffect(() => {
    if (tab !== "chapters" || Date.now() - readerScroll.current < READER_SCROLL_MS) return;
    const holder = list.current;
    const row = holder?.querySelector(`[data-chapter="${current.n}"]`);
    if (!holder || !row) return;
    if (row.offsetTop < holder.scrollTop || row.offsetTop + row.offsetHeight > holder.scrollTop + holder.clientHeight) holder.scrollTo({ top: row.offsetTop - 8, behavior: "smooth" });
  }, [current.n, tab]);

  const link = (t) => `${location.origin}${location.pathname}?view=docs&section=film:${Math.floor(t)}`;
  const hoverChapter = hover ? chapterAt(hover.t) : null;
  const backToFilm = () => {
    const root = scrollRoot?.current;
    const node = frame.current;
    if (root && node) root.scrollTo({ top: Math.max(0, node.offsetTop - 12), behavior: "smooth" });
  };

  return (
    <section className="docs-film" id="docs-film" aria-label={FILM.title}>
      <div className="docs-film-main">
        <div className="docs-frame" ref={frame}>
          <div ref={box} className={`docs-video${mini ? " is-mini" : ""}`}>
            {rendition ? (
              <video
                ref={video}
                key={rendition.id}
                src={rendition.url}
                poster={FILM.poster}
                controls={started}
                playsInline
                preload="metadata"
                onLoadedMetadata={onLoaded}
                onTimeUpdate={onTime}
                onPlay={() => {
                  setStarted(true);
                  setPlaying(true);
                  setNotice(null);
                }}
                onPause={() => setPlaying(false)}
                onEnded={() => {
                  setPlaying(false);
                  saved.set(RESUME_KEY, null);
                }}
                onWaiting={() => setBuffering(true)}
                onPlaying={() => setBuffering(false)}
                onCanPlay={() => setBuffering(false)}
                onRateChange={() => video.current && setSpeed(video.current.playbackRate)}
                onError={onError}
              >
                The complete walkthrough film.
              </video>
            ) : (
              <img className="docs-poster" src={FILM.poster} alt="" />
            )}

            {!started && (
              <div className="docs-cover">
                {media.status === "loading" && <LoaderCircle size={34} className="spin" aria-label="Loading the film" />}
                {media.status === "ready" && (
                  <>
                    <button type="button" className="docs-bigplay" onClick={play} aria-label={`Play ${FILM.title}`}>
                      <Play size={34} aria-hidden="true" />
                    </button>
                    <div className="docs-cover-text">
                      <strong>{FILM.title}</strong>
                      <span>
                        {clock(duration)} · {FILM.chapters.length} chapters · {FILM.subtitle}
                      </span>
                      {time > 0 && (
                        <span className="docs-cover-start">
                          Starts at {clock(time)} · {current.n} · {current.title}
                        </span>
                      )}
                      {resumeAt && time === 0 && (
                        <button type="button" className="docs-resume" onClick={() => seek(resumeAt, { play: true })}>
                          <RotateCcw size={14} aria-hidden="true" /> Resume from {clock(resumeAt)}
                        </button>
                      )}
                    </div>
                  </>
                )}
                {media.status === "missing" && (
                  <div className="docs-cover-text is-missing">
                    <strong>The film is not on this server yet</strong>
                    <span>The chapters and the full transcript are here. Upload {FILM.renditions[0].file} (and the 720p copy, {FILM.renditions[1]?.file}) to the app&apos;s data/media folder to play it.</span>
                  </div>
                )}
              </div>
            )}

            {started && buffering && <LoaderCircle size={30} className="spin docs-buffering" aria-label="Loading" />}

            {mini && (
              <div className="docs-mini-bar">
                <span>
                  <b>
                    {current.n} · {current.title}
                  </b>
                  <small>
                    {clock(time)} / {clock(duration)}
                  </small>
                </span>
                <button type="button" className="docs-mini-btn" onClick={backToFilm} title="Back to the film" aria-label="Back to the film">
                  <ArrowUp size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="docs-mini-btn"
                  onClick={() => {
                    video.current?.pause();
                    setDismissed(true);
                  }}
                  title="Close the mini player"
                  aria-label="Close the mini player"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </div>

        <div
          className="docs-chapbar"
          role="slider"
          tabIndex={0}
          aria-label="Film position and chapters"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          aria-valuetext={`${clock(time)}, chapter ${current.n}: ${current.title}`}
          onClick={(e) => seek(barTime(e), { play: started || media.status === "ready" })}
          onMouseMove={(e) => setHover({ t: barTime(e), x: e.clientX - e.currentTarget.getBoundingClientRect().left })}
          onMouseLeave={() => setHover(null)}
          onKeyDown={onBarKey}
        >
          {chapters.map((c) => {
            const fill = Math.max(0, Math.min(1, (time - c.start) / Math.max(1, c.end - c.start)));
            return (
              <span key={c.n} className={`docs-chapbar-seg${current.n === c.n ? " is-current" : ""}`} style={{ flexGrow: c.end - c.start }}>
                <span className="docs-chapbar-fill" style={{ transform: `scaleX(${fill})` }} />
              </span>
            );
          })}
          {hover && hoverChapter && (
            <span className="docs-chapbar-tip" style={{ left: `clamp(86px, ${hover.x}px, calc(100% - 86px))` }} aria-hidden="true">
              <img src={hoverChapter.thumb} alt="" width="160" height="90" />
              <b>
                {hoverChapter.n} · {hoverChapter.title}
              </b>
              <small>{clock(hover.t)}</small>
            </span>
          )}
        </div>

        <div className="docs-film-meta">
          <div className="docs-film-title">
            <h2>{FILM.title}</h2>
            <p>
              <span>
                <Film size={13} aria-hidden="true" /> {clock(duration)} · {FILM.chapters.length} chapters
              </span>
              <span>
                <Captions size={13} aria-hidden="true" /> English narration, captions in the picture
              </span>
              {started && (
                <span className="docs-now">
                  Now: {current.n} · {current.title}
                </span>
              )}
            </p>
          </div>
          <div className="docs-film-tools">
            <label className="docs-select">
              <span>Speed</span>
              <select value={speed} onChange={(e) => changeSpeed(Number(e.target.value))}>
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s === 1 ? "Normal" : `${s}×`}
                  </option>
                ))}
              </select>
            </label>
            {media.files.length > 1 && (
              <label className="docs-select">
                <span>Quality</span>
                <select value={rendition?.id} onChange={(e) => changeQuality(e.target.value)}>
                  {media.files.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button type="button" className="btn-secondary btn-small" onClick={() => copy("moment", link(time))} title="Copy a link that opens the film at this moment">
              {copied === "moment" ? <Check size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />} {copied === "moment" ? "Link copied" : `Link at ${clock(time)}`}
            </button>
          </div>
          {notice && (
            <p className="docs-film-notice" role="status">
              {notice}
            </p>
          )}
        </div>
      </div>

      <aside className="docs-film-side" aria-label="Chapters and transcript">
        <div className="docs-film-side-inner">
          <div className="docs-tabs" role="tablist" aria-label="Film">
            <button type="button" role="tab" aria-selected={tab === "chapters"} className={tab === "chapters" ? "is-on" : undefined} onClick={() => setTab("chapters")}>
              <ListVideo size={14} aria-hidden="true" /> Chapters
            </button>
            <button type="button" role="tab" aria-selected={tab === "transcript"} className={tab === "transcript" ? "is-on" : undefined} onClick={() => setTab("transcript")}>
              <Captions size={14} aria-hidden="true" /> Transcript
            </button>
          </div>

          {tab === "transcript" && (
            <label className="docs-transcript-search">
              <Search size={14} aria-hidden="true" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search what is said" aria-label="Search the transcript" />
              {query && <small>{shown.length}</small>}
            </label>
          )}

          <div
            ref={list}
            className="docs-film-list"
            role="tabpanel"
            onWheel={() => (readerScroll.current = Date.now())}
            onTouchMove={() => (readerScroll.current = Date.now())}
          >
            {tab === "chapters" && (
              <ol className="docs-chapters">
                {FILM.chapters.map((c) => (
                  <li key={c.n} data-chapter={c.n} className={started && current.n === c.n ? "is-current" : undefined}>
                    <button type="button" className="docs-chapter" onClick={() => seek(c.t, { play: true })} disabled={media.status !== "ready"}>
                      <span className="docs-chapter-thumb">
                        <img src={c.thumb} alt="" loading="lazy" width="384" height="216" />
                        <span>{clock(c.t)}</span>
                      </span>
                      <span className="docs-chapter-text">
                        <b>
                          {c.n} · {c.title}
                        </b>
                        <small>{c.learn.join(" · ")}</small>
                      </span>
                    </button>
                    <button type="button" className="docs-chapter-read" onClick={() => onRead(c.doc)} title="Read the documentation for this chapter">
                      <BookOpen size={13} aria-hidden="true" /> Read
                    </button>
                  </li>
                ))}
              </ol>
            )}

            {tab === "transcript" &&
              (!lines ? (
                <p className="docs-film-empty">
                  <LoaderCircle size={14} className="spin" aria-hidden="true" /> Loading the transcript…
                </p>
              ) : !shown.length ? (
                <p className="docs-film-empty">{query ? "Nothing in the narration matches." : "The transcript is not available."}</p>
              ) : (
                <ol className="docs-lines">
                  {shown.map((l) => (
                    <li key={l.i} data-line={l.i} className={started && l.i === speaking ? "is-now" : undefined}>
                      <button type="button" onClick={() => seek(l.start, { play: true })} disabled={media.status !== "ready"}>
                        <span>{clock(l.start)}</span>
                        <span>{l.text}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ))}
          </div>
        </div>
      </aside>
    </section>
  );
});

export default FilmPlayer;
