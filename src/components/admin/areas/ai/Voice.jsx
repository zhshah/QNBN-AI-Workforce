import { useMemo, useState } from "react";
import { AudioLines, CircleCheck, CircleX, Clock, FlaskConical, LoaderCircle, MessageCircleMore, Mic, PhoneCall, SlidersHorizontal, Volume2 } from "lucide-react";
import { useSettingsState } from "../../../shell/settingsStore.js";
import { aiApi, count, money, ms } from "./aiApi.js";
import { AdminLink, Card, Field, LoadState, NumberBox, SaveBar, Switch, currencyOf, failure, hostOf, pick, same, savedLine, useAdmin, useAiData, useDraft, useSaver } from "./configKit.jsx";

/**
 * Admin › AI control center › Voice: Azure AI Voice Live, the agents' voice on calls and at the avatar. Its model, API
 * version, transcription model and multilingual voice (keys of Communications' "comms.voice", saved alone with a
 * partial save), how the agents talk (the group ai.voice), a test of a session, and what the voice parts used this month.
 */

const COMMS = ["model", "apiVersion", "transcribeModel", "voiceMultilingual"];
const TUNING = ["maxReplyTokens", "temperature", "turnDetection", "removeFillerWords", "speechMs", "agentSilenceMs", "noiseSuppression", "echoCancellation", "agentCallSeconds", "conferenceSeconds", "avatarIdleSeconds"];
const VOICE_PARTS = ["voice-calls", "voice-agent-calls", "voice-avatar", "voice-standins"];
const TURNS = {
  azure_semantic_vad: "Hears when a sentence is finished, in English: fewer interruptions.",
  azure_semantic_vad_multilingual: "The same, in many languages, Arabic included.",
  server_vad: "A pause ends the turn, in any language: quicker, and it may cut people off.",
};
const minutes = (s) => {
  const n = Number(s) || 0;
  if (n < 60) return `${n} s`;
  const m = Math.floor(n / 60);
  const r = n % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
};

