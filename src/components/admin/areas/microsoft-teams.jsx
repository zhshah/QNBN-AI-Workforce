import { useCallback, useEffect, useState } from "react";
import { Bot, Check, CircleAlert, CircleCheck, CircleHelp, CircleX, Copy, Download, LoaderCircle, MessagesSquare, Package, Search, Send, ShieldCheck, Stethoscope, UsersRound, Wrench } from "lucide-react";
import { api, apiRequest, liveBus } from "../../../api.js";
import { can } from "../../access/accessStore.js";
import { settingsStore } from "../../shell/settingsStore.js";
import SecretField from "../secrets/SecretField.jsx";
import { EditButton, InlineSettings, SavedNote, useInlineEdit } from "../SettingsForm.jsx";
import "./microsoft-teams.css";

/**
 * Admin › Microsoft Teams: how the bot stands and how it signs in (its secret set here, kept in Key Vault), the
 * messaging endpoint to set on the Azure Bot, "Check the bot" and putting the endpoint right, the Teams app package to
 * upload in the Teams admin center, the team channel approval cards can go to, the AI agents people chat with, and a
 * test card. Each card's settings open in place (Edit); every save applies at once.
 */

const read = () => apiRequest("/api/teams-setup");
const post = (path) => apiRequest(`/api/teams-setup/${path}`, { method: "POST" });
// After these the bot or the app may stand differently: a save (here or in another console), Teams' own news, a key set
// or removed, a reconnect.
const EVENTS = ["settings.updated", "teams.updated", "branding.updated", "secrets.updated", "resync"];
const TONE = { true: ["is-ok", CircleCheck], false: ["is-bad", CircleX], null: ["is-muted", CircleHelp] };
const when = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const DELIVER = { personal: "each approver's own chat with the app", channel: "a team channel", both: "each approver's own chat and a team channel" };

function CopyText({ text, label = "Copy" }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch {
      setDone(false);
    }
  };
  return (
    <button type="button" className="btn-secondary btn-small" onClick={copy} disabled={!text}>
      {done ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />} {done ? "Copied" : label}
    </button>
  );
}

function Command({ text, hint }) {
  return (
    <div className="mst-command">
      {hint && <small>{hint}</small>}
      <div>
        <code>{text}</code>
        <CopyText text={text} />
      </div>
    </div>
  );
}

/** Saves some of a group's values from the panel (the group's card below follows). */
async function saveSome(id, values) {
  const group = await api.saveSettings(id, values);
  settingsStore.put(group);
  return group;
}

