import { useState } from "react";
import { AlarmClock, BadgeCheck, BadgePercent, BedDouble, Bell, CalendarClock, Calculator, Check, CircleX, DoorOpen, FileText, Flag, HandPlatter, Hourglass, ListChecks, LoaderCircle, Mail, MessageCircle, MessageSquareText, PhoneCall, PlaneTakeoff, Rocket, Sailboat, ServerCog, Siren, Stethoscope, ThumbsDown, ThumbsUp, TrendingUp, TriangleAlert, Wifi, Wrench } from "lucide-react";
import { api } from "../../api.js";
import { letterheadLogo, useBranding } from "../../branding.jsx";
import { plural, shortDate, timeOfDay } from "../../format.js";
import { EmailList, EmailPreview } from "../mail/Mail.jsx";
import { WhatsAppBubbles } from "../mail/WhatsApp.jsx";
import TeamsBadge from "../teams/TeamsBadge.jsx";
import { useTeams } from "../teams/teamsStore.js";

const qar = (amount) => `QAR ${Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Where a person approved or rejected a purchase order.
const APPROVED_VIA = { phone: "on the phone", policy: "by policy", teams: "in Microsoft Teams", email: "by email" };

export const DOC_LABEL = { airport_transfer: "Purchase order", maintenance: "Work order", it_incident: "Incident", staff_cover: "Shift & roster", late_arrival: "Arrival case", waitlist_offer: "Room offer", late_checkout: "Check-out plan", guest_request: "Service ticket", facility_maintenance: "Predictive work order", rate_change: "Rate change", custom: "Scenario report", frontier_medical: "Frontier report", frontier_group: "Frontier report", frontier_occasion: "Frontier report" };

const at = (clock, iso) => clock ?? (iso ? timeOfDay(iso) : "");

function EmptyDoc({ icon: Icon, text }) {
  return (
    <div className="po-paper po-empty">
      <Icon size={30} aria-hidden="true" />
      <p>{text}</p>
      <div className="po-skeleton" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}

function Stamps({ children }) {
  return (
    <div className="po-stamps" aria-live="polite">
      {children}
    </div>
  );
}

// A background (autopilot) mission's emails are simulated: recorded, never sent.
const sentEmail = (emails, kind) => emails.find((e) => e.kind === kind && ["sent", "simulated"].includes(e.status));

function EmailedStamp({ email }) {
  if (!email) return null;
  const simulated = email.status === "simulated";
  return (
    <span className={`stamp ${simulated ? "stamp-simulated" : "stamp-sent"}`}>
      {simulated ? "Practice" : "Emailed"}
      <small>{at(email.clock, email.sentAt)}</small>
    </span>
  );
}

function DocTop({ config, kicker, title, number, date }) {
  const logo = letterheadLogo(useBranding());
  return (
    <header className="po-top">
      <div>
        {logo ? <img className="po-logo" src={logo} alt={config.hotelName} width="1000" height="319" /> : <strong className="po-logo-name">{config.hotelName}</strong>}
        <div className="po-muted">{kicker}</div>
      </div>
      <div className="po-title">
        <strong>{title}</strong>
        <span>{number}</span>
        {date && <span className="po-muted">{date}</span>}
      </div>
    </header>
  );
}

function PurchaseOrder({ workflow, config, emails }) {
  const { po, vendorCall: v, request: r } = workflow.data;
  if (!po) return <EmptyDoc icon={FileText} text="The Finance agent drafts the purchase order as soon as the partner confirms the booking on the call." />;
  const approval = po.approval;
  const emailed = sentEmail(emails, "purchase_order");
  return (
    <article className="po-paper" aria-label={`Purchase order ${po.number}`}>
      <DocTop config={config} kicker="West Bay, Doha · Accounts payable" title="Purchase order" number={po.number} date={po.date} />
      <dl className="po-meta">
        <div>
          <dt>Vendor</dt>
          <dd>
            {po.vendor.name} · {po.vendor.id}
          </dd>
        </div>
        <div>
          <dt>Terms</dt>
          <dd>{po.terms}</dd>
        </div>
        <div>
          <dt>Cost centre</dt>
          <dd>
            {po.costCentre.code} · {po.costCentre.name}
          </dd>
        </div>
        <div>
          <dt>Partner ref</dt>
          <dd>{v?.reference ?? "—"}</dd>
        </div>
        <div className="span-2">
          <dt>Service</dt>
          <dd>
            {r.guestName} · {r.dateLabel} {r.time}
            {r.flightNumber ? ` · ${r.flightNumber}` : ""} · {r.passengers} pax · {r.luggage} bags
          </dd>
        </div>
      </dl>
      <table className="po-lines">
        <thead>
          <tr>
            <th>Description</th>
            <th className="num">Qty</th>
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {po.lines.map((line) => (
            <tr key={line.description}>
              <td>{line.description}</td>
              <td className="num">{line.quantity}</td>
              <td className="num">{qar(line.quantity * line.unitPrice)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>Total</td>
            <td className="num">{qar(po.total)}</td>
          </tr>
        </tfoot>
      </table>
      <div className="po-justification">
        <span>
          <Calculator size={13} aria-hidden="true" /> {po.draftedBy}
        </span>
        <p>{po.justification}</p>
        {po.riskFlags.length > 0 && (
          <ul className="po-risks">
            {po.riskFlags.map((flag) => (
              <li key={flag}>
                <TriangleAlert size={12} aria-hidden="true" /> {flag}
              </li>
            ))}
          </ul>
        )}
      </div>
      {workflow.data.invoice && (
        <div className="po-justification po-invoice">
          <span>
            <FileText size={13} aria-hidden="true" /> Supplier invoice {workflow.data.invoice.number ?? "(no number)"}
            {workflow.data.invoice.amount != null ? ` · ${qar(workflow.data.invoice.amount)}` : ""}
          </span>
          <p>
            {workflow.data.invoice.status === "approved_for_payment"
              ? `Received by email, matched to ${po.number} and approved for payment by ${workflow.data.invoice.approvedBy} · payment due ${workflow.data.invoice.dueLabel}.`
              : `Received by email and put on hold: ${workflow.data.invoice.statusText}. A person decides.`}
          </p>
        </div>
      )}
      <Stamps>
        {approval && !approval.rejected && (
          <span className="stamp stamp-approved">
            Approved
            <small>
              {approval.by} · {approval.atLabel}
            </small>
          </span>
        )}
        {approval?.rejected && (
          <span className="stamp stamp-rejected">
            Rejected
            <small>
              {approval.by} · {approval.atLabel}
            </small>
          </span>
        )}
        <EmailedStamp email={emailed} />
        {workflow.data.invoice?.status === "approved_for_payment" && (
          <span className="stamp stamp-sent">
            Invoice OK
            <small>{workflow.data.invoice.clock}</small>
          </span>
        )}
      </Stamps>
    </article>
  );
}

function ApprovalPhone({ workflow, team, config }) {
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const { po, vendorCall: v, request: r } = workflow.data;
  const manager = team.contacts.find((c) => c.key === "finance_manager");
  const waiting = workflow.status === "awaiting_approval";
  const { view: teamsView } = useTeams();
  const inTeams = Boolean(teamsView?.enabled && teamsView.settings.approvals);
  const decide = (action) => async () => {
    setBusy(action);
    setError(null);
    try {
      await api.workflowAction(workflow.id, action, comment.trim() || (action === "reject" ? "Not approved" : ""));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="approver">
      <div className={`device${waiting ? " is-ringing" : ""}`}>
        <div className="device-notch" aria-hidden="true" />
        <div className="device-app">
          <div className="device-bar">
            <Bell size={14} aria-hidden="true" /> Finance approvals
            <span>{manager?.name.split(" ")[0]}</span>
          </div>
          {!po ? (
            <div className="device-idle">No approvals waiting.</div>
          ) : (
            <div className="device-card">
              <div className="device-kicker">
                {waiting ? "Approval needed" : po.approval?.rejected ? "You rejected" : "Approved"} · {po.number}
              </div>
              <div className="device-amount">{qar(po.total)}</div>
              <div className="device-line">
                {po.vendor.name} · {v?.vehicle}
              </div>
              <div className="device-line device-muted">
                {r.guestName} · {r.dateLabel} {r.time}
              </div>
              <ul className="device-checks">
                {po.checks.map((check) => (
                  <li key={check.key} className={check.ok === false ? "is-bad" : ""}>
                    {check.ok === false ? <TriangleAlert size={12} /> : <Check size={12} />} {check.label}
                  </li>
                ))}
              </ul>
              {waiting ? (
                <>
                  <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={300} placeholder="Comment (optional)" rows={2} />
                  {error && <div className="device-error">{error}</div>}
                  <div className="device-actions">
                    <button type="button" className="device-reject" disabled={Boolean(busy)} onClick={decide("reject")} data-perm="missions.approve">
                      {busy === "reject" ? <LoaderCircle size={15} className="spin" /> : <ThumbsDown size={15} />} Reject
                    </button>
                    <button type="button" className="device-approve" disabled={Boolean(busy)} onClick={decide("approve")} data-perm="missions.approve" data-perm-amount={po.total}>
                      {busy === "approve" ? <LoaderCircle size={15} className="spin" /> : <ThumbsUp size={15} />} Approve
                    </button>
                  </div>
                </>
              ) : (
                po.approval && (
                  <div className={`device-done${po.approval.rejected ? " is-bad" : ""}`}>
                    {po.approval.rejected ? <CircleX size={16} /> : <Check size={16} />} {po.approval.by} · {APPROVED_VIA[po.approval.via] ?? "in the app"} · {po.approval.atLabel}
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </div>
      <div className="device-caption">
        {manager?.name} · {manager?.role} · approves above QAR {config.finance.approvalThreshold}, by phone with the Finance agent{inTeams ? ", in Microsoft Teams" : ""} or here
      </div>
      <TeamsBadge refKey={`mission:${workflow.id}`} className="device-teams" />
    </div>
  );
}

function WorkOrder({ workflow, config, emails }) {
  const { workOrder: wo, dispatch: d, guestUpdate: g, issue, room } = workflow.data;
  if (!wo) return <EmptyDoc icon={Wrench} text="The Operations agent raises the work order as soon as the guest conversation ends." />;
  const due = wo.dueClock ?? timeOfDay(new Date(Date.parse(wo.raisedAt) + wo.slaMinutes * 60_000).toISOString());
  const emailed = sentEmail(emails, "work_order");
  return (
    <article className="po-paper" aria-label={`Work order ${wo.number}`}>
      <DocTop config={config} kicker="Engineering · computerised maintenance" title="Work order" number={wo.number} date={`Raised ${at(wo.raisedClock, wo.raisedAt)}`} />
      <div className="doc-badges">
        <span className={`prio prio-${wo.priority.toLowerCase()}`}>{wo.priority}</span>
        <span className="chip chip-info">
          {wo.slaMinutes}-minute SLA · due {due}
        </span>
        <span className="chip chip-muted">{wo.status}</span>
      </div>
      <dl className="po-meta">
        <div>
          <dt>Room</dt>
          <dd>
            {room} · {wo.roomStatus}
          </dd>
        </div>
        <div>
          <dt>Guest</dt>
          <dd>{workflow.guestId ? `${workflow.guestName} · ${wo.guestTier}` : "None: no guest to call back"}</dd>
        </div>
        <div>
          <dt>Trade</dt>
          <dd>{wo.trade}</dd>
        </div>
        <div>
          <dt>Asset</dt>
          <dd>
            {wo.asset} · serviced {wo.lastServiceDays} days ago
          </dd>
        </div>
        <div className="span-2">
          <dt>{workflow.guestId ? "Reported by the guest" : "Reported"}</dt>
          <dd>{issue.description}</dd>
        </div>
        <div>
          <dt>Assigned to</dt>
          <dd>{d ? (d.accepted ? d.engineer : `${d.engineer} (declined)`) : "Dispatch call pending"}</dd>
        </div>
        <div>
          <dt>ETA</dt>
          <dd>{d?.accepted ? `${d.etaMinutes} min · by ${d.arriveBy}` : "—"}</dd>
        </div>
        {d?.notes && (
          <div className="span-2">
            <dt>Engineer on the phone</dt>
            <dd>{d.notes}</dd>
          </div>
        )}
        {g && (
          <div className="span-2">
            <dt>Guest callback</dt>
            <dd>{g.notes ?? "Informed of the ETA"}</dd>
          </div>
        )}
      </dl>
      <div className="po-justification tone-orange">
        <span>
          <Wrench size={13} aria-hidden="true" /> {wo.raisedBy}
        </span>
        <p>
          {!workflow.guestId
            ? `${wo.roomStatus}: no guest to call back. Dispatched by phone; the work order goes to Engineering by email.`
            : `${wo.priority === "P1" ? "P1: an urgent fault for a VIP guest in an occupied room." : "P2: a standard in-room fault in an occupied room."} Dispatched by phone; the guest gets a call back with the ETA.`}
        </p>
      </div>
      <Stamps>
        {d?.accepted && (
          <span className="stamp stamp-approved">
            Dispatched
            <small>
              {d.engineer} · {at(d.clock, d.at)}
            </small>
          </span>
        )}
        <EmailedStamp email={emailed} />
      </Stamps>
    </article>
  );
}

function Incident({ workflow, config, emails }) {
  const { incident: inc, escalation: esc, room, issue } = workflow.data;
  if (!inc) return <EmptyDoc icon={Wifi} text="The IT agent opens an incident and runs network diagnostics as soon as the guest conversation ends." />;
  const d = inc.diagnostics;
  const r = inc.remediation;
  const emailed = sentEmail(emails, "incident_report");
  const rows = [
    ["Band · channel", `${d.band} · ch ${d.channel}`, r && `${r.after.band} · ch ${r.after.channel}`],
    ["Packet loss", `${d.packetLoss}%`, r && `${r.after.packetLoss}%`],
    ["Latency", `${d.latencyMs} ms`, r && `${r.after.latencyMs} ms`],
    ["Clients on the AP", d.clients, r && d.clients],
  ];
  return (
    <article className="po-paper" aria-label={`Incident ${inc.number}`}>
      <DocTop config={config} kicker="IT service management · guest network" title="Incident" number={inc.number} date={`Opened ${at(inc.openedClock, inc.openedAt)}`} />
      <div className="doc-badges">
        <span className="prio prio-p2">{inc.severity}</span>
        <span className="chip chip-info">{inc.category}</span>
        <span className="chip chip-muted">{inc.status}</span>
      </div>
      <dl className="po-meta">
        <div>
          <dt>Room</dt>
          <dd>{room}</dd>
        </div>
        <div>
          <dt>Guest</dt>
          <dd>{workflow.guestName}</dd>
        </div>
        <div>
          <dt>Access point</dt>
          <dd>
            {d.accessPoint} · {d.controller}
          </dd>
        </div>
        <div>
          <dt>Uplink</dt>
          <dd>{d.uplinkMbps} Mbps</dd>
        </div>
        <div className="span-2">
          <dt>Reported by the guest</dt>
          <dd>{issue.description}</dd>
        </div>
      </dl>
      <table className="po-lines metrics">
        <thead>
          <tr>
            <th>Telemetry</th>
            <th className="num">Before</th>
            <th className="num">After automation</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, before, after]) => (
            <tr key={label}>
              <td>{label}</td>
              <td className="num is-bad">{before}</td>
              <td className="num is-ok">{after ?? "…"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {r && (
        <ul className="doc-actions">
          {r.actions.map((action) => (
            <li key={action}>
              <Check size={13} aria-hidden="true" /> {action}
            </li>
          ))}
          <li>
            <TriangleAlert size={13} aria-hidden="true" /> Interference: {d.neighbourInterference}
          </li>
        </ul>
      )}
      <div className="po-justification tone-cyan">
        <span>
          <ServerCog size={13} aria-hidden="true" /> {inc.openedBy}
        </span>
        <p>{esc ? (esc.accepted ? `Escalated by phone to ${esc.engineer}: ${esc.plan ?? "accepted"}` : `${esc.engineer} could not take it; the service desk is notified.`) : "Escalation to the on-call network engineer by phone is next."}</p>
        {r && <p className="doc-voucher">Guest premium pass: {r.voucher}</p>}
      </div>
      <Stamps>
        {esc?.accepted && (
          <span className="stamp stamp-approved">
            Escalated
            <small>
              {esc.engineer} · {at(esc.clock, esc.at)}
            </small>
          </span>
        )}
        <EmailedStamp email={emailed} />
      </Stamps>
    </article>
  );
}

function ShiftCover({ workflow, config, emails }) {
  const { shift: s, candidates, offers, filledBy } = workflow.data;
  const emailed = sentEmail(emails, "shift_confirmation");
  const offerState = (candidate) => {
    const offer = offers.find((o) => o.staffId === candidate.id);
    if (offer) return offer.accepted ? ["Accepted", "ok"] : [`Declined${offer.reason ? `: ${offer.reason}` : ""}`, "bad"];
    const call = workflow.calls.find((c) => c.data?.staffId === candidate.id && ["queued", "claimed", "live"].includes(c.status));
    if (call) return [call.status === "queued" ? "Next to call" : "On the phone", "live"];
    return candidate.eligible ? ["Standby", "muted"] : ["Not eligible", "muted"];
  };
  return (
    <article className="po-paper" aria-label="Shift cover">
      <DocTop config={config} kicker="People & HR · workforce roster" title="Shift cover" number={`${s.start}-${s.end}`} date={s.dateLabel} />
      <dl className="po-meta">
        <div>
          <dt>Role</dt>
          <dd>
            {s.role} · {s.department}
          </dd>
        </div>
        <div>
          <dt>Pay</dt>
          <dd>{s.rate}</dd>
        </div>
        <div className="span-2">
          <dt>Why</dt>
          <dd>{s.reason}</dd>
        </div>
      </dl>
      {candidates.length === 0 ? (
        <div className="po-skeleton" aria-label="Checking the roster">
          <i />
          <i />
          <i />
        </div>
      ) : (
        <table className="po-lines roster-table">
          <thead>
            <tr>
              <th>Standby staff</th>
              <th>Roster rules</th>
              <th className="num">Phone offer</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => {
              const [label, tone] = offerState(c);
              return (
                <tr key={c.id}>
                  <td>
                    <strong>{c.name}</strong>
                    <div className="po-muted">
                      {c.id} · {c.weeklyHours} h this week
                    </div>
                  </td>
                  <td className={c.eligible ? "is-ok" : "is-bad"}>
                    {c.eligible ? <Check size={12} aria-hidden="true" /> : <CircleX size={12} aria-hidden="true" />} {c.why}
                  </td>
                  <td className="num">
                    <span className={`chip chip-${tone}`}>{label}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="po-justification tone-pink">
        <span>
          <CalendarClock size={13} aria-hidden="true" /> Roster rules
        </span>
        <p>Same role, not already rostered that day, within the weekly hours limit, least overtime first. Offers are voluntary; the HR agent calls the next person after a no.</p>
      </div>
      <Stamps>
        {filledBy && (
          <span className="stamp stamp-approved">
            Covered
            <small>{filledBy.name}</small>
          </span>
        )}
        <EmailedStamp email={emailed} />
      </Stamps>
    </article>
  );
}

function ArrivalCase({ workflow, config, emails }) {
  const { arrival: a, booking: b, policy: p, outcome: o, noShow, pickup, waitlistMatch, meetup: m, waiting, welcome } = workflow.data;
  const emailed = sentEmail(emails, noShow ? "no_show_notice" : "late_arrival_hold");
  const threeWay = workflow.calls.find((c) => c.conference?.joinedClock)?.conference ?? null;
  return (
    <article className="po-paper" aria-label="Arrival case">
      <DocTop config={config} kicker="Front office · reservations" title="Arrival case" number={b.confirmation} date={`Opened ${a.detectedClock}`} />
      <div className="doc-badges">
        <span className="prio prio-p2">{a.minutesLate ? `${Math.floor(a.minutesLate / 60)} h ${String(a.minutesLate % 60).padStart(2, "0")} late` : "Due today"}</span>
        <span className="chip chip-info">{b.tier}</span>
        <span className="chip chip-muted">{b.guarantee}</span>
      </div>
      <dl className="po-meta">
        <div>
          <dt>Guest</dt>
          <dd>{workflow.guestName}</dd>
        </div>
        <div>
          <dt>Expected</dt>
          <dd>
            {a.eta ?? "—"}
            {a.flight ? ` · ${a.flight}` : ""}
          </dd>
        </div>
        <div>
          <dt>Room</dt>
          <dd>
            {b.roomType} · {plural(b.nights, "night")}
          </dd>
        </div>
        <div>
          <dt>Rate</dt>
          <dd>{qar(b.nightlyRate)} / night</dd>
        </div>
        <div className="span-2">
          <dt>Guest on the phone</dt>
          <dd>{o ? `${o.status === "not_coming" ? "Not coming today" : `Arriving about ${o.newEta}`}${o.reason ? ` · ${o.reason}` : ""}` : "Call pending"}</dd>
        </div>
      </dl>
      <table className="po-lines">
        <thead>
          <tr>
            <th>Decision under the policy</th>
            <th className="num">Result</th>
          </tr>
        </thead>
        <tbody>
          {noShow ? (
            <>
              <tr>
                <td>No-show charge: first night to the guarantee</td>
                <td className="num">{noShow.waived ? "Waived (Platinum)" : qar(noShow.fee)}</td>
              </tr>
              <tr>
                <td>Room-nights released to inventory</td>
                <td className="num is-ok">{noShow.nights}</td>
              </tr>
              <tr>
                <td>{b.roomType} free tonight</td>
                <td className="num is-ok">
                  {noShow.availableBefore} → {noShow.availableAfter}
                </td>
              </tr>
            </>
          ) : o?.status === "arriving_late" ? (
            <>
              <tr>
                <td>Room held as a guaranteed late arrival</td>
                <td className="num is-ok">until the 02:00 audit</td>
              </tr>
              <tr>
                <td>Charge</td>
                <td className="num">None</td>
              </tr>
              {m ? (
                <>
                  <tr>
                    <td>
                      {threeWay ? `${threeWay.name} (${threeWay.organisation}) added to the call at ${threeWay.joinedClock}` : "Chauffeur added to the call"}
                      <div className="po-muted">Three-way call{threeWay?.kind === "ai" ? " · AI stand-in" : ""}</div>
                    </td>
                    <td className="num is-ok">{threeWay?.leftClock ? `left ${threeWay.leftClock}` : "joined"}</td>
                  </tr>
                  <tr>
                    <td>
                      Meeting point: {m.point}
                      {m.vehicle && <div className="po-muted">{m.vehicle}</div>}
                    </td>
                    <td className="num is-ok">{m.meetAt}</td>
                  </tr>
                  {waiting && (
                    <tr>
                      <td>
                        Chauffeur waiting time{waiting.minutes != null ? `: ${waiting.minutes} min from landing (${waiting.freeMinutes} free)` : ""}
                        <div className="po-muted">Finance agent · absorbed as service recovery</div>
                      </td>
                      <td className="num">{waiting.supplement ? qar(waiting.supplement) : "None"}</td>
                    </tr>
                  )}
                  {welcome && (
                    <tr>
                      <td>
                        Welcome: {welcome.amenity}
                        <div className="po-muted">Operations agent · {welcome.checkIn}</div>
                      </td>
                      <td className="num is-ok">by {welcome.readyBy}</td>
                    </tr>
                  )}
                </>
              ) : (
                pickup && (
                  <tr>
                    <td>Airport pickup with the partner</td>
                    <td className={`num ${pickup.accepted ? "is-ok" : ""}`}>
                      {pickup.from} → {pickup.to}
                      {pickup.accepted == null ? " (pending)" : pickup.accepted ? "" : " (not moved)"}
                    </td>
                  </tr>
                )
              )}
            </>
          ) : (
            <tr>
              <td>If not coming: {p.waived ? "charge waived (Platinum)" : `first night ${qar(p.fee)}`}, other nights released</td>
              <td className="num">Awaiting the call</td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="po-justification tone-green">
        <span>
          <AlarmClock size={13} aria-hidden="true" /> Late-arrival policy
        </span>
        <p>Guaranteed rooms are held all night. The front office calls {p.graceMinutes / 60} hours after the expected time; a guest who will not arrive is recorded as a no-show: first night charged, the rest released for sale.</p>
        {waitlistMatch && <p className="doc-voucher">Waitlist match: {waitlistMatch.name} (offer it from the Hotel today dashboard)</p>}
      </div>
      <Stamps>
        {noShow && (
          <span className="stamp stamp-rejected">
            No-show
            <small>Room released · {noShow.clock}</small>
          </span>
        )}
        {o?.status === "arriving_late" && (
          <span className="stamp stamp-approved">
            Room held
            <small>ETA {o.newEta}</small>
          </span>
        )}
        {m && (
          <span className="stamp stamp-approved">
            Chauffeur found
            <small>Three-way call · {m.clock}</small>
          </span>
        )}
        <EmailedStamp email={emailed} />
      </Stamps>
    </article>
  );
}

function RoomOffer({ workflow, config, emails }) {
  const { entry: e, offer, response: r, booking } = workflow.data;
  const emailed = sentEmail(emails, "booking_confirmation");
  return (
    <article className="po-paper" aria-label="Room offer">
      <DocTop config={config} kicker="Front office · waitlist" title="Room offer" number={booking?.confirmation ?? e.id} date={workflow.clock} />
      <dl className="po-meta">
        <div>
          <dt>Waitlisted guest</dt>
          <dd>{e.name}</dd>
        </div>
        <div>
          <dt>Asked for</dt>
          <dd>
            {e.roomType} · {plural(e.nights, "night")}
          </dd>
        </div>
        <div className="span-2">
          <dt>Request</dt>
          <dd>{e.notes}</dd>
        </div>
      </dl>
      {offer ? (
        <table className="po-lines">
          <thead>
            <tr>
              <th>Offer</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                {e.roomType} · {offer.ratePlan} · {plural(offer.nights, "night")} at {qar(offer.rate)}
              </td>
              <td className="num">{qar(offer.total)}</td>
            </tr>
            <tr>
              <td>Guest's budget</td>
              <td className={`num ${offer.withinBudget ? "is-ok" : "is-bad"}`}>up to {qar(e.maxRate)} / night</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td>{booking ? "Revenue recovered" : "Total"}</td>
              <td className="num">{qar(offer.total)}</td>
            </tr>
          </tfoot>
        </table>
      ) : (
        <div className="po-skeleton" aria-label="Pricing">
          <i />
          <i />
        </div>
      )}
      <div className="po-justification tone-green">
        <span>
          <BedDouble size={13} aria-hidden="true" /> {r ? (r.accepted ? `Accepted · arriving ${r.arrival ?? "tonight"}` : "Declined") : "Offer by phone"}
        </span>
        <p>{booking ? `Booked as ${booking.confirmation}: ${e.roomType} free tonight ${booking.freeBefore} → ${booking.freeAfter}. A secure guarantee link goes out by email; no card details on the phone.` : "The Front Office agent offers the released room at the best available rate and books it on acceptance."}</p>
      </div>
      <Stamps>
        {booking && (
          <span className="stamp stamp-approved">
            Booked
            <small>{booking.clock}</small>
          </span>
        )}
        <EmailedStamp email={emailed} />
      </Stamps>
    </article>
  );
}

function CheckoutPlan({ workflow, config, emails }) {
  const { room, roomType, tier, options, plan, soldOut, transferId } = workflow.data;
  const emailed = sentEmail(emails, "checkout_plan");
  return (
    <article className="po-paper" aria-label="Check-out plan">
      <DocTop config={config} kicker="Housekeeping · front office" title="Check-out plan" number={`Room ${room}`} date={`Flagged ${workflow.clock}`} />
      <div className="doc-badges">
        <span className="prio prio-p2">Not vacated at {workflow.clock}</span>
        <span className="chip chip-info">{tier}</span>
        {soldOut && <span className="chip chip-warn">{roomType}s sold out tonight</span>}
      </div>
      {options.length > 0 ? (
        <table className="po-lines">
          <thead>
            <tr>
              <th>Options under the policy</th>
              <th className="num">Price</th>
            </tr>
          </thead>
          <tbody>
            {options.map((o) => (
              <tr key={o.label}>
                <td>
                  {o.label}
                  <div className="po-muted">{o.note}</div>
                </td>
                <td className="num">{o.price ? qar(o.price) : "Free"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="po-skeleton" aria-label="Pricing">
          <i />
          <i />
        </div>
      )}
      <div className="po-justification tone-orange">
        <span>
          <DoorOpen size={13} aria-hidden="true" /> {plan ? `Agreed on the phone at ${plan.clock}` : "Call pending"}
        </span>
        <p>
          {plan
            ? `Leaves the room at ${plan.leave} (${plan.fee ? qar(plan.fee) : "complimentary"}: ${plan.basis})${plan.luggageStorage ? " · luggage stored at the lobby" : ""}${plan.airportCar ? ` · airport car at ${plan.airportCar}${transferId ? `, booked by the transport agent (${transferId})` : ""}` : ""}.`
            : "The concierge offers these options by phone; finance posts any charge and operations re-plans housekeeping."}
        </p>
      </div>
      <Stamps>
        {plan && (
          <span className="stamp stamp-approved">
            Late check-out
            <small>until {plan.leave}</small>
          </span>
        )}
        <EmailedStamp email={emailed} />
      </Stamps>
    </article>
  );
}

const LOG_ICON = { call: PhoneCall, email: Mail, whatsapp: MessageCircle, task: ListChecks, end: Flag };

const signedPct = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;

/** A rate change asked of an agent in Microsoft Teams: the rates, the policy, the designated approver's decision. */
function RateChange({ workflow, config, emails }) {
  const { change: c, policy: p, requester, approver, decision: d, applied, alternative } = workflow.data;
  const emailed = sentEmail(emails, "rate_change");
  const nights = p.impact?.perNight ?? [];
  return (
    <article className="po-paper" aria-label="Rate change">
      <DocTop config={config} kicker="Revenue · room rates" title="Rate change" number={applied?.id ?? workflow.id} date={`Asked ${workflow.clock}`} />
      <div className="doc-badges">
        <span className={`prio prio-${p.needsApproval ? "p2" : "p3"}`}>{signedPct(p.changePct)}</span>
        <span className="chip chip-info">{p.needsApproval ? "Needs the designated approver" : "Within the agent's own limit"}</span>
        {p.belowFloor && <span className="chip chip-warn">Below the floor</span>}
      </div>
      <dl className="po-meta">
        <div>
          <dt>Room type</dt>
          <dd>{c.roomType}</dd>
        </div>
        <div>
          <dt>{c.kind === "booking" ? "Booking" : "Nights"}</dt>
          <dd>{c.kind === "booking" ? `${c.guestName} · ${c.ref}` : c.nightsText}</dd>
        </div>
        <div>
          <dt>Asked by</dt>
          <dd>{requester?.name ?? "—"} · in Microsoft Teams</dd>
        </div>
        <div>
          <dt>Designated approver</dt>
          <dd>{p.needsApproval ? (approver ? `${approver.name}${approver.note ? ` (${approver.note})` : ""}` : "A person whose role may approve it") : "Not needed"}</dd>
        </div>
        {c.reason && (
          <div className="span-2">
            <dt>Reason</dt>
            <dd>{c.reason}</dd>
          </div>
        )}
      </dl>
      <table className="po-lines">
        <thead>
          <tr>
            <th>Rate per night</th>
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{c.kind === "booking" ? "The booking's rate" : "Selling at"}</td>
            <td className="num">{qar(p.current)}</td>
          </tr>
          <tr>
            <td>Asked for ({signedPct(p.changePct)})</td>
            <td className={`num ${d && !d.approved ? "is-bad" : "is-ok"}`}>{qar(c.rate)}</td>
          </tr>
          <tr>
            <td>Floor (80% of the rack rate)</td>
            <td className="num">{qar(p.floor)}</td>
          </tr>
          {nights.map((n) => (
            <tr key={n.night}>
              <td>
                Forecast {shortDate(n.night)}
                <div className="po-muted">
                  {n.sold} of {n.rooms} sold ({n.occupancy}%)
                </div>
              </td>
              <td className="num">{n.unsold} unsold</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="po-justification tone-green">
        <span>
          <BadgePercent size={13} aria-hidden="true" /> Rate policy
        </span>
        <p>{p.needsApproval ? `Needs approval: ${p.reasons.join("; ")}.` : `Within the agent's ${p.limitPct}% limit and above the floor: changed at once.`}</p>
        {d && (
          <p>
            {d.approved ? "Approved" : "Rejected"} by {d.by}
            {APPROVED_VIA[d.via] ? ` ${APPROVED_VIA[d.via]}` : d.via === "app" ? " in the app" : ""}
            {d.comment ? `: “${d.comment}”` : ""}.
          </p>
        )}
        {alternative && workflow.status === "rejected" && <p>The agent offered {qar(alternative)} instead, within its own limit.</p>}
      </div>
      <Stamps>
        {d?.approved && (
          <span className="stamp stamp-approved">
            Approved
            <small>
              {d.by} · {d.clock}
            </small>
          </span>
        )}
        {d && !d.approved && (
          <span className="stamp stamp-rejected">
            Rejected
            <small>
              {d.by} · {d.clock}
            </small>
          </span>
        )}
        {applied && (
          <span className="stamp stamp-sent">
            Changed
            <small>{applied.clock}</small>
          </span>
        )}
        <EmailedStamp email={emailed} />
      </Stamps>
    </article>
  );
}

