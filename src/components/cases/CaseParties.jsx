import { useEffect, useMemo, useState } from "react";
import { Ban, BellRing, CircleCheck, CircleEllipsis, Copy, ExternalLink, Handshake, Link2, LoaderCircle, Mail, MessageCircle, MessageSquareReply, OctagonAlert, PencilLine, Phone, Send, ShieldAlert, Undo2, Unlink, UserPlus, Waypoints, Workflow } from "lucide-react";
import { casesApi } from "./casesApi.js";
import { ago, CHANNEL, clock, CM_STATUS, copyText, dateKey, day, dueIn, ENDED, Field, fromInput, inHours, Modal, Note, OPEN_CM, PartyMark, partyOrg, plural, REPLY, ROLE, ROLE_ORDER, RoleTag, stamp, toast, toInput, VIA, zoneLabel } from "./casesKit.jsx";

// The channels a party can be asked on, the way the server reaches them (server/case-channels.js reachOf); the first is
// the usual one. A designer contact ("contact:…") has an address the server knows; a directory person ("user:…") Teams.
function channelsFor(p) {
  const c = p?.contact ?? {};
  const ref = String(p?.ref ?? "");
  const known = ref.startsWith("contact:");
  const list = [];
  if (c.a2a) list.push("a2a");
  if (ref.startsWith("user:")) list.push("teams");
  if (c.email || known) list.push("email");
  if (c.whatsapp) list.push("whatsapp");
  if (c.phone) list.push("sms", "call");
  if (c.email || c.whatsapp || c.phone || known) list.push("link");
  return list;
}
// What became of the request itself: sent, only previewed (the channel is not set up), not sent, asked outside the app,
// or still to go with its mission step.
const ASKED = {
  pending: { label: "Asked when its mission step runs", tone: "muted" },
  failed: { label: "Not sent", tone: "bad" },
  preview: { label: "Preview only: not sent", tone: "warn" },
  recorded: { label: "Asked outside the app", tone: "muted" },
};

const byDue = (a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt);
function ordered(items) {
  const open = items.filter((x) => OPEN_CM.has(x.status)).sort(byDue);
  const rest = items.filter((x) => !OPEN_CM.has(x.status)).sort((a, b) => Date.parse(b.reply?.at ?? b.dueAt) - Date.parse(a.reply?.at ?? a.dueAt));
  return [...open, ...rest];
}
/** When, short: the time today, else the day and the time. */
const when = (iso, now) => (dateKey(iso) === dateKey(new Date(now).toISOString()) ? clock(iso) : stamp(iso));

function Contact({ contact = {} }) {
  const items = [
    contact.email && { key: "email", icon: Mail, label: contact.email, href: `mailto:${contact.email}` },
    contact.phone && { key: "phone", icon: Phone, label: contact.phone, href: `tel:${String(contact.phone).replace(/[^\d+]/g, "")}` },
    contact.whatsapp && { key: "whatsapp", icon: MessageCircle, label: `WhatsApp ${contact.whatsapp}` },
    contact.a2a && { key: "a2a", icon: Waypoints, label: `Their AI agent over A2A (${contact.a2a})` },
  ].filter(Boolean);
  if (!items.length) return null;
  return (
    <span className="cas-contact" aria-label="Contact">
      {items.map(({ key, icon: Icon, label, href }) =>
        href ? (
          <a key={key} href={href} title={label} aria-label={label}>
            <Icon size={13} aria-hidden="true" />
          </a>
        ) : (
          <span key={key} title={label} aria-label={label} role="img">
            <Icon size={13} aria-hidden="true" />
          </span>
        ),
      )}
    </span>
  );
}

function Reply({ reply, now }) {
  const f = reply.fields ?? {};
  const R = REPLY[f.status];
  const said = String(reply.text ?? "").trim();
  const note = String(f.note ?? "").trim();
  const extra = note && !said.toLowerCase().includes(note.toLowerCase()) && !note.toLowerCase().includes(said.toLowerCase()) ? note : null;
  return (
    <div className="cas-reply">
      <span className="cas-reply-head">
        <MessageSquareReply size={13} aria-hidden="true" />
        <span>
          {reply.via === "manual" ? "Answer recorded by hand" : `Replied${VIA[reply.via] ? ` ${VIA[reply.via]}` : ""}`} · <time dateTime={reply.at} title={stamp(reply.at)}>{ago(reply.at, now)}</time>
        </span>
        {R && <span className={`cas-reply-state is-${R.tone}`}>{R.label}</span>}
        {f.eta && <span className="cas-reply-eta">ETA {when(f.eta, now)}</span>}
      </span>
      {said && <q className="cas-reply-text">{said}</q>}
      {extra && <p className="cas-reply-note">{extra}</p>}
    </div>
  );
}

