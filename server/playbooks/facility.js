import { hotelClock } from "../clock.js";
import { AGENTS, CONTACTS } from "../personas.js";
import { agentBrief, clip, emailStep, END_CALL, firstName, nowIso, standInBrief } from "./common.js";

const RECORD_SCHEDULE = {
  type: "function",
  name: "record_schedule",
  description: "Record the engineer's answer as soon as they accept the job or propose another time.",
  parameters: {
    type: "object",
    properties: {
      accepted: { type: "boolean" },
      window: { type: "string", description: "The agreed time window, for example 'tonight 02:00-05:00'." },
      notes: { type: "string", description: "What they will do or bring, or what they asked for, in English." },
    },
    required: ["accepted"],
  },
};

const qar = (amount) => `QAR ${Math.round(amount).toLocaleString("en-US")}`;
const sequence = (engine, field) => engine.list().filter((y) => y.data?.[field]).length + 1;
const year = () => new Date().getFullYear();

/**
 * Predictive maintenance from the digital twin: the AI found something in the IoT telemetry (a wearing bearing, low
 * diesel, a leak, a congested access point, an energy saving). The lead agent raises the work order, Finance orders
 * the parts or fuel, the agent phones the engineer to agree the window, and the plan is emailed to the team. Energy
 * optimisations are applied straight to the building management system.
 */
