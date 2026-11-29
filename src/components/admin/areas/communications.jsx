import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { AtSign, Check, CircleAlert, CircleCheck, CircleDashed, CircleHelp, CircleMinus, CircleX, Copy, ExternalLink, Fingerprint, KeyRound, ListChecks, LoaderCircle, Mail, MessageCircle, MessageSquareText, PhoneCall, PlugZap, Plus, RefreshCw, Route, SearchCheck, Send, Server, ShieldCheck, Unplug, Wrench } from "lucide-react";
import { apiRequest, liveBus } from "../../../api.js";
import { can, useAccess } from "../../access/accessStore.js";
import { settingsStore } from "../../shell/settingsStore.js";
import SecretField from "../secrets/SecretField.jsx";
import { EditButton, editorFor, InlineSettings, SavedNote, SettingsGroup, useInlineEdit } from "../SettingsForm.jsx";
import { useNoVault, VaultMissing } from "./platform/kit.jsx";
import "./communications.css";

const ICONS = { voice: PhoneCall, sms: MessageSquareText, whatsapp: MessageCircle, email: Mail, infobip: PlugZap };
const STATES = { ready: ["chip-ok", "Ready"], attention: ["chip-warn", "Needs attention"], unset: ["chip-muted", "Not set up"], off: ["chip-muted", "Off"] };
const STEP = {
  ok: [CircleCheck, "chip-ok", "Done"],
  warn: [CircleAlert, "chip-warn", "Needs a look"],
  bad: [CircleX, "chip-bad", "To fix"],
  todo: [CircleDashed, "chip-muted", "To do"],
  off: [CircleMinus, "chip-muted", "Not used"],
  unknown: [CircleHelp, "chip-muted", "Not known"],
};
const VERIFY = ["Domain", "SPF", "DKIM", "DKIM2", "DMARC"];
const VERIFY_TONE = { Verified: "chip-ok", VerificationInProgress: "chip-info", VerificationRequested: "chip-info", VerificationFailed: "chip-bad", NotStarted: "chip-muted", CancellationRequested: "chip-muted" };
const NUMBER_TYPE = { geographic: "Local", tollFree: "Toll-free", mobile: "Mobile" };
const CAPABILITY = { "inbound+outbound": "In and out", outbound: "Out only", inbound: "In only", none: "No" };
const USES = { calls: "Calls", sms: "Texts", whatsapp: "WhatsApp" };
// After these a channel may stand differently: a save (here or in another console), a channel's own news, a key set or
// removed in Key Vault, a reconnect.
const EVENTS = ["settings.updated", "sms.status", "whatsapp.status", "email.transport", "inbox.status", "secrets.updated", "resync"];
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return String(url ?? "");
  }
};
const post = (path, body) => apiRequest(path, { method: "POST", body: JSON.stringify(body ?? {}) });
const runTest = (channel, to) => post("/api/communications/test", { channel, to });