function Commitment({ x, party, now, busy, onChase, onRecord, onOpenWorkflow }) {
  const S = CM_STATUS[x.status] ?? CM_STATUS.requested;
  const Icon = S.icon;
  const open = OPEN_CM.has(x.status);
  const pending = x.request?.outcome === "pending";
  const asked = ASKED[x.request?.outcome] ?? null;
  const due = dueIn(x.dueAt, now, x.status === "overdue");
  const tone = open && !pending ? (due.late ? "bad" : due.tone) : "muted";
  const C = CHANNEL[x.channel];
  const ChannelIcon = C?.icon ?? Send;
  const last = x.chases?.at(-1);
  const failedChases = (x.chases ?? []).filter((c) => c.outcome === "failed").length;
  return (
    <li className={`cas-cm is-${x.status}${pending ? " is-pending" : ""}`}>
      <span className={`cas-cm-state is-${due.late && open && !pending ? "bad" : S.tone}`} title={S.label}>
        <Icon size={15} aria-hidden="true" />
      </span>
      <div className="cas-cm-body">
        <p className="cas-cm-what">
          {x.what}
          <span className="cas-sr"> · {S.label}</span>
        </p>
        <p className="cas-cm-meta">
          {open ? (
            <span className={`cas-cm-due is-${tone}`} title={`Due ${stamp(x.dueAt)}`}>
              {pending ? `needed by ${when(x.dueAt, now)}` : due.text} {!pending && <span className="cas-cm-when">· {when(x.dueAt, now)}</span>}
            </span>
          ) : (
            <span className={`cas-cm-due is-${x.status === "done" ? "ok" : "muted"}`}>
              {S.label}
              {x.status === "done" && x.reply?.at ? ` ${ago(x.reply.at, now)}` : ""}
            </span>
          )}
          <span className="cas-chip" title={x.request?.to ? `To ${x.request.to}` : undefined}>
            <ChannelIcon size={12} aria-hidden="true" /> {C?.short ?? C?.label ?? x.channel}
          </span>
          {asked && (
            <span className={`cas-chip is-${asked.tone}`} title={x.request?.detail ?? undefined}>
              {asked.label}
            </span>
          )}
          {x.ref && (
            <span className="cas-chip is-ref" title="Reference code: a reply that quotes it lands here">
              Ref <b>{x.ref}</b>
            </span>
          )}
          {x.chases?.length > 0 && (
            <span className={`cas-chip${failedChases ? " is-warn" : ""}`} title={x.chases.map((c) => `${stamp(c.at)} · ${c.kind === "reminder" ? "reminder" : "chase"} by ${CHANNEL[c.channel]?.short ?? c.channel}${c.outcome === "failed" ? ` (not sent${c.detail ? `: ${c.detail}` : ""})` : ""}`).join("\n")}>
              <BellRing size={12} aria-hidden="true" /> Chased {x.chases.length}× · last {ago(last.at, now)}
              {failedChases ? ` · ${failedChases} not sent` : ""}
            </span>
          )}
          {open && x.nextChaseAt && <span className="cas-cm-next">next chase {when(x.nextChaseAt, now)}</span>}
          {x.step?.missionId && (
            <button type="button" className="cas-chip is-link" onClick={() => onOpenWorkflow?.(x.step.missionId)} title="The mission step that waits on this">
              <Workflow size={12} aria-hidden="true" /> {x.step.missionId}
              {Number.isInteger(x.step.stepIndex) ? ` · step ${x.step.stepIndex + 1}` : ""}
            </button>
          )}
        </p>
        {x.request?.outcome === "failed" && x.request.detail && (
          <p className="cas-cm-esc is-bad">
            <ShieldAlert size={13} aria-hidden="true" /> Not sent: {x.request.detail}
          </p>
        )}
        {x.escalatedTo && (
          <p className="cas-cm-esc">
            <ShieldAlert size={13} aria-hidden="true" /> Escalated to {x.escalatedTo.name} · {ago(x.escalatedTo.at, now)}
          </p>
        )}
        {x.reply && <Reply reply={x.reply} now={now} />}
      </div>
      {open && (
        <div className="cas-cm-actions">
          {!pending && (
            <button type="button" className="cas-btn-quiet" data-perm="messages.send" onClick={onChase} disabled={busy === `chase-${x.id}`} title={`Remind ${partyOrg(party) || "them"} now by ${C?.short ?? C?.label ?? x.channel}`}>
              {busy === `chase-${x.id}` ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <BellRing size={13} aria-hidden="true" />} Chase now
            </button>
          )}
          <button type="button" className="cas-btn-quiet" data-perm="missions.manage" onClick={onRecord} title="A reply taken by phone or in person">
            <PencilLine size={13} aria-hidden="true" /> Record a reply
          </button>
        </div>
      )}
    </li>
  );
}

