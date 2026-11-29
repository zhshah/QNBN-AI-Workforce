import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowRight, ArrowUpRight, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, GitPullRequestArrow, History, LayoutGrid, List, LoaderCircle, Mail, Map as MapIcon, Route, ShieldAlert, Snowflake, Sparkles, Wrench, X } from "lucide-react";
import { useLive } from "../../../api.js";
import { nocApi } from "../nocApi.js";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { start as startPlaybook } from "../workforce/workforceApi.js";
import { Face, statusOf } from "../workforce/workforceKit.jsx";
import { dohaDate, dohaTime, dohaWhen, plural, SEVERITY_LABEL, SEVERITY_TONE } from "./opsKit.js";
import "./changes.css";

const RESOLVE = "noc.resolve-conflict";

const DAY = 86_400_000;
const dayPlus = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** The night the NOC calls tonight (Doha): the coming one, or the one under way before 06:00. */
function tonightDate(now = Date.now()) {
  const doha = new Date(now + 3 * 3_600_000);
  const day = doha.toISOString().slice(0, 10);
  return doha.getUTCHours() < 6 ? dayPlus(day, -1) : day;
}
const noon = (date) => `${date}T12:00:00+03:00`;
const shortId = (id) => String(id).replace(/^(CR|PW)-\d{2}-/, "$1 ");
const lowerFirst = (t) => (/^[A-Z]{2}/.test(t) ? t : `${t.charAt(0).toLowerCase()}${t.slice(1)}`);
const FREEZE_KIND = { national: "National freeze", event: "Event", conference: "Conference", exams: "Exams", match: "Match day" };
const OFFSET = { min: -7, max: 14 };
const started = (item, now) => Date.parse(item.start) <= now;
const movable = (item, now) => Boolean(item?.live && item.urgency !== "emergency" && !started(item, now));
const SOURCE = { qnbn: { label: "Planned works", icon: Wrench }, cab: { label: "Change request", icon: GitPullRequestArrow } };

function NightHead({ night, compact }) {
  const [ew, ed, em] = dohaDate(noon(night.date)).split(" ");
  const [mw, md, mm] = dohaDate(noon(dayPlus(night.date, 1))).split(" ");
  return (
    <div className={`cc-night${night.tonight ? " is-tonight" : ""}${night.weekend ? " is-weekend" : ""}`} title={`${night.label}${night.conflicts ? ` · ${plural(night.conflicts, "conflict")}` : ""}`}>
      <span className="cc-night-eve">
        {ew} {ed}
        {!compact && ` ${em}`}
      </span>
      <span className="cc-night-morn">
        → {mw} {md}
        {!compact && mm !== em ? ` ${mm}` : ""}
      </span>
      <span className="cc-night-tags">
        {night.tonight && <span className="cc-tag">Tonight</span>}
        {night.conflicts > 0 && (
          <span className={`cc-count is-${night.worst}`} aria-label={`${plural(night.conflicts, "conflict")}, the worst ${night.worst}`}>
            {night.conflicts}
          </span>
        )}
      </span>
    </div>
  );
}

function Chip({ item, compact, lit, open, onOpen }) {
  const Icon = SOURCE[item.source]?.icon ?? Wrench;
  const tone = item.worst ? `is-${item.worst}` : "is-clear";
  const state = lit == null ? "" : lit.includes(item.id) ? " is-lit" : " is-dim";
  const label = `${item.id}, ${SOURCE[item.source]?.label ?? "works"}: ${item.type} ${item.where}, ${item.window}${item.conflicts.length ? `, ${plural(item.conflicts.length, "conflict")}, the worst ${item.worst}` : ", no conflict"}`;
  return (
    <button type="button" className={`cc-item is-${item.source} ${tone}${state}${open ? " is-open" : ""}${item.live ? "" : " is-past"}`} onClick={() => onOpen(item.id)} title={label} aria-label={label}>
      <span className="cc-item-id">
        <Icon size={10} aria-hidden="true" />
        {compact ? shortId(item.id) : item.id}
      </span>
      {!compact && <span className="cc-item-type">{item.type}</span>}
      <span className="cc-item-time">
        <span>
          {dohaTime(item.start)}
          {compact ? "" : `–${dohaTime(item.end)}`}
        </span>
        {item.conflicts.length > 0 && (
          <span className="cc-item-badge" aria-hidden="true">
            {item.conflicts.length}
          </span>
        )}
      </span>
      {!compact && <span className="cc-item-where">{item.where}</span>}
    </button>
  );
}

/**
 * A conflict with its reason, its works and the proposed windows. "Let the agents resolve it" hands it to the AI
 * workforce (noc.resolve-conflict: Yousef proposes, the change owners agree, the duty NOC manager approves, the works
 * move here and Rania tells the clients); the mission plays out on the card.
 */
