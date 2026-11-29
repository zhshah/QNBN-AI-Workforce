import { crm } from "../crm.js";
import { hhmm, hotelClock } from "../clock.js";
import { AGENTS, CONTACTS, guestContact } from "../personas.js";
import { agentBrief, addDetail, clip, CLOSED, emailStep, END_CALL, firstName, newId, nowIso, standInBrief } from "./common.js";

export const ISSUE_TYPES = {
  air_conditioning: { trade: "HVAC", label: "Air conditioning", asset: (room) => `Fan coil unit FCU-${room}`, lastService: 42 },
  plumbing: { trade: "Plumbing", label: "Plumbing", asset: (room) => `Bathroom fixtures, room ${room}`, lastService: 67 },
  electrical: { trade: "Electrical", label: "Electrical / lighting", asset: (room) => `Lighting circuit L-${room}`, lastService: 120 },
  tv: { trade: "Audio-visual", label: "TV / entertainment", asset: (room) => `Smart TV TV-${room}`, lastService: 30 },
  door_lock: { trade: "Security & locks", label: "Door lock", asset: (room) => `RFID lock LK-${room}`, lastService: 88 },
  other_maintenance: { trade: "General maintenance", label: "Maintenance", asset: (room) => `Room ${room}`, lastService: 50 },
};

const RECORD_DISPATCH = {
  type: "function",
  name: "record_dispatch",
  description: "Record the engineer's answer as soon as they accept or cannot take the job, with their ETA in minutes.",
  parameters: {
    type: "object",
    properties: {
      accepted: { type: "boolean" },
      eta_minutes: { type: "integer", description: "Minutes until they reach the room." },
      notes: { type: "string", description: "Anything else they said (parts, plan), in English." },
      reason: { type: "string", description: "Why they cannot take it, if not accepted." },
    },
    required: ["accepted"],
  },
};

const RECORD_GUEST_ACK = {
  type: "function",
  name: "record_guest_update",
  description: "Record that the guest has heard the update, plus anything they asked for.",
  parameters: {
    type: "object",
    properties: {
      guest_ok: { type: "boolean", description: "False if the guest is unhappy and wants a manager." },
      notes: { type: "string", description: "Their requests (e.g. 'will be out, engineer may enter'), in English." },
    },
    required: ["guest_ok"],
  },
};

// A problem a colleague reported for a room has no guest to call back or booking to log it on.
const GUEST_STEPS = new Set(["guest_call", "booking"]);
const reporterOf = (w) => w.startedBy?.name ?? "a colleague";