// The usual response window by role (server/cases.js DEFAULT_WINDOWS): the due time the dialog suggests until it is edited.
const WINDOW_HOURS = { customer: 24, partner: 8, supplier: 8, internal: 4, regulator: 72, agent: 1 };
const suggestedDue = (party) => toInput(inHours(WINDOW_HOURS[party?.role] ?? 24));

function RequestDialog({ kase, parties, partyId, onClose, act }) {
  const askable = parties.filter((p) => p.kind !== "agent");
  const [pid, setPid] = useState(partyId ?? askable[0]?.id ?? "");
  const party = askable.find((p) => p.id === pid) ?? null;
  const channels = channelsFor(party);
  const [channel, setChannel] = useState(channels[0]);
  const [what, setWhat] = useState("");
  const [due, setDue] = useState(() => suggestedDue(party));
  const [dueEdited, setDueEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!channels.includes(channel)) setChannel(channels[0]);
    if (!dueEdited) setDue(suggestedDue(party));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);
  const late = due && Date.parse(fromInput(due)) <= Date.now();
  const ready = party && channels.length > 0 && what.trim().length >= 3 && due && !late;
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    const before = new Set(kase.commitments.map((x) => x.id));
    const result = await act("request", () => casesApi.request(kase.id, { partyId: pid, what: what.trim(), dueAt: fromInput(due), channel }), { fail: "The request was not sent" });
    setBusy(false);
    if (!result) return;
    const added = result.case?.commitments?.find((x) => !before.has(x.id));
    toast(`Asked ${partyOrg(party)} by ${CHANNEL[channel]?.short ?? CHANNEL[channel]?.label}${added?.ref ? ` · Ref ${added.ref}` : ""}`);
    onClose();
  };
  const groups = ROLE_ORDER.filter((r) => askable.some((p) => p.role === r));
  return (
    <Modal
      title="Request something"
      sub="It goes out with a reference code: a reply on any channel lands on this case, and the AI chases when it is due."
      icon={Send}
      onClose={onClose}
      busy={busy}
      onSubmit={submit}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !ready} data-perm="messages.send">
            {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />} Send the request
          </button>
        </>
      }
    >
      <div className="cas-form">
        <Field label="Who" wide>
          <select value={pid} onChange={(e) => setPid(e.target.value)}>
            {groups.map((r) => (
              <optgroup key={r} label={ROLE[r]?.plural ?? r}>
                {askable
                  .filter((p) => p.role === r)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.org && p.role !== "internal" ? `${p.org} · ${p.name}` : p.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field label="What you need from them" wide>
          <textarea value={what} onChange={(e) => setWhat(e.target.value)} rows={3} maxLength={500} placeholder="Confirm the splicing crew and its arrival time for MH-114" />
        </Field>
        <Field label="By when" hint={late ? "Pick a time in the future." : zoneLabel()}>
          <input
            type="datetime-local"
            value={due}
            onChange={(e) => {
              setDue(e.target.value);
              setDueEdited(true);
            }}
            aria-invalid={late || undefined}
          />
        </Field>
        {channels.length ? (
          <fieldset className="cas-choice is-chips is-wide">
            <legend>How</legend>
            {channels.map((id) => {
              const C = CHANNEL[id];
              const Icon = C.icon;
              return (
                <label key={id} className={channel === id ? "is-on" : undefined}>
                  <input type="radio" name="cas-channel" value={id} checked={channel === id} onChange={() => setChannel(id)} />
                  <Icon size={14} aria-hidden="true" />
                  <span>{C.label}</span>
                </label>
              );
            })}
          </fieldset>
        ) : (
          <div className="is-wide">
            <Note tone="warn">{party ? `${partyOrg(party)} can't be reached from here yet: add their email address, mobile number or partner agent to the party first.` : "Add a party to the case first."}</Note>
          </div>
        )}
      </div>
    </Modal>
  );
}

const REPLY_CHOICES = [
  { id: "done", label: "Done", icon: CircleCheck, tone: "ok" },
  { id: "in-progress", label: "In progress", icon: CircleEllipsis, tone: "ai" },
  { id: "blocked", label: "Held up", icon: OctagonAlert, tone: "bad" },
  { id: "declined", label: "Declined", icon: Ban, tone: "bad" },
];

function ReplyDialog({ kase, commitment, party, onClose, act }) {
  const [status, setStatus] = useState("done");
  const [eta, setEta] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (value) => {
    setBusy(true);
    const result = await act(
      "reply",
      () => casesApi.recordReply(kase.id, commitment.id, { status: value, eta: ["in-progress", "blocked"].includes(value) && eta ? fromInput(eta) : null, note: note.trim() || null }),
      { ok: value === "cancelled" ? `Took back the request to ${partyOrg(party) || "them"}` : `Recorded ${partyOrg(party) ? `${partyOrg(party)}'s` : "their"} answer`, fail: "The answer was not recorded" },
    );
    setBusy(false);
    if (result) onClose();
  };
  return (
    <Modal
      title="Record a reply"
      sub={`${partyOrg(party)}${party?.org && party.role !== "internal" ? ` · ${party.name}` : ""}: “${commitment.what}”`}
      icon={PencilLine}
      onClose={onClose}
      busy={busy}
      onSubmit={() => save(status)}
      footer={
        <>
          <button type="button" className="cas-btn-quiet is-danger cas-foot-start" data-perm="missions.manage" onClick={() => save("cancelled")} disabled={busy} title="Nothing is needed from them any more">
            <Undo2 size={14} aria-hidden="true" /> Take the request back
          </button>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy} data-perm="missions.manage">
            {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <MessageSquareReply size={15} aria-hidden="true" />} Record it
          </button>
        </>
      }
    >
      <div className="cas-form">
        <fieldset className="cas-choice is-cards is-wide">
          <legend>What they said</legend>
          {REPLY_CHOICES.map(({ id, label, icon: Icon, tone }) => (
            <label key={id} className={`is-${tone}${status === id ? " is-on" : ""}`}>
              <input type="radio" name="cas-reply" value={id} checked={status === id} onChange={() => setStatus(id)} />
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        {["in-progress", "blocked"].includes(status) && (
          <Field label="When they expect it done" optional hint={zoneLabel()}>
            <input type="datetime-local" value={eta} onChange={(e) => setEta(e.target.value)} />
          </Field>
        )}
        <Field label="What they told you" optional wide>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} placeholder="Crew B arrives at 18:30; the permit stamp comes tomorrow morning." />
        </Field>
      </div>
    </Modal>
  );
}

function PartyDialog({ kase, onClose, act }) {
  const [role, setRole] = useState("partner");
  const [name, setName] = useState("");
  const [org, setOrg] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [busy, setBusy] = useState(false);
  const internal = role === "internal";
  const ready = name.trim().length >= 2 && (internal || org.trim() || name.trim());
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    const contact = Object.fromEntries(Object.entries({ email: email.trim(), phone: phone.trim(), whatsapp: whatsapp.trim() }).filter(([, v]) => v));
    const result = await act("party", () => casesApi.addParty(kase.id, { role, kind: internal ? "person" : "external", name: name.trim(), org: internal ? undefined : org.trim() || undefined, contact }), { ok: `Added ${org.trim() || name.trim()} to the case`, fail: "The party was not added" });
    setBusy(false);
    if (result) onClose();
  };
  return (
    <Modal
      title="Add a party"
      sub="Someone who owes or receives something in this job: a customer, partner, supplier, authority or one of your people."
      icon={UserPlus}
      onClose={onClose}
      busy={busy}
      onSubmit={submit}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !ready} data-perm="missions.start">
            {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <UserPlus size={15} aria-hidden="true" />} Add the party
          </button>
        </>
      }
    >
      <div className="cas-form">
        <Field label="Role">
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLE_ORDER.filter((r) => r !== "agent").map((r) => (
              <option key={r} value={r}>
                {ROLE[r].label}
              </option>
            ))}
          </select>
        </Field>
        {!internal && (
          <Field label="Organisation">
            <input value={org} onChange={(e) => setOrg(e.target.value)} maxLength={120} placeholder="Gulf FiberWorks" />
          </Field>
        )}
        <Field label={internal ? "Name" : "Contact person"} wide={internal}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={internal ? "Mariam Al-Sulaiti" : "Arjun Nair"} required />
        </Field>
        <Field label="Email" optional>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={160} />
        </Field>
        <Field label="Mobile" optional>
          <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={32} placeholder="+974" />
        </Field>
        <Field label="WhatsApp" optional>
          <input type="tel" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} maxLength={32} placeholder="+974" />
        </Field>
      </div>
    </Modal>
  );
}

