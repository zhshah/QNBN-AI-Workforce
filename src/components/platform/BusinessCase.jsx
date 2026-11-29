import { useEffect, useState } from "react";
import { ArrowRight, Bot, Boxes, Calculator, CheckCircle2, CircleAlert, Database, Factory, Gauge, GitBranch, Headset, LoaderCircle, PlugZap, Radar, ShieldCheck, Sparkles, Target, TrendingUp, UserCheck, Workflow } from "lucide-react";
import ValueBreakdown from "../value/ValueBreakdown.jsx";
import { qar, qarYear, useValueLedger, yearBasis } from "../value/valueLedger.js";
import ValueSource from "../value/ValueSource.jsx";

const fmt = (m) => (m.actual == null ? "–" : m.format === "pct" ? `${Math.round(m.actual * 100)}%` : m.format === "hours" ? `${m.actual.toFixed(1)} h` : `${m.actual.toFixed(1)}×`);
const goal = (m) => (m.format === "pct" ? `${Math.round(m.target * 100)}%` : m.format === "hours" ? `${m.target} h` : `${m.target}×`);
// The line-by-line breakdown is folded away; "How calculated" opens it and brings it into view.
const toBreakdown = () => {
  const box = document.getElementById("bc-value");
  if (!box) return;
  box.open = true;
  requestAnimationFrame(() => box.scrollIntoView({ behavior: "smooth", block: "start" }));
};
const thousands = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : Math.round(n).toLocaleString("en-US"));
// The kinds of requests that need several departments and partners: the range of minutes people would spend on them.
const MULTI_TEAM = ["guest_request", "maintenance", "airport_transfer", "it_incident", "late_checkout", "staff_cover"];




// Why this alongside Microsoft 365 Copilot and Copilot Studio: three layers, and what an operations layer proves live.
const LAYER_ICON = { m365: Sparkles, studio: Boxes, workforce: Bot };
const PROOF_ICON = { channels: Headset, plans: Workflow, people: UserCheck, records: Database, ahead: Radar, open: PlugZap };

