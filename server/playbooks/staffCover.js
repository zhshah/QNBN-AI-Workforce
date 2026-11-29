import { config } from "../config.js";
import { hotelToday } from "../crm.js";
import { AGENTS, CONTACTS, STAFF } from "../personas.js";
import { addDays, agentBrief, clip, dateLabel, emailStep, END_CALL, firstName, nowIso, standInBrief } from "./common.js";

const MAX_WEEKLY_HOURS = 48;
const RECORD_SHIFT = {
  type: "function",
  name: "record_shift_response",
  description: "Record the colleague's answer to the shift offer as soon as they give it.",
  parameters: {
    type: "object",
    properties: {
      accepted: { type: "boolean" },
      notes: { type: "string", description: "Anything they said (arrival time, questions), in English." },
      reason: { type: "string", description: "Why they decline, if they do." },
    },
    required: ["accepted"],
  },
};

/** Roster rules: same role, not already rostered that day, stays within the weekly hours limit; least overtime first. */
function shortlist(shift) {
  const hours = shift.hours;
  return STAFF.filter((s) => s.role === shift.role && s.contact)
    .map((s) => ({ ...s, eligible: !s.onShiftTomorrow && s.weeklyHours + hours <= MAX_WEEKLY_HOURS, why: s.onShiftTomorrow ? "already rostered" : s.weeklyHours + hours > MAX_WEEKLY_HOURS ? `would exceed ${MAX_WEEKLY_HOURS} h` : `${s.overtimeHours} h overtime this month` }))
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || a.overtimeHours - b.overtimeHours);
}

const nextCandidate = (w) => w.data.candidates.find((c) => c.eligible && !w.data.offers.some((o) => o.staffId === c.id));