function logDetail(e) {
  if (e.type === "call") {
    const answers = Object.entries(e.answers ?? {}).map(([label, value]) => `${label}: ${value}`);
    return [`${e.agentName ?? "The agent"} called ${e.contactName ?? "the contact"}: ${e.label}`, ...answers, e.notes].filter(Boolean).join(" · ");
  }
  if (e.type === "email") return e.result === "sent" ? "Email sent" : `Email ${e.result}`;
  if (e.type === "whatsapp") return e.result === "sent" ? "WhatsApp message sent" : `WhatsApp message ${e.result}`;
  if (e.type === "sms") return e.result === "sent" ? "Text message sent" : `Text message ${e.result}`;
  if (e.type === "approval") return e.result === "approved" ? "Approved" : "Not approved";
  if (e.type === "end") return e.result === "completed" ? "Scenario completed" : "Handed to a person";
  return "Done";
}

function ScenarioReport({ workflow, config }) {
  const { scenario, scenarioVersion, log } = workflow.data;
  const outcomes = log.filter((e) => e.type === "call" && e.outcome).length;
  const final = log.findLast((e) => e.type === "end");
  return (
    <article className="po-paper" aria-label="Scenario report">
      <DocTop config={config} kicker="Designed scenario" title={scenario.name} number={`${scenario.id} · v${scenarioVersion}`} date={`Started ${workflow.clock}`} />
      <div className="doc-badges">
        {workflow.guestName && <span className="chip chip-info">{workflow.guestName}</span>}
        <span className="chip chip-muted">{plural(outcomes, "call outcome")}</span>
      </div>
      {scenario.description && <p className="po-muted">{scenario.description}</p>}
      {log.length ? (
        <table className="po-lines">
          <thead>
            <tr>
              <th>What happened</th>
              <th className="num">Time</th>
            </tr>
          </thead>
          <tbody>
            {log.map((e, i) => {
              const Icon = LOG_ICON[e.type] ?? FileText;
              return (
                <tr key={`${e.visit ?? "end"}-${i}`}>
                  <td className={e.type === "call" && !e.outcome ? "is-bad" : undefined}>
                    <Icon size={13} aria-hidden="true" /> {e.title}
                    <div className="po-muted">{logDetail(e)}</div>
                  </td>
                  <td className="num">{e.clock}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="po-skeleton" aria-label="Steps">
          <i />
          <i />
        </div>
      )}
      <Stamps>
        {workflow.status === "completed" && (
          <span className="stamp stamp-approved">
            Completed
            <small>{final?.clock ?? workflow.clock}</small>
          </span>
        )}
        {workflow.status === "needs_attention" && (
          <span className="stamp stamp-rejected">
            Needs a person
            <small>{final?.clock ?? "retry or take over"}</small>
          </span>
        )}
      </Stamps>
    </article>
  );
}

function ServiceTicket({ workflow, config, emails }) {
  const { ticket: t, assignment: a, assignments = [], guestUpdate: g, request: r, room } = workflow.data;
  if (!t) return <EmptyDoc icon={HandPlatter} text="The Operations agent triages the request into a service ticket as soon as the guest conversation ends." />;
  const declined = assignments.filter((x) => !x.accepted);
  const emailed = sentEmail(emails, "service_ticket");
  return (
    <article className="po-paper" aria-label={`Service ticket ${t.number}`}>
      <DocTop config={config} kicker="Guest services · service requests" title="Service ticket" number={t.number} date={`Raised ${at(t.raisedClock, t.raisedAt)}`} />
      <div className="doc-badges">
        <span className={`prio prio-${t.priority.toLowerCase()}`}>{t.priority}</span>
        <span className="chip chip-info">
          {t.slaMinutes}-minute target · due {t.dueClock}
        </span>
        <span className="chip chip-muted">{workflow.status === "cancelled" ? "Cancelled" : t.status}</span>
      </div>
      <dl className="po-meta">
        <div className="span-2">
          <dt>Service</dt>
          <dd>{t.service}</dd>
        </div>
        <div>
          <dt>Guest</dt>
          <dd>
            {workflow.guestName}
            {room ? ` · room ${room}` : ""}
          </dd>
        </div>
        <div>
          <dt>Department</dt>
          <dd>{t.department}</dd>
        </div>
        <div className="span-2">
          <dt>What the guest asked</dt>
          <dd>
            {r.details}
            {r.when ? ` · wanted: ${r.when}` : ""}
            {r.location ? ` · ${r.location}` : ""}
          </dd>
        </div>
        <div>
          <dt>Assigned to</dt>
          <dd>{a ? `${a.name} (${a.role})` : declined.length ? "Not assigned yet" : "Call pending"}</dd>
        </div>
        <div>
          <dt>Ready by</dt>
          <dd>{a ? `${a.readyBy} · ${a.etaMinutes} min` : "—"}</dd>
        </div>
        {declined.map((x) => (
          <div key={x.callId} className="span-2">
            <dt>Could not take it</dt>
            <dd>
              {x.name} ({x.role}){x.reason ? `: ${x.reason}` : ""}
            </dd>
          </div>
        ))}
        {a?.notes && (
          <div className="span-2">
            <dt>On the phone</dt>
            <dd>{a.notes}</dd>
          </div>
        )}
        {g && (
          <div className="span-2">
            <dt>Guest callback</dt>
            <dd>{g.notes ?? "Informed"}</dd>
          </div>
        )}
      </dl>
      <div className="po-justification tone-orange">
        <span>
          <HandPlatter size={13} aria-hidden="true" /> {t.raisedBy} · {t.routedBy}
        </span>
        <p>{t.reason}. The assigned colleague is phoned, the ticket is emailed to them and the guest gets a call back with the time.</p>
      </div>
      <Stamps>
        {a && (
          <span className="stamp stamp-approved">
            Assigned
            <small>
              {a.name} · {at(a.clock, a.at)}
            </small>
          </span>
        )}
        <EmailedStamp email={emailed} />
      </Stamps>
    </article>
  );
}

/** A predictive work order (or an applied optimisation): what the sensors showed, what the AI predicts and what the agents agreed. */
function FacilityWorkOrder({ workflow, config, emails }) {
  const { insight: i, workOrder: wo, po, schedule: sc, change } = workflow.data;
  const emailed = emails.find((e) => ["work_order", "facility_change"].includes(e.kind) && ["sent", "simulated"].includes(e.status));
  const title = change ? "Optimisation" : "Predictive work order";
  return (
    <article className="po-paper" aria-label={title}>
      <DocTop config={config} kicker={`Facilities · AI on IoT data · ${i.category}`} title={title} number={wo?.number ?? (change ? "BMS change" : "Draft")} date={`Raised ${at(workflow.data.raisedClock, workflow.data.raisedAt)}`} />
      <div className="doc-badges">
        {wo && <span className={`prio prio-${wo.priority.toLowerCase()}`}>{wo.priority}</span>}
        <span className="chip chip-info">{Math.round(i.confidence * 100)}% confidence</span>
        <span className="chip chip-muted">{change ? "Applied" : (wo?.status ?? "Open")}</span>
      </div>
      <dl className="po-meta">
        <div className="span-2">
          <dt>Finding</dt>
          <dd>{i.title}</dd>
        </div>
        <div>
          <dt>Trade</dt>
          <dd>{wo?.trade ?? i.action.trade}</dd>
        </div>
        <div>
          <dt>Window</dt>
          <dd>{change ? `Applied at ${change.clock}` : sc?.accepted ? sc.window : i.action.window}</dd>
        </div>
        <div>
          <dt>Assigned to</dt>
          <dd>{change ? change.appliedBy : sc ? (sc.accepted ? sc.engineer : `${sc.engineer} (could not take it)`) : "Call pending"}</dd>
        </div>
        <div>
          <dt>Value</dt>
          <dd>{i.valueQar ? qar(i.valueQar) : "Comfort"}</dd>
        </div>
        {po && (
          <div className="span-2">
            <dt>Order</dt>
            <dd>
              {po.number} · {qar(po.total)} · {po.vendor} · {po.lines[0]?.description}
            </dd>
          </div>
        )}
        {sc?.notes && (
          <div className="span-2">
            <dt>Engineer on the phone</dt>
            <dd>{sc.notes}</dd>
          </div>
        )}
      </dl>
      <ul className="doc-actions">
        {i.evidence.map((e) => (
          <li key={e}>
            <TriangleAlert size={13} aria-hidden="true" /> {e}
          </li>
        ))}
      </ul>
      <div className="po-justification tone-cyan">
        <span>
          <ServerCog size={13} aria-hidden="true" /> Prediction
        </span>
        <p>{i.prediction}</p>
        <p>
          <b>Recommended:</b> {i.recommendation}
        </p>
        <p className="doc-voucher">{i.valueText}</p>
      </div>
      <Stamps>
        {(sc?.accepted || change) && (
          <span className="stamp stamp-approved">
            {change ? "Applied" : "Scheduled"}
            <small>{change ? change.clock : `${sc.engineer} · ${at(sc.clock, sc.at)}`}</small>
          </span>
        )}
        <EmailedStamp email={emailed} />
      </Stamps>
    </article>
  );
}

// ---- Frontier: the story, its calls (who joined and how), the approvals, the messages and the value ----
const FRONTIER_LOOK = {
  frontier_medical: { icon: Stethoscope, kicker: "Frontier · guest medical assistance" },
  frontier_group: { icon: PlaneTakeoff, kicker: "Frontier · stranded group" },
  frontier_occasion: { icon: Sailboat, kicker: "Frontier · special occasion" },
};
const SENT_ICON = { email: Mail, whatsapp: MessageCircle, sms: MessageSquareText };
const SENT_WORD = { email: "Email", whatsapp: "WhatsApp", sms: "SMS" };
const SENT_STATUS = { sent: "sent", delivered: "delivered", read: "read", queued: "sending", accepted: "sent", preview: "recorded, not sent (not set up in Admin › Communications)", held: "waits for the guest to write (24-hour window)", failed: "not sent", simulated: "practice" };
const STEP_ICON = { done: Check, failed: CircleX, waiting: Hourglass, running: LoaderCircle, skipped: Flag };
const qar0 = (amount) => `QAR ${Math.round(Number(amount) || 0).toLocaleString("en-US")}`;
const upperFirst = (text) => (text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text);

function frontierStory(w) {
  const d = w.data ?? {};
  if (w.type === "frontier_medical") {
    const who = d.patient?.who ?? "The guest";
    const doctorCall = (w.calls ?? []).find((c) => c.purpose === "doctor_call" && c.conference);
    if (d.emergency) return `${who}: ${d.symptoms}. Emergency signs, so the guest was told to call 999 at once; the duty manager and security went to the room and to the main entrance. The AI gave no medical advice.`;
    const plan = d.doctor;
    const doctor = doctorCall?.conference?.name ?? "The on-call doctor";
    return `${who}: ${d.symptoms}${d.since ? `, since ${d.since}` : ""}. ${plan ? `${doctor} joined the call at ${plan.joinedClock ?? "?"} and decided: ${plan.hospitalAdvised ? `the emergency department (${plan.hospital})` : `a room visit, arriving by ${plan.arriveBy}`}.${plan.notes ? ` Meanwhile: ${plan.notes}.` : ""} The AI recorded only the doctor's decision.` : "The concierge calls the guest back and brings the on-call doctor into the same call."}`;
  }
  if (w.type === "frontier_group") {
    const r = d.request ?? {};
    const p = d.groupPlan;
    return `${r.company ?? "A company"}'s group of ${r.groupSize ?? "?"}${r.flight ? ` on ${r.flight}` : ""}${r.destination ? ` to ${r.destination}` : ""}: the flight was cancelled. ${d.hold?.lines?.length ? `${d.hold.lines.map((l) => `${l.rooms} × ${l.roomType}`).join(" · ")} held at ${d.hold.lines.map((l) => qar0(l.rate)).join(", ")} a night.` : "Rooms are being held."}${p ? ` ${p.flight} at ${p.departs} (${p.seatsConfirmed} seats) and ${p.vehicles} at the lobby at ${p.pickupTime}, agreed with both partners on one call.` : ""}`;
  }
  const q = d.quote ?? {};
  const b = d.boatPlan;
  return `${q.occasion ? `${q.occasion.charAt(0).toUpperCase()}${q.occasion.slice(1)}` : "A special occasion"} for ${w.guestName}: quote ${q.id} for ${qar0(q.total)} accepted${d.acceptance?.text ? ` (“${d.acceptance.text}”)` : ""}.${b ? ` ${b.boat} at ${b.berth}, boarding ${b.boardingTime}; the florist dresses the boat ${b.floristAccess}.` : ""}`;
}

function callLine(c) {
  const how = c.mode === "phone" ? "on the phone" : c.mode === "ai" ? "AI stand-in (rehearsal)" : c.status === "queued" ? "waiting to be placed" : null;
  // Durations, not wall-clock times: the steps and the people joining carry the hotel clock.
  const minutes = c.startedAt && c.endedAt ? Math.max(1, Math.round((Date.parse(c.endedAt) - Date.parse(c.startedAt)) / 60_000)) : null;
  return [how, minutes && plural(minutes, "minute"), c.status === "live" ? "on the call now" : null, c.status === "failed" ? "not connected" : null].filter(Boolean).join(" · ");
}

function conferenceLine(conf) {
  if (!conf) return null;
  const who = `${conf.name}${conf.organisation ? ` (${conf.organisation})` : ""}`;
  if (conf.joinedClock) return `${who} joined at ${conf.joinedClock} · ${conf.via}${conf.leftClock ? ` · left at ${conf.leftClock}` : ""}`;
  if (conf.state === "failed") return `${who} did not join${conf.reason ? ` (${conf.reason})` : ""}`;
  return `${who} is being added · ${conf.via}`;
}

function approvalLine(a) {
  if (a.approved) return `Approved by ${a.by}${APPROVED_VIA[a.via] ? ` ${APPROVED_VIA[a.via]}` : a.via === "app" ? " in the app" : ""} at ${a.clock}`;
  if (a.timedOut) return `No decision in time: withdrawn at ${a.clock}`;
  if (a.cancelled) return "The mission was cancelled";
  return `Rejected by ${a.by}${APPROVED_VIA[a.via] ? ` ${APPROVED_VIA[a.via]}` : a.via === "app" ? " in the app" : ""} at ${a.clock}`;
}

function frontierValue(w, config) {
  const d = w.data ?? {};
  const minutes = config.playbooks?.[w.type]?.staffMinutes ?? null;
  const rows = [];
  if (w.type === "frontier_medical" && d.kpi?.minutes != null) rows.push({ label: "Doctor on the line", value: `${d.kpi.text ?? `${d.kpi.minutes} min`} after the first message`, kpi: true });
  if (w.type === "frontier_medical" && d.fee?.posted) rows.push({ label: "Visit fee (with the guest's consent)", value: qar0(d.fee.amount), kpi: true });
  if (w.type === "frontier_group" && d.groupBooking) rows.push({ label: `Revenue: ${plural(d.groupBooking.roomNights, "room-night")} at the approved group rate`, value: qar0(d.groupBooking.total), note: "rooms that would otherwise stand empty tonight" });
  if (w.type === "frontier_group" && d.occupancy) rows.push({ label: "Tonight before the hold", value: `${d.occupancy.sold} of ${d.occupancy.rooms} rooms sold (${d.occupancy.occupancy}%)`, kpi: true });
  if (w.type === "frontier_occasion" && d.charge?.revenue) rows.push({ label: "Revenue: in-house services + partner margin", value: qar0(d.charge.revenue.total), note: `${qar0(d.charge.revenue.inHouse)} in-house + ${d.charge.marginPct}% of ${qar0(d.charge.revenue.partners)} of partner services` });
  if (minutes) rows.push({ label: "Staff time returned", value: `${minutes} min`, note: "calls, emails and follow-ups a person would have made" });
  return rows;
}

function FrontierReport({ workflow, config }) {
  const w = workflow;
  const d = w.data ?? {};
  const look = FRONTIER_LOOK[w.type];
  const Icon = look.icon;
  const steps = (w.steps ?? []).filter((s) => s.status !== "pending" && s.at);
  const calls = (w.calls ?? []).filter((c) => c.status !== "cancelled");
  const approvals = d.approvals ?? [];
  const sent = d.sent ?? [];
  const value = frontierValue(w, config);
  const done = w.status === "completed";
  return (
    <article className="po-paper doc-frontier" aria-label="Frontier report">
      <DocTop config={config} kicker={look.kicker} title={w.label} number={w.id} date={`Started ${w.clock}`} />
      <div className="doc-badges">
        <span className="chip chip-frontier">
          <Rocket size={12} aria-hidden="true" /> Frontier
        </span>
        <span className="chip chip-info">
          <Icon size={12} aria-hidden="true" /> {w.title}
        </span>
        {d.emergency && (
          <span className="prio prio-p1">
            <Siren size={12} aria-hidden="true" /> Emergency
          </span>
        )}
        {w.sourceChannel && <span className="chip chip-muted">Started by {w.sourceChannel === "inbound" ? "a call" : w.sourceChannel === "sms" ? "SMS" : w.sourceChannel === "whatsapp" ? "WhatsApp" : w.sourceChannel}</span>}
      </div>
      <p className="doc-frontier-story">{upperFirst(frontierStory(w))}</p>

      <h4 className="doc-frontier-h">Timeline</h4>
      {steps.length ? (
        <table className="po-lines doc-frontier-steps">
          <tbody>
            {steps.map((s) => {
              const StepIcon = STEP_ICON[s.status] ?? FileText;
              return (
                <tr key={s.key}>
                  <td className={s.status === "failed" ? "is-bad" : undefined}>
                    <StepIcon size={13} aria-hidden="true" /> {s.title}
                    {s.detail && <div className="po-muted">{s.detail}</div>}
                  </td>
                  <td className="num">{s.clock}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="po-skeleton" aria-label="Steps">
          <i />
          <i />
        </div>
      )}

      {calls.length > 0 && (
        <>
          <h4 className="doc-frontier-h">Calls · who joined and how</h4>
          <ul className="doc-frontier-list">
            {calls.map((c) => (
              <li key={c.id}>
                <PhoneCall size={13} aria-hidden="true" />
                <span>
                  <strong>{c.title}</strong>
                  <small>{callLine(c)}</small>
                  {c.conference && <small className={c.conference.joinedClock ? "is-ok" : "is-muted"}>{conferenceLine(c.conference)}</small>}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {approvals.length > 0 && (
        <>
          <h4 className="doc-frontier-h">Approvals</h4>
          <ul className="doc-frontier-list">
            {approvals.map((a, i) => (
              <li key={`${a.step}-${i}`}>
                {a.approved ? <BadgeCheck size={13} aria-hidden="true" className="is-ok" /> : <CircleX size={13} aria-hidden="true" className="is-bad" />}
                <span>
                  <strong>
                    {a.label}: {a.what}
                  </strong>
                  <small>
                    Asked {a.approver ? `${a.approver}, the designated approver,` : "a manager"} at {a.askedClock} · {approvalLine(a)}
                    {a.comment ? ` · “${a.comment}”` : ""}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {sent.length > 0 && (
        <>
          <h4 className="doc-frontier-h">Messages to the guest</h4>
          <ul className="doc-frontier-list">
            {sent.map((m) => {
              const SentIcon = SENT_ICON[m.channel] ?? Mail;
              return (
                <li key={m.id}>
                  <SentIcon size={13} aria-hidden="true" />
                  <span>
                    <strong>
                      {SENT_WORD[m.channel] ?? m.channel}
                      {m.to ? ` → ${m.to}` : ""}
                    </strong>
                    <small>
                      {m.clock} · {SENT_STATUS[m.status] ?? m.status}
                      {m.reason && m.status !== "preview" ? ` (${m.reason})` : ""}
                    </small>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="po-justification tone-green doc-frontier-value">
        <span>
          <TrendingUp size={13} aria-hidden="true" /> Value &amp; KPIs
        </span>
        {value.map((v) => (
          <p key={v.label}>
            <b>{v.label}:</b> {v.value}
            {v.note ? ` (${v.note})` : ""}
          </p>
        ))}
        {!done && <p className="po-muted">Revenue and staff time count in the value ledger once the mission completes.</p>}
      </div>
      <Stamps>
        {done && (
          <span className="stamp stamp-approved">
            Completed
            <small>{steps.at(-1)?.clock ?? w.clock}</small>
          </span>
        )}
        {w.status === "needs_attention" && (
          <span className="stamp stamp-rejected">
            Needs a person
            <small>retry or take over</small>
          </span>
        )}
      </Stamps>
    </article>
  );
}

const DOCS = { airport_transfer: PurchaseOrder, maintenance: WorkOrder, it_incident: Incident, staff_cover: ShiftCover, late_arrival: ArrivalCase, waitlist_offer: RoomOffer, late_checkout: CheckoutPlan, guest_request: ServiceTicket, facility_maintenance: FacilityWorkOrder, rate_change: RateChange, custom: ScenarioReport, frontier_medical: FrontierReport, frontier_group: FrontierReport, frontier_occasion: FrontierReport };

/** The mission's own document (purchase order, work order, incident…), as the agents filled it in. */
export function MissionDocument({ workflow, config, emails }) {
  const Doc = DOCS[workflow.type];
  return Doc ? <Doc workflow={workflow} config={config} emails={emails.filter((e) => e.workflowId === workflow.id)} /> : null;
}

export default function Documents({ workflow, team, emails, whatsappMessages = [], config, tab, onTab, emailId, onEmail }) {
  const mine = emails.filter((e) => e.workflowId === workflow.id);
  const chats = whatsappMessages.filter((m) => m.workflowId === workflow.id);
  const tabs = [
    { id: "doc", label: DOC_LABEL[workflow.type] ?? "Document" },
    ...(workflow.type === "airport_transfer" ? [{ id: "approval", label: "Approval", dot: workflow.status === "awaiting_approval" }] : []),
    { id: "emails", label: `Emails${mine.length ? ` (${mine.length})` : ""}` },
    ...(chats.length ? [{ id: "whatsapp", label: `WhatsApp (${chats.length})` }] : []),
  ];
  const current = tabs.some((t) => t.id === tab) ? tab : "doc";
  const Doc = DOCS[workflow.type];
  const selectedEmail = mine.find((e) => e.id === emailId) ?? mine[0] ?? null;
  return (
    <section className="panel wf-docs" aria-label="Documents">
      <header className="panel-head">
        <div className="seg seg-mini" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={current === t.id} aria-pressed={current === t.id} onClick={() => onTab(t.id)}>
              {t.label}
              {t.dot && <i className="tab-dot" aria-hidden="true" />}
            </button>
          ))}
        </div>
      </header>
      <div className="wf-doc-body">
        {current === "doc" && Doc && <Doc workflow={workflow} config={config} emails={mine} />}
        {current === "approval" && <ApprovalPhone key={workflow.id} workflow={workflow} team={team} config={config} />}
        {current === "whatsapp" && (
          <div className="po-paper wa-doc">
            <WhatsAppBubbles messages={chats} team={team} empty="No WhatsApp messages for this mission." />
          </div>
        )}
        {current === "emails" &&
          (mine.length ? (
            <div className="doc-emails">
              <EmailList emails={mine} team={team} selectedId={selectedEmail?.id} onSelect={onEmail} />
              <EmailPreview summary={selectedEmail} />
            </div>
          ) : (
            <div className="po-paper po-empty">
              <Mail size={28} aria-hidden="true" />
              <p>The agents' emails for this mission appear here as they are sent.</p>
            </div>
          ))}
      </div>
    </section>
  );
}