export default {
  type: "maintenance",
  label: "Room maintenance",
  lead: "operations",
  steps: [
    { key: "report", actor: "concierge", title: "Guest reported a problem in the room" },
    { key: "work_order", actor: "operations", title: "Raise a work order and set the priority" },
    { key: "dispatch_call", actor: "operations", title: "Assign the job to the duty engineer" },
    { key: "work_order_email", actor: "operations", title: "Issue the work order to Engineering" },
    { key: "guest_call", actor: "concierge", title: "Update the guest with the engineer's ETA" },
    { key: "booking", actor: "booking", title: "Log it on the booking in the CRM" },
  ],

  title: (w) => `${w.data.issue.label} in room ${w.data.room}${w.guestName ? ` for ${w.guestName}` : ""}`,

  /** A guest's problem in their room, or (`room` without `guest`) one a colleague reported: then nobody is called back. */
  async create(engine, { guest = null, room: reported = null, conversationId = null, channel = null, issue }) {
    const type = ISSUE_TYPES[issue.category] ?? ISSUE_TYPES.other_maintenance;
    const room = guest?.booking.roomNumber ?? reported;
    // The same fault reported again in one conversation (a retried tool call, or more detail in a chat after the work
    // started) joins that mission: one work order, one engineer.
    const existing = conversationId && engine.list().find((w) => w.type === this.type && w.sourceConversationId === conversationId && !CLOSED.has(w.status) && w.data.issue.category === issue.category);
    if (existing) {
      return engine.update(existing.id, (w) => {
        const waiting = w.status === "waiting_handoff";
        const description = waiting ? issue.description : addDetail(w.data.issue.description, issue.description);
        w.data.issue = { ...(waiting ? issue : w.data.issue), description, urgency: issue.urgency === "urgent" ? "urgent" : (w.data.issue.urgency ?? issue.urgency), label: type.label, trade: type.trade };
        engine.step(w, "report", { status: "done", detail: `Room ${room}: ${description}` });
      });
    }
    const playbook = guest ? this : { ...this, steps: this.steps.filter((s) => !GUEST_STEPS.has(s.key)).map((s) => (s.key === "report" ? { ...s, actor: "operations", title: "A colleague reported a problem in the room" } : s)) };
    return engine.create(playbook, {
      guestId: guest?.id ?? null,
      guestName: guest?.fullName ?? null,
      sourceConversationId: conversationId,
      sourceChannel: channel,
      data: { room, issue: { ...issue, label: type.label, trade: type.trade }, workOrder: null, dispatch: null },
      steps: { report: { status: "done", detail: `Room ${room}: ${issue.description}` }, work_order: { status: "waiting", detail: `${AGENTS.operations.name} starts as soon as the guest conversation ends` } },
    });
  },

  /** Runs when the guest conversation has ended (or at once for missions started in the app). */
  async onRelease(engine, w) {
    await engine.update(w.id, (x) => {
      Object.assign(x, { status: "working", statusText: `${AGENTS.operations.name} is raising the work order` });
      engine.step(x, "work_order", { status: "running", detail: "Checking the room, asset history and open jobs…" });
    });
    await engine.pause(2200);
    const guest = crm.get(w.guestId);
    const type = ISSUE_TYPES[w.data.issue.category] ?? ISSUE_TYPES.other_maintenance;
    const vip = ["Platinum", "Gold"].includes(guest?.loyalty.tier);
    const urgent = w.data.issue.urgency === "urgent" || (vip && ["air_conditioning", "plumbing", "door_lock"].includes(w.data.issue.category));
    await engine.update(w.id, (x) => {
      const sequence = engine.list().filter((y) => y.data?.workOrder).length + 1;
      x.data.workOrder = {
        number: `WO-${new Date().getFullYear()}-${String(sequence).padStart(5, "0")}`,
        priority: urgent ? "P1" : "P2",
        slaMinutes: urgent ? 30 : 120,
        trade: type.trade,
        asset: type.asset(x.data.room),
        lastServiceDays: type.lastService,
        roomStatus: w.guestId ? "Occupied" : `Reported by ${reporterOf(w)}`,
        guestTier: w.guestId ? (guest?.loyalty.tier ?? "Member") : null,
        raisedAt: nowIso(),
        raisedClock: hotelClock.hhmm(),
        dueClock: hhmm(hotelClock.minutes() + (urgent ? 30 : 120)),
        raisedBy: `${AGENTS.operations.name}, Operations agent`,
        status: "Open",
      };
      const wo = x.data.workOrder;
      engine.step(x, "work_order", { status: "done", detail: `${wo.number} · ${wo.priority} (${wo.slaMinutes} min SLA) · ${wo.trade} · ${wo.asset}` });
      engine.addCall(x, { purpose: "dispatch", agent: "operations", contact: "duty_engineer", status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.operations.name} will call ${CONTACTS.duty_engineer.name}` });
      engine.step(x, "dispatch_call", { status: "waiting", detail: `Ready: ${AGENTS.operations.name} will call ${CONTACTS.duty_engineer.name}, ${CONTACTS.duty_engineer.role}` });
    });
  },

  calls: {
    dispatch: {
      step: "dispatch_call",
      title: () => `${AGENTS.operations.name} calls ${CONTACTS.duty_engineer.name} (${CONTACTS.duty_engineer.role})`,
      brief(w) {
        const { workOrder: wo, issue, room } = w.data;
        return {
          instructions: agentBrief({
            agent: AGENTS.operations,
            contact: CONTACTS.duty_engineer,
            goal: `Dispatch the duty engineer to fix ${w.guestId ? "a guest's" : `room ${room}'s`} ${issue.label.toLowerCase()} problem within the SLA.`,
            facts: [
              `Work order ${wo.number}, priority ${wo.priority} (${wo.slaMinutes}-minute SLA), trade ${wo.trade}.`,
              w.guestId ? `Room ${room}, occupied by a ${wo.guestTier} guest (${w.guestName}).` : `Room ${room}: reported by ${reporterOf(w)}, a colleague (no guest to call back).`,
              `Problem reported${w.guestId ? " by the guest" : ""}: ${issue.description}`,
              `Asset: ${wo.asset}, last serviced ${wo.lastServiceDays} days ago.`,
            ],
            steps: [
              "Give the work order, room, problem, priority and SLA in one turn, then ask whether they can attend and their ETA in minutes.",
              "As soon as they answer, call record_dispatch.",
              w.guestId ? `Tell them the work order is emailed to Engineering right after the call, and that ${AGENTS.concierge.name} will let the guest know the ETA.` : "Tell them the work order is emailed to Engineering right after the call.",
            ],
          }),
          tools: [RECORD_DISPATCH, END_CALL],
        };
      },
      standIn(w) {
        const { workOrder: wo, room, issue } = w.data;
        return standInBrief({
          contact: CONTACTS.duty_engineer,
          greeting: `${firstName(CONTACTS.duty_engineer.name)} speaking, engineering.`,
          situation: `The hotel's AI operations agent calls to dispatch you: work order ${wo.number}, ${issue.label.toLowerCase()} problem in room ${room}, priority ${wo.priority}.`,
          behaviour: "Accept the job. Say you can be in the room in about 20 minutes and will bring a spare thermostat and filters. Ask whether the guest is in the room.",
        });
      },
      tools: {
        async record_dispatch(engine, w, call, args) {
          const accepted = args.accepted === true;
          const eta = Math.round(Number(args.eta_minutes));
          if (accepted && !(eta > 0 && eta < 600)) return { output: { error: "Ask for their ETA in minutes, then record it." }, label: "Dispatch needs an ETA" };
          const engineer = CONTACTS.duty_engineer.name;
          await engine.update(w.id, (x) => {
            x.data.dispatch = { accepted, etaMinutes: accepted ? eta : null, arriveBy: accepted ? hhmm(hotelClock.minutes() + eta) : null, notes: clip(args.notes, 200), reason: accepted ? null : clip(args.reason, 200), engineer, at: nowIso(), clock: hotelClock.hhmm() };
            if (x.data.workOrder) x.data.workOrder.status = accepted ? "Dispatched" : "Unassigned";
            x.statusText = accepted ? `${engineer} is on the way · ETA ${eta} min` : `${engineer} cannot attend`;
            engine.step(x, "dispatch_call", { status: accepted ? "done" : "failed", detail: accepted ? `${engineer} accepted · ETA ${eta} min (by ${x.data.dispatch.arriveBy})${x.data.dispatch.notes ? ` · ${x.data.dispatch.notes}` : ""}` : `${engineer} cannot attend: ${x.data.dispatch.reason ?? "not available"}` });
          });
          return {
            output: { ok: true, next: w.guestId ? `Thank them, say the work order is on its way by email and ${AGENTS.concierge.name} will update the guest, then say goodbye.` : "Thank them, say the work order is on its way by email, then say goodbye." },
            label: accepted ? `${engineer} dispatched · ETA ${eta} min` : `${engineer} cannot attend`,
            detail: args.notes ?? args.reason ?? null,
            crm: accepted,
          };
        },
      },
      async after(engine, w) {
        const d = w.data.dispatch;
        if (!d?.accepted) {
          await engine.update(w.id, (x) => {
            Object.assign(x, { status: "needs_attention", statusText: d ? "The engineer could not attend · retry or escalate" : "No answer from engineering · retry" });
            if (!d) engine.step(x, "dispatch_call", { status: "failed", detail: "The call ended without a dispatch; retry the call." });
          });
          return;
        }
        const wo = w.data.workOrder;
        await engine.update(w.id, (x) => {
          Object.assign(x, { status: "working", statusText: "Emailing the work order" });
          engine.step(x, "work_order_email", { status: "running", detail: "Sending the email…" });
        });
        const email = await engine.email(w.id, {
          agentKey: "operations",
          to: CONTACTS.engineering_team,
          kind: "work_order",
          subject: `${wo.priority} work order ${wo.number} · room ${w.data.room} · ${w.data.issue.label}`,
          heading: `Work order ${wo.number}`,
          subheading: `${wo.priority} · ${wo.slaMinutes}-minute SLA · ${wo.trade}`,
          blocks: [
            { type: "facts", rows: [["Room", w.guestId ? `${w.data.room} (occupied)` : w.data.room], w.guestId ? ["Guest", `${w.guestName} · ${wo.guestTier}`] : ["Reported by", reporterOf(w)], ["Problem", w.data.issue.description], ["Asset", `${wo.asset} · last serviced ${wo.lastServiceDays} days ago`], ["Assigned to", `${d.engineer} (${CONTACTS.duty_engineer.role})`], ["ETA", `${d.etaMinutes} minutes (by ${d.arriveBy})`], ["Engineer's notes", d.notes]] },
            { type: "callout", tone: wo.priority === "P1" ? "warn" : "info", title: `${wo.priority}: respond within ${wo.slaMinutes} minutes`, text: `Dispatched by phone by ${AGENTS.operations.name}. ${w.guestId ? `${AGENTS.concierge.name} is calling the guest with the ETA.` : `Reported by ${reporterOf(w)}: no guest to call back.`}` },
          ],
        });
        if (!w.guestId) {
          await engine.update(w.id, (x) => {
            engine.step(x, "work_order_email", emailStep(email, `Work order issued to ${email.to?.name ?? email.deliveredTo} · Engineering notified by email`));
            Object.assign(x, { status: "completed", statusText: `${wo.number} dispatched · ${d.engineer} arriving by ${d.arriveBy}` });
          });
          return;
        }
        await engine.update(w.id, (x) => {
          engine.step(x, "work_order_email", emailStep(email, `Work order issued to ${email.to?.name ?? email.deliveredTo} · Engineering notified by email`));
          engine.addCall(x, { purpose: "guest_update", agent: "concierge", contact: `guest:${x.guestId}`, status: "queued" });
          Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.concierge.name} will call ${x.guestName} back with the ETA` });
          engine.step(x, "guest_call", { status: "waiting", detail: `Ready: ${AGENTS.concierge.name} will call the guest` });
        });
        await crm.update(
          w.guestId,
          (g) => {
            g.requests = [...g.requests.filter((r) => r.workflowId !== w.id), { id: newId("R"), category: "maintenance", details: `${w.data.issue.label}: ${w.data.issue.description}`, time: null, status: `engineer dispatched · ETA ${d.etaMinutes} min`, source: "AI agent (operations)", workflowId: w.id, workOrder: wo.number, createdAt: nowIso() }];
          },
          "AI agent (operations)",
        );
      },
    },

    guest_update: {
      step: "guest_call",
      title: (w) => `${AGENTS.concierge.name} calls ${w.guestName} back`,
      brief(w) {
        const d = w.data.dispatch;
        return {
          instructions: agentBrief({
            agent: AGENTS.concierge,
            contact: guestContact(crm.get(w.guestId)),
            goal: "Call the guest back with the repair update and make sure they are comfortable.",
            facts: [`The guest reported: ${w.data.issue.description} (room ${w.data.room}).`, `Work order ${w.data.workOrder.number}; ${d.engineer}, our duty engineer, arrives in about ${d.etaMinutes} minutes (by ${d.arriveBy}).`, d.notes && `Engineer's notes: ${d.notes}`],
            steps: [
              "Apologise briefly for the inconvenience and give the update in one turn: who is coming and when.",
              "Ask whether the engineer may enter if they are out, and whether they need anything meanwhile (for example a fan or a room move).",
              "Call record_guest_update with what they said.",
            ],
            rules: ["Speak the guest's language (English unless they speak Arabic)."],
          }),
          tools: [RECORD_GUEST_ACK, END_CALL],
        };
      },
      standIn(w) {
        return standInBrief({
          contact: { ...guestContact(crm.get(w.guestId)), role: "a guest staying in room " + w.data.room },
          greeting: "Hello?",
          situation: `Earlier you told the hotel's concierge: ${w.data.issue.description}. Now the hotel calls you back.`,
          behaviour: "Be pleased with the quick response. Say you will be in the room for the next hour and ask for extra bottled water meanwhile.",
        });
      },
      tools: {
        async record_guest_update(engine, w, call, args) {
          await engine.update(w.id, (x) => {
            x.data.guestUpdate = { ok: args.guest_ok !== false, notes: clip(args.notes, 200), at: nowIso() };
            engine.step(x, "guest_call", { status: "done", detail: `Guest informed of the ETA${x.data.guestUpdate.notes ? ` · ${x.data.guestUpdate.notes}` : ""}` });
          });
          return { output: { ok: true, next: "Thank them warmly, say goodbye and call end_call." }, label: "Guest informed of the ETA", detail: args.notes ?? null };
        },
      },
      async after(engine, w) {
        const done = w.data.guestUpdate;
        await engine.update(w.id, (x) => {
          if (!done) engine.step(x, "guest_call", { status: "failed", detail: "The guest did not answer; the update is on their booking" });
          engine.step(x, "booking", { status: "done", detail: `${x.data.workOrder.number} logged on the booking · ${x.data.dispatch.engineer} arriving by ${x.data.dispatch.arriveBy}` });
          Object.assign(x, { status: "completed", statusText: `${x.data.workOrder.number} dispatched · guest ${done ? "informed" : "not reached"}` });
        });
        if (done?.notes) {
          await crm.update(
            w.guestId,
            (g) => {
              const request = g.requests.find((r) => r.workflowId === w.id);
              if (request) request.details = `${request.details} · guest: ${done.notes}`;
            },
            "AI agent (concierge)",
          );
        }
      },
    },
  },

  async retry(engine, w) {
    if (w.status !== "needs_attention") return null;
    return engine.update(w.id, (x) => {
      engine.addCall(x, { purpose: "dispatch", agent: "operations", contact: "duty_engineer", status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.operations.name} will call engineering again` });
      engine.step(x, "dispatch_call", { status: "waiting", detail: `Ready: ${AGENTS.operations.name} will call ${CONTACTS.duty_engineer.name}` });
    });
  },
};