function queueOffer(engine, x, candidate) {
  engine.addCall(x, { purpose: "offer", agent: "hr", contact: candidate.contact, status: "queued", data: { staffId: candidate.id } });
  Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.hr.name} will call ${candidate.name}` });
  engine.step(x, "offer_calls", { status: "waiting", detail: `${x.data.offers.map((o) => `${o.name}: ${o.accepted ? "accepted" : "declined"}`).join(" · ")}${x.data.offers.length ? " · " : ""}next: ${candidate.name}` });
}

export default {
  type: "staff_cover",
  label: "Shift cover",
  lead: "hr",
  steps: [
    { key: "request", actor: "operations", title: "Operations flagged a short-staffed shift" },
    { key: "shortlist", actor: "hr", title: "Shortlist standby staff against roster rules" },
    { key: "offer_calls", actor: "hr", title: "Offer the shift until someone accepts" },
    { key: "roster", actor: "hr", title: "Update the roster" },
    { key: "confirmation_email", actor: "hr", title: "Confirm the shift to the colleague" },
    { key: "supervisor_email", actor: "hr", title: "Brief the housekeeping supervisor" },
  ],

  title: (w) => `${w.data.shift.role} cover · ${w.data.shift.dateLabel} ${w.data.shift.start}-${w.data.shift.end}`,

  /** Started from the operations center: the operations agent reports a gap (e.g. high occupancy, a sick call). */
  async create(engine, { reason }) {
    const date = addDays(hotelToday(), 1);
    const shift = { role: "Room Attendant", department: "Housekeeping", date, dateLabel: dateLabel(date), start: "07:00", end: "15:00", hours: 8, rate: "overtime at 1.5x", reason: clip(reason, 200) || "Occupancy is 92% and one room attendant called in sick" };
    return engine.create(this, {
      guestId: null,
      guestName: null,
      data: { shift, candidates: [], offers: [], filledBy: null },
      steps: { request: { status: "done", detail: `${AGENTS.operations.name}: ${shift.reason} · need 1 ${shift.role} ${shift.dateLabel} ${shift.start}-${shift.end}` } },
    });
  },

  async onRelease(engine, w) {
    const gate = await engine.permitted(w.id, { agent: "hr", op: "hr.data", what: "read the staff roster and working hours", step: "shortlist" });
    if (!gate.ok) return engine.update(w.id, (x) => void (x.status = "needs_attention"));
    await engine.update(w.id, (x) => {
      Object.assign(x, { status: "working", statusText: `${AGENTS.hr.name} is checking the roster` });
      engine.step(x, "shortlist", { status: "running", detail: "Checking availability, weekly hours and overtime…" });
    });
    await engine.pause(2000);
    await engine.update(w.id, (x) => {
      x.data.candidates = shortlist(x.data.shift);
      const eligible = x.data.candidates.filter((c) => c.eligible);
      engine.step(x, "shortlist", { status: eligible.length ? "done" : "failed", detail: x.data.candidates.map((c) => `${c.name} ${c.eligible ? "✓" : "✗"} (${c.why})`).join(" · ") });
      if (eligible.length) queueOffer(engine, x, eligible[0]);
      else Object.assign(x, { status: "needs_attention", statusText: "Nobody eligible: HR manager to decide" });
    });
  },

  calls: {
    offer: {
      step: "offer_calls",
      title: (w, call) => `${AGENTS.hr.name} calls ${CONTACTS[call.contact].name} (${CONTACTS[call.contact].role})`,
      brief(w, call) {
        const s = w.data.shift;
        const contact = CONTACTS[call.contact];
        return {
          instructions: agentBrief({
            agent: AGENTS.hr,
            contact,
            goal: `Offer an extra shift and record the answer. Accepting is voluntary: a no is completely fine.`,
            facts: [`Shift: ${s.role}, ${s.department}, ${s.dateLabel} from ${s.start} to ${s.end} (${s.hours} hours).`, `Pay: ${s.rate}.`, `Why: ${s.reason}.`, `Keys and uniform at the housekeeping office from 06:45; ${CONTACTS.housekeeping_supervisor.name} is the supervisor on duty.`],
            steps: [
              `Ask whether it is a good moment, then offer the shift with the date, times and pay in one turn.`,
              "Answer their questions from the facts; do not push if they hesitate.",
              "As soon as they answer, call record_shift_response.",
              "If they accept, say the confirmation is emailed right after the call.",
            ],
            rules: ["Never ask why someone is unavailable and never make them feel obliged."],
          }),
          tools: [RECORD_SHIFT, END_CALL],
        };
      },
      standIn(w, call) {
        const contact = CONTACTS[call.contact];
        const staff = STAFF.find((s) => s.contact === call.contact);
        return standInBrief({
          contact,
          greeting: `Hello, ${firstName(contact.name)} speaking.`,
          situation: `The hotel's AI HR agent calls you with an extra ${w.data.shift.role} shift on ${w.data.shift.dateLabel}, ${w.data.shift.start} to ${w.data.shift.end}.`,
          behaviour:
            staff?.standInAnswer === "decline"
              ? "Thank them, but politely decline: you have your daughter's school event tomorrow morning. Say you would be happy to help another day."
              : "Accept happily. Say you will be at the housekeeping office at quarter to seven, and ask whether the staff canteen is open for breakfast.",
        });
      },
      tools: {
        async record_shift_response(engine, w, call, args) {
          const accepted = args.accepted === true;
          const staff = STAFF.find((s) => s.id === call.data.staffId);
          await engine.update(w.id, (x) => {
            x.data.offers = [...x.data.offers.filter((o) => o.staffId !== staff.id), { staffId: staff.id, name: staff.name, accepted, notes: clip(args.notes, 200), reason: accepted ? null : clip(args.reason, 200), at: nowIso(), callId: call.id }];
            if (accepted) x.data.filledBy = { staffId: staff.id, name: staff.name, contact: call.contact };
            engine.step(x, "offer_calls", { status: accepted ? "done" : "running", detail: x.data.offers.map((o) => `${o.name}: ${o.accepted ? "accepted" : `declined${o.reason ? ` (${o.reason})` : ""}`}`).join(" · ") });
          });
          return {
            output: { ok: true, next: accepted ? "Thank them, say the confirmation is on its way by email, say goodbye and call end_call." : "Thank them warmly, say no problem at all, say goodbye and call end_call." },
            label: accepted ? `${staff.name} accepted the shift` : `${staff.name} declined`,
            detail: accepted ? (args.notes ?? null) : (args.reason ?? null),
            crm: accepted,
          };
        },
      },
      async after(engine, w, call) {
        if (w.data.filledBy) return confirm(engine, w.id);
        await engine.update(w.id, (x) => {
          // No answer counts as a decline so the next person is called.
          if (!x.data.offers.some((o) => o.staffId === call.data.staffId)) {
            const staff = STAFF.find((s) => s.id === call.data.staffId);
            x.data.offers.push({ staffId: staff.id, name: staff.name, accepted: false, reason: "no answer", at: nowIso(), callId: call.id });
          }
          const candidate = nextCandidate(x);
          if (candidate) queueOffer(engine, x, candidate);
          else {
            engine.step(x, "offer_calls", { status: "failed", detail: `${x.data.offers.map((o) => `${o.name}: declined`).join(" · ")} · nobody left to call` });
            Object.assign(x, { status: "needs_attention", statusText: "Everyone declined: HR manager to decide" });
          }
        });
      },
    },
  },

  async retry(engine, w) {
    if (w.status !== "needs_attention") return null;
    // The shortlist never ran (blocked by policy): run it now.
    if (!w.data.candidates.length) {
      this.onRelease(engine, w).catch((error) => console.error("[hr] shortlist failed:", error.message));
      return w;
    }
    return engine.update(w.id, (x) => {
      x.data.offers = [];
      const first = x.data.candidates.find((c) => c.eligible);
      if (first) queueOffer(engine, x, first);
    });
  },
};