const playbook = {
  type: "facility_maintenance",
  label: "Predictive maintenance",
  lead: "operations",
  steps: [
    { key: "detect", actor: "operations", title: "AI spots it in the IoT sensor data" },
    { key: "work_order", actor: "operations", title: "Raise a predictive work order" },
    { key: "po_draft", actor: "finance", title: "Order the parts or fuel" },
    { key: "engineer_call", actor: "operations", title: "Agree the work window with the engineer" },
    { key: "bms_change", actor: "operations", title: "Apply the change in the building management system" },
    { key: "work_order_email", actor: "operations", title: "Issue the plan to the team" },
    { key: "monitor", actor: "operations", title: "Watch the sensors for the effect" },
  ],

  title: (w) => w.data.insight.title,

  async create(engine, { insight, trigger = "iot" }) {
    const lead = AGENTS[insight.agent] ? insight.agent : "operations";
    const kind = insight.action.kind;
    const optimise = kind === "optimize";
    // The lead agent (Operations, or IT for the network) owns the steps Operations owns by default.
    const steps = playbook.steps.map((s) => ({ ...s, actor: s.actor === "operations" ? lead : s.actor }));
    const skip = { status: "skipped" };
    return engine.create(
      { ...playbook, steps },
      {
        lead,
        trigger: insight.trigger ?? trigger,
        data: { insightId: insight.id, insight, kind, raisedAt: nowIso(), raisedClock: hotelClock.hhmm(), workOrder: null, po: null, schedule: null, change: null },
        steps: {
          detect: { status: "done", detail: `${insight.evidence[0]} · ${Math.round(insight.confidence * 100)}% confidence` },
          ...(optimise ? { work_order: skip, engineer_call: skip } : { bms_change: skip }),
          ...(optimise || !insight.action.costQar ? { po_draft: skip } : {}),
        },
      },
    );
  },

  async onRelease(engine, w) {
    const { insight } = w.data;
    const agent = AGENTS[w.lead];
    if (w.data.kind === "optimize") {
      const gate = await engine.permitted(w.id, { agent: w.lead, op: "bms.control", what: `apply “${clip(insight.recommendation, 120)}” in the building management system`, step: "bms_change" });
      if (!gate.ok) return engine.update(w.id, (x) => void (x.status = "needs_attention"));
      await engine.update(w.id, (x) => {
        Object.assign(x, { status: "working", statusText: `${agent.name} is applying it in the building management system` });
        engine.step(x, "bms_change", { status: "running", detail: `${insight.action.parts}…` });
      });
      await engine.pause(2500);
      await engine.update(w.id, (x) => {
        x.data.change = { system: "Building management system (BMS)", change: insight.recommendation, appliedBy: `${agent.name}, ${agent.title}`, at: nowIso(), clock: hotelClock.hhmm() };
        engine.step(x, "bms_change", { status: "done", detail: insight.recommendation });
      });
      return playbook.report(engine, w.id);
    }
    await engine.update(w.id, (x) => {
      Object.assign(x, { status: "working", statusText: `${agent.name} is raising the work order` });
      engine.step(x, "work_order", { status: "running", detail: "Creating it in the maintenance system…" });
    });
    await engine.pause(2000);
    await engine.update(w.id, (x) => {
      const n = sequence(engine, "workOrder");
      const priority = insight.severity === "high" ? "P1" : insight.severity === "medium" ? "P2" : "P3";
      x.data.workOrder = { number: `WO-${year()}-${String(7300 + n).padStart(5, "0")}`, type: "Predictive", priority, trade: insight.action.trade, window: insight.action.window, raisedAt: nowIso(), raisedClock: hotelClock.hhmm(), raisedBy: `${agent.name}, ${agent.title}`, status: "Open" };
      engine.step(x, "work_order", { status: "done", detail: `${x.data.workOrder.number} · ${priority} · ${insight.action.trade} · ${insight.action.window}` });
    });
    const latest = engine.get(w.id);
    const order = latest.steps.find((s) => s.key === "po_draft")?.status !== "skipped";
    const what = `order ${insight.action.parts} (${qar(insight.action.costQar)}) from ${insight.action.vendor ?? "the approved supplier"}`;
    if (order && (await engine.permitted(w.id, { agent: "finance", op: "po.request", amount: insight.action.costQar, what, step: "po_draft" })).ok) {
      await engine.update(w.id, (x) => {
        x.statusText = `${AGENTS.finance.name} is ordering ${insight.action.kind === "fuel" ? "the fuel" : "the parts"}`;
        engine.step(x, "po_draft", { status: "running", detail: `Checking the ${insight.action.vendor ?? "supplier"} contract and the facilities budget…` });
      });
      await engine.pause(2000);
      await engine.update(w.id, (x) => {
        const n = sequence(engine, "po");
        const total = insight.action.costQar;
        x.data.po = {
          number: `PO-${year()}-${String(4100 + n).padStart(5, "0")}`,
          vendor: insight.action.vendor ?? "Approved supplier",
          lines: [{ description: insight.action.parts, quantity: 1, unitPrice: total }],
          total,
          approval: { by: "Facilities budget (pre-approved contract)", via: "policy", atLabel: hotelClock.hhmm(), rejected: false },
          draftedBy: `${AGENTS.finance.name}, ${AGENTS.finance.title}`,
        };
        engine.step(x, "po_draft", { status: "done", detail: `${x.data.po.number} · ${qar(total)} · ${x.data.po.vendor} · within the pre-approved contract` });
      });
    }
    const contact = CONTACTS[insight.contact];
    await engine.update(w.id, (x) => {
      engine.addCall(x, { purpose: "schedule", agent: x.lead, contact: insight.contact, status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${agent.name} will call ${contact.name}` });
      engine.step(x, "engineer_call", { status: "waiting", detail: `Ready: ${agent.name} will call ${contact.name}, ${contact.role}` });
    });
  },

  calls: {
    schedule: {
      step: "engineer_call",
      title: (w) => `${AGENTS[w.lead].name} calls ${CONTACTS[w.data.insight.contact].name} (${CONTACTS[w.data.insight.contact].role})`,
      brief(w) {
        const { insight, workOrder: wo, po } = w.data;
        const contact = CONTACTS[insight.contact];
        return {
          instructions: agentBrief({
            agent: AGENTS[w.lead],
            contact,
            goal: "Agree when the engineer does a predictive-maintenance job that the hotel's AI found in the IoT sensor data, before it becomes a breakdown.",
            facts: [
              `${insight.title} (${insight.category}, ${insight.severity} priority, ${Math.round(insight.confidence * 100)}% confidence).`,
              `What the sensors show: ${insight.evidence.join("; ")}.`,
              `Prediction: ${insight.prediction}`,
              `Recommended: ${insight.recommendation}`,
              wo ? `Work order ${wo.number} (${wo.priority}, ${wo.trade}), proposed window: ${wo.window}.` : null,
              po ? `${AGENTS.finance.name} already ordered ${insight.action.parts} from ${po.vendor} (${po.number}, ${qar(po.total)}).` : null,
            ],
            steps: [
              "In one turn: say what the sensors show, what the AI predicts and the proposed window. Ask whether they can do it then.",
              "As soon as they answer, call record_schedule with the agreed window and anything they need.",
              "Tell them the work order with the sensor data is emailed to them right after the call and that you keep watching the sensors in the digital twin.",
            ],
          }),
          tools: [RECORD_SCHEDULE, END_CALL],
        };
      },
      standIn(w) {
        const { insight } = w.data;
        const contact = CONTACTS[insight.contact];
        return standInBrief({
          contact,
          greeting: `${firstName(contact.name)} speaking.`,
          situation: `The hotel's AI agent calls about a predictive-maintenance job: ${insight.title.toLowerCase()}.`,
          behaviour: `Accept the proposed window (${insight.action.window}). Say what you will bring or check (${insight.action.parts}) and ask the agent to tell you at once if the readings get worse before then.`,
        });
      },
      tools: {
        async record_schedule(engine, w, call, args) {
          const accepted = args.accepted === true;
          const contact = CONTACTS[w.data.insight.contact];
          const window = clip(args.window, 80) ?? w.data.insight.action.window;
          await engine.update(w.id, (x) => {
            x.data.schedule = { accepted, window, notes: clip(args.notes, 240), engineer: contact.name, at: nowIso(), clock: hotelClock.hhmm() };
            if (x.data.workOrder) Object.assign(x.data.workOrder, { status: accepted ? "Scheduled" : "Open", window: accepted ? window : x.data.workOrder.window, assignee: accepted ? contact.name : null });
            engine.step(x, "engineer_call", { status: accepted ? "done" : "failed", detail: accepted ? `${contact.name}: ${window}${x.data.schedule.notes ? ` · ${x.data.schedule.notes}` : ""}` : `${contact.name} could not take it` });
          });
          return {
            output: { ok: true, next: "Thank them, say the work order is on its way, say goodbye and call end_call." },
            label: accepted ? `${contact.name} · ${window}` : `${contact.name} could not take it`,
            detail: args.notes ?? null,
          };
        },
      },
      async after(engine, w) {
        if (!w.data.schedule) await engine.update(w.id, (x) => engine.step(x, "engineer_call", { status: "failed", detail: "No answer: the team gets the work order by email" }));
        await playbook.report(engine, w.id);
      },
    },
  },

  /** Emails the plan (work order or applied change) with the sensor evidence, and keeps watching. */
  async report(engine, id) {
    const w = engine.get(id);
    const { insight, workOrder: wo, po, schedule: sc, change } = w.data;
    const agent = AGENTS[w.lead];
    const team = CONTACTS[insight.team] ?? CONTACTS.engineering_team;
    await engine.update(id, (x) => {
      Object.assign(x, { status: "working", statusText: "Emailing the plan" });
      engine.step(x, "work_order_email", { status: "running", detail: "Sending the email…" });
    });
    const email = await engine.email(id, {
      agentKey: w.lead,
      to: team,
      kind: change ? "facility_change" : "work_order",
      subject: change ? `Applied: ${insight.title} · ${insight.valueText}` : `${wo?.number ?? "Work order"} · ${insight.title} · ${sc?.accepted ? `${sc.engineer}, ${sc.window}` : "to schedule"}`,
      heading: change ? "Optimisation applied" : `Predictive work order ${wo?.number ?? ""}`.trim(),
      subheading: `${insight.category} · found by AI in the IoT data · ${Math.round(insight.confidence * 100)}% confidence`,
      blocks: [
        {
          type: "facts",
          rows: [
            ["Asset", insight.title],
            ["Priority", wo ? `${wo.priority} · ${wo.trade}` : "Optimisation"],
            ["Window", change ? `Applied at ${change.clock}` : sc?.accepted ? sc.window : insight.action.window],
            ["Engineer", sc?.accepted ? sc.engineer : change ? change.appliedBy : "To be assigned"],
            ["Order", po ? `${po.number} · ${qar(po.total)} · ${po.vendor}` : null],
            ["Value", insight.valueText],
          ].filter(([, v]) => v),
        },
        { type: "list", title: "What the sensors show", items: insight.evidence },
        { type: "paragraph", text: `Prediction: ${insight.prediction}` },
        { type: "callout", tone: "ok", title: insight.recommendation, text: `Raised by ${agent.name}, the ${agent.title}, from the hotel's digital twin.` },
      ],
    });
    await engine.update(id, (x) => {
      engine.step(x, "work_order_email", emailStep(email, `Plan issued to ${email.to?.name ?? team.name} · by email`));
      engine.step(x, "monitor", { status: "done", detail: change ? "The twin shows the effect within minutes" : "Watching the readings every 5 seconds until the job is done" });
      Object.assign(x, {
        status: "completed",
        statusText: change ? `Applied · ${insight.valueText.split(":")[0]}` : sc?.accepted ? `${wo?.number} · ${sc.engineer} · ${sc.window}` : `${wo?.number} sent to ${team.name}`,
      });
    });
  },

  async retry(engine, w) {
    if (w.status !== "needs_attention") return null;
    if (w.data.kind === "optimize") {
      // The change was not applied (blocked by policy): apply it now; otherwise only the plan email failed.
      if (!w.data.change) {
        playbook.onRelease(engine, w).catch((error) => console.error("[facility] apply failed:", error.message));
        return w;
      }
      await playbook.report(engine, w.id);
      return engine.get(w.id);
    }
    return engine.update(w.id, (x) => {
      engine.addCall(x, { purpose: "schedule", agent: x.lead, contact: x.data.insight.contact, status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS[x.lead].name} will call ${CONTACTS[x.data.insight.contact].name} again` });
    });
  },
};

export default playbook;