function ConflictCard({ c, items, now, busy, onLit, onOpen, onMove, onNotify, onOpenWorkflow = null }) {
  const [handed, setHanded] = useState(false);
  const [handing, setHanding] = useState(false);
  const [problem, setProblem] = useState(null);
  const first = items[c.items[0]];
  const canMove = (c.moves ?? []).some((m) => m.proposal && (!items[m.id] || movable(items[m.id], now)));
  const showPanel = Boolean(c.mission) || handed;
  const resolve = async () => {
    setHanding(true);
    setProblem(null);
    try {
      await startPlaybook(RESOLVE, { conflict: c.id, title: c.title });
      setHanded(true);
    } catch (e) {
      setProblem(e.message);
    } finally {
      setHanding(false);
    }
  };
  return (
    <li className={`cc-conflict is-${c.severity}${showPanel ? " has-workforce" : ""}`} onMouseEnter={() => onLit(c.items)} onMouseLeave={() => onLit(null)} onFocus={() => onLit(c.items)} onBlur={() => onLit(null)}>
      <div className="cc-conflict-head">
        <span className={`aur-badge ${SEVERITY_TONE[c.severity] ?? "is-info"}`}>{SEVERITY_LABEL[c.severity] ?? c.severity}</span>
        <span className="cc-conflict-rule">{c.label}</span>
        <span className="cc-conflict-night">{c.nightLabel}</span>
      </div>
      <strong className="cc-conflict-title">{c.title}</strong>
      <p className="cc-conflict-reason">{c.reason}</p>
      <div className="cc-refs">
        {c.items.map((id) => {
          const x = items[id];
          return (
            <button key={id} type="button" className={`cc-ref${x?.worst ? ` is-${x.worst}` : ""}`} onClick={() => onOpen(id)} title={x ? `${x.type} · ${x.where} · ${x.window}` : id}>
              <strong>{id}</strong>
              {x && (
                <small>
                  {x.where} · {dohaTime(x.start)}–{dohaTime(x.end)}
                </small>
              )}
            </button>
          );
        })}
      </div>
      {c.advice && (
        <p className="cc-advice">
          <ArrowRight size={13} aria-hidden="true" /> {c.advice}
        </p>
      )}
      <div className="aur-actions">
        {!showPanel && canMove && (
          <button type="button" className="aur-btn is-small cc-resolve" onClick={resolve} disabled={handing || Boolean(busy)} aria-busy={handing} aria-label={`Let the agents resolve it: ${c.title}`}>
            {handing ? (
              <LoaderCircle size={13} className="cc-spin" aria-hidden="true" />
            ) : (
              <span className="cc-resolve-faces" aria-hidden="true">
                <Face agent="operations" size="xs" />
                <Face agent="rania" size="xs" />
              </span>
            )}
            {handing ? "Handing to the agents…" : "Let the agents resolve it"}
          </button>
        )}
        {(c.moves ?? []).map((m) => {
          const x = items[m.id];
          return m.proposal && (!x || movable(x, now)) ? (
            <button key={m.id} type="button" className="aur-btn is-small" onClick={() => onMove(m.id, m.proposal, c)} disabled={Boolean(busy)}>
              {busy === `move:${m.id}` ? "Moving…" : `Move ${m.id} to ${m.proposal.window}`}
            </button>
          ) : (
            <span key={m.id} className="aur-badge is-warn">
              {m.proposal ? `${m.id} is under way: it cannot move` : `${m.id}: no night free of conflicts in the next 60`}
            </span>
          );
        })}
        {c.rule === "notice" && first && !first.notice?.sent && first.live && (
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNotify(first.id)} disabled={Boolean(busy)}>
            <Mail size={13} aria-hidden="true" /> {busy === `notify:${first.id}` ? "Sending…" : "Send the notices"}
          </button>
        )}
      </div>
      {problem && (
        <p className="cc-resolve-error" role="alert">
          <AlertTriangle size={13} aria-hidden="true" /> {problem}
        </p>
      )}
      {showPanel && (
        <div className="cc-workforce">
          <WorkforcePanel context={{ kind: "change-conflict", id: c.id, label: `Conflict: ${c.title}` }} playbook={canMove ? { id: RESOLVE, args: { conflict: c.id, title: c.title }, label: "Let the agents resolve it" } : null} onOpenWorkflow={onOpenWorkflow} compact limit={2} title="AI workforce on this conflict" />
        </div>
      )}
    </li>
  );
}

function Fact({ label, children }) {
  return (
    <div className="cc-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function useDrawerKeys(onClose) {
  const closeRef = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (before && typeof before.focus === "function" && document.contains(before)) before.focus();
    };
  }, [onClose]);
  return closeRef;
}

function Drawer({ label, onClose, children, footer = null, closeRef }) {
  return createPortal(
    <div className="cc-layer" role="presentation" data-raw onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="cc-drawer" role="dialog" aria-modal="true" aria-label={label}>
        <button ref={closeRef} type="button" className="cc-drawer-close" onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden="true" />
        </button>
        <div className="cc-drawer-body">{children}</div>
        {footer && <footer className="cc-drawer-foot">{footer}</footer>}
      </aside>
    </div>,
    document.body,
  );
}