function WithCopilot({ data, onOpen, canOpen }) {
  if (!data) return null;
  const go = (target) => (target && canOpen(target[0]) ? () => onOpen?.(target[0], target[1] ?? undefined) : null);
  return (
    <section className="bc-section bc-why">
      <header>
        <span className="bc-num">4</span>
        <div>
          <h3>With Microsoft 365 Copilot and Copilot Studio</h3>
          <p>{data.headline}</p>
        </div>
      </header>
      <div className="bc-layers">
        {data.layers.map((l) => {
          const Icon = LAYER_ICON[l.id] ?? Sparkles;
          const open = go(l.go);
          return (
            <article key={l.id} className={`bc-layer is-${l.id}`}>
              <span className="bc-layer-icon">
                <Icon size={16} aria-hidden="true" />
              </span>
              <small>{l.role}</small>
              <strong>{l.title}</strong>
              <p>{l.line}</p>
              <em>{l.proof}</em>
              {open && (
                <button type="button" className="bc-why-go" onClick={open}>
                  See it <ArrowRight size={12} aria-hidden="true" />
                </button>
              )}
            </article>
          );
        })}
      </div>
      <div className="bc-proofs">
        {data.proofs.map((p) => {
          const Icon = PROOF_ICON[p.id] ?? CheckCircle2;
          const open = go(p.go);
          return (
            <article key={p.id} className="bc-proof">
              <div className="bc-proof-figure">
                <strong>{Number(p.figure ?? 0).toLocaleString("en-US")}</strong>
                <small>{p.label}</small>
              </div>
              <h4>
                <Icon size={14} aria-hidden="true" /> {p.title}
              </h4>
              <p>{p.line}</p>
              <small className="bc-proof-detail">{p.detail}</small>
              {open && (
                <button type="button" className="bc-why-go" onClick={open}>
                  See it <ArrowRight size={12} aria-hidden="true" />
                </button>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The same hotel at full scale: every guest contact through the agents, day and night (the value ledger's projection on
 * the same rules), with the Azure bill it runs up: the AI's usage and the platform. Every headline can be taken apart:
 * the value by category, created − cost = net, and the staff hours by where they come from.
 */
const MIX = { staff: ["Staff time freed", "#6CB8F6"], revenue: ["Revenue won", "#4CC38A"], protected: ["Revenue protected", "#E8C268"], avoided: ["Failures avoided", "#B497F0"], energy: ["Energy saved", "#7FD6D0"] };

/** Rounds the parts to `step` so they add up to `total` rounded to `step` (largest remainder): a breakdown sums to its headline. */
function roundParts(parts, total, step) {
  const units = parts.map((p) => p / step);
  const out = units.map(Math.floor);
  let left = Math.round(total / step) - out.reduce((a, b) => a + b, 0);
  const order = units.map((u, i) => [u - out[i], i]).sort((a, b) => b[0] - a[0]);
  for (let j = 0; left !== 0 && j < order.length * 2; j++) {
    const [, i] = left > 0 ? order[j % order.length] : order[order.length - 1 - (j % order.length)];
    if (left < 0 && out[i] <= 0) continue;
    out[i] += Math.sign(left);
    left -= Math.sign(left);
  }
  return out.map((n) => n * step);
}

function FullScale({ s, rooms, inputs }) {
  if (!s) return null;
  const y = s.perYear;
  const usd = (n) => `$${thousands(n)}`;
  const qarM = (n) => `QAR ${(n / 1e6).toFixed(2)}M`;
  // Shown to the hundredth of a million, so that created − cost = net and the categories add up to created on screen.
  const step = 10_000;
  const [net, cost] = [Math.round(y.total / step) * step, Math.round(y.cost / step) * step];
  const created = net + cost;
  const mix = (s.byCategory ?? []).filter((c) => c.perYear >= 0.005 * y.created).sort((a, b) => b.perYear - a.perYear);
  const shown = roundParts(
    mix.map((c) => c.perYear),
    created,
    step,
  );
  return (
    <div className="bc-scale">
      <div className="bc-scale-head">
        <span className="bc-kicker">
          <TrendingUp size={14} aria-hidden="true" /> At full scale · a projection
        </span>
        <h4>The same {rooms}-room hotel with every guest contact going through the agents, 24/7</h4>
        <p title={s.basis}>{s.basis}</p>
        <ValueSource inputs={inputs} className="is-dark" />
      </div>
      <div className="bc-scale-kpis">
        <div>
          <strong>{thousands(y.conversations)}</strong>
          <small>AI conversations a year</small>
        </div>
        <div>
          <strong>{thousands(y.missions)}</strong>
          <small>missions a year, {thousands(y.handoffs)} hand-offs</small>
        </div>
        <div>
          <strong>{(y.staffHours / 1e3).toFixed(1)}K h</strong>
          <small>
            staff hours freed a year{s.fullTimeRoles ? `, ≈ ${s.fullTimeRoles} full-time roles of ${Number(s.hoursPerFullTimeRole).toLocaleString("en-US")} hours` : ""}
            {s.minutesPerMission ? `: ${s.minutesPerConversation} min a conversation, ${s.minutesPerMission} a mission` : ""}
          </small>
        </div>
        <div className="is-gold">
          <strong>{qarM(net)}</strong>
          <small>
            value a year: {qarM(created)} created − {qarM(cost)} AI and Azure
          </small>
        </div>
        <div>
          <strong>{s.valuePerQarOfCost?.toFixed(1)}×</strong>
          <small>value created per QAR of AI and Azure</small>
        </div>
        <div>
          <strong>{usd(s.azure.usdPerYear)}</strong>
          <small>
            estimated Azure a year, bottom-up: {usd(s.azure.voiceUsd)} voice + {usd(s.azure.modelsUsd)} AI models + {usd(s.azure.platformUsd)} platform
            {s.azure.perOccupiedRoomNightUsd ? ` · $${s.azure.perOccupiedRoomNightUsd.toFixed(2)} per occupied room-night` : ""}
          </small>
        </div>
      </div>
      {mix.length > 0 && (
        <div className="bc-scale-mix">
          <span className="bc-scale-mix-title">Where the {qarM(created)} comes from</span>
          <div className="bc-scale-mix-bar" aria-hidden="true">
            {mix.map((c) => (
              <span key={c.key} style={{ flexGrow: c.perYear, background: MIX[c.key]?.[1] ?? "#9FB3C8" }} />
            ))}
          </div>
          <ul className="bc-scale-mix-legend">
            {mix.map((c, i) => (
              <li key={c.key}>
                <i style={{ background: MIX[c.key]?.[1] ?? "#9FB3C8" }} aria-hidden="true" />
                {MIX[c.key]?.[0] ?? c.label} <b>{qarM(shown[i])}</b>
              </li>
            ))}
            <li className="is-cost">
              − AI and Azure <b>{qarM(cost)}</b> = <b className="is-net">{qarM(net)}</b>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * The business case, measured: who the solution is for and the pain it removes, success defined as targets with the
 * live actuals from Microsoft Fabric, what changes and what it is worth (the value ledger, and the same hotel at full
 * scale), how often it happens, and how the pattern is reused and documented.
 */
export default function BusinessCase({ onOpen, canOpen = () => false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [why, setWhy] = useState(null);
  const { data: ledger } = useValueLedger();
  useEffect(() => {
    fetch("/api/business-case")
      .then((r) => (r.ok ? r.json() : r.json().then((b) => Promise.reject(new Error(b.error ?? `HTTP ${r.status}`)))))
      .then(setData, (e) => setError(e.message));
    // The comparison is optional: the page stands without it.
    fetch("/api/value-proposition")
      .then((r) => (r.ok ? r.json() : null))
      .then(setWhy, () => setWhy(null));
  }, []);
  if (!data || !ledger)
    return (
      <div className="bc bc-loading">
        {error ? (
          `Could not load the business case: ${error}`
        ) : (
          <>
            <LoaderCircle size={16} className="spin" aria-hidden="true" /> Measuring the business case on Microsoft Fabric…
          </>
        )}
      </div>
    );
  const f = Object.fromEntries(data.frequency.map((x) => [x.label, x.perDay]));
  const met = data.success.filter((m) => m.actual != null && m.actual >= m.target).length;
  const v = ledger.last90;
  const categories = v.categories.filter((c) => c.key !== "aicost").map((c) => [c.label, c.subtotal]);
  const maxCat = Math.max(1, ...categories.map(([, x]) => x ?? 0));
  const span = MULTI_TEAM.map((type) => ledger.missionMinutes?.[type]).filter(Boolean);
  return (
    <div className="bc">
      <section className="bc-hero">
        <div>
          <span className="bc-kicker">
            <Target size={14} aria-hidden="true" /> Business case
          </span>
          <h2>An AI workforce that runs the operation, measured</h2>
          <p>Measured on the record in Microsoft Fabric{data.source === "model" ? " (from the record's model while Fabric is unreachable)" : ""} and the value ledger.</p>
        </div>
        <div className="bc-hero-kpis">
          <div>
            <strong>{qarYear(v.perYear)}</strong>
            <small>a year, {yearBasis(ledger)}</small>
            <button type="button" className="vb-link is-dark" onClick={toBreakdown}>
              <Calculator size={12} aria-hidden="true" />
              <span>How calculated</span>
            </button>
            <ValueSource inputs={ledger.inputs} className="is-dark" />
          </div>
          <div>
            <strong>{v.sanity.valuePerQarOfCost?.toFixed(1)}×</strong>
            <small>value per QAR of AI and Azure cost</small>
          </div>
          <div>
            <strong>
              {met}/{data.success.length}
            </strong>
            <small>success targets met</small>
          </div>
        </div>
      </section>

      <section className="bc-section">
        <header>
          <span className="bc-num">1</span>
          <div>
            <h3>The challenge</h3>
            <p>The pain in numbers, and what success means</p>
          </div>
        </header>
        <div className="bc-pain">
          <h4>
            <CircleAlert size={15} aria-hidden="true" /> The pain, measured on a {data.rooms ?? 300}-room hotel at {Math.round(data.occupancy ?? 0)}% occupancy
          </h4>
          <ul>
            <li>
              <strong>{Math.round(data.guestConversationsPerDay ?? f["AI conversations"] ?? 0)}</strong> guest conversations a day, each about {ledger.rates.minutesPerConversation} minutes of a person's time
            </li>
            <li>
              <strong>{Math.round(f["Multi-agent missions"] ?? 0)}</strong> requests a day that need several departments and partners{span.length ? ` (${Math.min(...span)} to ${Math.max(...span)} minutes of calls and follow-ups each)` : ""}
            </li>
            <li>
              <strong>{Math.round(f["Call minutes handled by AI"] ?? 0)}</strong> minutes of phone calls a day and <strong>{Math.round(f["WhatsApp, SMS and email messages"] ?? 0)}</strong> messages
            </li>
            <li>
              <strong>{(f["Work orders raised"] ?? 0).toFixed(1)}</strong> work orders a day, and every unplanned failure costs repair, downtime and guest compensation
            </li>
          </ul>
        </div>
        <div className="bc-success">
          {data.success.map((m) => {
            const ok = m.actual != null && m.actual >= m.target;
            return (
              <article key={m.id} className={ok ? "is-met" : "is-below"}>
                <span className="bc-status">{ok ? <CheckCircle2 size={14} aria-hidden="true" /> : <Gauge size={14} aria-hidden="true" />} {ok ? "Target met" : "Improving"}</span>
                <strong>{fmt(m)}</strong>
                <p>{m.label}</p>
                <div className="bc-progress">
                  <i style={{ width: `${Math.min(100, ((m.actual ?? 0) / m.target) * 100)}%` }} />
                </div>
                <small>
                  Target {goal(m)} · {m.basis}
                </small>
              </article>
            );
          })}
        </div>
      </section>

      <section className="bc-section">
        <header>
          <span className="bc-num">2</span>
          <div>
            <h3>The impact</h3>
            <p>What it is worth and how often it happens</p>
          </div>
        </header>
        <div className="bc-impact">
          <div className="bc-worth">
            <h4>
              What it is worth <small>last {ledger.period.days} days · {ledger.period.source === "fabric" ? "Microsoft Fabric" : "the record's model"}</small>
            </h4>
            <div className="bc-worth-total">
              <strong>{qar(v.total)}</strong>
              <small>
                after {qar(v.cost)} of AI and Azure running cost · {qarYear(v.perYear)} a year
              </small>
              <ValueSource inputs={ledger.inputs} />
            </div>
            <ul className="bc-cats">
              {categories.map(([label, x]) => (
                <li key={label}>
                  <span>{label}</span>
                  <i style={{ width: `${((x ?? 0) / maxCat) * 100}%` }} />
                  <strong>{qar(x)}</strong>
                </li>
              ))}
            </ul>
          </div>
          <div className="bc-often">
            <h4>How often</h4>
            <ul>
              {data.frequency.map((x) => (
                <li key={x.label}>
                  <strong>{x.perDay >= 10 ? Math.round(x.perDay).toLocaleString("en-US") : x.perDay.toFixed(1)}</strong>
                  <span>
                    {x.label} {x.unit}
                  </span>
                  <small>{Math.round(x.perDay * 365).toLocaleString("en-US")} a year</small>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <FullScale s={ledger.fullScale} rooms={ledger.basis?.rooms ?? data.rooms ?? 300} inputs={ledger.inputs} />
        <details id="bc-value" className="bc-value">
          <summary>
            <Calculator size={14} aria-hidden="true" /> How we calculated it, line by line <small>{qarYear(v.perYear)} a year</small>
          </summary>
          <ValueBreakdown ledger={ledger} kicker={false} />
        </details>
      </section>

      <section className="bc-section">
        <header>
          <span className="bc-num">3</span>
          <div>
            <h3>Reuse it</h3>
            <p>Building blocks that transfer</p>
          </div>
        </header>
        <div className="bc-reuse">
          <div className="bc-blocks">
            {[
              [Factory, `${data.reuse.industries} industry packs`, "One click each; the AI drafts any other", "industry"],
              [Sparkles, `Agent Studio · ${data.reuse.agents} agents, ${data.reuse.skills} skills`, "New agents from a sentence", "designer", "agents"],
              [GitBranch, "Designer canvas", "Processes drawn or described in plain words", "designer", "scenarios"],
              [Boxes, "Integration adapters", "One keyless module per Microsoft service", "cloud"],
              [ShieldCheck, "Trust center and value ledger", "Governance and measured value, built in", "trust"],
            ].map(([Icon, title, sub, view, section]) => {
              const body = (
                <>
                  <Icon size={16} aria-hidden="true" />
                  <span>
                    <strong>{title}</strong>
                    <small>{sub}</small>
                  </span>
                </>
              );
              return canOpen(view) ? (
                <button key={title} type="button" className="bc-block" onClick={() => onOpen?.(view, section)}>
                  {body}
                  <ArrowRight size={14} className="bc-block-go" aria-hidden="true" />
                </button>
              ) : (
                <div key={title} className="bc-block">
                  {body}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <WithCopilot data={why} onOpen={onOpen} canOpen={canOpen} />
    </div>
  );
}