/** Saves a settings group the way its form does (audited on the server), and shows it at once. */
async function saveGroup(id, values) {
  const group = await apiRequest(`/api/admin/settings/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ values }) });
  settingsStore.put(group);
  return group;
}

/** Scrolls to a section of this area and opens it. */
function jump(id) {
  const element = document.getElementById(id);
  if (!element) return;
  if (element.tagName === "DETAILS") element.open = true;
  element.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  element.classList.add("is-flash");
  setTimeout(() => element.classList.remove("is-flash"), 1600);
  element.focus?.({ preventScroll: true });
}

// Each channel card's Edit, for links elsewhere on the page to a channel's settings (key → open them).
const openers = new Map();
/** Opens a channel's settings in its card (the focus moves into them), else scrolls to the card. */
function editChannel(key) {
  const open = openers.get(key);
  if (open) open();
  else jump(`comms-card-${key}`);
}

function CopyButton({ text, label = "Copy" }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      },
      () => {},
    );
  return (
    <button type="button" className="btn-small comms-copy" onClick={copy} aria-label={`${label}: ${text.slice(0, 40)}`}>
      {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />} {copied ? "Copied" : label}
    </button>
  );
}

/** Azure CLI commands for an administrator: what the app's identity may not do itself. */
function Command({ text, title = "For an administrator: Azure Cloud Shell (Bash)" }) {
  return (
    <div className="comms-command">
      <div className="comms-command-head">
        <span>{title}</span>
        <CopyButton text={text} label="Copy the commands" />
      </div>
      <pre>{text}</pre>
    </div>
  );
}

function Value({ text, mono = true }) {
  if (!text) return <span className="aur-muted">—</span>;
  return (
    <span className="comms-value">
      {mono ? <code>{text}</code> : text}
      <CopyButton text={text} />
    </span>
  );
}

/** What an action did: done, refused by Azure (with the command to run instead), or failed. */
function Outcome({ result }) {
  if (!result) return null;
  const tone = result.error ? "is-bad" : result.blocked ? "is-warn" : result.ok === false ? "is-bad" : "is-ok";
  const Icon = result.error ? CircleX : result.blocked ? KeyRound : result.ok === false ? CircleX : CircleCheck;
  return (
    <div className={`adm-int-test ${tone}`} role="status">
      <div className="adm-int-check">
        <Icon size={15} aria-hidden="true" />
        <span>{result.error ?? result.detail}</span>
      </div>
      {result.command && <Command text={result.command} />}
    </div>
  );
}

/** One action at a time in a section: which one is running, and what the last one did. */
function useRun(onDone) {
  const [working, setWorking] = useState(null);
  const [result, setResult] = useState(null);
  const run = async (key, fn) => {
    setWorking(key);
    setResult(null);
    try {
      const outcome = await fn();
      setResult(outcome ? { key, ...outcome } : null);
      if (outcome) await onDone?.();
      return outcome;
    } catch (error) {
      setResult({ key, error: error.errors?.join(" · ") || error.message });
      return null;
    } finally {
      setWorking(null);
    }
  };
  return { working, result, run, setResult };
}

function Spin({ on, icon: Icon, size = 14 }) {
  return on ? <LoaderCircle size={size} className="spin" aria-hidden="true" /> : <Icon size={size} aria-hidden="true" />;
}

function Section({ id, icon: Icon, title, summary, state, children }) {
  const [chip, label] = state ? (STEP[state] ?? STEP.unknown).slice(1) : [];
  return (
    <section className="adm-int-card comms-section" id={id} tabIndex={-1} aria-labelledby={`${id}-title`}>
      <header>
        <Icon size={20} aria-hidden="true" />
        <div>
          <h3 id={`${id}-title`}>{title}</h3>
          {summary && <p>{summary}</p>}
        </div>
        {state && <span className={`chip ${chip}`}>{label}</span>}
      </header>
      {children}
    </section>
  );
}

const stepOf = (setup, key) => setup?.checklist?.find((i) => i.key === key)?.state ?? null;

/** A section's settings group entered by hand (Edit opens it in the section): what Azure could not fill in, or more. */
function ManualSettings({ edit, group, admin, title, why, label = "Edit" }) {
  return (
    <div className="comms-subsection">
      {title && <h4>{title}</h4>}
      {why && <p className="comms-why">{why}</p>}
      <div className="comms-actions">
        <EditButton edit={edit} label={label} disabled={!admin} />
        <SavedNote groups={[group]} />
      </div>
      <InlineSettings edit={edit} groups={[group]} label={`${group.title}: its settings`} />
    </div>
  );
}

// ---------- the identity and its roles ----------

function IdentityRoles({ identity, roles, docs }) {
  const missing = roles.filter((r) => r.needed && r.have === false);
  return (
    <section className="comms-identity-card" id="comms-roles" tabIndex={-1} aria-label="The app's identity and its roles">
      <p className="adm-note">
        <ShieldCheck size={14} aria-hidden="true" />
        <span>
          Every channel reaches Azure and Microsoft 365 with the app's own identity ({identity.kind}): no keys for them. The keys and tokens a partner needs (Infobip, Messaging Connect) are set on their channel's card and kept in the app's Key Vault, never shown again. Each section's and card's settings open in place (Edit) and apply at once, in every console.
        </span>
      </p>
      <dl className="comms-ids">
        <div>
          <dt>Client (app) ID</dt>
          <dd>
            <Value text={identity.clientId} />
          </dd>
        </div>
        <div>
          <dt>Principal (object) ID</dt>
          <dd>
            <Value text={identity.principalId} />
          </dd>
        </div>
        <div>
          <dt>Tenant</dt>
          <dd>
            <Value text={identity.tenantId} />
          </dd>
        </div>
      </dl>
      {identity.error && <div className="banner-error">{identity.error}</div>}
      {roles.length > 0 && (
        <details className="comms-roles" open={missing.length > 0}>
          <summary>
            <Fingerprint size={14} aria-hidden="true" /> The roles the identity needs {missing.length ? `· ${missing.length} missing` : ""}
          </summary>
          <ul>
            {roles.map((r) => (
              <li key={r.key}>
                <div className="comms-role-head">
                  <strong>
                    {r.role} on {r.scopeLabel}
                  </strong>
                  <span className={`chip ${r.have === true ? "chip-ok" : r.have === false ? (r.needed ? "chip-bad" : "chip-muted") : "chip-muted"}`}>{r.have === true ? "In place" : r.have === false ? (r.needed ? "Missing" : "Not given") : "Not checked"}</span>
                  {!r.needed && <span className="chip chip-info">For setting up from here</span>}
                </div>
                <small>{r.why}</small>
                {r.have !== true && <Command text={r.command} title="Give it (Azure Cloud Shell, Bash)" />}
              </li>
            ))}
          </ul>
          {docs?.roles && (
            <a className="adm-link" href={docs.roles} target="_blank" rel="noreferrer">
              <ExternalLink size={12} aria-hidden="true" /> How role assignments are made with the Azure CLI
            </a>
          )}
        </details>
      )}
    </section>
  );
}

// ---------- the checklist ----------

function Checklist({ setup, checking, onCheck }) {
  const items = setup.checklist;
  const done = items.filter((i) => i.state === "ok" || i.state === "off").length;
  return (
    <section className="comms-checklist" aria-labelledby="comms-checklist-title">
      <header>
        <ListChecks size={20} aria-hidden="true" />
        <div>
          <h3 id="comms-checklist-title">Setup checklist</h3>
          <p>
            {done} of {items.length} in place · read from Azure {when(setup.at)}
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={onCheck} disabled={checking}>
          <Spin on={checking} icon={RefreshCw} /> Check again
        </button>
      </header>
      <ol>
        {items.map((i) => {
          const [Icon, chip, label] = STEP[i.state] ?? STEP.unknown;
          return (
            <li key={i.key} className={`is-${i.state}`}>
              <Icon size={16} aria-hidden="true" />
              <div>
                <strong>{i.label}</strong>
                <small>{i.detail}</small>
              </div>
              <span className={`chip ${chip}`}>{label}</span>
              {!["ok", "off"].includes(i.state) && i.fix ? (
                <button type="button" className="btn-small" onClick={() => jump(i.fix)}>
                  <Wrench size={13} aria-hidden="true" /> Fix
                </button>
              ) : (
                <span />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ---------- 1. the resource ----------

function ResourceSection({ setup, admin, group, onChanged }) {
  const { configured, resource, access } = setup;
  const [text, setText] = useState("");
  const [list, setList] = useState(null);
  const [listing, setListing] = useState(false);
  const [checked, setChecked] = useState(null);
  const { working, result, run } = useRun(onChanged);
  const edit = useInlineEdit();
  const choose = async () => {
    setListing(true);
    try {
      setList(await apiRequest("/api/communications/resources"));
    } catch (error) {
      setList({ error: error.message });
    } finally {
      setListing(false);
    }
  };
  const inspect = () =>
    run("inspect", async () => {
      setChecked(null);
      const r = await post("/api/communications/resource/inspect", { resourceId: text.trim() });
      setChecked(r);
      return { ok: r.access.ok, detail: r.access.ok ? `${r.resource.name}: ${r.access.detail}` : r.access.detail };
    });
  const connect = (resourceId, name) =>
    run("connect", async () => {
      if (!window.confirm(`Connect the app to ${name ?? "this resource"}? Calls, texts, ACS WhatsApp and ACS Email go through it from now on; its numbers, email domains and incoming events are set up below.`)) return null;
      const r = await post("/api/communications/resource/connect", { resourceId });
      setChecked(null);
      setText("");
      return { ok: true, detail: `Connected to ${r.resource.name}. ${r.access.detail}` };
    });
  const disconnect = () =>
    run("disconnect", async () => {
      if (!window.confirm("Disconnect Communication Services? Calls, texts, ACS WhatsApp and ACS Email stop until a resource is connected again. The numbers and addresses stay in their settings.")) return null;
      await saveGroup("comms.acs", { resourceId: "", endpoint: "", immutableId: "" });
      return { ok: true, detail: "Disconnected: nothing goes through Communication Services now" };
    });
  const facts = resource ?? null;
  return (
    <Section id="comms-resource" icon={Server} title="1. The Communication Services resource" state={stepOf(setup, "resource")} summary={configured.endpoint ? `Calls, texts, ACS WhatsApp and ACS Email go through ${resource?.name ?? hostOf(configured.endpoint)}.` : "Not connected yet: calls, texts, ACS WhatsApp and ACS Email wait for it, and the rest of the app works as usual."}>
      {configured.endpoint && (
        <dl className="comms-facts">
          <div>
            <dt>Endpoint</dt>
            <dd>
              <Value text={configured.endpoint} />
            </dd>
          </div>
          <div>
            <dt>Immutable ID</dt>
            <dd>
              <Value text={configured.immutableId} />
            </dd>
          </div>
          <div>
            <dt>Resource ID</dt>
            <dd>
              <Value text={configured.resourceId || facts?.id} />
              {facts && setup.resource.source === "endpoint" && <small className="comms-why">Found by its endpoint among the resources the app's identity can read.</small>}
            </dd>
          </div>
          {facts && (
            <>
              <div>
                <dt>Data location</dt>
                <dd>{facts.dataLocation || "—"}</dd>
              </div>
              <div>
                <dt>Linked email domains</dt>
                <dd>{facts.linkedDomains.length}</dd>
              </div>
            </>
          )}
          <div>
            <dt>The app's identity</dt>
            <dd>{access?.detail ?? "—"}</dd>
          </div>
        </dl>
      )}
      {setup.resourceError && <p className="comms-warn">{setup.resourceError}</p>}
      {setup.mismatch.map((m) => (
        <p key={m} className="comms-warn">
          {m}
        </p>
      ))}
      {setup.restart && <p className="comms-warn">{setup.restart}</p>}
      <div className="comms-actions">
        {facts?.portal && (
          <a className="btn-small" href={facts.portal} target="_blank" rel="noreferrer">
            <ExternalLink size={13} aria-hidden="true" /> Open it in the Azure portal
          </a>
        )}
        {admin && facts && (setup.resource.source === "endpoint" || setup.mismatch.length > 0) && (
          <button type="button" className="btn-small" disabled={Boolean(working)} onClick={() => connect(facts.id, facts.name)} data-perm="*">
            <Spin on={working === "connect"} icon={Check} size={13} /> {setup.resource.source === "endpoint" ? "Keep its resource ID" : "Connect it again"}
          </button>
        )}
        {admin && configured.endpoint && (
          <button type="button" className="btn-small" disabled={Boolean(working)} onClick={disconnect} data-perm="*">
            <Spin on={working === "disconnect"} icon={Unplug} size={13} /> Disconnect
          </button>
        )}
      </div>
      <div className="comms-subsection">
        <h4>{configured.endpoint ? "Connect another resource" : "Connect the resource"}</h4>
        <p className="comms-why">The app reads the resource's endpoint, immutable ID, data location and email domains from Azure with its own identity: nothing is typed by hand. The identity needs Contributor on the resource (The roles the identity needs, above).</p>
        <div className="comms-row">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="/subscriptions/…/providers/Microsoft.Communication/communicationServices/<name>, or its portal link" aria-label="The resource's ID or its portal link" spellCheck={false} disabled={!admin} />
          <button type="button" className="btn-secondary" disabled={!admin || !text.trim() || Boolean(working)} onClick={inspect} data-perm="*">
            <Spin on={working === "inspect"} icon={SearchCheck} /> Test
          </button>
          <button type="button" className="btn-small" disabled={!admin || listing} onClick={choose} data-perm="*">
            <Spin on={listing} icon={Server} size={13} /> Choose from the app's resources
          </button>
        </div>
        {list?.error && <p className="comms-warn">{list.error}</p>}
        {list?.resources && (
          <ul className="comms-choices" aria-label="Communication Services resources the app's identity can read">
            {list.resources.length === 0 && <li className="aur-muted">The app's identity can read no Communication Services resource: give it Reader (or Contributor) on one, or paste its ID.</li>}
            {list.resources.map((r) => (
              <li key={r.id}>
                <button type="button" className={`comms-choice${text === r.id ? " is-on" : ""}`} onClick={() => setText(r.id)}>
                  <strong>{r.name}</strong>
                  <small>
                    {r.endpoint ? hostOf(r.endpoint) : "—"} · data in {r.dataLocation || "—"} · {r.subscriptionName ?? r.subscriptionId} / {r.resourceGroup}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {checked && (
          <div className="comms-checked">
            <dl className="comms-facts">
              <div>
                <dt>Resource</dt>
                <dd>{checked.resource.name}</dd>
              </div>
              <div>
                <dt>Endpoint</dt>
                <dd>{checked.resource.endpoint}</dd>
              </div>
              <div>
                <dt>Immutable ID</dt>
                <dd>{checked.resource.immutableId}</dd>
              </div>
              <div>
                <dt>Data location</dt>
                <dd>{checked.resource.dataLocation}</dd>
              </div>
              <div>
                <dt>Linked email domains</dt>
                <dd>{checked.resource.linkedDomains.length}</dd>
              </div>
            </dl>
            {checked.current ? (
              <small className="comms-why">This is the resource the app uses now.</small>
            ) : (
              <button type="button" className="btn-primary" disabled={!admin || Boolean(working)} onClick={() => connect(checked.resource.id, checked.resource.name)} data-perm="*">
                <Spin on={working === "connect"} icon={PlugZap} /> Use {checked.resource.name}
              </button>
            )}
          </div>
        )}
        <Outcome result={result} />
        <details className="comms-more">
          <summary>No resource yet?</summary>
          <p className="comms-why">
            Create one in the Azure portal (Communication Services › Create), in the data location the organisation needs, or with the command below; then connect it here. The app's identity also needs Contributor on it.
          </p>
          <Command text={'az communication create --name <name> --resource-group <group> --location global --data-location "United States"'} />
        </details>
      </div>
      {group && <ManualSettings edit={edit} group={group} admin={admin} title="Or enter it by hand" why="The resource's ID, endpoint and immutable ID as the app uses them. Connecting fills them in from Azure; enter them here when the app's identity may not read the resource." label="Edit by hand" />}
    </Section>
  );
}

// ---------- 2. phone numbers ----------

import { Clock3 as NumHoldIcon, Search as NumSearchIcon, ShoppingCart as NumBuyIcon, Trash2 as NumReleaseIcon, X as NumCloseIcon } from "lucide-react";
import "./comms-numbers.css";

// Numbers added in the app (server/acs-numbers.js): what Communication Services sells, searched, bought and released.
const NUM_TYPES = { tollFree: "Toll-free", geographic: "Local (geographic)", mobile: "Mobile" };
const NUM_ORDER = ["tollFree", "geographic", "mobile"];
const NUM_MAX = 10;
const NUM_WAYS = { "inbound+outbound": "in and out", inbound: "in", outbound: "out" };
const NUM_USE = { calls: "calls", sms: "texts", whatsapp: "WhatsApp" };
const NUM_EVENT = "communications.numbers.updated";
const numDigits = (value) => String(value ?? "").replace(/\D/g, "");
const numMoney = (cost) => (cost && Number.isFinite(Number(cost.amount)) ? `${cost.currency ? `${cost.currency} ` : ""}${Number(cost.amount).toFixed(2)}` : "—");
const numHas = (cap, way) => cap === "inbound+outbound" || cap === way;
/** A capability as Azure names it, from what is ticked. */
const numCap = (inbound, outbound) => (inbound && outbound ? "inbound+outbound" : inbound ? "inbound" : outbound ? "outbound" : "none");
const numCapText = ({ calling, sms }) => [NUM_WAYS[calling] && `Calls ${NUM_WAYS[calling]}`, NUM_WAYS[sms] && `Texts ${NUM_WAYS[sms]}`].filter(Boolean).join(" · ") || "No calls or texts";
const numList = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const numClock = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;

/** A read of what Azure sells (Global Administrators only): { data, error } for `path`; nothing while `path` is null. */
function useNumRead(path) {
  const [state, setState] = useState({ path: null, data: null, error: null });
  useEffect(() => {
    if (!path) return undefined;
    let live = true;
    apiRequest(path).then(
      (data) => live && setState({ path, data, error: null }),
      (error) => live && setState({ path, data: null, error: error.message }),
    );
    return () => {
      live = false;
    };
  }, [path]);
  return state.path === path ? state : { path, data: null, error: null };
}

/** The time, every second while `on` (the hold's countdown). */
function useNumNow(on) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/** The numbers a search holds: until when, what they cost a month, and Buy with "buy" typed (and the agreement when Azure asks). */
function NumFound({ found, busy, searching, onBuy, onSearchAgain, onCancel }) {
  const [confirm, setConfirm] = useState("");
  const [agree, setAgree] = useState(false);
  const now = useNumNow(true);
  const n = found.phoneNumbers.length;
  const left = found.expiresAt ? Date.parse(found.expiresAt) - now : null;
  const over = left !== null && left <= 0;
  const canBuy = !busy && !over && confirm.trim().toLowerCase() === "buy" && (!found.agreementRequired || agree);
  return (
    <section className="cnum-found" aria-labelledby="cnum-found-title">
      <header>
        <div>
          <h5 id="cnum-found-title">{n === 1 ? "Azure holds this number for the organisation" : `Azure holds these ${n} numbers for the organisation`}</h5>
          <small>
            {NUM_TYPES[found.type] ?? found.type} · {found.name ?? found.country} · {numCapText(found)}
            {found.areaCode ? ` · area code ${found.areaCode}` : ""}
            {found.asked && n < found.asked ? ` · ${n} of the ${found.asked} asked for` : ""}
          </small>
        </div>
        {left !== null && (
          <span className={`chip cnum-hold ${over ? "chip-bad" : left < 3 * 60_000 ? "chip-warn" : "chip-info"}`}>
            <NumHoldIcon size={13} aria-hidden="true" /> {over ? "No longer held: search again" : `Held for ${numClock(left)}`}
          </span>
        )}
      </header>
      <ul className="cnum-numbers" aria-label="The numbers held">
        {found.phoneNumbers.map((p) => (
          <li key={p}>
            <code>{p}</code>
          </li>
        ))}
      </ul>
      <dl className="cnum-cost">
        <div>
          <dt>Each</dt>
          <dd>
            <b>{numMoney(found.cost)}</b> a month
          </dd>
        </div>
        {n > 1 && (
          <div>
            <dt>For the {n}</dt>
            <dd>
              <b>{numMoney(found.total)}</b> a month
            </dd>
          </div>
        )}
        {found.expiresAt && (
          <div>
            <dt>Held until</dt>
            <dd>{new Date(found.expiresAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</dd>
          </div>
        )}
      </dl>
      {found.agreementRequired && (
        <label className="cnum-check">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} disabled={busy || over} /> The organisation will not resell {n === 1 ? "this number" : "these numbers"} (Azure asks for this agreement here)
        </label>
      )}
      <div className="cnum-confirm">
        <label htmlFor="cnum-buy-confirm">
          Type <strong>buy</strong> to confirm
        </label>
        <input id="cnum-buy-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="buy" autoComplete="off" spellCheck={false} disabled={busy || over} />
        <button type="button" className="btn-primary" disabled={!canBuy} onClick={() => onBuy({ confirm: confirm.trim(), agree })} data-perm="*">
          <Spin on={busy} icon={NumBuyIcon} /> {n === 1 ? "Buy it" : `Buy the ${n} numbers`}
        </button>
        <button type="button" className="btn-small" disabled={busy || searching} onClick={onSearchAgain} data-perm="*">
          <Spin on={searching} icon={NumSearchIcon} size={13} /> Search again
        </button>
        <button type="button" className="btn-small" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <small className="comms-why">Buying starts the monthly charge on the resource's Azure subscription. Cancel buys nothing: Azure lets the numbers go when the hold ends.</small>
    </section>
  );
}

/** Add a number: country, type, what it does, area code, how many; then search (held, with the monthly cost) and buy. */
function NumAdd({ startOpen, countriesLink, hush, onBought }) {
  const [open, setOpen] = useState(startOpen);
  const [country, setCountry] = useState("");
  const [type, setType] = useState("");
  const [ticks, setTicks] = useState({ callsIn: true, callsOut: true, textsIn: true, textsOut: true });
  const [city, setCity] = useState("");
  const [areaCode, setAreaCode] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [searching, setSearching] = useState(false);
  const [buying, setBuying] = useState(false);
  const [found, setFound] = useState(null);
  const [problem, setProblem] = useState(null);
  const [done, setDone] = useState(null);

  const countries = useNumRead(open ? "/api/communications/numbers/countries" : null);
  const offers = useNumRead(open && country ? `/api/communications/numbers/offerings?country=${encodeURIComponent(country)}` : null);
  const offerings = offers.data?.offerings ?? [];
  const types = NUM_ORDER.filter((t) => offerings.some((o) => o.type === t));
  const kind = types.includes(type) ? type : (types[0] ?? "");
  const ofKind = offerings.filter((o) => o.type === kind);
  const allows = {
    callsIn: ofKind.some((o) => numHas(o.calling, "inbound")),
    callsOut: ofKind.some((o) => numHas(o.calling, "outbound")),
    textsIn: ofKind.some((o) => numHas(o.sms, "inbound")),
    textsOut: ofKind.some((o) => numHas(o.sms, "outbound")),
  };
  const calling = numCap(ticks.callsIn && allows.callsIn, ticks.callsOut && allows.callsOut);
  const sms = numCap(ticks.textsIn && allows.textsIn, ticks.textsOut && allows.textsOut);
  const covers = (offered, wanted) => wanted === "none" || offered === "inbound+outbound" || offered === wanted;
  const offer = ofKind.filter((o) => covers(o.calling, calling) && covers(o.sms, sms)).sort((a, b) => (a.cost?.amount ?? Infinity) - (b.cost?.amount ?? Infinity))[0] ?? null;
  const cities = useNumRead(open && country && kind === "geographic" ? `/api/communications/numbers/localities?${new URLSearchParams({ country, type: "geographic" })}` : null);
  const cityList = cities.data?.localities ?? [];
  const place = cityList.find((l) => `${l.name}|${l.division}` === city) ?? null;
  const areaPath = !open || !country ? null : kind === "tollFree" ? `/api/communications/numbers/area-codes?${new URLSearchParams({ country, type: "tollFree" })}` : kind === "geographic" && place ? `/api/communications/numbers/area-codes?${new URLSearchParams({ country, type: "geographic", locality: place.name, division: place.division })}` : null;
  const areas = useNumRead(areaPath);
  const areaList = areas.data?.areaCodes ?? [];
  const code = areaList.includes(areaCode) ? areaCode : kind === "geographic" && areaList.length === 1 ? areaList[0] : "";
  const count = Number(quantity);
  const countOk = Number.isInteger(count) && count >= 1 && count <= NUM_MAX;
  const nothing = calling === "none" && sms === "none";
  const ready = Boolean(country && kind && offer && !nothing && countOk && (kind !== "geographic" || code));
  const name = offers.data?.name ?? countries.data?.countries?.find((c) => c.code === country)?.name ?? country;

  const restart = () => {
    setFound(null);
    setProblem(null);
    setDone(null);
  };
  const chooseCountry = (value) => {
    setCountry(value);
    setType("");
    setCity("");
    setAreaCode("");
    restart();
  };
  const chooseType = (value) => {
    setType(value);
    setCity("");
    setAreaCode("");
    restart();
  };
  async function searchNow() {
    setSearching(true);
    restart();
    try {
      setFound(await post("/api/communications/numbers/search", { country, type: kind, calling, sms, areaCode: code, quantity: count }));
    } catch (error) {
      setProblem(error.message);
    } finally {
      setSearching(false);
    }
  }
  async function buy({ confirm, agree }) {
    setBuying(true);
    setProblem(null);
    hush(true);
    try {
      const r = await post("/api/communications/numbers/purchase", { searchId: found.searchId, confirm, ...(found.agreementRequired ? { agreeToNotResell: agree } : {}) });
      setFound(null);
      setDone({ pending: Boolean(r.pending), detail: r.detail });
      await onBought();
    } catch (error) {
      setProblem(error.message);
    } finally {
      hush(false);
      setBuying(false);
    }
  }

  let step = 0;
  const stepClass = (finished) => `cnum-step${finished ? " is-done" : ""}`;
  return (
    <div className="cnum-add" id="comms-numbers-add">
      <div className="cnum-add-head">
        <div>
          <h4>Add a number</h4>
          <p className="comms-why">See what Communication Services sells for this resource and what it costs a month, then buy it here: it shows in the list above, ready for calls, texts or WhatsApp.</p>
        </div>
        <button type="button" className={open ? "btn-small" : "btn-primary"} aria-expanded={open} aria-controls="cnum-wizard" onClick={() => setOpen(!open)} data-perm="*">
          {open ? <NumCloseIcon size={13} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />} {open ? "Close" : "Add a number"}
        </button>
      </div>
      {open && (
        <div className="cnum-wizard" id="cnum-wizard">
          {countries.error && (
            <p className="cnum-problem" role="alert">
              {countries.error}
            </p>
          )}
          <ol className="cnum-steps">
            <li className={stepClass(Boolean(country))}>
              <span className="cnum-step-n" aria-hidden="true">
                {++step}
              </span>
              <div className="cnum-step-body">
                <div className="cnum-field">
                  <label className="cnum-label" htmlFor="cnum-country">
                    Country
                  </label>
                  <select id="cnum-country" value={country} onChange={(e) => chooseCountry(e.target.value)} disabled={!countries.data}>
                    <option value="">{countries.data ? "Choose a country" : countries.error ? "The countries could not be read" : "Reading the countries…"}</option>
                    {countries.data?.countries.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </li>
            {country && (
              <li className={stepClass(Boolean(kind))}>
                <span className="cnum-step-n" aria-hidden="true">
                  {++step}
                </span>
                <div className="cnum-step-body">
                  {offers.error ? (
                    <p className="cnum-problem" role="alert">
                      {offers.error}
                    </p>
                  ) : !offers.data ? (
                    <p className="cnum-hint" role="status">
                      <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading what Communication Services offers in {name}…
                    </p>
                  ) : !types.length ? (
                    <div className="cnum-warn" role="status">
                      <p>{offers.data.note}</p>
                      {countriesLink && (
                        <a className="adm-link" href={countriesLink} target="_blank" rel="noreferrer">
                          Countries and subscriptions <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  ) : (
                    <fieldset className="cnum-fieldset">
                      <legend>Type of number</legend>
                      <div className="cnum-types">
                        {types.map((t) => {
                          const list = offerings.filter((o) => o.type === t);
                          const cheapest = list.filter((o) => o.cost).sort((a, b) => a.cost.amount - b.cost.amount)[0]?.cost ?? null;
                          const most = { calling: numCap(list.some((o) => numHas(o.calling, "inbound")), list.some((o) => numHas(o.calling, "outbound"))), sms: numCap(list.some((o) => numHas(o.sms, "inbound")), list.some((o) => numHas(o.sms, "outbound"))) };
                          return (
                            <label key={t} className={`cnum-type${kind === t ? " is-on" : ""}`}>
                              <input type="radio" name="cnum-type" value={t} checked={kind === t} onChange={() => chooseType(t)} />
                              <span className="cnum-type-name">{NUM_TYPES[t]}</span>
                              <span className="cnum-type-cost">
                                {cheapest ? (
                                  <>
                                    {list.length > 1 && list.some((o) => o.cost?.amount !== cheapest.amount) ? "From " : ""}
                                    {cheapest.currency} <b>{Number(cheapest.amount).toFixed(2)}</b> a month
                                  </>
                                ) : (
                                  "Price not given"
                                )}
                              </span>
                              <small>{numCapText(most)}</small>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}
                </div>
              </li>
            )}
            {country && kind && (
              <li className={stepClass(!nothing && Boolean(offer))}>
                <span className="cnum-step-n" aria-hidden="true">
                  {++step}
                </span>
                <div className="cnum-step-body">
                  <fieldset className="cnum-fieldset">
                    <legend>What it does</legend>
                    <div className="cnum-caps">
                      <div className="cnum-cap-group" role="group" aria-label="Calls">
                        <span>Calls</span>
                        <label className="cnum-check">
                          <input type="checkbox" checked={ticks.callsIn && allows.callsIn} disabled={!allows.callsIn} onChange={(e) => setTicks({ ...ticks, callsIn: e.target.checked })} /> In: people call it
                        </label>
                        <label className="cnum-check">
                          <input type="checkbox" checked={ticks.callsOut && allows.callsOut} disabled={!allows.callsOut} onChange={(e) => setTicks({ ...ticks, callsOut: e.target.checked })} /> Out: the agents call from it
                        </label>
                      </div>
                      <div className="cnum-cap-group" role="group" aria-label="Texts">
                        <span>Texts</span>
                        <label className="cnum-check">
                          <input type="checkbox" checked={ticks.textsIn && allows.textsIn} disabled={!allows.textsIn} onChange={(e) => setTicks({ ...ticks, textsIn: e.target.checked })} /> In: replies reach the app
                        </label>
                        <label className="cnum-check">
                          <input type="checkbox" checked={ticks.textsOut && allows.textsOut} disabled={!allows.textsOut} onChange={(e) => setTicks({ ...ticks, textsOut: e.target.checked })} /> Out: the agents text from it
                        </label>
                      </div>
                    </div>
                    {nothing ? (
                      <small className="cnum-hint is-warn">Tick what the number does: calls, texts or both.</small>
                    ) : !offer ? (
                      <small className="cnum-hint is-warn">
                        Communication Services sells no {NUM_TYPES[kind].toLowerCase()} numbers in {name} that do all of this: untick something.
                      </small>
                    ) : (
                      <small className="cnum-hint">
                        {numCapText({ calling, sms })} · {numMoney(offer.cost)} a month each
                      </small>
                    )}
                    {kind === "tollFree" && (country === "US" || country === "CA") && /outbound/.test(sms) && <small className="cnum-hint">A toll-free number in the United States or Canada sends texts only once Azure has approved its toll-free verification (the resource's Regulatory documents in the Azure portal).</small>}
                  </fieldset>
                </div>
              </li>
            )}
            {country && (kind === "tollFree" || kind === "geographic") && (
              <li className={stepClass(kind === "tollFree" ? Boolean(areas.data) : Boolean(code))}>
                <span className="cnum-step-n" aria-hidden="true">
                  {++step}
                </span>
                <div className="cnum-step-body">
                  {kind === "tollFree" ? (
                    <div className="cnum-field">
                      <label className="cnum-label" htmlFor="cnum-area">
                        Area code
                      </label>
                      <select id="cnum-area" value={code} onChange={(e) => setAreaCode(e.target.value)} disabled={!areas.data}>
                        <option value="">{areas.data ? "Any area code" : areas.error ? "The area codes could not be read" : "Reading the area codes…"}</option>
                        {areaList.map((a) => (
                          <option key={a} value={a}>
                            {a}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="cnum-pair">
                      <div className="cnum-field">
                        <label className="cnum-label" htmlFor="cnum-city">
                          City
                        </label>
                        <select
                          id="cnum-city"
                          value={place ? city : ""}
                          onChange={(e) => {
                            setCity(e.target.value);
                            setAreaCode("");
                          }}
                          disabled={!cities.data}
                        >
                          <option value="">{cities.data ? (cityList.length ? "Choose a city" : "No city has these numbers") : cities.error ? "The cities could not be read" : "Reading the cities…"}</option>
                          {cityList.map((l) => (
                            <option key={`${l.name}|${l.division}`} value={`${l.name}|${l.division}`}>
                              {l.division ? `${l.name}, ${l.division}` : l.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="cnum-field">
                        <label className="cnum-label" htmlFor="cnum-area">
                          Area code
                        </label>
                        <select id="cnum-area" value={code} onChange={(e) => setAreaCode(e.target.value)} disabled={!place || !areas.data}>
                          <option value="">{!place ? "Choose the city first" : areas.data ? (areaList.length ? "Choose an area code" : "None in this city") : areas.error ? "The area codes could not be read" : "Reading the area codes…"}</option>
                          {areaList.map((a) => (
                            <option key={a} value={a}>
                              {a}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}
                  {(cities.error || areas.error) && <small className="cnum-hint is-warn">{cities.error ?? areas.error}</small>}
                </div>
              </li>
            )}
            {country && kind && (
              <li className={stepClass(Boolean(found))}>
                <span className="cnum-step-n" aria-hidden="true">
                  {++step}
                </span>
                <div className="cnum-step-body">
                  <div className="cnum-go">
                    <div className="cnum-field">
                      <label className="cnum-label" htmlFor="cnum-quantity">
                        How many
                      </label>
                      <input id="cnum-quantity" type="number" min={1} max={NUM_MAX} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} aria-describedby="cnum-search-why" />
                    </div>
                    <button type="button" className="btn-primary" disabled={!ready || searching || buying} onClick={searchNow} data-perm="*">
                      <Spin on={searching} icon={NumSearchIcon} /> Search
                    </button>
                  </div>
                  <small className="cnum-hint" id="cnum-search-why">
                    {countOk ? "" : `1 to ${NUM_MAX} numbers at a time. `}A search holds the numbers Azure finds for about 15 minutes so nobody else takes them; nothing is bought or charged yet.
                  </small>
                </div>
              </li>
            )}
          </ol>
          {problem && (
            <p className="cnum-problem" role="alert">
              {problem}
            </p>
          )}
          {found && <NumFound key={found.searchId} found={found} busy={buying} searching={searching} onBuy={buy} onSearchAgain={searchNow} onCancel={() => setFound(null)} />}
          {done && (
            <p className={`cnum-note ${done.pending ? "is-wait" : "is-ok"}`} role="status">
              {done.pending ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <CircleCheck size={15} aria-hidden="true" />}
              <span>{done.detail}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Releasing one of the resource's numbers: what it means, the number typed, and "release it anyway" while the app uses it. */
function NumRelease({ number: n, busy, onRelease, onCancel }) {
  const [typed, setTyped] = useState("");
  const [force, setForce] = useState(false);
  const used = numList(n.uses.map((u) => NUM_USE[u] ?? u));
  const id = `cnum-release-${numDigits(n.number)}`;
  const match = numDigits(typed) === numDigits(n.number);
  return (
    <div className="cnum-release" role="group" aria-labelledby={`${id}-what`}>
      <p id={`${id}-what`}>
        <strong>Release {n.number}?</strong> It goes back to Azure for good: its monthly charge stops, calls and texts to it no longer reach the app, and it can't be got back.
      </p>
      {n.uses.length > 0 && (
        <div className="cnum-warn">
          <p>
            It is the app's number for {used}. Choose another number for {used} first (the buttons in the list), or release it anyway.
          </p>
          <label className="cnum-check">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} disabled={busy} /> Release it anyway
          </label>
        </div>
      )}
      <div className="cnum-confirm">
        <label htmlFor={`${id}-confirm`}>Type the number to confirm</label>
        <input id={`${id}-confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={n.number} inputMode="tel" autoComplete="off" spellCheck={false} disabled={busy} />
        <button type="button" className="btn-small cnum-danger" disabled={busy || !match || (n.uses.length > 0 && !force)} onClick={() => onRelease(typed.trim(), force)} data-perm="*">
          <Spin on={busy} icon={NumReleaseIcon} size={13} /> Release
        </button>
        <button type="button" className="btn-small" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function NumbersSection({ setup, admin, onChanged }) {
  const { working, result, run } = useRun(onChanged);
  const [releasing, setReleasing] = useState(null);
  // While this console buys or releases, the news of it is its own: the list is read again once, not twice.
  const quiet = useRef(0);
  const hush = useCallback((on) => {
    quiet.current = on ? Infinity : Date.now() + 3000;
  }, []);
  useEffect(() => {
    const heard = () => {
      if (Date.now() >= quiet.current) onChanged?.();
    };
    liveBus.addEventListener(NUM_EVENT, heard);
    return () => liveBus.removeEventListener(NUM_EVENT, heard);
  }, [onChanged]);
  const numbers = setup.numbers;
  const use = (number, purpose) =>
    run(`${number}:${purpose}`, async () => {
      await post("/api/communications/numbers/use", { number, use: purpose });
      return { ok: true, detail: `${number} is now used for ${USES[purpose].toLowerCase()}` };
    });
  const release = (number, typed, force) =>
    run(`${number}:release`, async () => {
      hush(true);
      try {
        const r = await post("/api/communications/numbers/release", { phoneNumber: number, confirm: typed, force });
        setReleasing(null);
        return { ok: r.ok !== false, detail: r.detail };
      } finally {
        hush(false);
      }
    });
  const canDo = (n, purpose) => (purpose === "calls" ? /outbound/.test(n.calling) : purpose === "sms" ? /outbound/.test(n.sms) : true);
  const columns = admin ? 7 : 6;
  return (
    <Section id="comms-numbers" icon={PhoneCall} title="2. Phone numbers" state={stepOf(setup, "number")} summary="The resource's numbers as Communication Services lists them, with what each costs a month: add numbers here, choose the one calls come from, the one texts go out from and the ACS WhatsApp number, and release the ones no longer needed.">
      {!setup.configured.endpoint ? (
        <p className="aur-muted">Connect the resource first: its numbers are listed, added and released through it.</p>
      ) : !numbers ? (
        <p className="comms-warn">{setup.access?.detail ?? "The app can't read the resource's numbers."}</p>
      ) : numbers.length === 0 ? (
        <p className="aur-muted">The resource has no phone numbers yet{admin ? ": add one below." : "."}</p>
      ) : (
        <div className="comms-table-wrap">
          <table className="comms-table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Type</th>
                <th>Calls</th>
                <th>Texts</th>
                <th>Monthly</th>
                <th>Used for</th>
                {admin && <th aria-label="Use it for, or release it" />}
              </tr>
            </thead>
            <tbody>
              {numbers.flatMap((n) => [
                <tr key={n.number}>
                  <td className="cnum-number">
                    <code>{n.number}</code>
                  </td>
                  <td className="cnum-nowrap">
                    {NUMBER_TYPE[n.type] ?? n.type ?? "—"} · {n.country ?? "—"}
                  </td>
                  <td>{CAPABILITY[n.calling] ?? n.calling}</td>
                  <td>{CAPABILITY[n.sms] ?? n.sms}</td>
                  <td className="cnum-money">{numMoney(n.cost)}</td>
                  <td>{n.uses.length ? n.uses.map((u) => <span key={u} className="chip chip-ok">{USES[u]}</span>) : <span className="aur-muted">—</span>}</td>
                  {admin && (
                    <td className="comms-table-actions">
                      {["calls", "sms", "whatsapp"].map((purpose) => (
                        <button key={purpose} type="button" className="btn-small" disabled={Boolean(working) || n.uses.includes(purpose) || !canDo(n, purpose)} title={!canDo(n, purpose) ? `${n.number} can't ${purpose === "calls" ? "place calls" : "send texts"}` : undefined} onClick={() => use(n.number, purpose)} data-perm="*">
                          <Spin on={working === `${n.number}:${purpose}`} icon={Plus} size={12} /> {USES[purpose]}
                        </button>
                      ))}
                      <button type="button" className="btn-small cnum-release-btn" disabled={Boolean(working) || releasing === n.number} aria-expanded={releasing === n.number} onClick={() => setReleasing(n.number)} data-perm="*" aria-label={`Release ${n.number}`}>
                        <NumReleaseIcon size={12} aria-hidden="true" /> Release
                      </button>
                    </td>
                  )}
                </tr>,
                admin && releasing === n.number && (
                  <tr key={`${n.number}-release`} className="cnum-release-row">
                    <td colSpan={columns}>
                      <NumRelease number={n} busy={working === `${n.number}:release`} onRelease={(typed, force) => release(n.number, typed, force)} onCancel={() => setReleasing(null)} />
                    </td>
                  </tr>
                ),
              ])}
            </tbody>
          </table>
        </div>
      )}
      <Outcome result={result} />
      {admin && setup.configured.endpoint && <NumAdd startOpen={Array.isArray(numbers) && numbers.length === 0} countriesLink={setup.buy.countries} hush={hush} onBought={onChanged} />}
      <div className="comms-subsection">
        <p className="comms-why cnum-portal">
          {admin ? "Numbers can also be bought in the Azure portal (the resource › Phone numbers › Get): they show here once bought." : "A Global Administrator adds and releases numbers here, or in the Azure portal (the resource › Phone numbers)."} Communication Services sells numbers in a limited list of countries, each only to subscriptions billed in certain countries: it has no Qatar numbers, so texts to Qatar and the other countries it doesn't cover go out through Infobip or Messaging Connect (the SMS channel).
        </p>
        <div className="comms-actions">
          {setup.buy.portal && (
            <a className="btn-small" href={setup.buy.portal} target="_blank" rel="noreferrer">
              <ExternalLink size={13} aria-hidden="true" /> Phone numbers in the Azure portal
            </a>
          )}
          <a className="btn-small" href={setup.buy.countries} target="_blank" rel="noreferrer">
            <ExternalLink size={13} aria-hidden="true" /> Countries and subscriptions
          </a>
          <a className="btn-small" href={setup.buy.docs} target="_blank" rel="noreferrer">
            <ExternalLink size={13} aria-hidden="true" /> How numbers are bought
          </a>
        </div>
      </div>
    </Section>
  );
}

// ---------- 3. email ----------

function DomainCard({ domain, linked, sender, canLink, admin, working, run }) {
  const [username, setUsername] = useState("");
  const [display, setDisplay] = useState("");
  const [useIt, setUseIt] = useState(true);
  if (domain.error) return <li className="comms-domain is-error">{domain.error}</li>;
  const verify = (type) => run(`${domain.id}:${type}`, () => post("/api/communications/email/verify", { domainId: domain.id, type }));
  const link = () => run(`${domain.id}:link`, () => post("/api/communications/email/link", { domainId: domain.id }));
  const addSender = (event) => {
    event.preventDefault();
    run(`${domain.id}:sender`, async () => {
      const r = await post("/api/communications/email/sender", { domainId: domain.id, username: username.trim(), displayName: display.trim(), use: useIt });
      if (r.ok) {
        setUsername("");
        setDisplay("");
      }
      return r;
    });
  };
  const useSender = (address) =>
    run(`${address}:use`, async () => {
      await saveGroup("comms.email", { sender: address });
      return { ok: true, detail: `Emails now go out from ${address}` };
    });
  return (
    <li className="comms-domain">
      <div className="comms-domain-head">
        <AtSign size={16} aria-hidden="true" />
        <strong>{domain.fromDomain}</strong>
        <span className="chip chip-muted">{domain.managed ? "Azure-managed" : "Custom domain"}</span>
        <small className="aur-muted">
          {domain.service?.name} · data in {domain.dataLocation || "—"}
        </small>
        {domain.portal && (
          <a className="adm-link" href={domain.portal} target="_blank" rel="noreferrer">
            <ExternalLink size={12} aria-hidden="true" /> Portal
          </a>
        )}
      </div>
      <div className="comms-verify" aria-label="Verification">
        {VERIFY.map((k) => (
          <span key={k} className="comms-verify-item">
            <span className={`chip ${VERIFY_TONE[domain.states[k]] ?? "chip-muted"}`} title={domain.states[k]}>
              {k} · {domain.states[k] === "Verified" ? "verified" : domain.states[k] === "NotStarted" ? "not started" : String(domain.states[k]).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}
            </span>
            {admin && !domain.managed && domain.states[k] !== "Verified" && (k !== "DMARC" || domain.states.Domain === "Verified") && (
              <button type="button" className="adm-link" disabled={Boolean(working)} onClick={() => verify(k)} data-perm="*">
                {working === `${domain.id}:${k}` ? "Asking…" : "Verify"}
              </button>
            )}
          </span>
        ))}
      </div>
      {!domain.managed && domain.records.length > 0 && !domain.deliverable && (
        <details className="comms-more" open={!domain.verified}>
          <summary>The DNS records to add at the domain's DNS host</summary>
          <div className="comms-table-wrap">
            <table className="comms-table">
              <thead>
                <tr>
                  <th>For</th>
                  <th>Type</th>
                  <th>Name</th>
                  <th>Value</th>
                  <th>TTL</th>
                </tr>
              </thead>
              <tbody>
                {domain.records.map((r) => (
                  <tr key={r.kind}>
                    <td>{r.kind}</td>
                    <td>{r.type}</td>
                    <td>
                      <Value text={r.name} />
                    </td>
                    <td>
                      <Value text={r.value} />
                    </td>
                    <td>{r.ttl ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <small className="comms-why">Add them, then Verify each one (Domain first). DMARC is recommended: a TXT record at _dmarc.{domain.fromDomain}, e.g. “v=DMARC1; p=none”.</small>
        </details>
      )}
      {linked ? (
        <>
          {domain.sendersError && <p className="comms-warn">{domain.sendersError}</p>}
          {domain.senders?.length > 0 && (
            <ul className="comms-senders" aria-label={`Sender addresses of ${domain.fromDomain}`}>
              {domain.senders.map((s) => (
                <li key={s.address}>
                  <Mail size={13} aria-hidden="true" />
                  <span>
                    <code>{s.address}</code> {s.displayName && <small>“{s.displayName}”</small>}
                  </span>
                  {sender.toLowerCase() === s.address.toLowerCase() ? (
                    <span className="chip chip-ok">The sender</span>
                  ) : (
                    admin && (
                      <button type="button" className="btn-small" disabled={Boolean(working)} onClick={() => useSender(s.address)} data-perm="*">
                        <Spin on={working === `${s.address}:use`} icon={Send} size={12} /> Send from it
                      </button>
                    )
                  )}
                </li>
              ))}
            </ul>
          )}
          {admin && (
            <form className="comms-row" onSubmit={addSender}>
              <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="concierge" aria-label={`A new sender username at ${domain.fromDomain}`} spellCheck={false} />
              <span className="comms-at">@{domain.fromDomain}</span>
              <input value={display} onChange={(e) => setDisplay(e.target.value)} placeholder="The name emails show" aria-label="Its display name" />
              <label className="adm-check">
                <input type="checkbox" checked={useIt} onChange={(e) => setUseIt(e.target.checked)} /> Send from it
              </label>
              <button type="submit" className="btn-small" disabled={Boolean(working) || !username.trim() || !display.trim()} data-perm="*">
                <Spin on={working === `${domain.id}:sender`} icon={Plus} size={12} /> {domain.can?.sender === false ? "Get the command" : "Add the address"}
              </button>
            </form>
          )}
        </>
      ) : (
        admin && (
          <div className="comms-actions">
            <button type="button" className="btn-small" disabled={Boolean(working) || !domain.verified} title={domain.verified ? undefined : "Verify the domain first"} onClick={link} data-perm="*">
              <Spin on={working === `${domain.id}:link`} icon={PlugZap} size={12} /> {canLink === false ? "Get the command to link it" : "Link it to the resource"}
            </button>
          </div>
        )
      )}
    </li>
  );
}

function EmailSection({ setup, admin, onChanged }) {
  const { working, result, run } = useRun(onChanged);
  const email = setup.email;
  const [serviceId, setServiceId] = useState("");
  const [managed, setManaged] = useState(false);
  const [name, setName] = useState("");
  const [serviceName, setServiceName] = useState("");
  const mailbox = setup.email?.mailbox;
  const services = email?.services ?? [];
  const chosenService = serviceId || services[0]?.id || "";
  const addDomain = (event) => {
    event.preventDefault();
    run("domain", () => post("/api/communications/email/domain", { serviceId: chosenService, managed, name: name.trim() }));
  };
  const createService = (event) => {
    event.preventDefault();
    run("service", () => post("/api/communications/email/service", { name: serviceName.trim() || `${setup.resource?.name ?? "acs"}-email` }));
  };
  return (
    <Section id="comms-email" icon={Mail} title="3. Email: domains and the sender address" state={mailbox ? "off" : (stepOf(setup, "sender") === "ok" ? stepOf(setup, "domain") : stepOf(setup, "sender"))} summary={mailbox ? `The Microsoft 365 mailbox ${mailbox} sends every email (and the agents read its inbox): ACS Email is not used while it is set.` : "ACS Email sends from an address of a domain linked to the resource. A Microsoft 365 mailbox (Email settings, below) sends instead when it is set: use it when replies should reach the agents."}>
      <details className="comms-more">
        <summary>ACS Email or a Microsoft 365 mailbox?</summary>
        <ul className="comms-list">
          <li>ACS Email: an Azure-managed domain (ready at once, for trials: 5 emails a minute and 10 an hour) or the organisation's own domain (verified through DNS; 30 a minute and 100 an hour unless Azure raises them). Replies go to the reply-to address.</li>
          <li>A Microsoft 365 mailbox (Exchange Online through Microsoft Graph): every email goes out from it, it keeps them in Sent Items, and the agents read its inbox to act on replies. Exchange Online must allow the app on that mailbox only (scripts/m365-mail-grant.ps1).</li>
        </ul>
      </details>
      {!setup.resource ? (
        <p className="aur-muted">{setup.configured.endpoint ? "The app can't read the resource in Azure: its email domains show once it can." : "Connect the resource first."}</p>
      ) : email?.error ? (
        <p className="comms-warn">{email.error}</p>
      ) : (
        <>
          <h4>Linked to {setup.resource.name}</h4>
          {email.linked.length === 0 ? (
            <p className="aur-muted">No email domain is linked to the resource yet.</p>
          ) : (
            <ul className="comms-domains">
              {email.linked.map((d) => (
                <DomainCard key={d.id} domain={d} linked sender={email.sender ?? ""} admin={admin} working={working} run={run} />
              ))}
            </ul>
          )}
          {email.available.length > 0 && (
            <>
              <h4>Domains it can link (same data location)</h4>
              <ul className="comms-domains">
                {email.available.map((d) => (
                  <DomainCard key={d.id} domain={d} linked={false} sender="" canLink={email.can.link} admin={admin} working={working} run={run} />
                ))}
              </ul>
            </>
          )}
          {email.elsewhere > 0 && <small className="comms-why">{email.elsewhere} more domain{email.elsewhere === 1 ? " keeps its" : "s keep their"} data in another location: only a domain with the resource's data location can be linked.</small>}
          {email.listError && <p className="comms-warn">{email.listError}</p>}
          {admin && (
            <div className="comms-subsection">
              <h4>Add a domain</h4>
              {services.length > 0 ? (
                <form className="comms-row" onSubmit={addDomain}>
                  <select value={chosenService} onChange={(e) => setServiceId(e.target.value)} aria-label="The email service to add it to">
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.dataLocation || "—"})
                      </option>
                    ))}
                  </select>
                  <label className="adm-check">
                    <input type="radio" name="comms-domain-kind" checked={!managed} onChange={() => setManaged(false)} /> The organisation's domain
                  </label>
                  {!managed && <input value={name} onChange={(e) => setName(e.target.value)} placeholder="mail.contoso.com" aria-label="The domain" spellCheck={false} />}
                  <label className="adm-check">
                    <input type="radio" name="comms-domain-kind" checked={managed} onChange={() => setManaged(true)} /> An Azure-managed domain
                  </label>
                  <button type="submit" className="btn-small" disabled={Boolean(working) || (!managed && !name.trim())} data-perm="*">
                    <Spin on={working === "domain"} icon={Plus} size={12} /> {services.find((s) => s.id === chosenService)?.canAddDomain === false ? "Get the command" : "Add it"}
                  </button>
                </form>
              ) : (
                <form className="comms-row" onSubmit={createService}>
                  <span className="comms-why">The app's identity can read no Email Communication Service: create one next to the resource first.</span>
                  <input value={serviceName} onChange={(e) => setServiceName(e.target.value)} placeholder={`${setup.resource.name}-email`} aria-label="The email service's name" spellCheck={false} />
                  <button type="submit" className="btn-small" disabled={Boolean(working)} data-perm="*">
                    <Spin on={working === "service"} icon={Plus} size={12} /> {email.can.createService === false ? "Get the command" : "Create it"}
                  </button>
                </form>
              )}
              <small className="comms-why">
                A custom domain is verified through the DNS records it shows above, then linked. <a href={email.docs.custom} target="_blank" rel="noreferrer">How custom domains work</a> · <a href={email.docs.managed} target="_blank" rel="noreferrer">Azure-managed domains</a>
              </small>
            </div>
          )}
        </>
      )}
      <Outcome result={result} />
    </Section>
  );
}

// ---------- 4. incoming events ----------

const ROUTE_STATE = { ok: ["chip-ok", "Routed"], creating: ["chip-info", "Being created"], partial: ["chip-warn", "Some events missing"], missing: ["chip-bad", "No route"], "no-topic": ["chip-bad", "No system topic"], failed: ["chip-bad", "Failed"], unset: ["chip-muted", "No queue set"] };
const shortType = (type) => String(type).replace("Microsoft.Communication.", "");

function EventsSection({ setup, admin, group, onChanged }) {
  const { working, result, run, setResult } = useRun(onChanged);
  const edit = useInlineEdit();
  const [events, setEvents] = useState(setup.events);
  const [storageId, setStorageId] = useState(setup.events?.storageId ?? "");
  useEffect(() => {
    setEvents(setup.events);
    setStorageId(setup.events?.storageId ?? "");
  }, [setup.events]);
  // The queues as the app reads them, entered by hand: whatever Azure lets the app see, or not.
  const queues = group && <ManualSettings edit={edit} group={group} admin={admin} title="The queues the app reads" why="Each kind of event's Storage queue (its URL). Create them fills them in; enter them here for queues made elsewhere." label="Edit the queues" />;
  const plan = async (id) => {
    setStorageId(id);
    try {
      setEvents(await apiRequest(`/api/communications/events?storageId=${encodeURIComponent(id)}`));
    } catch (error) {
      setResult({ error: error.message });
    }
  };
  const create = () =>
    run("create", async () => {
      const list = events.needs.map((n) => `${n.label}: ${n.account}/${n.queue}`).join("\n");
      if (!window.confirm(`Create what the incoming events miss, with the app's identity?\n\n${list}\n\nThe queues, the Event Grid system topic and its subscriptions, and the roles that let the topic write and the app read. Nothing that exists is removed.`)) return null;
      const r = await post("/api/communications/events/create", { storageId: storageId || null });
      const failed = r.steps.filter((s) => s.status !== "done");
      return { ok: !failed.length, blocked: failed.some((s) => s.status === "blocked"), detail: r.steps.length ? r.steps.map((s) => `${s.status === "done" ? "✓" : s.status === "blocked" ? "✗ not allowed:" : "✗"} ${s.label}${s.note ? ` (${s.note})` : ""}`).join(" · ") : (r.detail ?? "Nothing is missing"), command: r.commands || null };
    });
  const useQueue = (setting, url) =>
    run(`use:${setting}`, async () => {
      await saveGroup("comms.events", { [setting]: url });
      return { ok: true, detail: `The app reads ${url} now` };
    });
  if (!setup.resource || !events) {
    return (
      <Section id="comms-events" icon={Route} title="4. Incoming events" state={stepOf(setup, "calls")} summary="Incoming calls, texts received and their delivery reports, WhatsApp messages and their status, and email delivery reports reach the app through Event Grid and Storage queues.">
        <p className="aur-muted">{setup.configured.endpoint ? "The app can't read the resource in Azure: its routes show once it can." : "Connect the resource first."}</p>
        {queues}
      </Section>
    );
  }
  if (events.error) {
    return (
      <Section id="comms-events" icon={Route} title="4. Incoming events" state="unknown">
        <p className="comms-warn">{events.error}</p>
        {queues}
      </Section>
    );
  }
  const fresh = events.needs.some((n) => n.fresh);
  const refused = [events.can.topic === false && "the system topic", events.can.subscriptions === false && "the subscriptions", events.can.queues === false && "the queues", events.can.roles === false && "the role assignments"].filter(Boolean);
  return (
    <Section id="comms-events" icon={Route} title="4. Incoming events" state={events.ready && !events.needs.length ? "ok" : stepOf(setup, "calls")} summary="Event Grid puts the resource's events on Storage queues; the app reads them with its own identity (Storage Queue Data Message Processor). Each kind of event has its own queue.">
      <p className="comms-why">
        {events.topic.exists ? (
          <>
            Event Grid system topic <code>{events.topic.name}</code>
            {events.topic.identity ? " delivers with its own identity." : " has no identity of its own yet (Create them turns it on)."}{" "}
          </>
        ) : (
          <>The resource has no Event Grid system topic yet: Create them adds {events.topic.name}. </>
        )}
        {!setup.hosted && "Without the app's public address (PUBLIC_HOSTNAME) the queues are checked, not read."}
      </p>
      {events.subscriptionsError && <p className="comms-warn">{events.subscriptionsError}</p>}
      <div className="comms-table-wrap">
        <table className="comms-table">
          <thead>
            <tr>
              <th>Events</th>
              <th>Queue</th>
              <th>Event Grid</th>
              <th>The app reads it</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {events.routes.map((r) => {
              const [chip, label] = ROUTE_STATE[r.state] ?? ["chip-muted", r.state];
              const reader = setup.readers?.[r.key];
              return (
                <tr key={r.key}>
                  <td>
                    <strong>{r.label}</strong>
                    <small className="comms-types">{r.events.map(shortType).join(", ")}</small>
                  </td>
                  <td>{r.queue ? <code>{`${r.queue.account}/${r.queue.queue}`}</code> : <span className="aur-muted">Not set</span>}</td>
                  <td>
                    {r.subscriptions.length ? r.subscriptions.map((s) => s.name).join(", ") : <span className="aur-muted">—</span>}
                    {r.missingTypes.length > 0 && <small className="comms-types">Missing: {r.missingTypes.map(shortType).join(", ")}</small>}
                    {r.extraTypes.length > 0 && <small className="comms-types is-warn">Also on this queue: {r.extraTypes.map(shortType).join(", ")} (the app removes them unread)</small>}
                    {r.elsewhere.map((e) => (
                      <small key={e.url} className="comms-types">
                        Delivered to {e.url.replace(/^https:\/\//, "").split(".")[0]}/{e.url.split("/").pop()} ({e.subscription})
                        {admin && (
                          <button type="button" className="adm-link" disabled={Boolean(working)} onClick={() => useQueue(r.setting, e.url)} data-perm="*">
                            Read that queue
                          </button>
                        )}
                      </small>
                    ))}
                  </td>
                  <td>
                    {!r.read ? <span className="aur-muted">—</span> : r.read.ok ? "Yes" : <span className="comms-bad">{r.read.detail}</span>}
                    {setup.hosted && r.queue && reader && <small className="comms-types">{reader.listening ? "Being read" : (reader.error ?? "Not read yet")}</small>}
                  </td>
                  <td>
                    <span className={`chip ${chip}`}>{label}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {events.needs.length > 0 && (
        <div className="comms-subsection">
          <h4>What is missing</h4>
          <ul className="comms-list">
            {events.needs.map((n) => (
              <li key={n.key}>
                {n.label}: {[n.createQueue && `the queue ${n.account}/${n.queue}`, n.subscribe && "an Event Grid subscription", n.topicRole && "the topic's right to write to it", n.appRole && "the app's right to read it"].filter(Boolean).join(", ")}
              </li>
            ))}
          </ul>
          {(fresh || !events.storageId) && events.accounts.length > 0 && (
            <label className="comms-row">
              <span>Storage account for the new queues</span>
              <select value={storageId} onChange={(e) => plan(e.target.value)} disabled={!admin}>
                {!storageId && <option value="">Choose one</option>}
                {events.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.resourceGroup})
                  </option>
                ))}
              </select>
            </label>
          )}
          {admin && (
            <div className="comms-actions">
              <button type="button" className="btn-primary" disabled={Boolean(working) || (!events.storageId && !storageId)} onClick={create} data-perm="*">
                <Spin on={working === "create"} icon={Route} /> Create them
              </button>
              <small className="comms-why">{refused.length ? `The app's identity may not create ${refused.join(", ")}: the commands below do it.` : "The app creates them with its own identity; anything Azure refuses comes back as a command."}</small>
            </div>
          )}
          {events.commands &&
            (refused.length ? (
              <Command text={events.commands} />
            ) : (
              <details className="comms-more">
                <summary>Or run them yourself</summary>
                <Command text={events.commands} />
              </details>
            ))}
        </div>
      )}
      <Outcome result={result} />
      <div className="comms-actions">
        <a className="btn-small" href={events.portal} target="_blank" rel="noreferrer">
          <ExternalLink size={13} aria-hidden="true" /> The resource's Events in the portal
        </a>
      </div>
      {queues}
    </Section>
  );
}

// ---------- 5. WhatsApp ----------

function WhatsAppSection({ setup, admin, onChanged }) {
  const { working, result, run } = useRun(onChanged);
  const wa = setup.whatsapp;
  const templates = wa.templates;
  const choose = (value) =>
    run(value, async () => {
      await saveGroup("comms.whatsapp", { template: value });
      return { ok: true, detail: `Updates more than 24 hours after a person's last message go out in ${value}` };
    });
  return (
    <Section id="comms-whatsapp" icon={MessageCircle} title="5. WhatsApp templates" state={stepOf(setup, "whatsapp")} summary={wa.provider === "infobip" ? "The organisation answers on Infobip: its templates are in Messages › WhatsApp. The ACS line below is used when a person writes to it." : "WhatsApp allows free-form messages within 24 hours of a person's last message; after that an approved template carries the update."}>
      <dl className="comms-facts">
        <div>
          <dt>ACS channel registration ID</dt>
          <dd>
            <Value text={wa.channelId} />
            {wa.source === "learned" && <small className="comms-why">Learned from the first message that arrived.</small>}
          </dd>
        </div>
        <div>
          <dt>ACS WhatsApp number</dt>
          <dd>{wa.number ?? "—"}</dd>
        </div>
        <div>
          <dt>Template for later updates</dt>
          <dd>{wa.template ?? "None: updates wait until the person writes"}</dd>
        </div>
      </dl>
      {!wa.channelId ? (
        <p className="comms-why">Register the WhatsApp channel on the resource (Azure portal › the resource › Advanced Messaging › Channels: Meta's sign-up runs there), then enter its registration ID on the WhatsApp card below (Edit the WhatsApp settings). Without it, the first message a person sends to the number sets it.</p>
      ) : !templates ? (
        <p className="aur-muted">Connect the resource first.</p>
      ) : !templates.ok ? (
        <p className="comms-warn">{templates.detail}</p>
      ) : templates.templates.length === 0 ? (
        <p className="aur-muted">{templates.detail}</p>
      ) : (
        <div className="comms-table-wrap">
          <table className="comms-table">
            <thead>
              <tr>
                <th>Template</th>
                <th>Status</th>
                <th>Body</th>
                {admin && <th aria-label="Use it" />}
              </tr>
            </thead>
            <tbody>
              {templates.templates.map((t) => (
                <tr key={t.value}>
                  <td>
                    <code>{t.value}</code>
                  </td>
                  <td>
                    <span className={`chip ${t.status === "approved" ? "chip-ok" : t.status === "rejected" ? "chip-bad" : "chip-muted"}`}>{t.status}</span>
                  </td>
                  <td>
                    {t.body || "—"}
                    {!t.fits && <small className="comms-types">Can't carry an update: {t.reason}</small>}
                  </td>
                  {admin && (
                    <td>
                      {wa.template === t.value ? (
                        <span className="chip chip-ok">In use</span>
                      ) : (
                        <button type="button" className="btn-small" disabled={Boolean(working) || !t.fits} onClick={() => choose(t.value)} data-perm="*">
                          <Spin on={working === t.value} icon={Check} size={12} /> Use for later updates
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Outcome result={result} />
      <div className="comms-actions">
        {wa.portal && (
          <a className="btn-small" href={wa.portal} target="_blank" rel="noreferrer">
            <ExternalLink size={13} aria-hidden="true" /> The resource in the Azure portal
          </a>
        )}
        <a className="btn-small" href={wa.docs} target="_blank" rel="noreferrer">
          <ExternalLink size={13} aria-hidden="true" /> Connect a WhatsApp Business account
        </a>
        <button type="button" className="adm-link" onClick={() => editChannel("whatsapp")}>
          Edit the WhatsApp settings
        </button>
      </div>
    </Section>
  );
}

// ---------- the channels ----------

/** A test through the channel itself: a text or a WhatsApp message to a number, an email to an address, or a check of the number calls come from. */
function ChannelTest({ channel, test, onDone }) {
  const [to, setTo] = useState("");
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState(null);
  const check = test.kind === "check";
  const email = test.input === "email";
  const allowed = test.available && can("integrations.manage");

  async function submit(event) {
    event.preventDefault();
    setWorking(true);
    setResult(null);
    try {
      setResult(await runTest(channel, to.trim()));
    } catch (error) {
      setResult({ ok: false, detail: error.message });
    } finally {
      setWorking(false);
      onDone();
    }
  }

  const tone = !result ? "" : result.ok ? "is-ok" : result.ok === null ? "is-warn" : "is-bad";
  const ResultIcon = result?.ok ? CircleCheck : result?.ok === null ? CircleAlert : CircleX;
  return (
    <form className="comms-test" onSubmit={submit}>
      <div className="comms-test-row">
        {!check && (
          <input
            type={email ? "email" : "tel"}
            value={to}
            required
            disabled={!allowed || working}
            placeholder={email ? "name@example.com" : "+97433001234"}
            aria-label={email ? "The address to email the test to" : "The mobile number to send the test to"}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setTo(e.target.value)}
          />
        )}
        <button type="submit" className="btn-secondary" disabled={!allowed || working || (!check && !to.trim())} data-perm="integrations.manage" title={test.available ? undefined : test.reason}>
          {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : check ? <SearchCheck size={14} aria-hidden="true" /> : <Send size={14} aria-hidden="true" />} {test.label}
        </button>
      </div>
      {test.available ? (
        <small className="comms-why">{check ? "Nothing is called: Communication Services says whether the number is the resource's and what it can do." : "It goes out like the agents' own, within the channel's limits."}</small>
      ) : (
        test.reason && <small className="comms-why">{test.reason}</small>
      )}
      {result && (
        <div className={`adm-int-test ${tone}`} role="status">
          <div className="adm-int-check">
            <ResultIcon size={15} aria-hidden="true" />
            <span>{result.detail}</span>
          </div>
        </div>
      )}
    </form>
  );
}

// The secrets a channel lists that are set in the app and kept in Key Vault (SecretField); any other (a certificate's
// path on this computer) shows whether it is there.
const IN_APP = new Set(["INFOBIP_API_KEY", "INFOBIP_WEBHOOK_TOKEN", "SMS_MC_API_KEY"]);

/**
 * One channel: how it stands, its facts, the identity it uses, its keys (set here, kept in Key Vault), its test, and
 * its settings opened in place (Edit).
 */
function ChannelCard({ channel: c, group, onTested, onNavigate }) {
  const Icon = ICONS[c.key] ?? PlugZap;
  const [chip, label] = STATES[c.state] ?? STATES.unset;
  const { me } = useAccess();
  const edit = useInlineEdit();
  const noVault = useNoVault();
  const kept = c.secrets.some((s) => IN_APP.has(s.name));
  const opener = useRef(null);
  opener.current = () => (edit.open ? jump(`comms-card-${c.key}`) : edit.show());
  useEffect(() => {
    openers.set(c.key, () => opener.current());
    return () => openers.delete(c.key);
  }, [c.key]);
  return (
    <section className={`adm-int-card comms-card is-${c.state}${edit.open ? " set-editing" : ""}`} id={`comms-card-${c.key}`} tabIndex={-1} aria-labelledby={`comms-channel-${c.key}`}>
      <header>
        <Icon size={20} aria-hidden="true" />
        <div>
          <h3 id={`comms-channel-${c.key}`}>{c.title}</h3>
          <p>{c.summary}</p>
        </div>
        <span className={`chip ${chip}`}>{label}</span>
      </header>
      <dl className="comms-facts">
        {c.facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="comms-identity">
        <ShieldCheck size={14} aria-hidden="true" /> {c.identity}
      </p>
      {c.secrets.length > 0 && noVault && kept && <VaultMissing onNavigate={onNavigate} />}
      {c.secrets.length > 0 && (
        <ul className="comms-secrets" aria-label={`${c.title}: keys and secrets`}>
          {c.secrets.map((s) =>
            IN_APP.has(s.name) ? (
              <li key={s.name} className="is-field">
                <SecretField name={s.name} label={s.label} needed={s.needed} source={s.source ?? null} present={s.present} onNavigate={onNavigate} noVaultLink={noVault} compact />
              </li>
            ) : (
              <li key={s.name}>
                <KeyRound size={13} aria-hidden="true" />
                <span>
                  {s.label} <code>{s.name}</code>
                </span>
                <span className={`chip ${s.present ? "chip-ok" : s.needed ? "chip-warn" : "chip-muted"}`}>{s.present ? "In the deployment" : s.needed ? "Missing" : "Not set"}</span>
              </li>
            ),
          )}
        </ul>
      )}
      {c.test && <ChannelTest channel={c.key} test={c.test} onDone={onTested} />}
      {group && (
        <>
          <div className="comms-card-actions">
            <EditButton edit={edit} disabled={!me?.all} />
            <SavedNote groups={[group]} />
          </div>
          <InlineSettings edit={edit} groups={[group]} label={`${c.title}: its settings`} />
        </>
      )}
    </section>
  );
}

// The page's own map: the setup in Azure, step by step, then the channels, each with how it stands (from the checklist).
const MAP_SETUP = [
  ["comms-resource", "The resource", ["resource", "access"]],
  ["comms-numbers", "Phone numbers", ["number"]],
  ["comms-email", "Email", ["domain", "sender"]],
  ["comms-events", "Incoming events", ["calls"]],
  ["comms-whatsapp", "WhatsApp templates", ["whatsapp"]],
];
const RANK = { bad: 5, warn: 4, todo: 3, unknown: 2, ok: 1, off: 0 };
const DOT = { bad: "is-bad", warn: "is-warn", todo: "is-todo", unknown: "is-todo", ok: "is-ok", off: "is-off", ready: "is-ok", attention: "is-warn", unset: "is-todo" };

/** "On this page": every step of the setup and every channel, each with its state, one click away. */
function PageMap({ setup, channels }) {
  const worst = (keys) => keys.map((k) => stepOf(setup, k)).filter(Boolean).sort((a, b) => (RANK[b] ?? 0) - (RANK[a] ?? 0))[0] ?? null;
  const link = (id, text, state, words) => (
    <li key={id}>
      <button type="button" className="comms-map-item" onClick={() => jump(id)} aria-label={words ? `${text}: ${words}` : text} title={words ?? undefined}>
        <i className={`comms-dot ${DOT[state] ?? ""}`} aria-hidden="true" /> {text}
      </button>
    </li>
  );
  return (
    <nav className="comms-map" aria-label="On this page">
      <div className="comms-map-row">
        <span className="comms-map-label">Set up in Azure</span>
        <ul>
          {MAP_SETUP.map(([id, text, keys], i) => {
            const state = setup ? worst(keys) : null;
            return link(id, `${i + 1}. ${text}`, state, state ? STEP[state]?.[2] : null);
          })}
        </ul>
      </div>
      <div className="comms-map-row">
        <span className="comms-map-label">The channels</span>
        <ul>{channels.map((c) => link(`comms-card-${c.key}`, c.title, c.state, (STATES[c.state] ?? STATES.unset)[1]))}</ul>
      </div>
    </nav>
  );
}

/** Groups whose own card can't show (the status or the setup could not be read): each one's form, as Admin shows it. */
function GroupForms({ groups }) {
  return groups.filter(Boolean).map((g) => (
    <Suspense key={g.id} fallback={<div className="aur-muted">Loading the settings…</div>}>
      <SettingsGroup group={g} editor={editorFor(g.id)} />
    </Suspense>
  ));
}

/**
 * Admin › Communications: Azure Communication Services set up end to end with the app's identity (the resource,
 * numbers, email domains and senders, incoming events, WhatsApp templates) under a checklist read live from Azure, then
 * each channel's status, keys (set here, kept in Key Vault) and test. Every settings group opens in place, on its card
 * or in its section (Edit), so a new deployment is set up here end to end. Follows every save.
 */
export default function CommunicationsPanel({ groups = [], onNavigate = null }) {
  const { me } = useAccess();
  const admin = Boolean(me?.all ?? true);
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [setup, setSetup] = useState(null);
  const [setupError, setSetupError] = useState(null);
  const [checking, setChecking] = useState(false);
  const latest = useRef(0);
  const group = (id) => groups.find((g) => g.id === id) ?? null;
  const load = useCallback(
    () =>
      apiRequest("/api/communications/status").then(
        (next) => {
          setView(next);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  const loadSetup = useCallback(async (fresh = false) => {
    const ticket = ++latest.current;
    setChecking(true);
    try {
      const next = await apiRequest(`/api/communications/setup${fresh ? "?fresh=1" : ""}`);
      if (ticket === latest.current) {
        setSetup(next);
        setSetupError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setSetupError(e.message);
    } finally {
      if (ticket === latest.current) setChecking(false);
    }
  }, []);
  const changed = useCallback(async () => {
    await Promise.all([load(), loadSetup(true)]);
  }, [load, loadSetup]);
  useEffect(() => {
    load();
    loadSetup();
    let timer = null;
    const again = (event) => {
      const id = String(event.detail?.id ?? "");
      if (event.type === "settings.updated" && !id.startsWith("comms.")) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        load();
        if (event.type === "settings.updated" || event.type === "resync") loadSetup();
      }, 500);
    };
    for (const type of EVENTS) liveBus.addEventListener(type, again);
    return () => {
      clearTimeout(timer);
      for (const type of EVENTS) liveBus.removeEventListener(type, again);
    };
  }, [load, loadSetup]);

  // Without the channels' status the cards can't show: their settings still can, each as its own form.
  if (!view) {
    if (!error) return <div className="aur-muted">Reading the channels…</div>;
    return (
      <div className="comms" data-raw>
        <div className="banner-error" role="alert">
          Could not read the channels: {error}. Their settings follow, to set by hand.
        </div>
        <GroupForms groups={groups} />
      </div>
    );
  }
  return (
    <div className="comms" data-raw>
      <PageMap setup={setup} channels={view.channels} />
      {setup ? (
        <>
          <IdentityRoles identity={setup.identity} roles={setup.roles} docs={setup.docs} />
          <Checklist setup={setup} checking={checking} onCheck={() => loadSetup(true)} />
          <ResourceSection setup={setup} admin={admin} group={group("comms.acs")} onChanged={changed} />
          <NumbersSection setup={setup} admin={admin} onChanged={changed} />
          <EmailSection setup={setup} admin={admin} onChanged={changed} />
          <EventsSection setup={setup} admin={admin} group={group("comms.events")} onChanged={changed} />
          <WhatsAppSection setup={setup} admin={admin} onChanged={changed} />
        </>
      ) : setupError ? (
        <>
          <div className="banner-error" role="alert">
            Could not read the setup from Azure: {setupError}. The resource and the incoming events' queues can still be set by hand.
          </div>
          <GroupForms groups={[group("comms.acs"), group("comms.events")]} />
        </>
      ) : (
        <div className="aur-muted comms-loading" role="status">
          <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the setup from Azure with the app's identity…
        </div>
      )}
      {setup && setupError && (
        <div className="banner-error" role="alert">
          Could not read the setup again: {setupError}
        </div>
      )}
      {error && (
        <div className="banner-error" role="alert">
          Could not read the channels again: {error}
        </div>
      )}
      <h3 className="comms-heading">The channels</h3>
      <div className="comms-grid">
        {view.channels.map((c) => (
          <ChannelCard key={c.key} channel={c} group={group(`comms.${c.key}`)} onTested={load} onNavigate={onNavigate} />
        ))}
      </div>
    </div>
  );
}