async function confirm(engine, id) {
  let w = await engine.update(id, (x) => {
    Object.assign(x, { status: "working", statusText: `${AGENTS.hr.name} is updating the roster` });
    engine.step(x, "roster", { status: "done", detail: `${x.data.filledBy.name} rostered ${x.data.shift.dateLabel} ${x.data.shift.start}-${x.data.shift.end} (${x.data.shift.rate})` });
  });
  const s = w.data.shift;
  const person = CONTACTS[w.data.filledBy.contact];
  const offer = w.data.offers.find((o) => o.staffId === w.data.filledBy.staffId);
  const confirmation = await engine.email(id, {
    agentKey: "hr",
    to: person,
    kind: "shift_confirmation",
    subject: `Shift confirmed: ${s.role}, ${s.dateLabel} ${s.start}-${s.end}`,
    heading: "Your extra shift is confirmed",
    subheading: `${s.dateLabel} · ${s.start}-${s.end}`,
    blocks: [
      { type: "paragraph", text: `Dear ${firstName(person.name)}, thank you for helping the team at short notice. Here are the details we agreed on the phone.` },
      { type: "facts", rows: [["Role", `${s.role}, ${s.department}`], ["Date", s.dateLabel], ["Time", `${s.start}-${s.end} (${s.hours} hours)`], ["Pay", s.rate], ["Report to", `${CONTACTS.housekeeping_supervisor.name}, housekeeping office, from 06:45`], ["Your notes", offer?.notes]] },
      { type: "paragraph", text: `Reply to this email if anything changes. ${AGENTS.hr.name}, People & HR agent.` },
    ],
  });
  const notice = await engine.email(id, {
    agentKey: "hr",
    to: CONTACTS.housekeeping_supervisor,
    kind: "roster_update",
    subject: `Roster update: ${person.name} covers ${s.dateLabel} ${s.start}-${s.end}`,
    heading: "Shift covered",
    subheading: `${s.role} · ${s.dateLabel} · ${s.start}-${s.end}`,
    blocks: [
      { type: "paragraph", text: `Dear ${firstName(CONTACTS.housekeeping_supervisor.name)}, the gap on tomorrow's morning shift is covered.` },
      { type: "facts", rows: [["Covered by", `${person.name} (${person.role})`], ["Reason", s.reason], ["Calls made", w.data.offers.map((o) => `${o.name}: ${o.accepted ? "accepted" : "declined"}`).join(" · ")], ["Pay", s.rate]] },
      { type: "callout", tone: "info", title: "Roster rules applied", text: `Same role, not already rostered, within ${MAX_WEEKLY_HOURS} weekly hours, least overtime first. Cc: ${CONTACTS.hr_manager.name}, HR Manager.` },
    ],
  });
  await engine.update(id, (x) => {
    engine.step(x, "confirmation_email", emailStep(confirmation, `Shift confirmed with ${person.name} · by email`));
    engine.step(x, "supervisor_email", emailStep(notice, `${CONTACTS.housekeeping_supervisor.name} briefed · by email`));
    Object.assign(x, { status: "completed", statusText: `${person.name} covers ${s.dateLabel} ${s.start}-${s.end}` });
  });
}

export const shiftDefaults = () => ({ reason: `Occupancy is 92% at ${config.hotel.name} and one room attendant called in sick` });
