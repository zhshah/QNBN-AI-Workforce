import { useMemo, useState } from "react";
import { Bell, BellRing, CalendarClock, CircleAlert, Coins, Gauge, Leaf, LoaderCircle, OctagonPause, Plus, Siren, TrendingUp, Wallet } from "lucide-react";
import { useSettingsState } from "../../../shell/settingsStore.js";
import { useRecipients } from "../../../monitoring/monitoringApi.js";
import { aiApi, money, pct, tokens } from "./aiApi.js";
import { AdminLink, Card, Chip, Field, LoadState, NumberBox, SaveBar, Stat, currencyOf, failure, pick, same, savedLine, useAdmin, useAiData, useDraft, useSaver } from "./configKit.jsx";

/**
 * Admin › AI control center › Budget & alerts: the month so far against the budget, the budget and what happens when it
 * is spent (the group ai.budget), and who is told: the rules of Monitoring & alerts that watch "AI spend and budget"
 * and "AI limits and pauses", with a rule for them in one click.
 */

const KEYS = ["monthlyUsd", "thresholds", "atLimit", "economyModel", "dailyTokens", "currency"];
const LEVELS = ["50", "75", "80", "90", "100"];
const AT_LIMIT = [
  { value: "alert", icon: Bell, title: "Tell only", text: "Everything carries on. The people in the AI alert rules below are told at each threshold." },
  { value: "economy", icon: Leaf, title: "Switch to the economy model", text: "The parts that aren't essential move to a smaller model you choose; the essential ones keep theirs." },
  { value: "pause", icon: OctagonPause, title: "Pause what isn't essential", text: "The parts that aren't essential wait until next month or a larger budget; the essential ones carry on." },
];
const AI_SERVICES = ["ai-spend", "ai-limits"];
const AI_RULE = { name: "AI spend and limits", enabled: true, services: ["ai-spend", "ai-limits"], severity: "warning", recipients: ["admins"], channels: ["email", "teams"], repeatMinutes: 240, recovery: true, quietFrom: "", quietTo: "", dailySummary: false };
const CHANNEL = { email: "Email", teams: "Teams", sms: "SMS", whatsapp: "WhatsApp" };
const covers = (rule) => rule.services.some((s) => s === "all" || s === "group:ai" || AI_SERVICES.includes(s));
const daysIn = (month) => {
  const [y, m] = String(month ?? "").split("-").map(Number);
  return y && m ? new Date(Date.UTC(y, m, 0)).getUTCDate() : 30;
};

/** The month so far: spent and forecast on a bar with the budget's thresholds. */
function MonthSoFar({ budget, draft, currency, dirty }) {
  const monthly = Number(draft.monthlyUsd) || 0;
  const spent = budget?.spentUsd ?? 0;
  const forecast = budget?.forecastUsd ?? 0;
  const share = monthly > 0 ? (spent / monthly) * 100 : null;
  const scale = Math.max(monthly, forecast, spent) * 1.06 || 1;
  const at = (usd) => `${Math.min(100, (usd / scale) * 100)}%`;
  const warnAt = [...draft.thresholds].map(Number).sort((a, b) => a - b).find((t) => t < 100) ?? 80;
  const state = monthly <= 0 ? "none" : share >= 100 ? "reached" : share >= warnAt || forecast > monthly ? "warning" : "ok";
  const label = { none: ["muted", "No budget"], ok: ["ok", "On track"], warning: ["warn", forecast > monthly && share < warnAt ? "Heading over" : "Near the budget"], reached: ["bad", "Spent"] }[state];
  const now = new Date();
  const days = daysIn(budget?.month);
  const left = Math.max(0, days - now.getDate());
  return (
    <section className="aicf-budget" aria-labelledby="aicf-month">
      <div className="aicf-budget-head">
        <div>
          <h3 id="aicf-month">This month so far</h3>
          <p className="aicf-budget-big">
            <strong>{money(spent, currency)}</strong>
            <span>{monthly > 0 ? `of ${money(monthly, currency)} · ${pct(share, share < 10 ? 1 : 0)} used` : "spent, no monthly budget set"}</span>
          </p>
        </div>
        <Chip tone={label[0]} icon={state === "reached" ? Siren : state === "warning" ? CircleAlert : Gauge}>
          {label[1]}
        </Chip>
      </div>
      <div className={`aicf-gauge is-${state}`} role="img" aria-label={`Spent ${money(spent, currency)}${monthly > 0 ? ` of ${money(monthly, currency)}` : ""}; forecast ${money(forecast, currency)} for the month`}>
        <span className="aicf-gauge-fill" style={{ width: at(spent) }} />
        {monthly > 0 &&
          draft.thresholds.map((t) => (
            <span key={t} className="aicf-gauge-tick" style={{ left: at((monthly * Number(t)) / 100) }}>
              <span>{t}%</span>
            </span>
          ))}
        {forecast > 0 && (
          <span className="aicf-gauge-forecast" style={{ left: at(forecast) }}>
            <span>Forecast</span>
          </span>
        )}
      </div>
      <div className="aicf-hero">
        <Stat icon={Coins} label="Spent" value={money(spent, currency)} sub={budget?.month ? `In ${new Date(`${budget.month}-15`).toLocaleString("en-GB", { month: "long" })}` : "This month"} />
        <Stat icon={TrendingUp} label="Forecast" value={money(forecast, currency)} sub={monthly > 0 ? (forecast > monthly ? `${money(forecast - monthly, currency)} over the budget` : `${money(monthly - forecast, currency)} under the budget`) : "At this pace"} tone={monthly > 0 && forecast > monthly ? "warn" : undefined} />
        <Stat icon={Wallet} label="Budget" value={monthly > 0 ? money(monthly, currency) : "None"} sub={monthly > 0 ? `USD ${Number(monthly).toLocaleString("en-US")} a month` : "Set one below"} />
        <Stat icon={CalendarClock} label="Days left" value={String(left)} sub={monthly > 0 && left ? `${money(Math.max(0, monthly - spent) / left, currency)} a day left` : `of ${days}`} />
      </div>
      {dirty && <p className="aicf-muted">Shown with the changes below, before they are saved.</p>}
    </section>
  );
}

