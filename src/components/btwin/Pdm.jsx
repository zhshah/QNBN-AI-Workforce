// The business twin's predictive maintenance: each network plant asset's reading, the AI's forecast of when it reaches
// its limit, what the autonomy policy does about it and the agents' mission. "Let the agents fix it" starts the
// predictive-maintenance mission now (a person decided); a decision waiting above the spend limit is approved here.
import { useState } from "react";
import { Bot, CheckCircle2, Crosshair, ExternalLink, ShieldCheck, Wrench } from "lucide-react";
import { api } from "../../api.js";
import "./pdm.css";

const num = (n, d = 0) => (n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const pct = (v) => `${Math.min(99, Math.round((v ?? 0) * 100))}%`;
const hhmm = (iso) => (iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "—");
const daysText = (d) => (d == null ? "Stable" : d < 1 ? "Under a day" : `${Math.round(d)} day${Math.round(d) === 1 ? "" : "s"}`);
const WOULD = { auto: "act on its own", approval: "ask a manager to approve", notify: "flag it for the team", deferred: "wait for capacity" };
const sameEntity = (a, b) => a && b && a.kind === b.kind && (b.id == null || a.id === b.id);

/** Two weeks of the reading, the AI's forecast with its band, and the limit: where the line meets the limit, it fails. */
function Runway({ item, fmt }) {
  const m = item.metric;
  const past = [...(item.history ?? []), m.value].filter((v) => v != null && Number.isFinite(v));
  if (past.length < 2) return null;
  const until = item.repaired ? 0 : item.rulDays != null ? Math.min(12, Math.ceil(item.rulDays) + 1) : 6;
  const fc = (item.forecast ?? []).filter((f) => f.day <= until && Number.isFinite(f.value));
  const values = [...past, ...fc.flatMap((f) => [f.low, f.high]), m.threshold, m.base].filter(Number.isFinite);
  const pad = (Math.max(...values) - Math.min(...values)) * 0.08 || 1;
  const lo = Math.min(...values) - pad;
  const hi = Math.max(...values) + pad;
  const W = 320;
  const H = 70;
  const [L, R, T, B] = [4, 4, 8, 15];
  const span = past.length - 1 + (fc.at(-1)?.day ?? 0);
  const x = (d) => L + ((d + past.length - 1) / Math.max(1, span)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const pt = (d, v) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`;
  const history = past.map((v, i) => `${i ? "L" : "M"}${pt(i - (past.length - 1), v)}`).join("");
  const forecast = fc.length ? `M${pt(0, m.value)}${fc.map((f) => `L${pt(f.day, f.value)}`).join("")}` : "";
  const band = fc.length ? `M${pt(0, m.value)}${fc.map((f) => `L${pt(f.day, f.high)}`).join("")}${[...fc].reverse().map((f) => `L${pt(f.day, f.low)}`).join("")}Z` : "";
  const fail = !item.repaired && item.rulDays != null && item.rulDays <= until ? x(item.rulDays) : null;
  return (
    <svg className="bt-pdm-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${m.label}: the last two weeks and the AI's forecast against the limit of ${fmt(m.threshold)}`}>
      <line className="bt-pdm-limit" x1={L} x2={W - R} y1={y(m.threshold)} y2={y(m.threshold)} />
      <text className="bt-pdm-t is-limit" x={L + 2} y={y(m.threshold) - 3}>
        limit {fmt(m.threshold)}
      </text>
      {band && <path className="bt-pdm-band" d={band} />}
      <path className="bt-pdm-past" d={history} />
      {forecast && <path className="bt-pdm-fc" d={forecast} />}
      <line className="bt-pdm-now" x1={x(0)} x2={x(0)} y1={T - 4} y2={H - B + 2} />
      <circle className="bt-pdm-dot" cx={x(0)} cy={y(m.value)} r="3" />
      {fail != null && <circle className="bt-pdm-fail" cx={fail} cy={y(m.threshold)} r="3.6" />}
      <text className="bt-pdm-t" x={L} y={H - 3}>
        14 days ago
      </text>
      <text className="bt-pdm-t" x={x(0)} y={H - 3} textAnchor={fc.length ? "middle" : "end"}>
        now
      </text>
      {fc.length > 0 && (
        <text className="bt-pdm-t" x={W - R} y={H - 3} textAnchor="end">
          +{fc.at(-1).day} days
        </text>
      )}
    </svg>
  );
}

