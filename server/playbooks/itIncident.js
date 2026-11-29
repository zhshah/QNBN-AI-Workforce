import { createHash } from "node:crypto";
import { crm } from "../crm.js";
import { hotelClock } from "../clock.js";
import { AGENTS, CONTACTS, guestContact } from "../personas.js";
import { agentBrief, addDetail, clip, CLOSED, emailStep, END_CALL, firstName, nowIso, standInBrief } from "./common.js";

const RECORD_ESCALATION = {
  type: "function",
  name: "record_escalation",
  description: "Record the on-call engineer's answer as soon as they accept or decline the escalation.",
  parameters: {
    type: "object",
    properties: {
      accepted: { type: "boolean" },
      plan: { type: "string", description: "What they will do, in English." },
      eta_minutes: { type: "integer", description: "Minutes until they are working on it or on site." },
    },
    required: ["accepted"],
  },
};

// Deterministic "telemetry" so every rehearsal tells the same story.
function diagnose(room) {
  const floor = String(room).slice(0, 2);
  const seed = createHash("sha256").update(`ap|${room}`).digest();
  return {
    accessPoint: `AP-${floor}-0${1 + (seed[0] % 3)}`,
    controller: "WLC-CORE-01",
    band: "2.4 GHz",
    channel: 6,
    clients: 58 + (seed[1] % 12),
    packetLoss: 34 + (seed[2] % 9),
    latencyMs: 180 + (seed[3] % 90),
    uplinkMbps: 12 + (seed[4] % 6),
    neighbourInterference: "high (conference hall event on the same floor)",
  };
}

function remediate(diagnostics) {
  return {
    actions: [
      `Restarted ${diagnostics.accessPoint} and cleared its session table`,
      "Steered the guest's devices to 5 GHz, channel 149",
      "Issued a complimentary premium bandwidth pass (100 Mbps, 72 h)",
    ],
    after: { band: "5 GHz", channel: 149, packetLoss: Math.max(6, Math.round(diagnostics.packetLoss / 3)), latencyMs: Math.round(diagnostics.latencyMs / 2) },
    voucher: `CGD-${diagnostics.accessPoint.slice(3).replace("-", "")}-PREMIUM`,
  };
}