export default function Voice({ groups = [], go }) {
  const tuning = groups.find((g) => g.id === "ai.voice");
  const { groups: all } = useSettingsState();
  const comms = all?.["comms.voice"] ?? null;
  const admin = useAdmin();
  const usage = useAiData(() => aiApi.usage("month", "workload"));
  const saver = useSaver();
  const [test, setTest] = useState(null);
  const base = useMemo(() => (tuning ? { comms: comms ? pick(comms.values, COMMS) : null, voice: pick(tuning.values, TUNING) } : null), [tuning, comms]);
  const { draft, setDraft, dirty, discard } = useDraft(base);
  if (!tuning || !draft) return <LoadState error={{ message: "the Voice Live settings are not available to you" }} what="the Voice Live settings" />;

  const field = (key) => tuning.fields.find((f) => f.key === key) ?? {};
  const commsField = (key) => comms?.fields?.find((f) => f.key === key) ?? {};
  const v = draft.voice;
  const setVoice = (patch) => setDraft((d) => ({ ...d, voice: { ...d.voice, ...patch } }));
  const setComms = (patch) => setDraft((d) => ({ ...d, comms: { ...d.comms, ...patch } }));
  const commsDirty = Boolean(draft.comms) && !same(draft.comms, base.comms);
  const voiceDirty = !same(draft.voice, base.voice);
  const changed = [...(draft.comms ? COMMS.filter((k) => draft.comms[k] !== base.comms[k]) : []), ...TUNING.filter((k) => !same(v[k], base.voice[k]))].length;
  const currency = currencyOf(usage.data?.currency);
  const rows = (usage.data?.rows ?? []).filter((r) => VOICE_PARTS.includes(r.key) || r.kind === "voice");
  const total = rows.reduce((s, r) => ({ calls: s.calls + (r.calls || 0), minutes: s.minutes + (r.minutes || 0), cost: s.cost + (r.cost || 0) }), { calls: 0, minutes: 0, cost: 0 });
  const endpoint = comms?.values?.voiceLiveEndpoint;

  async function runTest() {
    setTest("running");
    try {
      setTest(await aiApi.testVoice());
    } catch (e) {
      setTest({ ok: false, detail: e.message });
    }
  }
  const number = (key, { step = 1, unit, hint, seconds = false } = {}) => {
    const f = field(key);
    return (
      <Field key={key} label={f.label ?? key} hint={hint ?? f.help} aside={seconds ? <span className="aicf-equiv">{minutes(v[key])}</span> : null}>
        {({ id, describedBy }) => <NumberBox id={id} describedBy={describedBy} value={v[key]} min={f.min} max={f.max} step={step} unit={unit ?? f.unit} disabled={!admin} onChange={(n) => setVoice({ [key]: n })} />}
      </Field>
    );
  };
  const toggle = (key, hint) => (
    <div key={key} className="aicf-toggle">
      <Switch checked={v[key]} disabled={!admin} label={field(key).label ?? key} describedBy={`aicf-v-${key}`} onChange={(on) => setVoice({ [key]: on })} />
      <small id={`aicf-v-${key}`}>{hint}</small>
    </div>
  );

  return (
    <div className="aicf" data-raw>
      <Card icon={AudioLines} title="Azure AI Voice Live" sub="The agents' voice on phone calls, the agents' own calls, the walk-up avatar and the rehearsal stand-ins. Changes apply to the next conversation.">
        <div className="aicf-voicehead">
          <dl>
            <div>
              <dt>Resource</dt>
              <dd>{endpoint ? hostOf(endpoint) : "Not set"}</dd>
            </div>
            <div>
              <dt>Model</dt>
              <dd>{base.comms?.model ?? "—"}</dd>
            </div>
            <div>
              <dt>API version</dt>
              <dd>{base.comms?.apiVersion ?? "—"}</dd>
            </div>
          </dl>
          {admin && (
            <button type="button" className="btn-secondary" disabled={test === "running"} onClick={runTest}>
              {test === "running" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <FlaskConical size={14} aria-hidden="true" />} Test Voice Live
            </button>
          )}
        </div>
        {test === "running" && (
          <p className="aicf-test is-running" role="status">
            <LoaderCircle size={14} className="spin" aria-hidden="true" /> Opening a session with the saved settings and the app's identity…
          </p>
        )}
        {test && test !== "running" && (
          <div className={`aicf-test ${test.ok ? "is-ok" : "is-bad"}`} role="status">
            <p className="aicf-test-head">
              {test.ok ? <CircleCheck size={15} aria-hidden="true" /> : <CircleX size={15} aria-hidden="true" />}
              <strong>{test.ok ? "Voice Live answered: a session opened and closed" : "Voice Live did not answer"}</strong>
              {test.ms != null && <span>in {ms(test.ms)}</span>}
              {test.model && <code>{test.model}</code>}
            </p>
            {!test.ok && test.detail && <small>{test.detail}</small>}
          </div>
        )}
        <div className="aicf-tablewrap">
          <table className="aicf-table">
            <caption className="aicf-sr">The voice parts' use of Voice Live this month</caption>
            <thead>
              <tr>
                <th scope="col">This month</th>
                <th scope="col" className="is-num">
                  Sessions
                </th>
                <th scope="col" className="is-num">
                  Minutes
                </th>
                <th scope="col" className="is-num">
                  Cost
                </th>
                <th scope="col" className="is-num">
                  Per minute
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    <button type="button" className="adm-link" onClick={() => go("workloads", { workload: r.key })}>
                      {r.label ?? r.key}
                    </button>
                  </td>
                  <td className="is-num">{count(r.calls)}</td>
                  <td className="is-num">{count(Math.round(r.minutes || 0))}</td>
                  <td className="is-num">{money(r.cost, currency)}</td>
                  <td className="is-num">{r.minutes ? money(r.cost / r.minutes, currency) : "—"}</td>
                </tr>
              ))}
              {rows.length > 0 && (
                <tr>
                  <td>
                    <strong>Every voice part</strong>
                  </td>
                  <td className="is-num">
                    <strong>{count(total.calls)}</strong>
                  </td>
                  <td className="is-num">
                    <strong>{count(Math.round(total.minutes))}</strong>
                  </td>
                  <td className="is-num">
                    <strong>{money(total.cost, currency)}</strong>
                  </td>
                  <td className="is-num">
                    <strong>{total.minutes ? money(total.cost / total.minutes, currency) : "—"}</strong>
                  </td>
                </tr>
              )}
              {!rows.length && (
                <tr>
                  <td colSpan={5} className="aicf-muted">
                    {usage.error ? `The usage could not be read: ${failure(usage.error)}` : usage.loading ? "Reading this month's usage…" : "No voice conversation this month yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        icon={Mic}
        title="Model and voices"
        sub="Saved with Communications › Voice calls, where the Voice Live endpoint and the phone number stay."
        actions={
          <AdminLink section="area:communications" className="btn-secondary btn-small">
            <PhoneCall size={13} aria-hidden="true" /> Open Communications
          </AdminLink>
        }
      >
        {draft.comms ? (
          <div className="aicf-grid">
            {COMMS.map((key) => {
              const f = commsField(key);
              return (
                <Field key={key} label={f.label ?? key} hint={f.help}>
                  {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} value={draft.comms[key] ?? ""} maxLength={f.max ?? 64} placeholder={String(f.default ?? "")} spellCheck={false} disabled={!admin} onChange={(e) => setComms({ [key]: e.target.value })} />}
                </Field>
              );
            })}
          </div>
        ) : (
          <p className="aicf-muted">The Communications settings could not be read.</p>
        )}
      </Card>

      <Card icon={SlidersHorizontal} title={tuning.title} sub={tuning.description}>
        <div className="aicf-sections">
          <section className="aicf-section" aria-labelledby="aicf-v-replies">
            <h4 className="aicf-sub" id="aicf-v-replies">
              <MessageCircleMore size={13} aria-hidden="true" /> Replies
            </h4>
            <div className="aicf-grid">
              {number("maxReplyTokens", { step: 10, hint: `About ${Math.round((Number(v.maxReplyTokens) || 0) / 3)} seconds of speech at most: it stops a reply that runs on.` })}
              <Field label={field("temperature").label ?? "Liveliness"} hint="0.6 steady, 1.2 varied. Voice Live's default is 0.8.">
                {({ id, describedBy }) => (
                  <div className="aicf-range">
                    <div className="aicf-range-row">
                      <input id={id} type="range" min={0.6} max={1.2} step={0.05} value={v.temperature} disabled={!admin} aria-describedby={describedBy} aria-valuetext={`${Number(v.temperature).toFixed(2)}`} onChange={(e) => setVoice({ temperature: Number(e.target.value) })} />
                      <output htmlFor={id}>{Number(v.temperature).toFixed(2)}</output>
                    </div>
                    <div className="aicf-range-scale" aria-hidden="true">
                      <span>Steady</span>
                      <span>Varied</span>
                    </div>
                  </div>
                )}
              </Field>
            </div>
          </section>

          <section className="aicf-section" aria-labelledby="aicf-v-turns">
            <h4 className="aicf-sub" id="aicf-v-turns">
              <AudioLines size={13} aria-hidden="true" /> Taking turns
            </h4>
            <div className="aicf-grid">
              <Field label={field("turnDetection").label ?? "End of a turn"} hint={TURNS[v.turnDetection]}>
                {({ id, describedBy }) => (
                  <select id={id} className="aicf-select" aria-describedby={describedBy} value={v.turnDetection} disabled={!admin} onChange={(e) => setVoice({ turnDetection: e.target.value })}>
                    {(field("turnDetection").options ?? []).map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {number("speechMs", { step: 10, hint: "Speech shorter than this doesn't interrupt the agent (a cough, a click)." })}
              {number("agentSilenceMs", { step: 50, hint: "On the agents' own calls: how long a pause has to be before the agent answers." })}
            </div>
            <div className="aicf-toggle-list">{toggle("removeFillerWords", "“Mm”, “yeah” and “okay” while the agent speaks don't stop it.")}</div>
          </section>

          <section className="aicf-section" aria-labelledby="aicf-v-sound">
            <h4 className="aicf-sub" id="aicf-v-sound">
              <Volume2 size={13} aria-hidden="true" /> Sound
            </h4>
            <div className="aicf-toggle-list">
              {toggle("noiseSuppression", "Takes background noise out of what the caller's microphone hears.")}
              {toggle("echoCancellation", "Stops the agent hearing itself on a speakerphone or the avatar's speakers.")}
            </div>
          </section>

          <section className="aicf-section" aria-labelledby="aicf-v-limits">
            <h4 className="aicf-sub" id="aicf-v-limits">
              <Clock size={13} aria-hidden="true" /> Time limits
            </h4>
            <div className="aicf-grid">
              {number("agentCallSeconds", { step: 30, seconds: true, hint: "An agent's call to a colleague or partner ends after this long." })}
              {number("conferenceSeconds", { step: 30, seconds: true, hint: "A call with a caller and a colleague together ends after this long." })}
              {number("avatarIdleSeconds", { step: 10, seconds: true, hint: "The walk-up avatar closes after this long with nobody speaking." })}
            </div>
            <p className="aicf-muted">The longest conversation with a caller is set in Communications › Voice calls.</p>
          </section>
        </div>
      </Card>

      <SaveBar
        admin={admin}
        dirty={dirty}
        saving={saver.saving}
        errors={saver.errors}
        toast={saver.toast}
        changes={`${changed} change${changed === 1 ? "" : "s"} to Voice Live`}
        saved={savedLine(tuning.updatedAt && (!comms?.updatedAt || tuning.updatedAt > comms.updatedAt) ? tuning : (comms ?? tuning))}
        onSave={() => {
          // As the server keeps them: trimmed, so the saved settings and the form agree.
          const next = { ...draft, comms: draft.comms ? Object.fromEntries(COMMS.map((k) => [k, String(draft.comms[k] ?? "").trim()])) : null };
          setDraft(next);
          saver.save([...(commsDirty ? [["comms.voice", next.comms]] : []), ...(voiceDirty ? [["ai.voice", next.voice]] : [])], "Saved: the next conversation uses it.");
        }}
        onDiscard={() => {
          discard();
          saver.setErrors([]);
        }}
      />
    </div>
  );
}