/** One asset: the reading against its limit, the forecast, the value of acting, the policy's decision and the mission. */
function PdmItem({ item, ctx, compact = false }) {
  const [busy, setBusy] = useState(false);
  const m = item.metric;
  const fmt = (v) => `${num(v, m.digits)}${m.unit ? ` ${m.unit}` : ""}`;
  const d = item.decision;
  const missionId = item.mission?.id ?? item.repaired?.missionId ?? null;
  const tone = item.repaired ? "ok" : item.rulDays != null && item.rulDays <= 6 ? "down" : "warn";
  const run = async (fn, said) => {
    setBusy(true);
    try {
      const r = await fn();
      ctx.notify?.({ tone: "ok", text: said(r) });
      ctx.reload?.();
    } catch (e) {
      ctx.notify?.({ tone: "down", text: e.message });
    } finally {
      setBusy(false);
    }
  };
  const act = () => run(() => api.autonomyAct(item.signalId), (r) => (r?.missionId ? `Mission ${r.missionId} started: ${item.title}` : `The agents are on it: ${item.title}`));
  const approve = () => run(() => api.autonomyDecide(d.id, true), (r) => (r?.missionId ? `Approved: mission ${r.missionId} started` : "Approved: the agents are on it"));
  let status = null;
  if (item.repaired) status = { tone: "ok", text: `Fixed at ${hhmm(item.repaired.at)}: the reading is back in its normal band` };
  else if (item.mission) status = { tone: "info", text: `Agents on it: ${item.mission.statusText ?? item.mission.status}` };
  else if (d?.status === "waiting_approval") status = { tone: "warn", text: d.reason ?? "Waiting for a manager's approval" };
  else if (d?.mode === "shadow") status = { tone: "muted", text: `Autonomy is off: the policy would ${WOULD[d.would] ?? "flag it for the team"}` };
  else if (d?.mode === "notify") status = { tone: "muted", text: d.reason ?? "Flagged for the team" };
  return (
    <li className={`bt-pdm-item tone-${tone}`}>
      <div className="bt-pdm-top">
        <span className="bt-pdm-name">
          <b>{item.title}</b>
          <small>
            {item.classLabel} · {item.zone} · {num(item.sensors)} sensors
          </small>
        </span>
        <span className="bt-pdm-rul">
          <b>{item.repaired ? "Fixed" : daysText(item.rulDays)}</b>
          <small>{item.repaired ? "today" : "to the limit"}</small>
        </span>
      </div>
      <div className="bt-pdm-reading">
        <span>
          {m.label} <b>{fmt(m.value)}</b>
        </span>
        <span>
          healthy {fmt(m.base)} · limit {fmt(m.threshold)}
        </span>
      </div>
      <Runway item={item} fmt={fmt} />
      {!compact && (
        <dl className="bt-pdm-facts">
          {item.repaired ? (
            <div>
              <dt>Health now</dt>
              <dd>{num(item.health)}/100</dd>
            </div>
          ) : (
            <>
              <div>
                <dt>Fails within 14 days</dt>
                <dd>{pct(item.failureProb)}</dd>
              </div>
              <div>
                <dt>Model confidence</dt>
                <dd>{pct(item.confidence)}</dd>
              </div>
            </>
          )}
          <div>
            <dt>Planned job</dt>
            <dd>{item.costQar != null ? qar(item.costQar) : "—"}</dd>
          </div>
          <div>
            <dt>Failure avoided</dt>
            <dd>{item.costQar != null ? qar((item.valueQar ?? 0) + item.costQar) : "—"}</dd>
          </div>
        </dl>
      )}
      {item.recommendation && !item.repaired && (
        <p className="bt-pdm-plan">
          <Wrench size={12} aria-hidden="true" />
          <span>
            {item.recommendation}
            {item.vendor ? ` · ${item.vendor}` : ""}
          </span>
        </p>
      )}
      {status && <p className={`bt-pdm-status tone-${status.tone}`}>{status.text}</p>}
      <div className="bt-pdm-actions">
        {!item.repaired && !item.mission && d?.status === "waiting_approval" && (
          <button type="button" className="bt-btn is-primary is-small" onClick={approve} disabled={busy} data-perm="missions.approve" data-perm-amount={item.costQar ?? 0}>
            <CheckCircle2 size={13} aria-hidden="true" /> Approve {qar(item.costQar)}
          </button>
        )}
        {!item.repaired && !item.mission && d?.status !== "waiting_approval" && (
          <button type="button" className="bt-btn is-primary is-small" onClick={act} disabled={busy} data-perm="missions.start">
            <Bot size={13} aria-hidden="true" /> {busy ? "Starting…" : "Let the agents fix it"}
          </button>
        )}
        {missionId && (
          <button type="button" className="bt-btn is-small" onClick={() => ctx.onOpenWorkflow?.(missionId)}>
            <ExternalLink size={13} aria-hidden="true" /> Follow mission {missionId}
          </button>
        )}
        {item.entity && ctx.select && !compact && (
          <button type="button" className="bt-btn is-small" onClick={() => ctx.select(item.entity)}>
            <Crosshair size={13} aria-hidden="true" /> Show in the twin
          </button>
        )}
      </div>
    </li>
  );
}