function ItemDrawer({ item, conflicts, freezes, related, notices, items, now, busy, onClose, onOpen, onMove, onMoveNight, onNotify, onNavigate, onOpenWorkflow = null }) {
  const closeRef = useDrawerKeys(onClose);
  const [all, setAll] = useState(false);
  const [night, setNight] = useState(() => dayPlus(item.night, 1));
  useEffect(() => setNight(dayPlus(item.night, 1)), [item.night]);
  const Icon = SOURCE[item.source]?.icon ?? Wrench;
  const circuits = [...item.circuits].sort((a, b) => (a.criticality === "critical" ? 0 : 1) - (b.criticality === "critical" ? 0 : 1) || ["primary", "both", "protection"].indexOf(a.role) - ["primary", "both", "protection"].indexOf(b.role) || a.id.localeCompare(b.id));
  const shown = all ? circuits : circuits.slice(0, 18);
  const canMove = movable(item, now);
  const footer = (
    <div className="cc-drawer-actions">
      {canMove && item.move && (
        <button type="button" className="aur-btn" onClick={() => onMove(item.id, item.move)} disabled={Boolean(busy)}>
          <CalendarClock size={14} aria-hidden="true" /> {busy === `move:${item.id}` ? "Moving…" : `Move to ${item.move.window}`}
        </button>
      )}
      {canMove && (
        <span className="cc-night-pick">
          <label>
            <span className="cc-visually-hidden">Move to the night of</span>
            <select value={night} onChange={(e) => setNight(e.target.value)} aria-label="Move to the night of">
              {Array.from({ length: 14 }, (_, k) => dayPlus(item.night, k + 1)).map((d) => (
                <option key={d} value={d}>
                  {dohaDate(noon(d))} → {dohaDate(noon(dayPlus(d, 1)))}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => onMoveNight(item.id, night)} disabled={Boolean(busy)}>
            Move
          </button>
        </span>
      )}
      {item.live && item.clientCount > 0 && (
        <button type="button" className="aur-btn is-ghost" onClick={() => onNotify(item.id)} disabled={Boolean(busy)} title="Rania emails every client the works touch (the 12 most affected; the rest see it on the TT Web portal)">
          <Mail size={14} aria-hidden="true" /> {busy === `notify:${item.id}` ? "Sending…" : item.notice?.sent ? "Send the notices again" : "Send the notices"}
        </button>
      )}
      <button type="button" className="aur-btn is-ghost" onClick={() => onNavigate?.("network")}>
        <MapIcon size={14} aria-hidden="true" /> Network map
      </button>
    </div>
  );
  return (
    <Drawer label={`${item.id} on the change calendar`} onClose={onClose} footer={footer} closeRef={closeRef}>
      <div className="cc-drawer-eyebrow">
        <Icon size={14} aria-hidden="true" /> {SOURCE[item.source]?.label} · <span className="aur-mono">{item.id}</span>
      </div>
      <h2 className="cc-drawer-title">{item.title}</h2>
      <div className="cc-badges">
        <span className={`aur-badge ${/Awaiting|not sent/i.test(item.status) ? "is-warn" : item.live ? "is-info" : "is-muted"}`}>{item.status}</span>
        {item.urgency !== "planned" && <span className={`aur-badge ${item.urgency === "emergency" ? "is-bad" : "is-warn"}`}>{item.urgency === "emergency" ? "Emergency repair" : "Urgent change"}</span>}
        {item.tonight && <span className="aur-badge is-info">Tonight</span>}
        {item.worst ? <span className={`aur-badge ${SEVERITY_TONE[item.worst]}`}>{plural(conflicts.length, "conflict")} · worst {item.worst}</span> : <span className="aur-badge is-ok">No conflict</span>}
        {!item.live && <span className="aur-badge is-muted">Over</span>}
      </div>
      <p className="cc-drawer-detail">{item.detail}</p>

      <dl className="cc-facts">
        <Fact label="Window">
          <span className="aur-mono">{item.window}</span>
          <small>Night of {item.nightLabel}</small>
        </Fact>
        <Fact label="Where">
          {item.where}
          <small>{item.row}</small>
        </Fact>
        <Fact label="Approval">
          {item.cab?.ref ? `${item.cab.ref} · ` : ""}
          {item.cab?.status ?? "–"}
          <small>
            {item.cab?.by}
            {item.cab?.at ? ` · ${dohaWhen(item.cab.at)}` : ""}
          </small>
        </Fact>
        <Fact label="Notice">
          {item.notice?.sent ? `${plural(item.notice.given ?? 0, "working day")} given` : "Clients not told yet"}
          <small>
            Needs {item.notice?.needed}
            {item.notifiedAt ? ` · sent ${dohaWhen(item.notifiedAt)}` : item.noticePlannedAt ? ` · planned ${dohaWhen(item.noticePlannedAt)}` : ""}
          </small>
        </Fact>
        <Fact label="Impact">
          {item.impact}
          <small>
            {plural(item.servicesAffected ?? 0, "service")} on it{item.servicesDown ? `, ${item.servicesDown} interrupted` : ""} · {plural(item.criticalCircuits ?? 0, "critical circuit")}
          </small>
        </Fact>
        <Fact label="Team">
          {item.implementer ?? item.crew ?? "–"}
          <small>
            {item.team}
            {item.mop ? ` · ${item.mop}` : ""}
            {item.permit ? ` · permit ${item.permit}` : ""}
          </small>
        </Fact>
        <Fact label="Rollback">{item.rollback ?? "–"}</Fact>
        {item.moved && (
          <Fact label="Moved">
            {item.moved.from?.start ? `From ${dohaWhen(item.moved.from.start)}` : "Rescheduled"}
            <small>
              {item.moved.by ? `${item.moved.by} · ` : ""}
              {item.moved.at ? dohaWhen(item.moved.at) : ""}
              {item.moved.reason ? ` · ${item.moved.reason}` : ""}
            </small>
          </Fact>
        )}
        {item.raisedAt && (
          <Fact label="Raised">
            {dohaWhen(item.raisedAt)}
          </Fact>
        )}
      </dl>

      {conflicts.length > 0 && (
        <section className="cc-drawer-section">
          <h3>Conflicts</h3>
          <ul className="cc-conflicts is-drawer">
            {conflicts.map((c) => (
              <ConflictCard key={c.id} c={c} items={items} now={now} busy={busy} onLit={() => {}} onOpen={onOpen} onMove={onMove} onNotify={onNotify} onOpenWorkflow={onOpenWorkflow} />
            ))}
          </ul>
        </section>
      )}

      {freezes.length > 0 && (
        <section className="cc-drawer-section">
          <h3>Change freezes on its window</h3>
          {freezes.map((f) => (
            <div key={f.id} className={`cc-freeze-note is-${f.kind}`}>
              <strong>
                <Snowflake size={13} aria-hidden="true" /> {f.title}
              </strong>
              <span>
                {f.window} · {f.scope === "national" ? "national" : `routes ${f.segments.join(", ") || "–"}`}
              </span>
            </div>
          ))}
        </section>
      )}

      <section className="cc-drawer-section">
        <h3>
          Clients ({item.clientCount})
        </h3>
        {item.clients.length ? (
          <div className="cc-clients">
            {item.clients.map((c) => (
              <span key={c.id} className="cc-client" title={c.name}>
                {c.short}
              </span>
            ))}
          </div>
        ) : (
          <p className="cc-muted">No client's service is on it.</p>
        )}
      </section>

      <section className="cc-drawer-section">
        <h3>
          Circuits on its cables ({circuits.length})
        </h3>
        {circuits.length ? (
          <>
            <table className="aur-table cc-table">
              <thead>
                <tr>
                  <th>Circuit</th>
                  <th>Client</th>
                  <th>Path</th>
                  <th>During the works</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id} className={c.criticality === "critical" ? "is-critical" : ""}>
                    <td>
                      <strong className="aur-mono">{c.id}</strong>
                      <small>
                        {c.type}
                        {c.bandwidth ? ` · ${c.bandwidth}` : ""}
                      </small>
                    </td>
                    <td>
                      {c.client}
                      {c.criticality === "critical" && <span className="aur-badge is-bad cc-crit">critical</span>}
                    </td>
                    <td>{c.role === "both" ? "both paths" : c.role === "primary" ? "working path" : "protection path"}</td>
                    <td>{c.effect}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {circuits.length > shown.length && (
              <button type="button" className="cc-more" onClick={() => setAll(true)}>
                Show all {circuits.length}
              </button>
            )}
          </>
        ) : (
          <p className="cc-muted">{item.level === "site" ? "Site works: the services at the site are at risk while it works (see the clients above)." : "No twin circuit runs on its cables."}</p>
        )}
      </section>

      {related.length > 0 && (
        <section className="cc-drawer-section">
          <h3>In conflict with</h3>
          <div className="cc-refs">
            {related.map((x) => (
              <button key={x.id} type="button" className={`cc-ref${x.worst ? ` is-${x.worst}` : ""}`} onClick={() => onOpen(x.id)}>
                <strong>{x.id}</strong>
                <small>
                  {x.type} · {x.where} · {x.window}
                </small>
              </button>
            ))}
          </div>
        </section>
      )}

      {notices && (
        <section className="cc-drawer-section">
          <h3>Notices sent by Rania</h3>
          <p className="cc-muted">
            {dohaWhen(notices.at)}
            {notices.by ? ` · by ${notices.by}` : ""} · {notices.sent} of {notices.total} clients
          </p>
          <ul className="cc-notices">
            {notices.results.map((r) => (
              <li key={r.client}>
                <span className={`aur-badge ${["sent", "queued"].includes(r.status) ? "is-ok" : r.status === "preview" ? "is-info" : "is-bad"}`}>{r.status}</span>
                <span>
                  <strong>{r.name}</strong>
                  <small>
                    {r.to}
                    {r.detail ? ` · ${r.detail}` : ""}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Drawer>
  );
}

function FreezeDrawer({ freeze, affected, onClose, onOpen }) {
  const closeRef = useDrawerKeys(onClose);
  return (
    <Drawer label={`${freeze.title} change freeze`} onClose={onClose} closeRef={closeRef}>
      <div className="cc-drawer-eyebrow">
        <Snowflake size={14} aria-hidden="true" /> Change freeze · {FREEZE_KIND[freeze.kind] ?? freeze.kind}
      </div>
      <h2 className="cc-drawer-title">{freeze.title}</h2>
      <div className="cc-badges">
        <span className={`aur-badge ${freeze.active ? "is-bad" : "is-warn"}`}>{freeze.active ? "In force now" : "Coming"}</span>
        <span className="aur-badge is-muted">{freeze.scope === "national" ? "National: every route" : "Its routes and sites"}</span>
      </div>
      <p className="cc-drawer-detail">{freeze.detail}</p>
      <dl className="cc-facts">
        <Fact label="Window">
          <span className="aur-mono">{freeze.window}</span>
        </Fact>
        <Fact label="Asked by">{freeze.requestedBy ?? "–"}</Fact>
        {freeze.scope !== "national" && <Fact label="Routes">{freeze.segments.length ? freeze.segments.join(", ") : "–"}</Fact>}
        {freeze.sites?.length > 0 && <Fact label="Sites">{freeze.sites.join(", ")}</Fact>}
        {freeze.circuits?.length > 0 && <Fact label="Circuits">{freeze.circuits.join(", ")}</Fact>}
      </dl>
      {freeze.clientList?.length > 0 && (
        <section className="cc-drawer-section">
          <h3>Clients it protects</h3>
          <div className="cc-clients">
            {freeze.clientList.map((c) => (
              <span key={c.id} className="cc-client" title={c.name}>
                {c.short}
              </span>
            ))}
          </div>
        </section>
      )}
      <section className="cc-drawer-section">
        <h3>Works that fall in it</h3>
        {affected.length ? (
          <div className="cc-refs">
            {affected.map((x) => (
              <button key={x.id} type="button" className={`cc-ref${x.worst ? ` is-${x.worst}` : ""}`} onClick={() => onOpen(x.id)}>
                <strong>{x.id}</strong>
                <small>
                  {x.type} · {x.where} · {x.window}
                </small>
              </button>
            ))}
          </div>
        ) : (
          <p className="cc-muted">No works or change falls in this freeze in the nights shown.</p>
        )}
      </section>
    </Drawer>
  );
}

/**
 * The change calendar (NOC › Change calendar): QNBN's planned works and the CAB's change requests night by night, rings
 * and routes as rows, the change freezes as bands, every conflict with its reason and a proposed window, a detail drawer
 * with the clients and circuits, and the actions (move to the proposed window, send the notices).
 */
export default function ChangeCalendar({ onNavigate, onOpenWorkflow = null }) {
  const width = typeof window === "undefined" ? 1440 : window.innerWidth;
  const [days, setDays] = useState(width >= 1600 ? 14 : 7);
  const [layout, setLayout] = useState(width < 900 ? "agenda" : "grid");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [freezeId, setFreezeId] = useState(null);
  const [lit, setLit] = useState(null);
  const [rule, setRule] = useState("all");
  const [allShown, setAllShown] = useState(false);
  const [rev, setRev] = useState(0);
  const seq = useRef(0);
  const from = offset ? dayPlus(tonightDate(), offset) : null;

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const d = await nocApi.get("changes", { days, from });
      if (n !== seq.current) return;
      setData(d);
      setRev((r) => r + 1);
      setError(null);
    } catch (e) {
      if (n === seq.current) setError(e.message);
    }
  }, [days, from]);
  useLive("noc.changes.updated", load);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!openId) {
      setDetail(null);
      return undefined;
    }
    let live = true;
    nocApi.get(`changes/${encodeURIComponent(openId)}`).then(
      (d) => live && setDetail(d),
      () => live && setDetail(null),
    );
    return () => {
      live = false;
    };
  }, [openId, rev]);

  const view = useMemo(() => {
    if (!data) return null;
    const items = Object.fromEntries(data.items.map((x) => [x.id, x]));
    const index = new Map(data.nights.map((n, i) => [n.date, i]));
    const bands = data.freezes
      .map((f) => {
        const at = f.nights.map((d) => index.get(d)).filter((i) => i != null);
        return at.length ? { ...f, first: Math.min(...at), last: Math.max(...at) } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.first - b.first || b.last - a.last);
    const lanes = [];
    for (const b of bands) {
      const lane = lanes.find((l) => l.every((x) => x.last < b.first || x.first > b.last));
      if (lane) lane.push(b);
      else lanes.push([b]);
    }
    const cells = new Map();
    for (const x of data.items) {
      const key = `${x.row}|${x.night}`;
      (cells.get(key) ?? cells.set(key, []).get(key)).push(x);
    }
    const frozen = (row, date) => data.freezes.filter((f) => f.nights.includes(date) && (f.rows == null || f.rows.includes(row)));
    const tonight = data.nights.find((n) => n.tonight) ?? null;
    return { items, lanes, cells, frozen, tonight };
  }, [data]);

  const act = async (key, run) => {
    setBusy(key);
    setError(null);
    setMessage(null);
    try {
      const out = await run();
      setMessage(out?.message ?? "Done.");
      await load();
      return out;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(null);
    }
  };
  const onMove = (id, proposal, c = null) =>
    act(`move:${id}`, () =>
      nocApi.post(`changes/${encodeURIComponent(id)}/reschedule`, {
        start: proposal.start,
        end: proposal.end,
        reason: `${c ? `${c.label}: ${c.title}. ` : ""}Moved to ${proposal.window}, the next night in the 00:00–05:00 window with no conflict`,
      }),
    );
  const onMoveNight = (id, night) => act(`move:${id}`, () => nocApi.post(`changes/${encodeURIComponent(id)}/reschedule`, { night, reason: `Moved to the night of ${dohaDate(noon(night))} from the change calendar` }));
  const onNotify = (id) => act(`notify:${id}`, () => nocApi.post(`changes/${encodeURIComponent(id)}/notify`));
  const closeItem = useCallback(() => setOpenId(null), []);
  const closeFreeze = useCallback(() => setFreezeId(null), []);

  if (!data || !view) return <div className={error ? "aur-empty" : "aur-empty aur-scan"}>{error ? `The change calendar could not be read: ${error}` : "Reading the change calendar…"}</div>;

  const now = Date.now();
  const s = data.summary;
  const compact = data.days > 7;
  const tonightConflicts = view.tonight ? data.conflicts.filter((c) => c.night === view.tonight.date) : [];
  const worstTonight = tonightConflicts[0] ?? null;
  const unnotified = data.items.filter((x) => x.live && !x.notice?.sent && x.urgency !== "emergency" && x.clientCount > 0);
  const shownConflicts = rule === "all" ? data.conflicts : data.conflicts.filter((c) => c.rule === rule);
  const visibleConflicts = allShown ? shownConflicts : shownConflicts.slice(0, 6);
  const headline = worstTonight?.severity === "critical" ? `Tonight: ${lowerFirst(worstTonight.title)} are open at once` : tonightConflicts.length ? `Tonight: ${plural(tonightConflicts.length, "conflict")} on ${plural(view.tonight.items.length, "planned job")}` : `${plural(s.items, "planned job")} in ${plural(data.days, "night")}, ${s.conflicts ? plural(s.conflicts, "conflict") : "no conflict"}`;
  const lanesStart = 2;
  const rowsStart = lanesStart + view.lanes.length;
  const openItem = openId ? ((detail?.item?.id === openId ? detail.item : null) ?? view.items[openId] ?? null) : null;
  const openFreeze = freezeId ? data.freezes.find((f) => f.id === freezeId) : null;

  return (
    <div className="aur-page cc-page">
      <section className="aur-hero cc-top">
        <div className="cc-top-text">
          <div className="aur-eyebrow">
            <CalendarClock size={14} aria-hidden="true" /> Change calendar · maintenance window {data.window.label} Doha
          </div>
          <h1>{headline}</h1>
          <p>
            QNBN's planned works and the Change Advisory Board's change requests night by night, with the change freezes. Each conflict comes with its reason and a proposed window: the next night in the {data.window.label} window with no conflict and the notice a moved works needs.
          </p>
        </div>
        <div className="cc-top-side">
          {view.tonight && (
            <button type="button" className={`cc-tonight${worstTonight ? ` is-${worstTonight.severity}` : ""}`} onClick={() => (worstTonight ? setOpenId(worstTonight.items[0]) : view.tonight.items[0] && setOpenId(view.tonight.items[0]))}>
              <span className="cc-tonight-label">Tonight · {view.tonight.label}</span>
              <strong>
                {plural(view.tonight.items.length, "planned job")} · {view.tonight.conflicts ? plural(view.tonight.conflicts, "conflict") : "no conflict"}
              </strong>
              <small>{worstTonight ? `${worstTonight.label}: ${worstTonight.title}` : view.tonight.freezes.length ? `Freeze: ${data.freezes.filter((f) => view.tonight.freezes.includes(f.id)).map((f) => f.title).join(", ")}` : "Nothing in conflict tonight"}</small>
            </button>
          )}
          <div className="cc-controls">
            <div className="aur-tabs" role="tablist" aria-label="Layout">
              <button type="button" role="tab" aria-selected={layout === "grid"} onClick={() => setLayout("grid")}>
                <LayoutGrid size={13} aria-hidden="true" /> Calendar
              </button>
              <button type="button" role="tab" aria-selected={layout === "agenda"} onClick={() => setLayout("agenda")}>
                <List size={13} aria-hidden="true" /> Agenda
              </button>
            </div>
            <div className="aur-tabs" role="tablist" aria-label="Nights shown">
              {[7, 14].map((n) => (
                <button key={n} type="button" role="tab" aria-selected={days === n} onClick={() => setDays(n)}>
                  {n} nights
                </button>
              ))}
            </div>
            <div className="cc-step">
              <button type="button" className="aur-btn is-ghost is-small" onClick={() => setOffset((o) => Math.max(OFFSET.min, o - 7))} disabled={offset <= OFFSET.min} aria-label="A week earlier">
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
              <button type="button" className="aur-btn is-ghost is-small" onClick={() => setOffset(0)} disabled={offset === 0}>
                Tonight
              </button>
              <button type="button" className="aur-btn is-ghost is-small" onClick={() => setOffset((o) => Math.min(OFFSET.max, o + 7))} disabled={offset >= OFFSET.max} aria-label="A week later">
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {error && (
        <div className="cc-banner is-bad" role="alert">
          <AlertTriangle size={15} aria-hidden="true" /> {error}
        </div>
      )}
      {message && (
        <div className="cc-banner is-ok" role="status">
          <CheckCircle2 size={15} aria-hidden="true" /> {message}
        </div>
      )}

      <div className="aur-kpis cc-kpis">
        <div className="aur-kpi">
          <span className="aur-kpi-label">Works and changes</span>
          <span className="aur-kpi-value">{s.items}</span>
          <span className="aur-kpi-note">
            {plural(s.works, "planned works", "planned works")} · {plural(s.changes, "change request")}
          </span>
        </div>
        <div className={`aur-kpi ${s.bySeverity.critical ? "is-bad" : s.conflicts ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">Conflicts</span>
          <span className="aur-kpi-value">{s.conflicts}</span>
          <span className="aur-kpi-note">
            {s.bySeverity.critical} critical · {s.bySeverity.high} high · {s.bySeverity.medium} medium · {s.bySeverity.low} low
          </span>
        </div>
        <div className={`aur-kpi ${s.byRule["protection-path"] ? "is-bad" : "is-ok"}`}>
          <span className="aur-kpi-label">Both paths at once</span>
          <span className="aur-kpi-value">{s.byRule["protection-path"]}</span>
          <span className="aur-kpi-note">a critical circuit's working and protection paths</span>
        </div>
        <div className={`aur-kpi ${s.activeFreezes.length ? "is-warn" : ""}`}>
          <span className="aur-kpi-label">Change freezes</span>
          <span className="aur-kpi-value">{s.freezes}</span>
          <span className="aur-kpi-note">{s.activeFreezes.length ? `${s.activeFreezes.length} in force now` : "none in force now"}</span>
        </div>
        <div className={`aur-kpi ${unnotified.length ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">Notices to send</span>
          <span className="aur-kpi-value">{unnotified.length}</span>
          <span className="aur-kpi-note">QNBN gives {data.notice.qnbnWorkingDays} working days (tariff: {data.notice.tariffBusinessDays})</span>
        </div>
      </div>

      {layout === "grid" ? (
        <section className={`cc-board${compact ? " is-compact" : ""}`} style={{ "--cc-nights": data.nights.length }} aria-label={`Change calendar: ${data.nights[0].label} to ${data.nights.at(-1).label}, nights as columns, rings and routes as rows`}>
          <div className="cc-corner" style={{ gridRow: 1, gridColumn: 1 }}>
            <span>Ring or route</span>
            <small>Night (evening → morning)</small>
          </div>
          {data.nights.map((n, i) => (
            <div key={n.date} style={{ gridRow: 1, gridColumn: i + 2 }} className="cc-night-cell">
              <NightHead night={n} compact={compact} />
            </div>
          ))}
          {view.lanes.map((lane, li) => (
            <Fragment key={`lane-${li}`}>
              <div className="cc-lane-label" style={{ gridRow: lanesStart + li, gridColumn: 1 }}>
                {li === 0 && (
                  <>
                    <Snowflake size={13} aria-hidden="true" /> Change freezes
                  </>
                )}
              </div>
              {data.nights.map((n, i) => (
                <div key={n.date} className={`cc-lane-cell${n.tonight ? " is-tonight" : ""}`} style={{ gridRow: lanesStart + li, gridColumn: i + 2 }} />
              ))}
              {lane.map((f) => (
                <button key={f.id} type="button" className={`cc-band is-${f.kind}${f.active ? " is-active" : ""}`} style={{ gridRow: lanesStart + li, gridColumn: `${f.first + 2} / ${f.last + 3}` }} onClick={() => setFreezeId(f.id)} title={`${f.title} · ${f.window}${f.scope === "national" ? " · national" : ""}`}>
                  <Snowflake size={11} aria-hidden="true" /> {f.title}
                </button>
              ))}
            </Fragment>
          ))}
          {data.rows.map((r, ri) => (
            <Fragment key={r.id}>
              <div className="cc-row-label" style={{ gridRow: rowsStart + ri, gridColumn: 1 }}>
                <span>
                  {r.ring ? <Route size={12} aria-hidden="true" /> : null} {r.label}
                </span>
                <small>{r.items ? plural(r.items, "item") : "nothing planned"}</small>
              </div>
              {data.nights.map((n, ni) => {
                const list = view.cells.get(`${r.id}|${n.date}`) ?? [];
                const fz = view.frozen(r.id, n.date);
                return (
                  <div key={n.date} className={`cc-cell${n.tonight ? " is-tonight" : ""}${n.weekend ? " is-weekend" : ""}${fz.length ? " is-frozen" : ""}`} style={{ gridRow: rowsStart + ri, gridColumn: ni + 2 }} title={fz.length ? `Change freeze: ${fz.map((f) => f.title).join(", ")}` : undefined}>
                    {list.map((x) => (
                      <Chip key={x.id} item={x} compact={compact} lit={lit} open={openId === x.id} onOpen={setOpenId} />
                    ))}
                  </div>
                );
              })}
            </Fragment>
          ))}
        </section>
      ) : (
        <section className="cc-agenda" aria-label="Change calendar by night">
          {data.nights.map((n) => {
            const list = n.items.map((id) => view.items[id]).filter(Boolean);
            const fz = data.freezes.filter((f) => n.freezes.includes(f.id));
            return (
              <article key={n.date} className={`cc-agenda-night${n.tonight ? " is-tonight" : ""}`}>
                <header>
                  <strong>{n.label}</strong>
                  {n.tonight && <span className="aur-badge is-info">Tonight</span>}
                  {n.conflicts > 0 && <span className={`aur-badge ${SEVERITY_TONE[n.worst]}`}>{plural(n.conflicts, "conflict")}</span>}
                  {fz.map((f) => (
                    <button key={f.id} type="button" className={`cc-band is-${f.kind} is-inline`} onClick={() => setFreezeId(f.id)}>
                      <Snowflake size={11} aria-hidden="true" /> {f.title}
                    </button>
                  ))}
                </header>
                {list.length ? (
                  <ul>
                    {list.map((x) => {
                      const Icon = SOURCE[x.source]?.icon ?? Wrench;
                      return (
                        <li key={x.id}>
                          <button type="button" className={`cc-agenda-item${x.worst ? ` is-${x.worst}` : ""}${x.live ? "" : " is-past"}`} onClick={() => setOpenId(x.id)}>
                            <span className="cc-agenda-time aur-mono">
                              {dohaTime(x.start)}–{dohaTime(x.end)}
                            </span>
                            <span className="cc-agenda-what">
                              <strong>
                                <Icon size={12} aria-hidden="true" /> {x.id} · {x.type}
                              </strong>
                              <small>
                                {x.where} · {x.row} · {x.status} · {x.notice?.sent ? `${plural(x.notice.given ?? 0, "working day")}' notice` : "clients not told yet"}
                              </small>
                            </span>
                            {x.worst ? <span className={`aur-badge ${SEVERITY_TONE[x.worst]}`}>{plural(x.conflicts.length, "conflict")}</span> : <span className="aur-badge is-ok">clear</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="cc-muted">Nothing planned.</p>
                )}
              </article>
            );
          })}
        </section>
      )}

      <div className="aur-grid">
        <article className="aur-card aur-span-8 cc-card">
          <header className="aur-card-head">
            <ShieldAlert size={17} aria-hidden="true" />
            <div>
              <h2>Conflicts and proposed windows</h2>
              <div className="aur-card-sub">The most dangerous first · point at one to see its works on the calendar</div>
            </div>
          </header>
          <div className="aur-card-body">
            <div className="aur-tabs cc-rule-tabs" role="tablist" aria-label="Filter the conflicts by rule">
              <button
                type="button"
                role="tab"
                aria-selected={rule === "all"}
                onClick={() => {
                  setRule("all");
                  setAllShown(false);
                }}
              >
                All · {data.conflicts.length}
              </button>
              {Object.entries(data.rules).map(([key, r]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={rule === key}
                  onClick={() => {
                    setRule(key);
                    setAllShown(false);
                  }}
                  disabled={!s.byRule[key]}
                >
                  {r.short} · {s.byRule[key] ?? 0}
                </button>
              ))}
            </div>
            {shownConflicts.length ? (
              <>
                <ul className="cc-conflicts">
                  {visibleConflicts.map((c) => (
                    <ConflictCard key={c.id} c={c} items={view.items} now={now} busy={busy} onLit={setLit} onOpen={setOpenId} onMove={onMove} onNotify={onNotify} onOpenWorkflow={onOpenWorkflow} />
                  ))}
                </ul>
                {shownConflicts.length > visibleConflicts.length && (
                  <button type="button" className="aur-btn is-ghost cc-show-all" onClick={() => setAllShown(true)}>
                    Show the other {plural(shownConflicts.length - visibleConflicts.length, "conflict")}
                  </button>
                )}
              </>
            ) : (
              <p className="aur-empty">No conflict in the nights shown: every planned job has its own night, its notice and its window.</p>
            )}
          </div>
        </article>

        <div className="aur-span-4 cc-aside">
          <article className="aur-card cc-card cc-wf">
            <header className="aur-card-head">
              <Sparkles size={17} aria-hidden="true" />
              <div>
                <h2>Handed to the AI workforce</h2>
                <div className="aur-card-sub">Conflicts the agents resolved or are resolving this week</div>
              </div>
            </header>
            <div className="aur-card-body">
              {data.workforce?.length ? (
                <ul className="cc-wf-list">
                  {data.workforce.map((m) => {
                    const s = statusOf(m);
                    const moved = (m.moved ?? []).filter((x) => x.ok);
                    return (
                      <li key={m.id}>
                        <span className={`wkf-status is-${s.tone}`}>{s.label}</span>
                        <span className="cc-wf-text">
                          <strong>{m.conflict?.label ?? m.conflict?.id}</strong>
                          <small>{moved.length ? `Moved: ${moved.map((x) => `${x.id} to ${x.to}`).join(" · ")}` : (m.statusText ?? "Yousef is weighing the conflict")}</small>
                        </span>
                        {onOpenWorkflow ? (
                          <button type="button" className="wkf-link" onClick={() => onOpenWorkflow(m.id)} aria-label={`Open mission ${m.id}`}>
                            {m.id} <ArrowUpRight size={12} aria-hidden="true" />
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="cc-muted">No conflict handed to the agents this week. On a conflict, “Let the agents resolve it”: Yousef proposes the windows, the change owners agree, the duty NOC manager approves, the works move here and Rania tells the clients.</p>
              )}
            </div>
          </article>

          <article className="aur-card cc-card">
            <header className="aur-card-head">
              <Snowflake size={17} aria-hidden="true" />
              <div>
                <h2>Change freezes</h2>
                <div className="aur-card-sub">National days, events, exams, conferences and match days</div>
              </div>
            </header>
            <div className="aur-card-body">
              {data.freezes.length ? (
                <ul className="cc-freezes">
                  {data.freezes.map((f) => (
                    <li key={f.id}>
                      <button type="button" className={`cc-freeze-row is-${f.kind}`} onClick={() => setFreezeId(f.id)}>
                        <span className="cc-freeze-dot" aria-hidden="true" />
                        <span>
                          <strong>{f.title}</strong>
                          <small>
                            {f.window}
                            {f.active ? " · in force now" : ""}
                          </small>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="cc-muted">No change freeze in the nights shown.</p>
              )}
            </div>
          </article>

          <article className="aur-card cc-card">
            <header className="aur-card-head">
              <ShieldAlert size={17} aria-hidden="true" />
              <div>
                <h2>How the works are checked</h2>
                <div className="aur-card-sub">Each rule with its severity</div>
              </div>
            </header>
            <div className="aur-card-body">
              <ul className="cc-rules">
                {Object.entries(data.rules).map(([key, r]) => (
                  <li key={key}>
                    <span className={`aur-badge ${SEVERITY_TONE[r.severity]}`}>{SEVERITY_LABEL[r.severity]}</span>
                    <span>{r.label}</span>
                  </li>
                ))}
              </ul>
              <p className="cc-muted cc-small">{data.notice.source}. Maintenance window {data.window.label}; a moved works is notified again.</p>
            </div>
          </article>

          <article className="aur-card cc-card">
            <header className="aur-card-head">
              <History size={17} aria-hidden="true" />
              <div>
                <h2>What the NOC did</h2>
                <div className="aur-card-sub">Moves and notices from this calendar</div>
              </div>
            </header>
            <div className="aur-card-body">
              {data.log.length ? (
                <ul className="cc-log">
                  {data.log.map((l, i) => (
                    <li key={`${l.at}-${i}`}>
                      <span className={`aur-badge ${l.action === "notify" ? "is-info" : "is-ok"}`}>{l.action === "notify" ? "notice" : "moved"}</span>
                      <span>
                        {l.text}
                        <small>{dohaWhen(l.at)}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="cc-muted">Nothing moved or notified from the calendar yet.</p>
              )}
            </div>
          </article>
        </div>
      </div>

      {openItem && (
        <ItemDrawer
          item={openItem}
          conflicts={(detail?.item?.id === openId ? detail.conflicts : data.conflicts.filter((c) => c.items.includes(openId))).map((c) => ({ ...c, mission: c.mission ?? data.conflicts.find((x) => x.id === c.id)?.mission ?? null }))}
          freezes={detail?.item?.id === openId ? detail.freezes : data.freezes.filter((f) => Date.parse(f.start) < Date.parse(openItem.end) && Date.parse(f.end) > Date.parse(openItem.start))}
          related={detail?.item?.id === openId ? detail.related : data.items.filter((x) => x.id !== openId && data.conflicts.some((c) => c.items.includes(openId) && c.items.includes(x.id)))}
          notices={detail?.item?.id === openId ? detail.notices : null}
          items={{ ...view.items, ...Object.fromEntries((detail?.item?.id === openId ? detail.related : []).map((x) => [x.id, x])), [openItem.id]: openItem }}
          now={now}
          busy={busy}
          onClose={closeItem}
          onOpen={setOpenId}
          onMove={onMove}
          onMoveNight={onMoveNight}
          onNotify={onNotify}
          onNavigate={onNavigate}
          onOpenWorkflow={onOpenWorkflow}
        />
      )}
      {openFreeze && !openItem && (
        <FreezeDrawer
          freeze={openFreeze}
          affected={data.items.filter((x) => data.conflicts.some((c) => c.rule === "freeze" && c.freeze === openFreeze.id && c.items.includes(x.id)))}
          onClose={closeFreeze}
          onOpen={(id) => {
            setFreezeId(null);
            setOpenId(id);
          }}
        />
      )}
    </div>
  );
}