/** One alert rule of Monitoring & alerts that covers the AI spend or limits. */
function Rule({ rule, severity }) {
  const lookup = useRecipients(rule.recipients);
  const who = rule.recipients.map((r) => lookup(r)?.name ?? (r === "admins" ? "Global Administrators" : r.replace(/^(email|phone):/, ""))).join(", ");
  const what = rule.services.includes("all") ? "Every service" : rule.services.includes("group:ai") ? "Every AI service" : rule.services.filter((s) => AI_SERVICES.includes(s)).map((s) => (s === "ai-spend" ? "AI spend and budget" : "AI limits and pauses")).join(", ");
  return (
    <li className={`aicf-rule${rule.enabled ? "" : " is-off"}`}>
      <BellRing size={16} aria-hidden="true" />
      <div>
        <strong>{rule.name}</strong>
        <p>
          {what} · {severity(rule.severity)} · to {who || "nobody"} by {rule.channels.map((c) => CHANNEL[c] ?? c).join(", ") || "no channel"}
          {rule.repeatMinutes ? ` · again every ${rule.repeatMinutes} minutes until acknowledged` : ""}
        </p>
      </div>
      <Chip tone={rule.enabled ? "ok" : "muted"}>{rule.enabled ? "On" : "Off"}</Chip>
    </li>
  );
}

