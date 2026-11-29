import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Braces, Check, ChevronDown, ChevronUp, Copy, ExternalLink, FingerprintPattern, Globe, Link2, UserRound, X } from "lucide-react";
import { browserOf, copyText, count, stampOf, zoneName } from "./auditApi.js";
import { ActorMark, CategoryChip, CopyButton, OutcomeBadge, SeverityMark, actorKindLabel } from "./auditKit.jsx";

const GENESIS = "0".repeat(64);
const STATUS_WORDS = { 400: "not valid", 401: "not signed in", 403: "refused", 404: "not found", 409: "conflict", 413: "too large", 422: "not valid", 423: "locked", 429: "too many requests" };
const statusWord = (status) => STATUS_WORDS[status] ?? (status >= 500 ? "server error" : status >= 400 ? "not done" : status >= 300 ? "redirected" : status >= 200 ? "done" : "");
const duration = (ms) => (ms == null ? null : ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s` : `${Math.round(ms)} ms`);

// JSON shown as JSON: keys, strings, numbers and literals told apart (React escapes every part).
const TOKENS = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
function Json({ value }) {
  const text = JSON.stringify(value, null, 2) ?? "";
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(TOKENS)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) {
      parts.push(
        <span key={m.index} className={m[2] ? "aud-j-key" : "aud-j-str"}>
          {m[1]}
        </span>,
      );
      if (m[2]) parts.push(m[2]);
    } else if (m[3]) {
      parts.push(
        <span key={m.index} className="aud-j-lit">
          {m[3]}
        </span>,
      );
    } else {
      parts.push(
        <span key={m.index} className="aud-j-num">
          {m[4]}
        </span>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <pre className="aud-json">{parts}</pre>;
}

/** A term and its value; `mono` for IDs and hashes, `copy` adds a copy button. */
function Fact({ term, children, mono = false, copy = null, wide = false }) {
  return (
    <div className={`aud-fact${wide ? " is-wide" : ""}`}>
      <dt>{term}</dt>
      <dd className={mono ? "is-mono" : undefined}>
        <span>{children}</span>
        {copy != null && <CopyButton text={String(copy)} label={`Copy ${term.toLowerCase()}`} />}
      </dd>
    </div>
  );
}

function CopyJson({ entry }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return undefined;
    const timer = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <>
      <button type="button" className="btn-secondary aud-btn" onClick={async () => setDone(await copyText(JSON.stringify(entry, null, 2)))}>
        {done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {done ? "Copied" : "Copy as JSON"}
      </button>
      <span className="aud-sr" aria-live="polite">
        {done ? "The entry was copied as JSON" : ""}
      </span>
    </>
  );
}

/**
 * One entry, every field: what happened, who, the request it came with, its data and its seal. Escape closes it, focus
 * stays inside while it is open and goes back to the row after; Newer and Older step through the list.
 */
export default function AuditDrawer({ entry: e, timeZone, categoryLabel, onClose, onNewer, onOlder, onRelated, onOpenWorkflow }) {
  const ref = useRef(null);
  const bodyRef = useRef(null);
  const closeRef = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    closeRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [e.id]);
  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...ref.current.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((el) => el.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && (document.activeElement === first || !ref.current.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const zone = zoneName(timeZone);
  const actor = e.actor ?? {};
  const request = e.request;
  const browser = browserOf(request?.userAgent);
  const mission = /^WF-[A-Z0-9-]+$/i.test(e.correlationId ?? "") && onOpenWorkflow;
  const hasData = e.data && typeof e.data === "object" && Object.keys(e.data).length > 0;
  return createPortal(
    <div className="aud-layer">
      <div className="aud-scrim" aria-hidden="true" onClick={onClose} />
      <aside ref={ref} className="aud-drawer" role="dialog" aria-modal="true" aria-labelledby="aud-drawer-title" aria-describedby="aud-drawer-when" onKeyDown={onKeyDown}>
        <header className="aud-drawer-head">
          <div className="aud-drawer-tags">
            <CategoryChip id={e.category} label={categoryLabel} />
            <OutcomeBadge outcome={e.outcome} />
            <SeverityMark severity={e.severity} always />
          </div>
          <div className="aud-drawer-tools">
            <button type="button" className="aud-icon-btn" onClick={onNewer ?? undefined} disabled={!onNewer} aria-label="Newer entry" title="Newer entry">
              <ChevronUp size={16} aria-hidden="true" />
            </button>
            <button type="button" className="aud-icon-btn" onClick={onOlder ?? undefined} disabled={!onOlder} aria-label="Older entry" title="Older entry">
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            <button ref={closeRef} type="button" className="aud-icon-btn" onClick={onClose} aria-label="Close" title="Close (Esc)">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <h2 id="aud-drawer-title">{e.action}</h2>
          <p id="aud-drawer-when">
            <time dateTime={e.at}>{stampOf(e.at, timeZone)}</time> <span>{zone}</span>
          </p>
        </header>

        <div className="aud-drawer-body" ref={bodyRef}>
          <section className="aud-dsec" aria-labelledby="aud-d-what">
            <h3 id="aud-d-what">What happened</h3>
            <dl className="aud-dl">
              <Fact term="Action" wide>
                {e.action}
              </Fact>
              <Fact term="Target" wide>
                {e.target || "—"}
              </Fact>
              {e.detail && (
                <Fact term="Detail" wide>
                  {e.detail}
                </Fact>
              )}
              <Fact term="Category">{categoryLabel}</Fact>
              <Fact term="Source">{e.source || "—"}</Fact>
              <Fact term="When" wide>
                {stampOf(e.at, timeZone)} ({timeZone}) · <span className="aud-mono">{e.at}</span> UTC
              </Fact>
              {e.correlationId && (
                <Fact term="Correlation ID" mono copy={e.correlationId} wide>
                  {e.correlationId}
                </Fact>
              )}
            </dl>
          </section>

          <section className="aud-dsec" aria-labelledby="aud-d-who">
            <h3 id="aud-d-who">
              <UserRound size={14} aria-hidden="true" /> Who
            </h3>
            <div className="aud-dwho">
              <ActorMark actor={actor} size={40} />
              <span>
                <strong>{actor.name || "—"}</strong>
                <small>{[actorKindLabel(actor.kind) !== actor.name ? actorKindLabel(actor.kind) : null, actor.upn].filter(Boolean).join(" · ") || request?.ip || ""}</small>
              </span>
            </div>
            {actor.id && (
              <dl className="aud-dl">
                <Fact term={actor.kind === "agent" ? "Agent" : actor.kind === "person" ? "Object ID" : "ID"} mono copy={actor.id} wide>
                  {actor.id}
                </Fact>
              </dl>
            )}
          </section>

          {request && (
            <section className="aud-dsec" aria-labelledby="aud-d-request">
              <h3 id="aud-d-request">
                <Globe size={14} aria-hidden="true" /> Request
              </h3>
              <dl className="aud-dl">
                {(request.method || request.path) && (
                  <Fact term="Call" mono wide>
                    {[request.method, request.path].filter(Boolean).join(" ")}
                  </Fact>
                )}
                {request.status != null && (
                  <Fact term="Status">
                    <span className={`aud-http is-${request.status >= 500 ? "bad" : request.status >= 400 ? "warn" : "ok"}`}>{request.status}</span> {statusWord(request.status)}
                  </Fact>
                )}
                {request.ms != null && <Fact term="Duration">{duration(request.ms)}</Fact>}
                {request.ip && (
                  <Fact term="IP address" mono copy={request.ip}>
                    {request.ip}
                  </Fact>
                )}
                {request.userAgent && (
                  <Fact term="Browser" wide>
                    {browser}
                    <small className="aud-ua">{request.userAgent}</small>
                  </Fact>
                )}
              </dl>
            </section>
          )}

          {hasData && (
            <section className="aud-dsec" aria-labelledby="aud-d-data">
              <h3 id="aud-d-data">
                <Braces size={14} aria-hidden="true" /> Data
                <CopyButton text={JSON.stringify(e.data, null, 2)} label="Copy the data" />
              </h3>
              <Json value={e.data} />
            </section>
          )}

          <section className="aud-dsec" aria-labelledby="aud-d-seal">
            <h3 id="aud-d-seal">
              <FingerprintPattern size={14} aria-hidden="true" /> Seal
            </h3>
            <dl className="aud-dl">
              <Fact term="Entry ID" mono copy={e.id}>
                {e.id}
              </Fact>
              <Fact term="Sequence" mono>
                {count(e.seq)}
              </Fact>
              <Fact term="Instance" mono copy={e.instance} wide>
                {e.instance}
              </Fact>
              <Fact term="Hash" mono copy={e.hash} wide>
                {e.hash}
              </Fact>
              <Fact term="Previous hash" mono copy={e.prev} wide>
                {e.prev}
              </Fact>
            </dl>
            <p className="aud-note">
              The hash is SHA-256 of this entry's fields and the previous entry's hash{e.prev === GENESIS ? " (this entry starts its instance's chain)" : ""}: a change to either breaks the chain, and Verify integrity on the overview finds it.
            </p>
          </section>
        </div>

        <footer className="aud-drawer-foot">
          {e.correlationId && (
            <button type="button" className="btn-secondary aud-btn" onClick={() => onRelated(e.correlationId)}>
              <Link2 size={14} aria-hidden="true" /> Show related
            </button>
          )}
          {mission && (
            <button type="button" className="btn-secondary aud-btn" onClick={() => onOpenWorkflow(e.correlationId)}>
              <ExternalLink size={14} aria-hidden="true" /> Open mission
            </button>
          )}
          <CopyJson entry={e} />
        </footer>
      </aside>
    </div>,
    document.body,
  );
}