function Steps({ steps }) {
  return (
    <ul className="mst-steps" aria-label="The checks">
      {steps.map((s) => {
        const [tone, Icon] = TONE[String(s.ok)] ?? TONE.null;
        return (
          <li key={s.key} className={tone}>
            <Icon size={15} aria-hidden="true" />
            <span>
              <strong>{s.label}</strong>
              <small>{s.detail}</small>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The bot: its app ID, how it signs in (and its secret), the endpoint for the Azure Bot, its settings, the check and the test card. */
function BotCard({ view, group, onChanged, onNavigate }) {
  const { bot } = view;
  const allowed = can("integrations.manage");
  const edit = useInlineEdit();
  const [working, setWorking] = useState(null);
  const [check, setCheck] = useState(view.check);
  const [fix, setFix] = useState(null);
  const [card, setCard] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => setCheck(view.check), [view.check]);

  async function run(what, fn) {
    setWorking(what);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setWorking(null);
    }
  }

  const state = !bot.appId ? ["chip-muted", "Off"] : check ? (check.ok ? ["chip-ok", "Checked"] : ["chip-warn", "Needs attention"]) : view.enabled ? ["chip-info", "Not checked yet"] : ["chip-muted", "Not reachable"];
  return (
    <section className={`adm-int-card mst-card${edit.open ? " set-editing" : ""}`} aria-labelledby="mst-bot">
      <header>
        <Bot size={20} aria-hidden="true" />
        <div>
          <h3 id="mst-bot">The bot</h3>
          <p>{bot.appId ? `${bot.name} · ${bot.signIn.label}` : "No bot app ID: Microsoft Teams is off. Edit sets the Azure Bot the app talks to Teams with."}</p>
        </div>
        <span className={`chip ${state[0]}`}>{state[1]}</span>
      </header>
      <dl className="mst-facts">
        <div>
          <dt>App ID</dt>
          <dd className="mst-mono">{bot.appId ?? "—"}</dd>
        </div>
        <div>
          <dt>Signs in as</dt>
          <dd>
            {bot.signIn.label}
            <small>{bot.signIn.detail}</small>
          </dd>
        </div>
        <div>
          <dt>Tenant</dt>
          <dd className="mst-mono">{bot.tenantId ?? "Any organisation"}</dd>
        </div>
        <div>
          <dt>Azure Bot</dt>
          <dd className={bot.resourceId ? "mst-mono" : undefined}>{bot.resourceId ?? "Its resource ID is not set: “Check the bot” then reads the settings and the token only"}</dd>
        </div>
      </dl>
      {bot.signIn.secret && <SecretField name={bot.signIn.secret.name || "TEAMS_BOT_SECRET"} label="The bot's client secret" needed source={bot.signIn.secret.source ?? null} present={bot.signIn.secret.present ?? null} onNavigate={onNavigate} />}
      <div className="mst-endpoint">
        <span>
          <strong>Messaging endpoint</strong>
          <small>Set it on the Azure Bot: Configuration › Messaging endpoint. Teams sends every message there.</small>
        </span>
        {bot.endpoint ? (
          <div>
            <code>{bot.endpoint}</code>
            <CopyText text={bot.endpoint} />
          </div>
        ) : (
          <small>This server has no public address (PUBLIC_HOSTNAME): the endpoint is https://&lt;its address&gt;/api/teams/messages.</small>
        )}
      </div>
      <div className="mst-buttons">
        {group && <EditButton edit={edit} className="btn-secondary" disabled={!can("*")} />}
        <button type="button" className="btn-primary" disabled={!allowed || Boolean(working)} onClick={() => run("check", () => post("check").then(setCheck))} data-perm="integrations.manage">
          {working === "check" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Stethoscope size={14} aria-hidden="true" />} Check the bot
        </button>
        <button type="button" className="btn-secondary" disabled={!allowed || Boolean(working) || !bot.appId} onClick={() => run("card", () => post("test-card").then(setCard))} data-perm="integrations.manage">
          {working === "card" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />} Send me a test card
        </button>
        <SavedNote groups={[group]} />
      </div>
      {group && <InlineSettings edit={edit} groups={[group]} label="The bot: its settings" />}
      {error && (
        <div className="banner-error" role="alert">
          {error}
        </div>
      )}
      {card && (
        <div className={`adm-int-test ${card.sent ? "is-ok" : "is-bad"}`} role="status">
          <div className="adm-int-check">
            {card.sent ? <CircleCheck size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
            <span>
              {card.detail}
              {card.noChat && card.link && (
                <em>
                  <a href={card.link} target="_blank" rel="noreferrer">
                    Open the chat with the bot in Teams
                  </a>{" "}
                  (once the app is in the organisation's catalog).
                </em>
              )}
            </span>
          </div>
        </div>
      )}
      {check && (
        <div className="mst-check">
          <small>
            Checked {when(check.at)}
            {check.test ? " · test mode" : ""}
          </small>
          <Steps steps={check.steps} />
          {check.found?.length > 0 && !bot.resourceId && (
            <div className="mst-found">
              {check.found.map((b) => (
                <div key={b.id}>
                  <span>
                    <strong>{b.name}</strong>
                    <small className="mst-mono">{b.id}</small>
                  </span>
                  <button type="button" className="btn-secondary btn-small" disabled={!allowed || Boolean(working)} onClick={() => run("use", () => saveSome("teams.bot", { resourceId: b.id }).then(onChanged))}>
                    Use this bot
                  </button>
                </div>
              ))}
            </div>
          )}
          {check.fix && (
            <div className="mst-fix">
              <p>
                <Wrench size={14} aria-hidden="true" /> The Azure Bot sends Teams messages to {check.fix.current ?? "no address"}, not to this app.
              </p>
              {check.fix.can ? (
                <button type="button" className="btn-primary btn-small" disabled={!can("*") || Boolean(working)} onClick={() => run("fix", async () => {
                  setFix(await post("endpoint"));
                  setCheck(await post("check"));
                })}>
                  {working === "fix" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Wrench size={13} aria-hidden="true" />} Point it at this app
                </button>
              ) : (
                <>
                  <Command text={check.fix.command} hint={check.fix.can === false ? "The app's identity may not change the bot. Run this in Azure Cloud Shell (or give the identity Contributor on the bot and check again):" : "Run this in Azure Cloud Shell:"} />
                  {check.fix.can === false && <Command text={check.fix.grant} hint="To let the app fix it itself next time:" />}
                </>
              )}
            </div>
          )}
          {fix && (
            <p className="mst-ok" role="status">
              <CircleCheck size={14} aria-hidden="true" /> {fix.changed ? `The Azure Bot now sends Teams messages to ${fix.endpoint}.` : "The Azure Bot already sends Teams messages to this app."}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** The Teams app: its icons and manifest, its settings, the package to download, the steps in the Teams admin center and the catalog check. */
function AppCard({ view, group }) {
  const { app } = view;
  const allowed = can("integrations.manage");
  const edit = useInlineEdit();
  const [working, setWorking] = useState(false);
  const [catalog, setCatalog] = useState(null);
  const lookUp = async () => {
    setWorking(true);
    try {
      setCatalog(await post("catalog"));
    } catch (e) {
      setCatalog({ state: "unknown", detail: e.message, how: [] });
    } finally {
      setWorking(false);
    }
  };
  const tone = !catalog ? null : catalog.state === "current" ? "is-ok" : ["missing", "older"].includes(catalog.state) ? "is-bad" : "is-muted";
  return (
    <section className={`adm-int-card mst-card${edit.open ? " set-editing" : ""}`} aria-labelledby="mst-app">
      <header>
        <Package size={20} aria-hidden="true" />
        <div>
          <h3 id="mst-app">The Teams app</h3>
          <p>
            {app.name.short} · version {app.version}
          </p>
        </div>
      </header>
      <div className="mst-app">
        <div className="mst-icons" aria-label="The app's icons">
          <img src={`/api/teams-setup/icons/color.png?v=${encodeURIComponent(app.version)}`} width="64" height="64" alt="Colour icon" />
          <span className="mst-outline">
            <img src={`/api/teams-setup/icons/outline.png?v=${encodeURIComponent(app.version)}`} width="32" height="32" alt="Outline icon" />
          </span>
        </div>
        <dl className="mst-facts">
          <div>
            <dt>Name</dt>
            <dd>
              {app.name.full}
              <small>{app.description.short}</small>
            </dd>
          </div>
          <div>
            <dt>App ID</dt>
            <dd className="mst-mono">{app.id}</dd>
          </div>
          <div>
            <dt>Bot</dt>
            <dd className="mst-mono">{app.botId}</dd>
          </div>
          <div>
            <dt>Valid domains</dt>
            <dd>{app.validDomains.length ? app.validDomains.join(", ") : "None (the app's public address)"}</dd>
          </div>
        </dl>
      </div>
      <div className="mst-buttons">
        <a className="btn-primary" href={app.download} download={app.fileName}>
          <Download size={14} aria-hidden="true" /> Download the app package
        </a>
        {group && <EditButton edit={edit} className="btn-secondary" disabled={!can("*")} />}
        <button type="button" className="btn-secondary" disabled={!allowed || working} onClick={lookUp} data-perm="integrations.manage">
          {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Search size={14} aria-hidden="true" />} Is it in the organisation's catalog?
        </button>
        <SavedNote groups={[group]} />
      </div>
      {group && <InlineSettings edit={edit} groups={[group]} label="The Teams app: its settings" />}
      {catalog && (
        <div className={`adm-int-test ${tone}`} role="status">
          <div className="adm-int-check">
            {catalog.state === "current" ? <CircleCheck size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
            <span>
              {catalog.detail}
              {catalog.how?.map((h) => (
                <em key={h}>{h}</em>
              ))}
            </span>
          </div>
        </div>
      )}
      <details className="adm-int-steps" open={!view.me.hasChat}>
        <summary>Upload it in the Teams admin center</summary>
        <ol>
          <li>Download the package ({app.fileName}): the manifest, the colour icon and the outline icon, made from this card's settings (Edit) and Admin › Branding.</li>
          <li>
            In the{" "}
            <a href="https://admin.teams.microsoft.com/policies/manage-apps" target="_blank" rel="noreferrer">
              Teams admin center
            </a>
            , open Teams apps › Manage apps and choose Upload new app. To update it later, open the app there and upload the new file.
          </li>
          <li>Let people use it: allow custom apps in the org-wide app settings, and make sure their app permission policy (Global by default) allows {app.name.short}.</li>
          <li>To put it in front of everyone, add it to an app setup policy (installed and pinned). Otherwise people find it in Teams › Apps › Built for your organisation.</li>
          <li>For approval cards or alerts in a channel, a team owner adds the app to the team (the team › Apps).</li>
        </ol>
      </details>
    </section>
  );
}

/** Approvals in Teams: where the cards go, and the teams and channels the app is in, to choose from. */
function ApprovalsCard({ view, groups, onChanged }) {
  const { approvals } = view;
  const allowed = can("integrations.manage");
  const saved = groups.find((g) => g.id === "teams.approvals")?.values ?? {};
  const [channels, setChannels] = useState({});
  const [working, setWorking] = useState(null);
  const [error, setError] = useState(null);
  async function run(what, fn) {
    setWorking(what);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(null);
    }
  }
  const teamRef = (t) => t.aadGroupId ?? t.teamId;
  const listChannels = (t) =>
    run(`list:${t.teamId}`, async () => {
      const r = await apiRequest(`/api/teams-setup/channels?team=${encodeURIComponent(t.teamId)}`);
      setChannels((c) => ({ ...c, [t.teamId]: r.channels }));
    });
  const use = (t, channel) => run(`use:${t.teamId}:${channel?.id ?? ""}`, () => saveSome("teams.approvals", { deliver: saved.deliver === "personal" ? "both" : saved.deliver, team: teamRef(t), channel: channel && channel.id !== t.teamId ? channel.id : "" }).then(onChanged));
  const chosen = (t) => [t.teamId, t.aadGroupId].filter(Boolean).map((x) => x.toLowerCase()).includes(String(saved.team ?? "").toLowerCase());
  const group = groups.find((g) => g.id === "teams.approvals") ?? null;
  const edit = useInlineEdit();
  return (
    <section className={`adm-int-card mst-card${edit.open ? " set-editing" : ""}`} aria-labelledby="mst-approvals">
      <header>
        <MessagesSquare size={20} aria-hidden="true" />
        <div>
          <h3 id="mst-approvals">Approvals in Teams</h3>
          <p>Cards go to {DELIVER[approvals.deliver] ?? approvals.deliver}.</p>
        </div>
        {approvals.channel && <span className={`chip ${approvals.channel.ok ? "chip-ok" : "chip-warn"}`}>{approvals.channel.ok ? "Channel ready" : "Channel not reachable"}</span>}
      </header>
      {approvals.channel && <p className="mst-line">{approvals.channel.ok ? `In ${approvals.channel.name}.` : approvals.channel.reason}</p>}
      <p className="adm-note">
        <ShieldCheck size={14} aria-hidden="true" />
        <span>Who may decide stays with Access management: the role and approval limit of whoever presses Approve or Reject, and the designated approvers (Access management › Approvers). A channel shows the card to everyone in it; only they can decide.</span>
      </p>
      <h4 className="mst-h4">Teams the app is in</h4>
      {approvals.teams.length ? (
        <ul className="mst-teams">
          {approvals.teams.map((t) => {
            const list = channels[t.teamId] ?? t.channels;
            return (
              <li key={t.teamId}>
                <div className="mst-team">
                  <span>
                    <strong>{t.name}</strong>
                    {chosen(t) && <span className="chip chip-info">Approval cards go here</span>}
                  </span>
                  <span className="mst-team-actions">
                    <button type="button" className="btn-secondary btn-small" disabled={!allowed || Boolean(working)} onClick={() => listChannels(t)}>
                      {working === `list:${t.teamId}` ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : null} Its channels
                    </button>
                    <button type="button" className="btn-secondary btn-small" disabled={!allowed || Boolean(working)} onClick={() => use(t, null)}>
                      Use its General channel
                    </button>
                  </span>
                </div>
                {list?.length > 0 && (
                  <ul className="mst-channels">
                    {list.map((c) => (
                      <li key={c.id}>
                        <span>{c.name}</span>
                        <button type="button" className="adm-link" disabled={!allowed || Boolean(working)} onClick={() => use(t, c)}>
                          Use this channel
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mst-line">The app is in no team yet. A team owner adds it in Teams (the team › Apps) once it is in the organisation's catalog; it then shows here.</p>
      )}
      {error && (
        <div className="banner-error" role="alert">
          {error}
        </div>
      )}
      {group && (
        <>
          <div className="mst-buttons">
            <EditButton edit={edit} className="btn-secondary" disabled={!can("*")} />
            <SavedNote groups={[group]} />
          </div>
          <InlineSettings edit={edit} groups={[group]} label="Approvals in Teams: their settings" />
        </>
      )}
    </section>
  );
}

const WHO = { all: "Every AI agent", chosen: "Only the agents chosen" };

/** The AI agents people chat with in Teams (and Microsoft 365 Copilot Chat): on or off, which ones, and their settings. */
function AgentsCard({ view, group }) {
  const edit = useInlineEdit();
  const v = group?.values ?? null;
  if (!group || !v) return null;
  const names = new Map((view.agents ?? []).map((a) => [a.key, a.name]));
  const picked = v.who === "chosen" ? v.agents : [];
  const summary = !v.enabled ? "Off: commands, approvals and the assistant's answers only" : v.who === "all" ? "People chat with every AI agent by name" : picked.length ? `People chat with ${picked.length === 1 ? "one chosen agent" : `${picked.length} chosen agents`}` : "No agent is chosen yet";
  return (
    <section className={`adm-int-card mst-card${edit.open ? " set-editing" : ""}`} aria-labelledby="mst-agents">
      <header>
        <UsersRound size={20} aria-hidden="true" />
        <div>
          <h3 id="mst-agents">AI agents in Teams</h3>
          <p>{summary}</p>
        </div>
        <span className={`chip ${v.enabled ? "chip-ok" : "chip-muted"}`}>{v.enabled ? "On" : "Off"}</span>
      </header>
      <dl className="mst-facts">
        <div>
          <dt>Which agents</dt>
          <dd>{v.enabled ? WHO[v.who] ?? v.who : "None"}</dd>
        </div>
        {v.enabled && v.who === "chosen" && (
          <div>
            <dt>Chosen</dt>
            <dd>{picked.length ? picked.map((k) => names.get(k) ?? k).join(", ") : "—"}</dd>
          </div>
        )}
      </dl>
      <p className="mst-line">What an agent may do in a chat stays with Access management, for the person and for the agent.</p>
      <div className="mst-buttons">
        <EditButton edit={edit} className="btn-secondary" disabled={!can("*")} />
        <SavedNote groups={[group]} />
      </div>
      <InlineSettings edit={edit} groups={[group]} label="AI agents in Teams: their settings" />
    </section>
  );
}

/**
 * Admin › Microsoft Teams: the bot, the Teams app, approvals in Teams and the AI agents people chat with, each with its
 * settings in place (the groups are server/teams-settings.js's, placed on these cards). Every Teams card's wording is in
 * Admin › Messages.
 */
export default function MicrosoftTeamsPanel({ groups = [], onNavigate = null }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(
    () =>
      read().then(
        (next) => {
          setView(next);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    load();
    let timer = null;
    const again = (event) => {
      if (event.type === "settings.updated" && !String(event.detail?.id ?? "").startsWith("teams.")) return;
      clearTimeout(timer);
      timer = setTimeout(load, 300);
    };
    for (const type of EVENTS) liveBus.addEventListener(type, again);
    return () => {
      clearTimeout(timer);
      for (const type of EVENTS) liveBus.removeEventListener(type, again);
    };
  }, [load]);

  if (!view) return <div className="aur-muted">{error ? `Could not read the Teams setup: ${error}` : "Reading the Teams setup…"}</div>;
  return (
    <div className="mst" data-raw>
      <p className="adm-note">
        <ShieldCheck size={14} aria-hidden="true" />
        <span>
          Microsoft Teams reaches this app through the Azure Bot below. Each card's settings open in place (Edit) and apply at once, with no code change and no redeployment; a bot that signs in with a secret has it set on its card, kept in the app's Key Vault and never shown again. The words on every Teams card are in Admin › Messages.
          {!view.enabled && view.bot.appId && " Teams cannot reach this server (it has no public address): the checks still read the bot's setup."}
        </span>
      </p>
      {error && (
        <div className="banner-error" role="alert">
          Could not read the Teams setup again: {error}
        </div>
      )}
      <div className="mst-grid">
        <BotCard view={view} group={groups.find((g) => g.id === "teams.bot") ?? null} onChanged={load} onNavigate={onNavigate} />
        <AppCard view={view} group={groups.find((g) => g.id === "teams.app") ?? null} />
        <ApprovalsCard view={view} groups={groups} onChanged={load} />
        <AgentsCard view={view} group={groups.find((g) => g.id === "teams.agents") ?? null} />
      </div>
    </div>
  );
}
