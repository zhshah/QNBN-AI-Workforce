import { useMemo } from "react";
import { CircleCheck, CircleX, CloudOff, History, Pencil, Play, ScrollText, ShieldAlert, ShieldCheck, ShieldOff } from "lucide-react";
import { aiApi, count, when } from "./aiApi.js";
import { Card, Chip, Field, LoadState, NumberBox, SaveBar, Switch, failure, hostOf, pick, same, savedLine, useAdmin, useAiData, useConfirm, useDraft, useSaver } from "./configKit.jsx";

/**
 * Admin › AI control center › Governance: pause AI for every part that isn't essential (with the note people see), the
 * essential parts, what the AI meter keeps and never keeps (the group ai.controls), the content filters of each
 * deployment and what they refused this month, and where every change to these settings is recorded.
 */

const KEEP = ["keepCalls", "recentCalls", "perPerson", "advisor"];
const KEEPS = ["When each call was made, and for which part of the app", "The model and deployment it used", "Its tokens: input, cached, output, reasoning and audio", "Its estimated cost, the time it took and how it ended", "Who and what it worked for: the agent, the mission and the person signed in"];
const NEVER = ["The prompt, the answer or the conversation", "Documents, records or audio sent to the model", "Keys or secrets"];

export default function Governance({ groups = [], allGroups = [], go, navigate = null }) {
  const group = groups.find((g) => g.id === "ai.controls");
  const admin = useAdmin();
  const work = useAiData(() => aiApi.workloads());
  const models = useAiData(() => aiApi.models());
  const usage = useAiData(() => aiApi.usage("month", "workload"));
  const saver = useSaver();
  const pauser = useSaver();
  const [dialog, ask] = useConfirm();
  const base = useMemo(() => (group ? pick(group.values, KEEP) : null), [group]);
  const { draft, setDraft, dirty, discard } = useDraft(base);
  if (!group || !draft) return <LoadState error={{ message: "the controls are not available to you" }} what="the controls" />;

  const field = (key) => group.fields.find((f) => f.key === key) ?? {};
  const paused = Boolean(group.values.pauseAll);
  const note = group.values.pauseNote ?? "";
  const list = work.data?.workloads ?? [];
  const essential = list.filter((w) => w.policy?.essential);
  const others = list.filter((w) => !w.policy?.essential && w.policy?.enabled !== false);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const discovered = models.data?.discovered;
  const deployments = (discovered?.accounts ?? []).flatMap((a) => a.deployments.map((d) => ({ ...d, account: a })));
  const filtered = usage.data?.totals?.filtered ?? 0;
  const byPart = (usage.data?.rows ?? []).filter((r) => r.filtered > 0).map((r) => ({ ...r, label: r.key ? (r.label ?? r.key) : "Other" })).sort((a, b) => b.filtered - a.filtered);
  const aiGroups = allGroups.filter((g) => g.area === group.area).sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));

  async function pause() {
    const answer = await ask({
      title: "Pause AI for every part that isn't essential?",
      tone: "warn",
      icon: ShieldAlert,
      confirm: "Pause AI now",
      body: (
        <>
          <p>
            {others.length ? `${others.length} part${others.length === 1 ? "" : "s"} of the app wait until AI is resumed` : "The parts that aren't essential wait until AI is resumed"}, and the people whose request waits are told why.
          </p>
          <p>{essential.length ? `The essential parts carry on: ${essential.map((w) => w.label).join(", ")}.` : "No part is essential: every part waits."}</p>
          <p>It applies at once, in every console, and Monitoring & alerts reports “AI limits and pauses” as interrupted until AI is resumed.</p>
        </>
      ),
      input: { label: field("pauseNote").label ?? "Why, in a few words", value: note, max: 200, placeholder: "e.g. Over budget until the review on Sunday", hint: field("pauseNote").help ?? "Shown to people whose request waits." },
    });
    if (answer) pauser.save([["ai.controls", { pauseAll: true, pauseNote: answer.value }]], "AI is paused for every part that isn't essential.");
  }
  async function changeNote() {
    const answer = await ask({
      title: "The note people see",
      icon: Pencil,
      confirm: "Save the note",
      body: <p>Shown to people whose request waits while AI is paused.</p>,
      input: { label: field("pauseNote").label ?? "Why, in a few words", value: note, max: 200 },
    });
    if (answer) pauser.save([["ai.controls", { pauseNote: answer.value }]], "Saved the note.");
  }
  const resume = () => pauser.save([["ai.controls", { pauseAll: false }]], "AI is on again for every part.");

  return (
    <div className="aicf" data-raw>
      <section className={`aicf-pause${paused ? " is-paused" : ""}`} aria-labelledby="aicf-pause-title" aria-describedby="aicf-pause-text">
        <span className="aicf-pause-mark" aria-hidden="true">
          {paused ? <ShieldOff size={22} /> : <ShieldCheck size={22} />}
        </span>
        <div>
          <h3 id="aicf-pause-title">{paused ? "AI is paused for every part that isn't essential" : "AI is on for every part of the app"}</h3>
          <p id="aicf-pause-text">
            {paused
              ? `${group.updatedAt ? `Since ${when(group.updatedAt)}${group.updatedBy ? ` (${group.updatedBy})` : ""}. ` : ""}${note ? `People see: “${note}”.` : "People are told that AI is paused, with no reason given."} ${essential.length ? `${essential.length} essential part${essential.length === 1 ? "" : "s"} carry on.` : ""}`
              : `One switch pauses AI everywhere but the essential parts${essential.length ? ` (${essential.length})` : ""}: for an incident, a budget review or a security concern.`}
          </p>
        </div>
        {admin && (
          <div className="aicf-pause-actions">
            <Switch checked={paused} disabled={pauser.saving} label="Pause AI for every part that isn't essential" onChange={(on) => (on ? pause() : resume())} />
            {paused && (
              <span className="aicf-actions-row">
                <button type="button" className="btn-primary" disabled={pauser.saving} onClick={resume}>
                  <Play size={14} aria-hidden="true" /> Resume AI
                </button>
                <button type="button" className="btn-secondary" disabled={pauser.saving} onClick={changeNote}>
                  <Pencil size={14} aria-hidden="true" /> Change the note
                </button>
              </span>
            )}
            <small>Applies at once, in every console.</small>
          </div>
        )}
      </section>
      {pauser.errors.length > 0 && (
        <div className="banner-error" role="alert">
          {pauser.errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      )}

      <Card
        icon={ShieldCheck}
        title="Essential parts"
        sub="They keep working when AI is paused or this month's budget is spent. Set in Workloads."
        actions={
          <button type="button" className="btn-secondary btn-small" onClick={() => go("workloads")}>
            <Pencil size={13} aria-hidden="true" /> Change them
          </button>
        }
      >
        {work.data ? (
          essential.length ? (
            <ul className="aicf-essentials">
              {essential.map((w) => (
                <li key={w.id}>
                  <ShieldCheck size={13} aria-hidden="true" /> {w.label}
                </li>
              ))}
            </ul>
          ) : (
            <p className="aicf-muted">No part is essential: pausing AI stops every part.</p>
          )
        ) : (
          <LoadState error={work.error} loading={work.loading} what="the parts of the app" onRetry={work.reload} />
        )}
      </Card>

      <Card icon={History} title="What the AI meter keeps" sub="Figures only, to show the usage, cost and health of AI here. Never what was asked or answered.">
        <div className="aicf-keeps">
          <div className="aicf-keep is-yes">
            <h4>
              <CircleCheck size={15} aria-hidden="true" /> Keeps
            </h4>
            <ul>
              {KEEPS.map((k) => (
                <li key={k}>{k}</li>
              ))}
            </ul>
          </div>
          <div className="aicf-keep is-no">
            <h4>
              <CircleX size={15} aria-hidden="true" /> Never keeps
            </h4>
            <ul>
              {NEVER.map((k) => (
                <li key={k}>{k}</li>
              ))}
            </ul>
          </div>
        </div>
        <div className="aicf-toggle-list">
          <div className="aicf-toggle">
            <Switch checked={draft.keepCalls} disabled={!admin} label={field("keepCalls").label ?? "Keep the latest AI calls"} describedBy="aicf-g-keep" onChange={(on) => set({ keepCalls: on })} />
            <small id="aicf-g-keep">{field("keepCalls").help}</small>
            <div className="aicf-indent">
              <Field label={field("recentCalls").label ?? "AI calls kept"} hint={draft.keepCalls ? "The oldest go as new ones come." : "Off: no call is kept."}>
                {({ id, describedBy }) => <NumberBox id={id} describedBy={describedBy} value={draft.recentCalls} min={field("recentCalls").min ?? 100} max={field("recentCalls").max ?? 5000} step={100} unit="calls" disabled={!admin || !draft.keepCalls} onChange={(n) => set({ recentCalls: n })} />}
              </Field>
            </div>
          </div>
          <div className="aicf-toggle">
            <Switch checked={draft.perPerson} disabled={!admin} label={field("perPerson").label ?? "Count usage per person"} describedBy="aicf-g-person" onChange={(on) => set({ perPerson: on })} />
            <small id="aicf-g-person">{field("perPerson").help}</small>
          </div>
          <div className="aicf-toggle">
            <Switch checked={draft.advisor} disabled={!admin} label={field("advisor").label ?? "The AI advisor may read the usage figures"} describedBy="aicf-g-advisor" onChange={(on) => set({ advisor: on })} />
            <small id="aicf-g-advisor">{field("advisor").help}</small>
          </div>
        </div>
      </Card>

      <SaveBar
        admin={admin}
        dirty={dirty}
        saving={saver.saving}
        errors={saver.errors}
        toast={saver.toast || pauser.toast}
        changes={`${KEEP.filter((k) => !same(draft[k], base[k])).length} change${KEEP.filter((k) => !same(draft[k], base[k])).length === 1 ? "" : "s"} to what is kept`}
        saved={savedLine(group)}
        onSave={() => saver.save([["ai.controls", draft]])}
        onDiscard={() => {
          discard();
          saver.setErrors([]);
        }}
      />

      <Card icon={ShieldAlert} title="Content safety" sub="Azure AI's content filters check every prompt and answer for hate, sexual content, violence, self-harm and attempts to get round the model's rules. They are set on the Azure AI resource, in Azure AI Foundry › Guardrails + controls; each deployment uses one policy.">
        <div className="aicf-hero">
          <div className="aicf-stat">
            <span className="aicf-stat-label">
              <ShieldAlert size={13} aria-hidden="true" /> Refused by the content filters this month
            </span>
            <strong>{usage.data ? count(filtered) : "—"}</strong>
            <small>{usage.data ? (byPart.length ? byPart.slice(0, 4).map((r) => `${r.label ?? r.key} ${count(r.filtered)}`).join(" · ") : "No call refused") : usage.error ? failure(usage.error) : "Reading…"}</small>
          </div>
        </div>
        {discovered?.ok === false && (
          <div className="aicf-callout is-warn">
            <CloudOff size={15} aria-hidden="true" />
            <div>
              <strong>The deployments' content filters couldn't be read.</strong> <span>{discovered.error}</span>
              <small>The app's identity needs Reader on the AI resources to read them.</small>
            </div>
          </div>
        )}
        {deployments.length > 0 && (
          <div className="aicf-tablewrap">
            <table className="aicf-table">
              <caption className="aicf-sr">The content filter policy of each deployment</caption>
              <thead>
                <tr>
                  <th scope="col">Deployment</th>
                  <th scope="col">Model</th>
                  <th scope="col">AI resource</th>
                  <th scope="col">Content filter policy</th>
                </tr>
              </thead>
              <tbody>
                {deployments.map((d) => (
                  <tr key={`${d.account.name}/${d.name}`}>
                    <td>
                      <code>{d.name}</code>
                      {d.inCatalog && <small>Used by the app</small>}
                    </td>
                    <td>{d.model ?? "—"}</td>
                    <td>
                      {d.account.name}
                      <small>{d.account.endpoint ? hostOf(d.account.endpoint) : d.account.location}</small>
                    </td>
                    <td>{d.raiPolicy ? <Chip tone={/default/i.test(d.raiPolicy) ? "muted" : "info"}>{d.raiPolicy}</Chip> : <Chip tone="muted">Microsoft's default</Chip>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!discovered && <LoadState error={models.error} loading={models.loading} what="the deployments' content filters" onRetry={models.reload} />}
      </Card>

      <Card
        icon={ScrollText}
        title="Who changed what"
        sub="Every change to these settings is recorded with who made it and when, in Access management › Audit log (category Settings), with the values before and after."
        actions={
          <a
            className="btn-secondary btn-small aicf-a"
            href="/?view=access&section=audit"
            onClick={(e) => {
              if (!navigate || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              navigate("access", "audit");
            }}
          >
            <ScrollText size={13} aria-hidden="true" /> Open the audit log
          </a>
        }
      >
        <ul className="aicf-changes">
          {aiGroups.map((g) => (
            <li key={g.id}>
              <span>{g.title}</span>
              <small>{savedLine(g)}</small>
            </li>
          ))}
        </ul>
      </Card>
      {dialog}
    </div>
  );
}