export default function Budget({ groups = [], go }) {
  const group = groups.find((g) => g.id === "ai.budget");
  const admin = useAdmin();
  const over = useAiData(() => aiApi.overview());
  const { groups: all } = useSettingsState();
  const saver = useSaver();
  const rulesSaver = useSaver();
  const base = useMemo(() => (group ? pick(group.values, KEYS) : null), [group]);
  const { draft, setDraft, dirty, discard } = useDraft(base);
  const [adding, setAdding] = useState(false);
  if (!group || !draft) return <LoadState error={{ message: "the budget settings are not available to you" }} what="the budget" />;

  const field = (key) => group.fields.find((f) => f.key === key);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const serverCurrency = currencyOf(over.data?.currency);
  const currency = { ...serverCurrency, code: draft.currency };
  const qar = { code: "QAR", qarPerUsd: serverCurrency.qarPerUsd };
  const catalog = over.data?.models ?? [];
  const saved = all?.["ai.models"]?.values?.models ?? [];
  const economyOptions = saved.map((m) => ({ id: m.id, label: m.label || m.deployment, enabled: m.enabled, kind: catalog.find((c) => c.id === m.id)?.kind }));
  const budget = over.data?.budget;
  const monthly = Number(draft.monthlyUsd) || 0;
  const days = daysIn(budget?.month);

  const rulesGroup = all?.["monitoring.rules"];
  const rules = rulesGroup?.values?.rules ?? [];
  const mine = rules.filter(covers);
  const ruleField = rulesGroup?.fields?.find((f) => f.key === "rules");
  const serviceOptions = new Set((ruleField?.fields?.find((f) => f.key === "services")?.options ?? []).map((o) => o.value));
  const watched = AI_SERVICES.every((s) => serviceOptions.has(s));
  const severityOptions = ruleField?.fields?.find((f) => f.key === "severity")?.options ?? [];
  const severity = (v) => severityOptions.find((o) => o.value === v)?.label ?? v;

  async function addRule() {
    setAdding(true);
    const names = new Set(rules.map((r) => r.name.toLowerCase()));
    let name = AI_RULE.name;
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${AI_RULE.name} ${n}`;
    await rulesSaver.save([["monitoring.rules", { rules: [...rules, { ...AI_RULE, name }] }]], `Added “${name}”: the Global Administrators are told by email and Teams.`);
    setAdding(false);
  }

  return (
    <div className="aicf" data-raw>
      {over.data ? <MonthSoFar budget={budget} draft={draft} currency={currency} dirty={dirty} /> : <LoadState error={over.error} loading={over.loading} what="this month's spend" onRetry={over.reload} />}

      <Card icon={Wallet} title={group.title} sub="The month's AI budget is worked out from the tokens each part uses and the prices. What happens when it is spent, and a daily cap for every part together.">
        <div className="aicf-grid">
          <Field
            label={field("monthlyUsd")?.label ?? "Monthly AI budget"}
            hint={monthly > 0 ? `About ${money(monthly / days, currency)} a day. 0: no budget.` : "0: no budget, nobody is told."}
            aside={monthly > 0 && <span className="aicf-equiv">≈ {money(monthly, qar)}</span>}
          >
            {({ id, describedBy }) => <NumberBox id={id} describedBy={describedBy} value={draft.monthlyUsd} min={0} max={10_000_000} step={100} unit="USD a month" wide disabled={!admin} onChange={(v) => set({ monthlyUsd: v })} />}
          </Field>
          <Field label={field("dailyTokens")?.label ?? "Tokens a day, every part together"} hint={`Beyond it, the parts that aren't essential wait until tomorrow. 0: no cap.${budget ? ` Today so far: ${tokens(budget.usedToday)}.` : ""}`}>
            {({ id, describedBy }) => <NumberBox id={id} describedBy={describedBy} value={draft.dailyTokens} min={0} max={100_000_000_000} step={100000} unit="tokens" wide disabled={!admin} onChange={(v) => set({ dailyTokens: v })} />}
          </Field>
        </div>

        <fieldset className="aicf-section" disabled={!admin}>
          <legend className="aicf-sub">Tell at</legend>
          <div className="aicf-toggles">
            {LEVELS.map((t) => {
              const on = draft.thresholds.includes(t);
              return (
                <button key={t} type="button" className="aicf-tchip" aria-pressed={on} disabled={!admin} onClick={() => set({ thresholds: on ? draft.thresholds.filter((x) => x !== t) : [...draft.thresholds, t].sort((a, b) => a - b) })}>
                  {on ? <BellRing size={13} aria-hidden="true" /> : <Bell size={13} aria-hidden="true" />}
                  {t}%{monthly > 0 && <small>{money((monthly * Number(t)) / 100, currency)}</small>}
                </button>
              );
            })}
          </div>
          <p className="aicf-muted">The people in the AI alert rules below are told once a month at each threshold chosen{draft.thresholds.length ? "" : ": none chosen, nobody is told"}.</p>
        </fieldset>

        <fieldset className="aicf-section" disabled={!admin}>
          <legend className="aicf-sub">When it is spent</legend>
          <div className="aicf-choices" role="radiogroup" aria-label="When the budget is spent">
            {AT_LIMIT.map((c) => (
              <label key={c.value} className="aicf-choice">
                <input type="radio" name="aicf-atlimit" value={c.value} checked={draft.atLimit === c.value} onChange={() => set({ atLimit: c.value })} />
                <span className="aicf-choice-head">
                  <c.icon size={16} aria-hidden="true" /> {c.title}
                  <i className="aicf-radio" aria-hidden="true" />
                </span>
                <p>{c.text}</p>
              </label>
            ))}
          </div>
          {draft.atLimit === "economy" && (
            <div className="aicf-grid">
              <Field label={field("economyModel")?.label ?? "Economy model"} hint={economyOptions.length ? "A smaller, cheaper model of Models." : "Add a smaller model in Models first."}>
                {({ id, describedBy }) => (
                  <select id={id} className="aicf-select" aria-describedby={describedBy} value={draft.economyModel} onChange={(e) => set({ economyModel: e.target.value })}>
                    <option value="">Choose a model</option>
                    {economyOptions.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.enabled ? "" : " (off)"}
                      </option>
                    ))}
                    {draft.economyModel && !economyOptions.some((m) => m.id === draft.economyModel) && <option value={draft.economyModel}>“{draft.economyModel}” (not in Models)</option>}
                  </select>
                )}
              </Field>
              {!economyOptions.length && (
                <div className="aicf-field aicf-field-switch">
                  <button type="button" className="btn-secondary btn-small" onClick={() => go("models")}>
                    <Plus size={13} aria-hidden="true" /> Add a model in Models
                  </button>
                </div>
              )}
            </div>
          )}
        </fieldset>

        <fieldset className="aicf-section" disabled={!admin}>
          <legend className="aicf-sub">Show amounts in</legend>
          <div className="aicf-seg" role="group" aria-label="Show amounts in">
            {(field("currency")?.options ?? [
              { value: "QAR", label: "Qatari riyals (QAR)" },
              { value: "USD", label: "US dollars (USD)" },
            ]).map((o) => (
              <button key={o.value} type="button" aria-pressed={draft.currency === o.value} className={draft.currency === o.value ? "is-on" : undefined} onClick={() => set({ currency: o.value })}>
                {o.label}
              </button>
            ))}
          </div>
          <p className="aicf-muted">Every amount in the AI control center. Budgets and prices are kept in US dollars{serverCurrency.qarPerUsd ? ` (USD 1 = QAR ${serverCurrency.qarPerUsd})` : ""}.</p>
        </fieldset>
      </Card>

      <SaveBar
        admin={admin}
        dirty={dirty}
        saving={saver.saving}
        errors={saver.errors}
        toast={saver.toast}
        changes={`${KEYS.filter((k) => !same(draft[k], base[k])).length} change${KEYS.filter((k) => !same(draft[k], base[k])).length === 1 ? "" : "s"} to the budget`}
        saved={savedLine(group)}
        onSave={() => saver.save([["ai.budget", draft]])}
        onDiscard={() => {
          discard();
          saver.setErrors([]);
        }}
      />

      <Card
        icon={BellRing}
        title="Alerts"
        sub="Monitoring & alerts watches “AI spend and budget” and “AI limits and pauses” like any service: its rules tell people by email, Teams, SMS or WhatsApp as the budget is used, and when a part of the app is refused."
        actions={
          <AdminLink section="area:monitoring-alerts" className="btn-secondary btn-small">
            <Siren size={13} aria-hidden="true" /> Open Monitoring & alerts
          </AdminLink>
        }
      >
        {!rulesGroup ? (
          <p className="aicf-muted">The alert rules could not be read.</p>
        ) : mine.length ? (
          <ul className="aicf-rules">
            {mine.map((r, i) => (
              <Rule key={`${r.name}-${i}`} rule={r} severity={severity} />
            ))}
          </ul>
        ) : (
          <p className="aicf-callout is-warn">
            <CircleAlert size={15} aria-hidden="true" /> <span>No alert rule covers the AI spend or limits: nobody is told when a threshold is crossed or a part is refused.</span>
          </p>
        )}
        {rulesSaver.errors.length > 0 && (
          <div className="banner-error" role="alert">
            {rulesSaver.errors.map((e) => (
              <div key={e}>{e}</div>
            ))}
          </div>
        )}
        {admin && rulesGroup && (
          <div className="aicf-actions-row">
            <button type="button" className="btn-secondary" disabled={adding || !watched} onClick={addRule}>
              {adding ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />} Add an AI alert rule
            </button>
            <small className="aicf-muted">{watched ? "Warnings and interruptions of both AI services, to the Global Administrators by email and Teams, again every 4 hours. Change it in Monitoring & alerts." : "This server doesn't watch the AI spend yet: the rule can be added once it does."}</small>
          </div>
        )}
        <p className="aicf-muted">The events “AI budget threshold” and “AI limit reached” can also start a designed process, or reach another system by outbound webhook.</p>
        {over.error && <p className="aicf-muted">{failure(over.error)}</p>}
      </Card>
      {rulesSaver.toast && (
        <div className="adm-toast" role="status">
          <BellRing size={16} aria-hidden="true" /> {rulesSaver.toast}
        </div>
      )}
    </div>
  );
}