function LinkDialog({ party, link, onClose }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal
      title={`Update link for ${partyOrg(party)}`}
      sub={`They open it on their phone, without signing in, and say where it stands. Valid until ${day(link.expiresAt)}.`}
      icon={Link2}
      onClose={onClose}
      footer={
        <>
          <a className="btn-secondary" href={link.url} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} aria-hidden="true" /> Open the page
          </a>
          <button
            type="button"
            className="btn-primary"
            onClick={async () => {
              setCopied(await copyText(link.url));
            }}
          >
            <Copy size={14} aria-hidden="true" /> {copied ? "Copied" : "Copy"}
          </button>
        </>
      }
    >
      <input className="cas-link-url" readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label="The update link" />
    </Modal>
  );
}

/** Who takes part and what each owes: requests, chases, replies, escalations; ask, chase, record or share a link. */
export default function CaseParties({ kase, team, now, act, busy, onOpenWorkflow }) {
  const [dialog, setDialog] = useState(null);
  const settled = ENDED.has(kase.status);
  const byParty = useMemo(() => {
    const map = new Map();
    for (const x of kase.commitments ?? []) (map.get(x.partyId) ?? map.set(x.partyId, []).get(x.partyId)).push(x);
    return map;
  }, [kase.commitments]);
  const parties = useMemo(() => {
    const score = (p) => {
      const items = (byParty.get(p.id) ?? []).filter((x) => OPEN_CM.has(x.status));
      const late = items.some((x) => x.status === "overdue");
      return [late ? 0 : items.length ? 1 : 2, items.length ? Math.min(...items.map((x) => Date.parse(x.dueAt))) : 0, ROLE_ORDER.indexOf(p.role)];
    };
    return [...(kase.parties ?? [])].sort((a, b) => {
      const [x, y] = [score(a), score(b)];
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    });
  }, [kase.parties, byParty, now]);
  const open = (kase.commitments ?? []).filter((x) => OPEN_CM.has(x.status));
  const late = open.filter((x) => x.status === "overdue").length;
  const share = async (p) => {
    const link = await act(`link-${p.id}`, () => casesApi.partyLink(kase.id, p.id), { fail: "The link was not made" });
    if (!link?.url) return;
    if (await copyText(link.url)) toast(`Update link for ${partyOrg(p)} copied · it works until ${day(link.expiresAt)}`);
    else setDialog({ type: "link", party: p, link });
  };
  const stop = (p) => act(`unlink-${p.id}`, () => casesApi.revokeLinks(kase.id, p.id), { ok: `Stopped ${partyOrg(p)}'s update links`, fail: "The links were not stopped" });
  const current = dialog?.type === "reply" ? (kase.commitments ?? []).find((x) => x.id === dialog.id) : null;

  return (
    <section className="cas-panel-card cas-parties" aria-labelledby="cas-parties-h">
      <header className="cas-card-head">
        <span className="cas-head-icon">
          <Handshake size={15} aria-hidden="true" />
        </span>
        <div className="cas-card-title">
          <h3 id="cas-parties-h">Parties & commitments</h3>
          <p>
            {plural(parties.length, "party", "parties")} · {open.length} open
            {late ? (
              <>
                {" "}
                · <b className="is-bad">{late} overdue</b>
              </>
            ) : null}
          </p>
        </div>
        {!settled && (
          <div className="cas-card-actions">
            <button type="button" className="cas-btn-quiet" data-perm="missions.start" onClick={() => setDialog({ type: "party" })}>
              <UserPlus size={14} aria-hidden="true" /> Add a party
            </button>
            <button type="button" className="btn-primary cas-btn-sm" data-perm="messages.send" onClick={() => setDialog({ type: "request" })} disabled={!parties.some((p) => p.kind !== "agent")}>
              <Send size={14} aria-hidden="true" /> Request something
            </button>
          </div>
        )}
      </header>
      {parties.length ? (
        <ul className="cas-party-list">
          {parties.map((p) => {
            const items = ordered(byParty.get(p.id) ?? []);
            const outside = p.org && p.role !== "internal" && p.kind !== "agent";
            return (
              <li key={p.id} className="cas-party">
                <div className="cas-party-head">
                  <PartyMark party={p} team={team} size={36} />
                  <div className="cas-party-id">
                    <b>{outside ? p.org : p.name}</b>
                    <span>
                      <RoleTag role={p.role} />
                      {outside ? <span className="cas-party-person">{p.name}</span> : null}
                      <Contact contact={p.contact} />
                      {p.link?.active > 0 && (
                        <span className="cas-party-link" title={`${plural(p.link.active, "update link")} working until ${stamp(p.link.expiresAt)}`}>
                          <Link2 size={12} aria-hidden="true" /> Link shared{p.link.lastUsedAt ? ` · used ${ago(p.link.lastUsedAt, now)}` : " · not used yet"}
                          {!settled && (
                            <button type="button" className="cas-link-stop" data-perm="messages.send" onClick={() => stop(p)} disabled={busy === `unlink-${p.id}`} title="Stop their update links: they no longer work">
                              <Unlink size={12} aria-hidden="true" /> Stop
                            </button>
                          )}
                        </span>
                      )}
                    </span>
                  </div>
                  {!settled && p.kind !== "agent" && (
                    <div className="cas-party-actions">
                      {items.length > 0 && (
                        <button type="button" className="cas-btn-quiet" data-perm="messages.send" onClick={() => share(p)} disabled={busy === `link-${p.id}`} title="A page where they answer without signing in">
                          {busy === `link-${p.id}` ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Link2 size={13} aria-hidden="true" />} Copy update link
                        </button>
                      )}
                      <button type="button" className="cas-btn-quiet" data-perm="messages.send" onClick={() => setDialog({ type: "request", partyId: p.id })}>
                        <Send size={13} aria-hidden="true" /> Request
                      </button>
                    </div>
                  )}
                </div>
                {items.length ? (
                  <ul className="cas-cm-list">
                    {items.map((x) => (
                      <Commitment
                        key={x.id}
                        x={x}
                        party={p}
                        now={now}
                        busy={busy}
                        onOpenWorkflow={onOpenWorkflow}
                        onChase={() => act(`chase-${x.id}`, () => casesApi.chase(kase.id, x.id), { ok: `Chased ${partyOrg(p)} by ${CHANNEL[x.channel]?.short ?? CHANNEL[x.channel]?.label ?? x.channel}`, fail: "The chase did not go out" })}
                        onRecord={() => setDialog({ type: "reply", id: x.id, party: p })}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="cas-party-none">Nothing asked of them yet.</p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="cas-quiet">No party yet. Add the customer, a partner or a supplier, then request what you need from them.</p>
      )}
      {dialog?.type === "request" && <RequestDialog kase={kase} parties={parties} partyId={dialog.partyId} act={act} onClose={() => setDialog(null)} />}
      {dialog?.type === "reply" && current && <ReplyDialog kase={kase} commitment={current} party={dialog.party} act={act} onClose={() => setDialog(null)} />}
      {dialog?.type === "party" && <PartyDialog kase={kase} act={act} onClose={() => setDialog(null)} />}
      {dialog?.type === "link" && <LinkDialog party={dialog.party} link={dialog.link} onClose={() => setDialog(null)} />}
    </section>
  );
}