/** The IoT lens's predictive maintenance: what will reach a limit, days ahead, and what the agents do about it. */
export function PdmSection({ pdm, ctx }) {
  if (!pdm?.assets) return null;
  const p = pdm.policy;
  return (
    <section className="bt-pdm" aria-label="Predictive maintenance">
      <h4>
        Predictive maintenance · days ahead <span>{pdm.atRisk ? `${pdm.atRisk} of ${pdm.assets} assets` : `${pdm.assets} assets healthy`}</span>
      </h4>
      <div className="bt-pdm-sum">
        <span>
          <b>{num(pdm.sensors)}</b>
          <small>sensors on the plant</small>
        </span>
        <span>
          <b>{num(pdm.atRisk)}</b>
          <small>reach a limit in 14 days</small>
        </span>
        <span>
          <b>{qar(pdm.valueAtStakeQar)}</b>
          <small>saved by acting now</small>
        </span>
      </div>
      {p && (
        <p className="bt-pdm-policy">
          <ShieldCheck size={13} aria-hidden="true" />
          <span>
            {p.enabled && p.predictive
              ? `Autonomy on: the agents act alone at ${pct(p.minConfidence)} confidence and up to ${qar(p.spendLimitQar)}; above that a manager approves.`
              : "Autonomy off: the agents record what they would do; a person starts each job."}
          </span>
          {ctx.onOpenView && (
            <button type="button" onClick={() => ctx.onOpenView("platform", "ops")}>
              Policy
            </button>
          )}
        </p>
      )}
      {pdm.items.length > 0 && (
        <ul className="bt-pdm-list">
          {pdm.items.map((item) => (
            <PdmItem key={item.id} item={item} ctx={ctx} />
          ))}
        </ul>
      )}
      {pdm.others?.length > 0 && (
        <div className="bt-pdm-ok">
          <small>Within their normal band</small>
          <ul>
            {pdm.others.map((o) => (
              <li key={o.id} title={`${o.classLabel}: ${o.metric.label} ${num(o.metric.value, o.metric.digits)} ${o.metric.unit}`}>
                <i aria-hidden="true" />
                {o.name.split(" · ")[0]}
                <b>{o.health}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The prediction for what is selected in the twin (a cooling unit, the power plant, a closure), if the AI has one. */
export function PdmFor({ v, entity, ctx }) {
  const items = (v.pdm?.items ?? []).filter((x) => sameEntity(x.entity, entity));
  if (!items.length) return null;
  return (
    <section className="bt-pdm" aria-label="Predictive maintenance">
      <h4>
        Predictive maintenance <span>{items.length}</span>
      </h4>
      <ul className="bt-pdm-list">
        {items.map((item) => (
          <PdmItem key={item.id} item={item} ctx={ctx} compact />
        ))}
      </ul>
    </section>
  );
}