export default {
  type: "it_incident",
  label: "Guest Wi-Fi incident",
  lead: "it",
  steps: [
    { key: "report", actor: "concierge", title: "Guest reported a Wi-Fi problem" },
    { key: "diagnostics", actor: "it", title: "Open an incident and run network diagnostics" },
    { key: "remediation", actor: "it", title: "Apply automated fixes" },
    { key: "escalation_call", actor: "it", title: "Escalate to the on-call network engineer" },
    { key: "incident_email", actor: "it", title: "File the incident with the IT service desk" },
    { key: "guest_email", actor: "concierge", title: "Give the guest a premium Wi-Fi pass" },
    { key: "booking", actor: "booking", title: "Log it on the booking in the CRM" },
  ],

  title: (w) => `Wi-Fi incident in room ${w.data.room} for ${w.guestName}`,

  async create(engine, { guest, conversationId, channel, issue }) {
    // More about the same Wi-Fi problem in one conversation (even after the work started) joins that incident.
    const existing = conversationId && engine.list().find((w) => w.type === this.type && w.sourceConversationId === conversationId && !CLOSED.has(w.status));
    if (existing) {
      return engine.update(existing.id, (w) => {
        const waiting = w.status === "waiting_handoff";
        const description = waiting ? issue.description : addDetail(w.data.issue.description, issue.description);
        w.data.issue = { ...(waiting ? issue : w.data.issue), description, urgency: issue.urgency === "urgent" ? "urgent" : (w.data.issue.urgency ?? issue.urgency), label: "Wi-Fi" };
        engine.step(w, "report", { status: "done", detail: `Room ${guest.booking.roomNumber}: ${description}` });
      });
    }
    return engine.create(this, {
      guestId: guest.id,
      guestName: guest.fullName,
      sourceConversationId: conversationId,
      sourceChannel: channel,
      data: { room: guest.booking.roomNumber, issue: { ...issue, label: "Wi-Fi" }, incident: null, escalation: null },
      steps: { report: { status: "done", detail: `Room ${guest.booking.roomNumber}: ${issue.description}` }, diagnostics: { status: "waiting", detail: `${AGENTS.it.name} starts as soon as the guest conversation ends` } },
    });
  },

  async onRelease(engine, w) {
    await engine.update(w.id, (x) => {
      Object.assign(x, { status: "working", statusText: `${AGENTS.it.name} is running diagnostics` });
      engine.step(x, "diagnostics", { status: "running", detail: "Querying the wireless controller and the room's access point…" });
    });
    await engine.pause(2500);
    const diagnostics = diagnose(w.data.room);
    await engine.update(w.id, (x) => {
      const sequence = engine.list().filter((y) => y.data?.incident).length + 1;
      x.data.incident = { number: `INC-${new Date().getFullYear()}-${String(sequence).padStart(5, "0")}`, severity: "Sev 3", category: "Guest Wi-Fi", openedAt: nowIso(), openedClock: hotelClock.hhmm(), openedBy: `${AGENTS.it.name}, IT Admin agent`, diagnostics, remediation: null, status: "Investigating" };
      engine.step(x, "diagnostics", { status: "done", detail: `${x.data.incident.number} · ${diagnostics.accessPoint} on ${diagnostics.band} ch ${diagnostics.channel}: ${diagnostics.packetLoss}% packet loss, ${diagnostics.latencyMs} ms, ${diagnostics.clients} clients` });
      engine.step(x, "remediation", { status: "running", detail: "Restarting the access point and steering the guest to 5 GHz…" });
      x.statusText = `${AGENTS.it.name} is applying fixes`;
    });
    await engine.pause(2500);
    const remediation = remediate(diagnostics);
    await engine.update(w.id, (x) => {
      x.data.incident.remediation = remediation;
      x.data.incident.status = "Mitigated";
      engine.step(x, "remediation", { status: "done", detail: `Packet loss ${diagnostics.packetLoss}% → ${remediation.after.packetLoss}% · premium pass issued · interference persists, escalating` });
      engine.addCall(x, { purpose: "escalate", agent: "it", contact: "it_oncall", status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.it.name} will call ${CONTACTS.it_oncall.name}` });
      engine.step(x, "escalation_call", { status: "waiting", detail: `Ready: ${AGENTS.it.name} will call ${CONTACTS.it_oncall.name}, ${CONTACTS.it_oncall.role}` });
    });
  },

  calls: {
    escalate: {
      step: "escalation_call",
      title: () => `${AGENTS.it.name} calls ${CONTACTS.it_oncall.name} (${CONTACTS.it_oncall.role})`,
      brief(w) {
        const { incident: inc, room } = w.data;
        const d = inc.diagnostics;
        const r = inc.remediation;
        return {
          instructions: agentBrief({
            agent: AGENTS.it,
            contact: CONTACTS.it_oncall,
            goal: "Escalate a guest Wi-Fi incident that automation could only partly fix, and agree the engineer's plan.",
            facts: [
              `Incident ${inc.number} (${inc.severity}): a ${crm.get(w.guestId)?.loyalty.tier ?? ""} guest in room ${room} reported: ${w.data.issue.description}`,
              `Diagnostics: ${d.accessPoint} on ${d.band} channel ${d.channel}, ${d.clients} clients, ${d.packetLoss}% packet loss, ${d.latencyMs} ms latency; interference ${d.neighbourInterference}.`,
              `Automated fixes: ${r.actions.join("; ")}. Packet loss now ${r.after.packetLoss}% on 5 GHz channel ${r.after.channel}.`,
            ],
            steps: [
              "Summarise the incident, diagnostics and what automation already did in one turn, then ask whether they will take it and what they plan.",
              "As soon as they answer, call record_escalation.",
              `Tell them the incident report is emailed to the service desk right after the call and that ${AGENTS.concierge.name} sends the guest the premium pass.`,
            ],
          }),
          tools: [RECORD_ESCALATION, END_CALL],
        };
      },
      standIn(w) {
        const { incident: inc } = w.data;
        return standInBrief({
          contact: CONTACTS.it_oncall,
          greeting: `${firstName(CONTACTS.it_oncall.name)} here, IT on-call.`,
          situation: `The hotel's AI IT agent escalates incident ${inc.number}: congested Wi-Fi access point ${inc.diagnostics.accessPoint}.`,
          behaviour: "Accept the escalation. Say you will re-plan the channels on the wireless controller remotely within 15 minutes and schedule a site survey of that floor tomorrow morning. Ask them to keep the guest on the premium pass.",
        });
      },
      tools: {
        async record_escalation(engine, w, call, args) {
          const accepted = args.accepted === true;
          const engineer = CONTACTS.it_oncall.name;
          await engine.update(w.id, (x) => {
            x.data.escalation = { accepted, plan: clip(args.plan, 240), etaMinutes: Number(args.eta_minutes) || null, engineer, at: nowIso(), clock: hotelClock.hhmm() };
            x.data.incident.status = accepted ? "Escalated · engineer assigned" : "Escalation pending";
            x.data.incident.assignee = accepted ? engineer : null;
            engine.step(x, "escalation_call", { status: accepted ? "done" : "failed", detail: accepted ? `${engineer} took it${x.data.escalation.plan ? `: ${x.data.escalation.plan}` : ""}` : `${engineer} could not take it` });
          });
          return {
            output: { ok: true, next: "Thank them, say the incident report is on its way, say goodbye and call end_call." },
            label: accepted ? `${engineer} took ${w.data.incident.number}` : `${engineer} could not take it`,
            detail: args.plan ?? null,
          };
        },
      },
      async after(engine, w) {
        const inc = w.data.incident;
        const esc = w.data.escalation;
        await engine.update(w.id, (x) => {
          if (!esc) engine.step(x, "escalation_call", { status: "failed", detail: "No answer from the on-call engineer; the service desk is notified by email" });
          Object.assign(x, { status: "working", statusText: "Emailing the incident report" });
          engine.step(x, "incident_email", { status: "running", detail: "Sending the email…" });
        });
        const d = inc.diagnostics;
        const r = inc.remediation;
        const report = await engine.email(w.id, {
          agentKey: "it",
          to: CONTACTS.it_servicedesk,
          kind: "incident_report",
          subject: `${inc.number} · ${inc.severity} · guest Wi-Fi, room ${w.data.room} · ${esc?.accepted ? `assigned to ${esc.engineer}` : "unassigned"}`,
          heading: `Incident ${inc.number}`,
          subheading: `${inc.severity} · ${inc.category} · ${inc.status}`,
          blocks: [
            { type: "facts", rows: [["Room", w.data.room], ["Guest", w.guestName], ["Reported", w.data.issue.description], ["Access point", `${d.accessPoint} via ${d.controller}`], ["Before", `${d.band} ch ${d.channel} · ${d.packetLoss}% loss · ${d.latencyMs} ms · ${d.clients} clients`], ["After automation", `${r.after.band} ch ${r.after.channel} · ${r.after.packetLoss}% loss · ${r.after.latencyMs} ms`], ["Interference", d.neighbourInterference], ["Assigned to", esc?.accepted ? esc.engineer : "Unassigned"], ["Engineer's plan", esc?.plan]] },
            { type: "list", title: "Automated actions", items: r.actions },
            { type: "callout", tone: esc?.accepted ? "ok" : "warn", title: esc?.accepted ? "Escalated by phone and accepted" : "Escalation not accepted: needs a person", text: `Raised by ${AGENTS.it.name}, the IT Admin agent.` },
          ],
        });
        const guest = crm.get(w.guestId);
        const guestEmail = await engine.email(w.id, {
          agentKey: "concierge",
          to: guestContact(guest),
          kind: "guest_update",
          subject: "Your premium Wi-Fi pass - with our apologies",
          heading: "Your premium Wi-Fi pass",
          subheading: `Room ${w.data.room}`,
          blocks: [
            { type: "paragraph", text: `Dear ${w.guestName}, thank you for letting us know about the Wi-Fi. Our IT team has moved your devices to a faster network and our engineer ${esc?.accepted ? "is improving the coverage on your floor" : "will look at your floor's coverage"}.` },
            { type: "facts", rows: [["Network", "AlThuraya-Premium"], ["Access code", r.voucher], ["Speed", "Up to 100 Mbps"], ["Valid for", "72 hours, complimentary"]] },
            { type: "paragraph", text: `If anything is still slow, just reply or call us. ${AGENTS.concierge.name}, your AI concierge.` },
          ],
        });
        await engine.update(w.id, (x) => {
      engine.step(x, "incident_email", emailStep(report, `Incident filed with ${report.to?.name ?? report.deliveredTo} · by email`));
      engine.step(x, "guest_email", emailStep(guestEmail, `Premium pass ${r.voucher} issued · guest notified by email`));
          engine.step(x, "booking", { status: "done", detail: `${inc.number} logged on the booking` });
          Object.assign(x, { status: "completed", statusText: `${inc.number} ${esc?.accepted ? `with ${esc.engineer}` : "sent to the service desk"} · guest has a premium pass` });
        });
        await crm.update(
          w.guestId,
          (g) => {
            g.requests = [...g.requests.filter((x) => x.workflowId !== w.id), { id: `R-${inc.number.slice(-5)}`, category: "technology", details: `Wi-Fi: ${w.data.issue.description}`, time: null, status: `premium pass ${r.voucher} · ${esc?.accepted ? `engineer ${esc.engineer} on it` : "service desk notified"}`, source: "AI agent (IT)", workflowId: w.id, incident: inc.number, createdAt: nowIso() }];
          },
          "AI agent (IT)",
        );
      },
    },
  },

  async retry(engine, w) {
    if (w.status !== "needs_attention") return null;
    return engine.update(w.id, (x) => {
      engine.addCall(x, { purpose: "escalate", agent: "it", contact: "it_oncall", status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.it.name} will call ${CONTACTS.it_oncall.name} again` });
    });
  },
};
