import { AsyncLocalStorage } from "node:async_hooks";
import { config } from "../config.js";
import { crm } from "../crm.js";
import { hhmm, hotelClock } from "../clock.js";
import { AGENTS, CONTACTS, guestContact, ownOrganisation } from "../personas.js";
import { crmPerson } from "../crm-people.js";
import { askToApprove, capturedLabels, D365_RECORD_LABEL, designer, JOIN, parseUntil, slaTarget, slug } from "../designer.js";
import { designerData, fieldOf, recordValue, rowsText, sourceSystem } from "../designer-data.js";
import { vendorDirectory } from "../vendor-directory.js";
import { crmActivity } from "../crm-activity.js";
import { chatJson } from "../azure.js";
import { withAi } from "../ai-control.js";
import { dynamics } from "../dynamics.js";
import { agentAccess } from "../agent-access.js";
import { agentBrief, callName, clip, conferenceTools, emailStep, END_CALL, firstName, nowIso, standInBrief } from "./common.js";
import { agentMesh } from "../agent-mesh.js";
import { guardrails, named as namedGuardrails } from "../guardrails.js";
import { RECORD_ACTIONS, runRecordAction, settleCredit } from "../qnbn-actions.js";
import { directory, GUID } from "../directory.js";
import { approvers, typeOfRequest } from "../approvers.js";
import { approvalFor, createRecord, updateRecord } from "../d365-records.js";
import { defineMessages, line, paragraphs, templates } from "../message-wording.js";
import { fill as fillTemplate } from "../settings.js";
import { actionLog, getAction, runAction } from "../platform-actions.js";
import { evaluate, formatResult, isExpression, isTrue } from "../expressions.js";
import { cases } from "../cases.js";

// A designed scenario that loops (A -> B -> A ...) is stopped rather than calling people forever.
const MAX_VISITS = 40;
// A runner that ended the mission itself (e.g. no vendor could be found and nothing was designed for it).
const STOP = Symbol("stop");
const FINAL = new Set(["completed", "cancelled", "rejected"]);
// The log entries whose answers later steps can use as {placeholders} (a call's only once it has an outcome).
const ANSWERING = new Set(["handoff", "partner", "record", "human", "data", "crm", "each", "vendor", "decide", "wait", "subprocess", "d365record", "action", "agent", "set"]);

const stepOf = (w, id) => w.data.scenario.steps.find((s) => s.id === id) ?? null;
/** The call a Retry places again: the last step call that ended without an outcome, while the flow has not ended. */
function retryCall(w) {
  if (w.status !== "needs_attention" || w.data.log.at(-1)?.type === "end") return null;
  const last = [...w.calls].reverse().find((c) => c.purpose === "step");
  const step = last && !last.data.result && stepOf(w, last.data.stepId);
  return step ? { last, step } : null;
}
const guestOf = (w) => (w.guestId ? crm.get(w.guestId) : null);
const personKey = (w, key) => (key === "guest" ? `guest:${w.guestId}` : key);
/**
 * The key a call is placed to, as the call system resolves it without the mission (server/workflows.js resolveContact):
 * the run's guest, the person behind the vendor a step chose ("pick:<label>") or the record's contact ("record"); a
 * directory contact by its own key, so their voice and call settings apply.
 */
function callKey(w, key) {
  const person = personFor(w, key);
  if (person?.key && CONTACTS[person.key] === person) return person.key;
  if (String(key).startsWith("pick:")) return w.data.picked?.[String(key).slice(5).toLowerCase()]?.contact ?? key;
  if (key === "record") return w.data.record?.recipient && w.data.record.recipient !== "record" ? callKey(w, w.data.record.recipient) : key;
  return personKey(w, key);
}
const answerKey = (label) => `answer_${slug(label)}`;
const lines = (text) =>
  String(text ?? "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
const answersText = (answers) =>
  Object.entries(answers ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");

function personFor(w, key) {
  // The vendor a "Choose a vendor" step picked ("pick:<label>"), and the record the run is about ("record").
  if (String(key).startsWith("pick:")) {
    const picked = w.data.picked?.[String(key).slice(5).toLowerCase()];
    return picked?.contact ? crmPerson(picked.contact) : null;
  }
  if (key === "record") return w.data.record?.recipient && w.data.record.recipient !== "record" ? personFor(w, w.data.record.recipient) : null;
  // A guest of the booking system by ID (a guest record a Find step returned).
  if (String(key).startsWith("guest:")) {
    const g = crm.get(String(key).slice(6));
    return g ? guestContact(g) : null;
  }
  // A directory contact, a client's representative ("rep:CT-…", "client:ACC-…") or a vendor's person ("vendor:…", "vcon:…").
  if (key !== "guest") return CONTACTS[key] ?? crmPerson(key);
  const guest = guestOf(w);
  return guest ? guestContact(guest) : null;
}

/** Fills {guest}, {room}, {hotel}, {time}, {agent}, {contact}, {recipient}, {outcome}, {answers} and captured labels like {Delivery time}. */
function fill(text, w, extra = {}, more = null) {
  if (!text) return "";
  const c = contextOf(w, extra, more);
  return String(text).replace(/\{([^{}\n]{1,60})\}/g, (match, name) => {
    const v = placeholder(c, name, "text");
    return v === undefined ? match : String(v ?? "");
  });
}

const NOTHING = /^\((not recorded|not run|not written|not available)\)$/;

/**
 * Fills the {placeholders} of a JSON text (a Dynamics 365 record's fields, the body of a call to another system): each
 * value escaped to sit inside a JSON string, and one nothing captured left empty rather than "(not recorded)".
 */
function fillJson(text, w, extra = {}) {
  if (!text) return "";
  const c = contextOf(w, extra);
  return String(text).replace(/\{([^{}\n]{1,60})\}/g, (match, name) => {
    const v = placeholder(c, name, "value");
    if (v === undefined) return match;
    const t = v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return JSON.stringify(NOTHING.test(t) ? "" : t).slice(1, -1);
  });
}

/**
 * What a step's {placeholders} read: the built-in values, what the work captured (`more`: values a step is working out
 * itself, which come first), the labels its steps keep and the record (or the event) the run is about.
 */
function contextOf(w, extra = {}, more = null) {
  const guest = guestOf(w);
  const calls = w.data.log.filter((e) => e.type === "call" && e.outcome);
  const last = calls.at(-1);
  // Partner agents' replies (A2A), a person's report on their task, a data check's finding, the records a Find step
  // kept, the vendor a vendor step chose, a decision and what another workstream handed over are captured like a call's
  // answers ({Ashghal reply}, {Vendor work order}, {Renewals due count}), the latest winning (a vendor tried after another).
  const answers = Object.assign({}, ...w.data.log.filter((e) => e.answers && (e.type === "call" ? Boolean(e.outcome) : ANSWERING.has(e.type))).map((e) => e.answers), more ?? {});
  const values = {
    guest: guest?.fullName ?? w.guestName ?? "the guest",
    room: guest?.booking.roomNumber ?? "(room not assigned yet)",
    hotel: config.hotel.name,
    time: hotelClock.hhmm(),
    contact: last?.contactName ?? "",
    outcome: last?.label ?? "",
    answers: answersText(answers) || "no details recorded",
    // The monitoring alarm that started the run (server/network-alarms.js).
    alarm: w.data.alarm?.text ?? "(no alarm: started by hand)",
    ...extra,
  };
  const captured = new Map(Object.entries(answers).map(([k, v]) => [k.toLowerCase(), v]));
  // Labels this mission's steps capture, the references its record steps keep, and the labels another workstream hands
  // it (scenario.known): one that is missing reads "(not recorded)", never a raw {placeholder}.
  const labels = new Set([...w.data.scenario.steps.flatMap((s) => [...capturedLabels(s), ...(s.type === "record" && RECORD_ACTIONS[s.record?.action] ? [RECORD_ACTIONS[s.record.action].capture] : [])]), ...(w.data.scenario.known ?? [])].map((l) => String(l).toLowerCase()));
  // The record a step is about ({record}, {record.Contract ends}): the row a "For each" step is on, else the run's record.
  const record = extra.record ?? w.data.record ?? null;
  return { values, captured, labels, record, event: w.data.record?.event ?? null };
}

/**
 * One {placeholder}: as text for a message (`as` "text": a known label not captured reads "(not recorded)") or as a value
 * an expression works with (`as` "value": numbers stay numbers, nothing captured is null). Undefined: nothing is called so.
 * A run started by a platform event has the event as its record: {record.<field>} reads the event's data and {event},
 * {event.type}, {event.id} the event itself.
 */
function placeholder(c, name, as) {
  const raw = name.trim();
  const key = raw.toLowerCase();
  const missing = as === "value" ? null : "(not recorded)";
  if (key === "record" || key.startsWith("record.")) {
    const field = raw.slice(7).trim();
    if (key !== "record" && c.record?.source === "event") return pathValue(c.record.values, field, as) ?? missing;
    if (as === "value" && key !== "record" && c.record) {
      const def = fieldOf(c.record.source, field);
      const k = def?.key ?? Object.keys(c.record.values ?? {}).find((x) => x.toLowerCase() === field.toLowerCase());
      const v = k ? c.record.values?.[k] : undefined;
      return v === undefined || v === "" ? null : v;
    }
    return recordValue(c.record, key === "record" ? "name" : field) ?? missing;
  }
  if (key === "event" || key.startsWith("event.")) {
    if (!c.event) return as === "value" ? null : "(not started by an event)";
    if (key === "event") return c.event.summary || c.event.type;
    const path = raw.slice(6).trim();
    // {event.data.<field>} is the event's data, as {record.<field>} is.
    if (/^data(\.|$)/i.test(path)) return pathValue(c.record?.values ?? {}, path.replace(/^data\.?/i, ""), as) ?? missing;
    return pathValue(c.event, path, as) ?? missing;
  }
  if (Object.hasOwn(c.values, key) && typeof c.values[key] !== "object") return c.values[key];
  if (c.captured.has(key)) return c.captured.get(key);
  return c.labels.has(key) ? missing : undefined;
}

/** A value inside an object by its dot path ("status", "subject.id", "items.0.name"), any case; null when it is not there. */
function pathValue(obj, path, as = "text") {
  let node = obj;
  for (const part of String(path ?? "").split(".").filter(Boolean)) {
    if (node === null || node === undefined || typeof node !== "object") return null;
    if (Array.isArray(node)) node = /^\d+$/.test(part) ? node[Number(part)] : undefined;
    else node = Object.hasOwn(node, part) ? node[part] : node[Object.keys(node).find((k) => k.toLowerCase() === part.toLowerCase())];
  }
  if (node === null || node === undefined || node === "") return null;
  if (as === "value") return typeof node === "object" ? JSON.stringify(node).slice(0, 2_000) : node;
  return valueText(node);
}

/** A result as text a later step reads: lists of plain values joined with commas, anything else compact. */
function valueText(v) {
  if (v === null || v === undefined || v === "") return "(not recorded)";
  if (Array.isArray(v) && v.every((x) => x === null || typeof x !== "object")) return clip(v.map((x) => formatResult(x)).join(", "), 600) || "(not recorded)";
  if (typeof v === "object") return clip(JSON.stringify(v), 600);
  return clip(formatResult(v), 600) || "(not recorded)";
}

/** What an expression reads for its {placeholders} (server/expressions.js). */
const lookupFor = (w, extra = {}, more = null) => {
  const c = contextOf(w, extra, more);
  return (name) => placeholder(c, name, "value");
};
/** Works out an expression on what the work captured, in the organisation's time zone. */
const worksOut = (text, w, extra = {}, more = null) => evaluate(text, { lookup: lookupFor(w, extra, more), timeZone: config.hotel.timeZone, now: nowMs() });
/** Everything the work captured so far, by label (what an AI agent's job is handed). */
const answersOf = (w) => Object.assign({}, ...w.data.log.filter((e) => e.answers && (e.type === "call" ? Boolean(e.outcome) : ANSWERING.has(e.type))).map((e) => e.answers));
/** The label a step keeps its own summary under (an action's or an agent's job: its title). */
const summaryLabel = (step) => capturedLabels(step)[0] ?? "Result";

function stepTitle(w, step) {
  const agent = AGENTS[step.agent]?.name ?? "The team";
  if (step.type === "crm") return step.title ? fill(step.title, w) : `Find ${step.capture} in Dynamics 365`;
  if (step.type === "each") return step.title ? fill(step.title, w) : `${{ email: "Email", sms: "Text", whatsapp: "WhatsApp", task: "Task in Dynamics 365 for", note: "Note in Dynamics 365 for" }[step.channel] ?? "Reach"} each of ${step.list}`;
  if (step.type === "vendor") return step.title ? fill(step.title, w) : `Choose a vendor: ${step.category || step.service}`;
  if (step.type === "decide") return step.title ? fill(step.title, w) : `Decide: ${clip(fill(step.question, w), 80)}`;
  if (step.type === "call") return step.title ? fill(step.title, w) : `${agent} calls ${personFor(w, step.contact)?.name ?? "a contact"}`;
  if (step.type === "email") return `Email ${personFor(w, step.to)?.name ?? "a contact"}: ${fill(step.subject, w)}`;
  if (step.type === "whatsapp") return `WhatsApp ${personFor(w, step.to)?.name ?? "a contact"}`;
  if (step.type === "task") return fill(step.title, w);
  if (step.type === "d365") return `Dynamics 365: ${fill(step.title, w)}`;
  if (step.type === "record") return fill(step.title, w) || (RECORD_ACTIONS[step.record?.action]?.label ?? "Update QNBN's records");
  if (step.type === "partner") return step.title ? fill(step.title, w) : `${AGENTS[step.agent]?.name ?? "The agent"} asks ${agentMesh.known(step.partner)?.name ?? "a partner's agent"} (A2A)`;
  if (step.type === "sms") return `SMS ${personFor(w, step.to)?.name ?? "a contact"}`;
  if (step.type === "approval") return `Approval: ${fill(step.title, w)}${step.amount != null ? ` (QAR ${Number(step.amount).toLocaleString("en-US")})` : ""}`;
  if (step.type === "condition") return step.title ? fill(step.title, w) : `Check: ${step.field} ${OPERATOR_TEXT[step.operator] ?? step.operator}${step.value ? ` ${step.value}` : ""}`;
  if (step.type === "human") return `${assigneeOf(step, w)?.name ?? "A person"}: ${fill(step.title, w)}`;
  if (step.type === "data") return step.title ? fill(step.title, w) : `Check the data: ${clip(fill(step.question, w), 80)}`;
  if (step.type === "parallel") return step.title ? fill(step.title, w) : `${step.branches.length} things at once (${step.join === "any" ? "the first one done carries on" : "all of them done"})`;
  if (step.type === "wait") return step.title ? fill(step.title, w) : waitTitle(w, step);
  if (step.type === "subprocess") return step.title ? fill(step.title, w) : `Run “${step.scenario}”`;
  if (step.type === "d365record") return step.title ? fill(step.title, w) : `Dynamics 365: ${step.op === "update" ? "update" : "create"} ${RECORD_NOUN[step.table]?.[step.op === "update" ? 1 : 0] ?? "a record"}`;
  if (step.type === "action") return step.title ? fill(step.title, w) : `Run “${getAction(step.action)?.title ?? step.action}”`;
  if (step.type === "agent") return step.title ? fill(step.title, w) : `${agent} works on a job`;
  if (step.type === "set") return step.title ? fill(step.title, w) : `Set ${(step.values ?? []).map((v) => v.label).join(", ") || "values"}`;
  return step.status === "needs_attention" ? "Hand over to a person" : "Wrap up";
}

/**
 * Who a person's task is for: a colleague in Microsoft Entra ID (the plan named them) or a contact: from the directory,
 * a client's or vendor's person in the CRM, the vendor a step chose or the record's contact (confirmed in the app).
 */
function assigneeOf(step, w = null) {
  if (step.assignee?.name) return { name: step.assignee.name, user: step.assignee, contact: null };
  const c = !step.to ? null : (CONTACTS[step.to] ?? (w ? personFor(w, step.to) : crmPerson(step.to)));
  return c ? { name: c.name, user: null, contact: c } : null;
}

const OPERATOR_TEXT = { equals: "is", not_equals: "is not", contains: "contains", not_contains: "does not contain", greater: "is more than", less: "is less than", is_empty: "is empty", not_empty: "is filled in" };

/** The value a Condition step reads: a captured answer, the last outcome, or a field of the guest and booking. */
function fieldValue(w, field) {
  const key = field.trim().toLowerCase();
  const guest = guestOf(w);
  const b = guest?.booking;
  const nights = b ? Math.round((Date.parse(b.checkOut) - Date.parse(b.checkIn)) / 86_400_000) : null;
  const builtIn = {
    "guest tier": guest?.loyalty?.tier,
    "guest language": guest?.language,
    "guest nationality": guest?.nationality,
    "room type": b?.roomType,
    nights,
    "stay value": b && nights ? b.nightlyRate * nights : null,
    "booking status": b?.status,
    "booking channel": b?.channel,
  };
  if (Object.hasOwn(builtIn, key)) return builtIn[key] ?? "";
  const filled = fill(`{${field}}`, w);
  return filled === `{${field}}` || filled === "(not recorded)" ? "" : filled;
}

function holds(step, actual) {
  const a = String(actual ?? "").trim().toLowerCase();
  const b = String(step.value ?? "").trim().toLowerCase();
  const num = (v) => Number(String(v).replace(/[^\d.-]/g, ""));
  switch (step.operator) {
    case "equals":
      return a === b;
    case "not_equals":
      return a !== b;
    case "contains":
      return a.includes(b);
    case "not_contains":
      return !a.includes(b);
    case "greater":
      return a !== "" && num(a) > num(b);
    case "less":
      return a !== "" && num(a) < num(b);
    case "is_empty":
      return !a;
    default:
      return Boolean(a);
  }
}

async function runCondition(engine, id, step) {
  const w = engine.get(id);
  // An expression condition ("={Score} > 7 and {Region} = "West Bay""): true → Yes; one that can't be worked out fails.
  if (step.operator === "expression") {
    let yes = null;
    let problem = null;
    try {
      yes = isTrue(worksOut(step.value, w));
    } catch (error) {
      problem = clip(error.message, 240);
    }
    await engine.update(id, (x) => {
      const key = addVisit(x, step);
      engine.step(x, key, problem ? { status: "failed", detail: `${clip(step.value, 120)}: ${problem}` } : { status: "done", detail: `${clip(step.value, 160)} → ${yes ? "Yes" : "No"}` });
      x.data.log.push({ visit: key, stepId: step.id, type: "condition", title: stepTitle(x, step), result: problem ? "failed" : yes ? "yes" : "no", ...(problem ? { error: problem } : {}), clock: hotelClock.hhmm(), at: nowIso() });
    });
    return problem ? step.otherwise : yes ? step.next : step.otherwise;
  }
  const actual = fieldValue(w, step.field);
  const yes = holds(step, actual);
  await engine.update(id, (x) => {
    const key = addVisit(x, step);
    engine.step(x, key, { status: "done", detail: `${step.field} = ${actual === "" ? "(empty)" : actual} → ${yes ? "Yes" : "No"}` });
    x.data.log.push({ visit: key, stepId: step.id, type: "condition", title: stepTitle(x, step), result: yes ? "yes" : "no", clock: hotelClock.hhmm(), at: nowIso() });
  });
  return yes ? step.next : step.otherwise;
}

/** Adds the step to the mission's relay; a step visited again gets its own row. */
function addVisit(x, step) {
  const count = x.data.visits.filter((v) => v.stepId === step.id).length;
  const key = count ? `${step.id}-${count + 1}` : step.id;
  // Inside a parallel step the visit belongs to its branch; a step with a time limit (SLA) starts its timer.
  const here = flow.getStore();
  const branch = here?.branch ?? null;
  x.data.visits.push({ key, stepId: step.id, at: nowIso(), ...(branch ? { branch } : {}) });
  x.steps.push({ key, actor: step.type === "end" ? x.lead : step.agent, title: stepTitle(x, step), status: "pending", detail: null, at: null, ...(branch ? { branch: { of: branch.group, n: branch.index + 1 } } : {}) });
  if (branch) {
    const b = branchOf(x, branch);
    if (b) Object.assign(b, { keys: [...(b.keys ?? []), key], current: key });
  }
  if (step.sla && step.type !== "end") startSla(x, step, key, here?.engine);
  return key;
}

/**
 * A step asked a party outside the organisation for something (or told them): the mission's case records it
 * (server/cases.js), with this step for their reply to resume. Never in the way of the step itself.
 */
async function partyAsked(engine, id, step, key, ask) {
  if (!cases.ready) return;
  try {
    await cases.missionAsked(engine, engine.get(id), { step, key, ...ask });
  } catch (error) {
    console.error(`[workflow] ${id}: the case could not record what step ${key} asks:`, error.message);
  }
}

function recordTool(step, w) {
  // An answer a later approval reads its amount from (amountFrom) is asked for as a price in figures.
  const prices = new Set((w?.data.scenario.steps ?? []).filter((s) => s.type === "approval" && s.amountFrom).map((s) => s.amountFrom.toLowerCase()));
  const properties = {
    outcome: { type: "string", enum: step.outcomes.map((o) => o.key), description: step.outcomes.map((o) => `${o.key} = ${o.label}`).join("; ") },
  };
  for (const label of step.capture) properties[answerKey(label)] = { type: "string", description: prices.has(label.toLowerCase()) ? `${label}, if they gave one: the total price in Qatari riyals as "QAR" and the figure (e.g. "QAR 650"), then what it includes in a few words.` : `${label}, if they said it: just the value in English, in as few words as possible (without repeating the label).` };
  properties.notes = { type: "string", description: "Anything else worth noting, in English." };
  return { type: "function", name: "record_outcome", description: "Record what happened on this call as soon as you know it.", parameters: { type: "object", properties, required: ["outcome"] } };
}

async function queueCall(engine, id, step) {
  const w = engine.get(id);
  const contact = personFor(w, step.contact);
  const agent = AGENTS[step.agent];
  if (!contact) return finish(engine, id, null, { status: "needs_attention", summary: `${stepTitle(w, step)}: that contact no longer exists` });
  await engine.update(id, (x) => {
    const key = addVisit(x, step);
    // A call in a branch of a parallel step carries the branch, so its outcome continues that branch.
    const branch = flow.getStore()?.branch ?? null;
    engine.addCall(x, { purpose: "step", agent: step.agent, contact: callKey(x, step.contact), status: "queued", step: key, data: { stepId: step.id, visit: key, ...(branch ? { branch } : {}) } });
    engine.step(x, key, { status: "waiting", detail: `Ready: ${agent.name} will call ${contact.name}${step.partner ? ` · can add ${CONTACTS[step.partner.contact]?.name ?? "a partner"} to the call` : ""}` });
    Object.assign(x, { status: "waiting_call", statusText: `${agent.name} will call ${contact.name}` });
  });
}

async function sendEmail(engine, id, step) {
  const w = engine.get(id);
  const to = personFor(w, step.to);
  const agent = AGENTS[step.agent];
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: "Sending the email…" });
    Object.assign(x, { status: "working", statusText: `${agent.name} is emailing ${to?.name ?? "a contact"}` });
  });
  if (!to) {
    await engine.update(id, (x) => engine.step(x, key, { status: "failed", detail: "That recipient no longer exists" }));
    return step.next;
  }
  const extra = { agent: agent.name, recipient: callName(to.name) };
  const outcomes = w.data.log.filter((e) => e.type === "call" && e.outcome);
  const email = await engine.email(id, {
    agentKey: step.agent,
    to,
    kind: "designed",
    // A scenario with its own WhatsApp steps says exactly what goes out on WhatsApp: no automatic copies of its emails.
    whatsappCopy: !w.data.scenario.steps.some((s) => s.type === "whatsapp"),
    subject: fill(step.subject, w, extra),
    heading: fill(step.subject, w, extra),
    subheading: w.data.scenario.name,
    blocks: [
      ...fill(step.message, w, extra)
        .split(/\n\s*\n/)
        .map((text) => ({ type: "paragraph", text: text.trim() }))
        .filter((b) => b.text),
      ...(outcomes.length ? [{ type: "facts", rows: outcomes.map((e) => [e.title, [e.label, answersText(e.answers)].filter(Boolean).join(" · ")]) }] : []),
    ],
  });
  await engine.update(id, (x) => {
    engine.step(x, key, emailStep(email, `Emailed to ${email.to?.name ?? email.deliveredTo}`));
    x.data.log.push({ visit: key, stepId: step.id, type: "email", title: stepTitle(x, step), result: email.status, clock: hotelClock.hhmm(), at: nowIso() });
  });
  await partyAsked(engine, id, step, key, { kind: "message", channel: "email", to, subject: fill(step.subject, w, extra), text: fill(step.message, w, extra), result: { status: email.status, id: email.id ?? null, to: email.deliveredTo ?? null, reason: email.reason ?? null } });
  return step.next;
}

async function sendWhatsApp(engine, id, step) {
  const w = engine.get(id);
  const to = personFor(w, step.to);
  const agent = AGENTS[step.agent];
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: "Sending on WhatsApp…" });
    Object.assign(x, { status: "working", statusText: `${agent.name} is sending ${to?.name ?? "a contact"} a WhatsApp message` });
  });
  if (!to) {
    await engine.update(id, (x) => engine.step(x, key, { status: "failed", detail: "That recipient no longer exists" }));
    return step.next;
  }
  // A contact without a mobile number (an industry pack's people until numbers are added): what would go out is shown.
  if (!to.phone) {
    const text = fill(step.message, w, { agent: agent.name, recipient: callName(to.name) });
    await engine.update(id, (x) => {
      engine.step(x, key, { status: "preview", detail: `Preview only (no WhatsApp number for ${to.name}: add it in Designer → Contacts): “${clip(text, 160)}”` });
      x.data.log.push({ visit: key, stepId: step.id, type: "whatsapp", title: stepTitle(x, step), result: "preview", clock: hotelClock.hhmm(), at: nowIso() });
    });
    return step.next;
  }
  const text = fill(step.message, w, { agent: agent.name, recipient: callName(to.name) });
  const message = await engine.whatsapp(id, { to: to.phone, text, kind: "designed", agentKey: step.agent, author: "ai", name: to.name, role: to.role ?? null });
  const detail = {
    sent: `Sent to ${message.phone} on WhatsApp`,
    held: `Held until ${firstName(to.name)} writes to the hotel on WhatsApp (24-hour rule)`,
    preview: `Preview only (${message.reason})`,
    simulated: `Practice WhatsApp to ${firstName(to.name)}: recorded, not sent`,
  }[message.status] ?? (message.blocked ? message.reason : `Not sent: ${message.reason ?? "WhatsApp error"}`);
  await engine.update(id, (x) => {
    engine.step(x, key, { status: ["sent", "held", "simulated"].includes(message.status) ? "done" : message.status === "preview" ? "preview" : message.status === "cancelled" ? "skipped" : "failed", detail, whatsappId: message.id, ...(message.blocked ? { blocked: true } : {}) });
    x.data.log.push({ visit: key, stepId: step.id, type: "whatsapp", title: stepTitle(x, step), result: message.status, clock: hotelClock.hhmm(), at: nowIso() });
  });
  await partyAsked(engine, id, step, key, { kind: "message", channel: "whatsapp", to, text, result: { status: message.status, id: message.id ?? null, to: message.phone ?? to.phone, reason: message.reason ?? null } });
  return step.next;
}

async function runTask(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const detail = fill(step.detail, w, { agent: agent.name });
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: detail || "Working on it…" });
    Object.assign(x, { status: "working", statusText: `${agent.name}: ${stepTitle(x, step)}` });
  });
  await engine.pause(2500);
  await engine.update(id, (x) => {
    engine.step(x, key, { status: "done", detail: detail || "Done" });
    x.data.log.push({ visit: key, stepId: step.id, type: "task", title: stepTitle(x, step), result: "done", clock: hotelClock.hhmm(), at: nowIso() });
  });
  return step.next;
}

/** A request to a partner organisation's AI agent over A2A, checked by the agent's permissions and the guardrails. */
async function runPartner(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const partner = agentMesh.partner(step.partner) ?? agentMesh.known(step.partner);
  const text = fill(step.message, w, { agent: agent.name, recipient: partner?.name ?? "partner" });
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: `Asking ${partner?.name ?? step.partner} over A2A…` });
    Object.assign(x, { status: "working", statusText: `${agent.name} is asking ${partner?.name ?? "a partner's agent"}` });
  });
  // The step's result and what it captured are written together: a workstream waiting for this step starts only when
  // both are there, so it is handed the reply.
  const close = (patch, result, extra = {}) =>
    engine.update(id, (x) => {
      if (patch) engine.step(x, key, patch);
      x.data.log.push({ visit: key, stepId: step.id, type: "partner", title: stepTitle(x, step), result, clock: hotelClock.hhmm(), at: nowIso(), ...extra });
    });
  if (!agentMesh.partner(step.partner)) {
    await close({ status: "failed", detail: `${partner?.name ?? step.partner} is not in this edition's Agent Mesh` }, "missing");
    return step.next;
  }
  const gate = await engine.permitted(id, { agent: step.agent, op: "partner.request", what: `ask ${partner.name}: “${clip(text, 90)}”`, step: key });
  if (!gate.ok) {
    await close(null, "blocked");
    return step.next;
  }
  // What the partner is asked goes on the case first, so their agent's answer finds it.
  await partyAsked(engine, id, step, key, { kind: "partner", channel: "a2a", partner: step.partner, what: step.title ? fill(step.title, w) : null, text });
  try {
    const answer = await agentMesh.send({ partner: step.partner, text, from: step.agent, missionId: id, purpose: "mission" });
    const removed = answer.exchange.removed.length;
    await close({ status: answer.state === "rejected" ? "failed" : "done", detail: `${partner.name}: “${clip(answer.reply, 260)}”${removed ? ` · ${namedGuardrails(guardrails.redactedBy(answer.exchange.removed, { agent: step.agent }))} removed ${removed} item${removed === 1 ? "" : "s"} before sending` : ""}`, a2a: answer.exchange.id }, answer.state, { answers: { [step.capture || "Partner reply"]: clip(answer.reply, 400) }, exchange: answer.exchange.id });
  } catch (error) {
    await close({ status: "failed", detail: clip(error.message, 240) }, "failed");
  }
  return step.next;
}

/** An action on QNBN's records (Telecommunications), checked against the agent's permissions; QNBN's own rules apply when it runs. */
async function runRecord(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const meta = RECORD_ACTIONS[step.record?.action];
  const record = Object.fromEntries(Object.entries(step.record ?? {}).map(([k, v]) => [k, typeof v === "string" ? fill(v, w, { agent: agent.name }) : v]));
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: `${meta?.label ?? "Updating QNBN's records"}…` });
    Object.assign(x, { status: "working", statusText: `${agent.name}: ${stepTitle(x, step)}` });
  });
  // The step's result and the record's reference are written together (a waiting workstream is handed the reference).
  const close = (patch, result, extra = {}) =>
    engine.update(id, (x) => {
      if (patch) engine.step(x, key, patch);
      x.data.log.push({ visit: key, stepId: step.id, type: "record", title: stepTitle(x, step), result, clock: hotelClock.hhmm(), at: nowIso(), ...extra });
    });
  if (!meta) {
    await close({ status: "failed", detail: "Unknown action on QNBN's records" }, "failed");
    return step.next;
  }
  const gate = await engine.permitted(id, { agent: step.agent, op: meta.agentOp, amount: settleCredit(record), what: `${meta.label.toLowerCase()}${record.id ? ` ${record.id}` : record.client ? ` for ${record.client}` : ""}`, step: key });
  if (!gate.ok) {
    await close(null, "blocked");
    return step.next;
  }
  try {
    const out = await runRecordAction(record, `${agent.name} (AI agent)`);
    await close({ status: "done", detail: clip(out.summary, 300) }, "done", { answers: { [meta.capture]: out.id }, record: out.id });
  } catch (error) {
    await close({ status: "failed", detail: clip(error.message, 300) }, "failed");
  }
  return step.next;
}

/** A task in Dynamics 365 Customer Service on the mission's case (every mission is a case there). */
async function runD365(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const subject = fill(step.title, w, { agent: agent.name });
  const detail = fill(step.detail, w, { agent: agent.name });
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: "Updating the case in Dynamics 365…" });
    Object.assign(x, { status: "working", statusText: `${agent.name}: ${subject}` });
  });
  const gate = await engine.permitted(id, { agent: step.agent, op: "crm.write", what: `update the case in Dynamics 365: “${subject}”`, step: key });
  if (!gate.ok) {
    await engine.update(id, (x) => void x.data.log.push({ visit: key, stepId: step.id, type: "d365", title: stepTitle(x, step), result: "blocked", clock: hotelClock.hhmm(), at: nowIso() }));
    return step.next;
  }
  const result = await dynamics.missionTask(id, { subject, description: detail, agent: agent.name, step: key }).catch((error) => ({ status: "failed", detail: error.message }));
  await engine.update(id, (x) => {
    // "queued": the task waits with the mission and is written on its case when Dynamics 365 can take it.
    engine.step(x, key, { status: ["done", "queued"].includes(result.status) ? "done" : result.status === "preview" ? "preview" : "failed", detail: result.detail, ...(result.status === "queued" ? { sync: "waiting" } : {}), ...(result.url ? { d365Url: result.url } : {}), ...(result.id ? { d365Id: result.id } : {}) });
    x.data.log.push({ visit: key, stepId: step.id, type: "d365", title: stepTitle(x, step), result: result.status, clock: hotelClock.hhmm(), at: nowIso() });
  });
  return step.next;
}

/** A text message to a contact or the guest; a contact without a mobile number gets a preview of what would go out. */
async function sendSms(engine, id, step) {
  const w = engine.get(id);
  const to = personFor(w, step.to);
  const agent = AGENTS[step.agent];
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: "Sending the SMS…" });
    Object.assign(x, { status: "working", statusText: `${agent.name} is texting ${to?.name ?? "a contact"}` });
  });
  const text = to ? fill(step.message, w, { agent: agent.name, recipient: callName(to.name) }) : "";
  if (!to || !to.phone) {
    await engine.update(id, (x) => {
      engine.step(x, key, to ? { status: "preview", detail: `Preview only (no mobile number for ${to.name}: add it in Designer → Contacts): “${clip(text, 160)}”` } : { status: "failed", detail: "That recipient no longer exists" });
      x.data.log.push({ visit: key, stepId: step.id, type: "sms", title: stepTitle(x, step), result: to ? "preview" : "failed", clock: hotelClock.hhmm(), at: nowIso() });
    });
    return step.next;
  }
  const message = await engine.sms(id, { to: to.phone, text, kind: "designed", agentKey: step.agent, author: "ai", name: to.name, role: to.role ?? null });
  const detail = { sent: `Texted ${message.phone ?? to.phone}`, simulated: `Practice SMS to ${firstName(to.name)}: recorded, not sent`, preview: `Preview only (${message.reason})` }[message.status] ?? (message.blocked ? message.reason : `Not sent: ${message.reason ?? "SMS error"}`);
  await engine.update(id, (x) => {
    engine.step(x, key, { status: ["sent", "queued", "delivered", "simulated"].includes(message.status) ? "done" : message.status === "preview" ? "preview" : "failed", detail, ...(message.id ? { smsId: message.id } : {}), ...(message.blocked ? { blocked: true } : {}) });
    x.data.log.push({ visit: key, stepId: step.id, type: "sms", title: stepTitle(x, step), result: message.status, clock: hotelClock.hhmm(), at: nowIso() });
  });
  await partyAsked(engine, id, step, key, { kind: "message", channel: "sms", to, text, result: { status: message.status, id: message.id ?? null, to: message.phone ?? to.phone, reason: message.reason ?? null } });
  return step.next;
}

/**
 * QAR from a captured answer: the figure next to the currency ("QAR 1,250", "650 riyals"), else the only figure in it
 * ("9500", "1.2k"); null when there is none, or several and no currency to tell which ("S-Class, 2 hours, 9500").
 */
export function amountIn(text) {
  const s = String(text ?? "").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const value = (m) => {
    const n = Number(m[1]) * (m[2] ? 1000 : 1);
    return Number.isFinite(n) && n <= 100_000_000 ? Math.round(n) : null;
  };
  const near = /(?:QAR|QR|riyals?|rials?)\s*(\d+(?:\.\d+)?)(\s*k\b)?/i.exec(s) ?? /(\d+(?:\.\d+)?)(\s*k\b)?\s*(?:QAR|QR|riyals?|rials?)\b/i.exec(s);
  if (near) return value(near);
  const all = [...s.matchAll(/(\d+(?:\.\d+)?)(\s*(?:k|thousand)\b)?/gi)];
  return all.length === 1 ? value(all[0]) : null;
}

/**
 * Who decides an approval step whose plan named an approver: that person, checked again now (one of the designated
 * approvers whenever Access management names any, with the role and the limit for the amount), else the designated
 * approvers as usual, with a note saying why. { nominee, note }.
 */
async function nomineeFor(step, amount, id = null) {
  if (!step.approver) return { nominee: null, note: null };
  const { person, designated } = approvers.named(typeOfRequest({ op: step.op, what: step.title, missionId: id }), step.approver);
  if (!person) return { nominee: null, note: `${step.approver.name} is not a designated approver for this (${designated.map((p) => p.name).join(" or ")}): they decide instead` };
  // Loaded when the step runs: Access management sits above the mission engine in the module graph.
  const { access } = await import("../access.js");
  const user = GUID.test(person.id ?? "") ? directory.user(person.id) : person.upn ? directory.byUpn(person.upn) : null;
  const can = access.check({ kind: "user", id: user?.id ?? person.id, upn: person.upn, name: person.name, user }, "missions.approve", { amount });
  if (!can.ok) return { nominee: null, note: `${person.name} can't approve it (${can.reason === "limit" ? `their approval limit is QAR ${Number(can.limit).toLocaleString("en-US")}` : "approving is not in their roles"}): the designated approvers decide` };
  return { nominee: person, note: null };
}

/**
 * An approval gate: the agent's access policy decides (allowed within its limit, denied, or a person asked); with
 * signOff a designated person always decides, in the app or on the Microsoft Teams card; with an approver the plan
 * named, only that person. The amount can come from an answer captured earlier (amountFrom: a quote on a call): then a
 * person always decides; nothing captured means nothing to approve, and a figure that can't be read is theirs to check.
 * Approved → next, else otherwise.
 */
async function runApproval(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const what = fill(step.title, w, { agent: agent.name });
  let amount = step.amount;
  let unread = null;
  if (amount == null && step.amountFrom) {
    const raw = fill(`{${step.amountFrom}}`, w).trim();
    if (!raw || raw === "(not recorded)" || raw === `{${step.amountFrom}}`) {
      await engine.update(id, (x) => {
        const key = addVisit(x, step);
        engine.step(x, key, { status: "failed", detail: `Nothing to approve: no “${step.amountFrom}” was captured, so a person decides what happens next` });
        x.data.log.push({ visit: key, stepId: step.id, type: "approval", title: stepTitle(x, step), result: "declined", clock: hotelClock.hhmm(), at: nowIso() });
      });
      return step.otherwise;
    }
    amount = amountIn(raw);
    if (amount == null) unread = raw;
  }
  const { nominee, note } = await nomineeFor(step, amount, id);
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: note ?? (nominee ? `Asking ${nominee.name} to approve it…` : "Checking who has to approve it…") });
    Object.assign(x, { status: "working", statusText: `${agent.name}: ${what}` });
  });
  // What the agent asks for reads after "asks to" (the mission, its step, the Teams card): "Amira asks to approve the upgrade…".
  const asked = askToApprove(what);
  const ask = unread ? `${asked} (the amount could not be read from “${clip(unread, 80)}”: check it before approving)` : asked;
  const gate = await engine.permitted(id, { agent: step.agent, op: step.op, amount, what: ask, step: key, signOff: step.signOff || Boolean(step.amountFrom), nominee });
  // Cancelled while it waited: the step stays as the cancel left it (skipped), not declined.
  if (engine.get(id)?.status === "cancelled") return null;
  const request = gate.request ? agentAccess.get(gate.request) : null;
  const by = request?.decidedBy ? ` by ${request.decidedBy}${request.via === "teams" ? " in Microsoft Teams" : ""}` : "";
  const sum = amount != null && step.amount == null ? ` (QAR ${amount.toLocaleString("en-US")})` : "";
  await engine.update(id, (x) => {
    if (gate.ok) engine.step(x, key, { status: "done", detail: request ? `Approved${by}${sum}` : `Within ${agent.name}'s own limit: approved by policy${sum}` });
    else if (!x.steps.find((s) => s.key === key)?.blocked) engine.step(x, key, { status: "failed", detail: gate.text ?? "Not approved" });
    x.data.log.push({ visit: key, stepId: step.id, type: "approval", title: stepTitle(x, step), result: gate.ok ? "approved" : "declined", clock: hotelClock.hhmm(), at: nowIso() });
  });
  return gate.ok ? step.next : step.otherwise;
}

const dueClock = (minutes) => (minutes ? hhmm((hotelClock.minutes() + minutes) % 1440) : null);
// How a verification answers: the systems and the team's own reports weighed together, a FAIL only on clear evidence.
const VERIFY_RULE =
  "You are verifying that a piece of work is done. Start your answer with PASS, FAIL or UNCLEAR, then say why in one or two sentences. PASS: the systems or the team's own reports (the person on site) show it is done, with readings back within normal tolerance (for example fibre loss within about 0.5 dB of its baseline, or a temperature back near its set point). FAIL: only when they clearly show it is not done or still faulty (a live alarm, a reading still well outside its normal range). UNCLEAR: no reading or report confirms it either way.";
/** A verification's verdict from the first verdict word of its answer: pass, fail or unclear. */
export const verdictOf = (text) => {
  const first = /\b(PASS|FAIL|UNCLEAR)/.exec(String(text ?? "").slice(0, 40).toUpperCase())?.[1];
  return first === "PASS" ? "pass" : first === "FAIL" ? "fail" : "unclear";
};
/** An answer from the connected systems as one plain line, without its citations, visual tags or bold. */
const plainAnswer = (text) =>
  String(text ?? "")
    .replace(/\[\[[^\]]*\]\]/g, "")
    .replace(/\[\d+\]/g, "")
    .replace(/\*\*/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*[-•]\s*/, "").trim())
    .filter(Boolean)
    .join("; ")
    .replace(/\s+/g, " ")
    .trim();

// ---------- what a person is told about the task an agent hands them (Admin › Messages) ----------
const TASK_VARS = {
  title: ["The task", "Check splice closure SC-WB-12 in MH-WB-33 for water"],
  agent: ["The AI agent who hands it over", "Karim"],
  agentTitle: ["The agent's title", "Field Dispatch Agent"],
  organisation: ["The organisation's name", "QNBN"],
  mission: ["The process the task is part of", "Triage: Humidity rising in SC-WB-12"],
};
export const taskNotices = defineMessages({
  id: "messages.tasks",
  title: "Tasks for people: how they are told",
  description: "What a person is told when a mission's agent hands them a task: a contact outside the directory gets an SMS, a WhatsApp message or an email (as the plan says, else an SMS when they have a mobile number), and the card in Microsoft Teams and in the app is where the task is marked done. The task's own title and message come from the plan; the email and the card add who it is from and when it is needed by.",
  fields: [
    ...templates({ ...TASK_VARS, detail: ["The task's message after a space (nothing when the plan gives none)", " Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain."], neededBy: ["The deadline line below after a space, when the task has a deadline (nothing otherwise)", " Needed by 15:05."] }, [
      { key: "sms", label: "SMS", required: true, max: 600, default: "{{organisation}}: a task for you from {{agent}} (AI workforce). {{title}}.{{detail}}{{neededBy}} Reply to your coordinator when it is done." },
      { key: "whatsapp", label: "WhatsApp", required: true, max: 1000, default: "{{organisation}}: a task for you from {{agent}} (AI workforce). {{title}}.{{detail}}{{neededBy}} Reply to your coordinator when it is done." },
    ]),
    ...templates({ ...TASK_VARS, due: ["When it is needed by", "15:05"] }, [{ key: "neededBy", label: "SMS and WhatsApp: the deadline", help: "Put where a text has {{neededBy}}, when the task has a deadline", max: 200, default: "Needed by {{due}}." }]),
    ...templates({ ...TASK_VARS, firstName: ["The person's first name", "Khalid"] }, [
      { key: "emailSubject", label: "Email: subject", required: true, max: 300, default: "Task for you: {{title}}" },
      { key: "emailHeading", label: "Email: heading", required: true, max: 300, default: "Task for you: {{title}}" },
      { key: "emailGreeting", label: "Email: greeting", help: "A paragraph for each line", max: 300, default: "Dear {{firstName}}," },
      { key: "emailClosing", label: "Email: closing", help: "After the task's message, who it is from and when it is needed by. A paragraph for each line.", max: 1500, default: "Please tell your coordinator when it is done, with anything the team should know." },
    ]),
    ...templates({ ...TASK_VARS, name: ["The person given the task", "Khalid Al-Marri"] }, [
      { key: "cardKicker", label: "Card: above the title", required: true, max: 120, default: "Task for you" },
      { key: "cardAsk", label: "Card: the ask", help: "To a colleague in the directory, who marks it done on the card", required: true, max: 300, default: "Asks you to: {{title}}" },
      { key: "cardAskConfirm", label: "Card: the ask, for a contact", help: "When the task went to a contact outside the directory: a colleague confirms it for them", required: true, max: 300, default: "Asks for {{name}}'s task to be confirmed: {{title}}" },
    ]),
  ],
});

/** Tells a contact (outside the directory) about the task they are given: SMS, WhatsApp or email, as the plan says or as they can be reached. */
async function notifyAssignee(engine, id, step, contact, { title, detail, agent, due }) {
  const channel = step.channel ?? (contact.phone ? "sms" : "email");
  const t = taskNotices.get();
  const vars = { title, agent: agent.name, agentTitle: agent.title, organisation: config.hotel.name, mission: engine.get(id)?.data.scenario.name, firstName: firstName(contact.name), due };
  if (channel === "email" || !contact.phone) {
    const email = await engine.email(id, { agentKey: step.agent, to: contact, kind: "designed", whatsappCopy: false, smsCopy: false, subject: line(t.emailSubject, vars), heading: line(t.emailHeading, vars), subheading: vars.mission, blocks: [...paragraphs(t.emailGreeting, vars), ...(detail ? [{ type: "paragraph", text: detail }] : []), { type: "facts", rows: [["From", `${agent.name}, ${agent.title}`], ["Needed by", due ?? "As soon as you can"]] }, ...paragraphs(t.emailClosing, vars)] });
    return { channel: "email", status: email.status, emailId: email.id, text: email.status === "preview" ? `email preview (${email.reason})` : `emailed${email.deliveredTo ? "" : " (preview)"}` };
  }
  const neededBy = due ? line(t.neededBy, vars) : "";
  const text = fillTemplate(channel === "whatsapp" ? t.whatsapp : t.sms, { ...vars, detail: detail ? ` ${detail}` : "", neededBy: neededBy ? ` ${neededBy}` : "" });
  const message = channel === "whatsapp" ? await engine.whatsapp(id, { to: contact.phone, text, kind: "designed", agentKey: step.agent, author: "ai", name: contact.name, role: contact.role ?? null }) : await engine.sms(id, { to: contact.phone, text, kind: "designed", agentKey: step.agent, author: "ai", name: contact.name, role: contact.role ?? null });
  return { channel, status: message.status, text: message.blocked ? message.reason : `${channel === "whatsapp" ? "WhatsApp" : "SMS"} ${message.status === "sent" ? "sent" : message.status}` };
}

/**
 * A person's task, the same level of work as an agent's: the agent hands it to a colleague (on a Microsoft Teams card
 * and in the app, when the plan named someone in Microsoft Entra ID) or to a contact (told by SMS, WhatsApp or email),
 * and the mission waits until it is marked done: by them on the card, or in the app by them or a supervisor on their
 * behalf. What they report back (the comment) is captured for the steps after it. Done → next; "can't do it" → otherwise.
 */
async function runHuman(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const who = assigneeOf(step, w);
  const title = fill(step.title, w, { agent: agent.name });
  const detail = fill(step.message, w, { agent: agent.name, recipient: who ? callName(who.name) : "" });
  const due = dueClock(step.dueMinutes);
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: `Handing the task to ${who?.name ?? "a person"}…`, assignee: who?.name ?? null, ...(due ? { due } : {}) });
    Object.assign(x, { status: "working", statusText: `${agent.name} hands a task to ${who?.name ?? "a person"}` });
  });
  // The step's result and the person's report are written together (a waiting workstream is handed the report).
  const close = (patch, result, extra = {}) =>
    engine.update(id, (x) => {
      if (patch) engine.step(x, key, patch);
      x.data.log.push({ visit: key, stepId: step.id, type: "human", title: stepTitle(x, step), result, assignee: who?.name ?? null, clock: hotelClock.hhmm(), at: nowIso(), ...extra });
    });
  if (!who) {
    await close({ status: "failed", detail: "That person is no longer in the contacts or the directory" }, "failed");
    return step.otherwise;
  }
  // Handing work to a colleague is the agent's own permission ("Hand work to colleagues").
  const gate = await engine.permitted(id, { agent: step.agent, op: "handoff.start", what: `give ${who.name} a task: “${clip(title, 90)}”`, step: key });
  if (!gate.ok) {
    await close(null, "blocked");
    return step.otherwise;
  }
  const told = who.contact ? await notifyAssignee(engine, id, step, who.contact, { title, detail, agent, due }).catch((error) => ({ channel: "none", status: "failed", text: `not told: ${clip(error.message, 120)}` })) : null;
  const { teams } = await import("../teams.js");
  const onTeams = Boolean(who.user && teams.hasApp(who.user));
  const nominee = who.user ? { id: who.user.id ?? null, upn: who.user.upn ?? null, name: who.user.name } : null;
  const notice = taskNotices.get();
  const cardVars = { title, agent: agent.name, agentTitle: agent.title, organisation: config.hotel.name, mission: w.data.scenario.name, name: who.name };
  const request = await agentAccess.request({
    kind: "gate",
    agent: step.agent,
    op: "handoff.start",
    opLabel: "Task for a person",
    what: `${title} (${who.name})`,
    detail: detail || null,
    missionId: id,
    practice: Boolean(w.data?.autopilot),
    payload: {
      task: { assignee: who.name, title, detail: detail || null, due, capture: step.capture ?? null },
      approvalType: "tasks",
      ...(nominee ? { nominee } : {}),
      card: {
        kicker: line(notice.cardKicker, cardVars),
        title,
        ask: line(who.user ? notice.cardAsk : notice.cardAskConfirm, cardVars),
        askSub: detail || null,
        facts: [
          ["For", who.name],
          ["From", `${agent.name}, ${agent.title}`],
          ["Needed by", due],
          ["Report back", step.capture ? `${step.capture}: write it in the comment` : null],
          ["Told by", told ? `${told.channel === "email" ? "Email" : told.channel === "whatsapp" ? "WhatsApp" : told.channel === "sms" ? "SMS" : "—"} · ${told.text}` : null],
        ],
      },
    },
  });
  const where = onTeams ? "on their Microsoft Teams card and in the app" : who.user ? "in the app (they have not added the Teams app yet)" : `in the app${told ? ` · ${told.text}` : ""}`;
  // Listened for before the mission shows the task: a person who marks it done the moment it appears is heard.
  const answer = agentAccess.wait(request.id);
  await engine.update(id, (x) => {
    (x.access ??= {}).pending = [...(x.access.pending ?? []), { id: request.id, agent: step.agent, op: "handoff.start", what: request.what, at: request.at, clock: request.clock, task: true, assignee: who.name, step: key, ...(due ? { due } : {}) }];
    Object.assign(x, { status: "awaiting_approval", statusText: `Waiting for ${who.name}: ${clip(title, 90)}` });
    engine.step(x, key, { status: "waiting", detail: `With ${who.name}${due ? ` · needed by ${due}` : ""} · marked done ${where}`, assignee: who.name, ...(due ? { due } : {}), ...(told?.emailId ? { emailId: told.emailId } : {}) });
  });
  // A contact outside the directory owes the task: it goes on the case, and their "done" by message marks it done.
  if (who.contact) await partyAsked(engine, id, step, key, { kind: "task", channel: told && told.channel !== "none" ? told.channel : who.contact.phone ? "sms" : "email", to: who.contact, what: title, text: detail, dueMinutes: step.dueMinutes ?? null, taskRequestId: request.id, result: told ? { status: told.status, reason: told.text } : null });
  // In a branch of a parallel step that stopped while the task was being handed over: it is withdrawn, not waited for.
  const branch = flow.getStore()?.branch ?? null;
  const stopped = branch && !branchOpen(engine.get(id), branch);
  if (stopped) await agentAccess.withdraw(request.id, "Not needed: the process went on without this branch");
  const done = stopped ? false : await answer;
  await engine.update(id, (x) => {
    x.access.pending = (x.access.pending ?? []).filter((p) => p.id !== request.id);
    if (x.status === "awaiting_approval" && !x.access.pending.length) Object.assign(x, { status: "working", statusText: `${agent.name}: ${clip(title, 90)}` });
  });
  if (engine.get(id)?.status === "cancelled") return null;
  const r = agentAccess.get(request.id);
  const by = r?.decidedBy ? `${r.decidedBy}${r.via === "teams" ? " in Microsoft Teams" : ""}` : who.name;
  const note = clip(r?.comment, 300);
  await close(done ? { status: "done", detail: `Done · confirmed by ${by}${note ? `: “${note}”` : ""}`, assignee: who.name } : { status: "failed", detail: `${who.name} could not do it${r?.status === "expired" ? " (no longer waiting)" : ` · ${by}`}${note ? `: “${note}”` : ""}`, assignee: who.name }, done ? "done" : "declined", { by: r?.decidedBy ?? null, via: r?.via ?? null, ...(note || step.capture ? { answers: { [step.capture || `${firstName(who.name)}'s note`]: note || "(no note)" } } : {}) });
  return done ? step.next : step.otherwise;
}

/**
 * The agent asks the connected systems (Fabric, Dynamics 365, the network twin, QNBN's records, the knowledge) a
 * question during the work, read-only; the answer, with the systems it came from, is captured for the steps after it.
 */
async function runData(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const question = fill(step.question, w, { agent: agent.name });
  const label = step.capture || "Data check";
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: `Reading the systems: “${clip(question, 160)}”` });
    Object.assign(x, { status: "working", statusText: `${agent.name} is checking the data` });
  });
  // The step's result and the answer are written together (a waiting workstream is handed the answer).
  const close = (patch, result, extra = {}) =>
    engine.update(id, (x) => {
      engine.step(x, key, patch);
      x.data.log.push({ visit: key, stepId: step.id, type: "data", title: stepTitle(x, step), result, clock: hotelClock.hhmm(), at: nowIso(), ...extra });
    });
  try {
    const { chat } = await import("../assistant.js");
    // What the work captured so far (its calls, people's reports, partners' replies, hand-overs) goes with the question:
    // a check after a repair reads the engineer's report alongside the systems.
    const known = answersText(Object.assign({}, ...w.data.log.filter((e) => e.answers && (e.type !== "call" || e.outcome) && e.stepId !== step.id).map((e) => e.answers)));
    const history = known ? [{ role: "user", content: `What this work has captured so far (its calls, people's reports, partners' replies): ${clip(known, 1400)}` }, { role: "assistant", content: "Noted: I will use it together with the systems." }] : [];
    // A verification answers PASS, FAIL or UNCLEAR first: a FAIL keeps the work with a person.
    if (step.verify) history.push({ role: "user", content: VERIFY_RULE }, { role: "assistant", content: "Understood: my answer will start with PASS, FAIL or UNCLEAR." });
    let answer = null;
    // Several workstreams may read at once: a busy assistant is asked again a moment later.
    for (let attempt = 0; !answer; attempt++) {
      try {
        answer = await chat({ question: clip(question, 480), history });
      } catch (error) {
        if (error.status !== 429 || attempt >= 4) throw error;
        await engine.pause(2500 * (attempt + 1));
      }
    }
    const text = plainAnswer(answer.answer);
    const sources = [...new Set((answer.citations ?? []).map((c) => c.system).filter(Boolean))].slice(0, 5);
    const verdict = step.verify ? verdictOf(text) : null;
    const failed = verdict === "fail";
    await close({ status: failed ? "failed" : "done", detail: clip(text, 420), sources, question: clip(question, 200), ...(verdict ? { verdict } : {}) }, failed ? "failed" : "done", { answers: { [label]: clip(text, 600) }, sources, ...(verdict ? { verdict } : {}) });
  } catch (error) {
    await close({ status: "failed", detail: `Could not read the systems: ${clip(error.message, 200)}`, question: clip(question, 200) }, "failed", { answers: { [label]: "(not available)" } });
  }
  // A verification that failed goes to its own route (a person), so nothing after it claims the work is done.
  const last = engine.get(id)?.data.log.filter((e) => e.visit === key).at(-1);
  return step.verify && last?.result === "failed" ? step.otherwise || step.next : step.next;
}

/** Finds records in a list (Dynamics 365, or a source added in Admin › Integrations); the list and its count are kept for later steps. */
async function runCrm(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const system = sourceSystem(step.source);
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: `Reading ${system}…` });
    Object.assign(x, { status: "working", statusText: `${agent.name}: ${stepTitle(x, step)}` });
  });
  const label = step.capture || "Records";
  try {
    // A filter's value may come from the work: {Region}, {record.Client}.
    const filters = step.filters.map((q) => ({ ...q, value: q.value == null ? q.value : fill(String(q.value), w) }));
    const result = await designerData.query({ source: step.source, filters, sort: step.sort, limit: step.limit });
    // A source of the customer's own that can't be read has nothing standing in for it: the step fails and says why.
    if (result.unavailable) throw Object.assign(new Error(result.note), { said: true });
    const text = rowsText(result);
    const rows = result.rows.map((r) => ({ id: r.id, name: r.name, recipient: r.recipient, link: r.link, values: r.values, source: step.source }));
    await engine.update(id, (x) => {
      x.data.lists = { ...(x.data.lists ?? {}), [label.toLowerCase()]: { label, source: step.source, total: result.total, rows } };
      engine.step(x, key, { status: "done", detail: `${result.total} ${result.total === 1 ? result.noun[0] : result.noun[1]} in ${result.system}${result.total > result.rows.length ? ` (kept the first ${result.rows.length})` : ""}: ${clip(text, 320)}`, query: result.text, system: result.system, matches: rows.slice(0, 8).map((r) => ({ id: r.id, name: r.name, link: r.link })) });
      x.data.log.push({ visit: key, stepId: step.id, type: "crm", title: stepTitle(x, step), result: result.total ? "found" : "none", clock: hotelClock.hhmm(), at: nowIso(), answers: { [label]: clip(text, 600), [`${label} count`]: String(result.total) } });
    });
    return result.total === 0 && step.otherwise ? step.otherwise : step.next;
  } catch (error) {
    await engine.update(id, (x) => {
      engine.step(x, key, { status: "failed", detail: error.said ? clip(error.message, 240) : `${system} could not be read: ${clip(error.message, 200)}` });
      x.data.log.push({ visit: key, stepId: step.id, type: "crm", title: stepTitle(x, step), result: "failed", clock: hotelClock.hhmm(), at: nowIso(), answers: { [label]: "(not available)", [`${label} count`]: "0" } });
    });
    return step.otherwise || step.next;
  }
}

/** The same email, SMS, WhatsApp, Dynamics 365 task or note for each record a Find step kept, personalised with its fields. */
async function runEach(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const list = w.data.lists?.[step.list.toLowerCase()] ?? null;
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: list ? `Going through ${list.rows.length} ${list.rows.length === 1 ? "record" : "records"}…` : "Waiting for the records…" });
    Object.assign(x, { status: "working", statusText: `${agent.name}: ${stepTitle(x, step)}` });
  });
  const label = step.capture || `${step.list} reached`;
  const close = (patch, result, count) =>
    engine.update(id, (x) => {
      engine.step(x, key, patch);
      x.data.log.push({ visit: key, stepId: step.id, type: "each", title: stepTitle(x, step), result, clock: hotelClock.hhmm(), at: nowIso(), answers: { [label]: String(count) } });
    });
  if (!list) {
    await close({ status: "failed", detail: `No records called “${step.list}” yet: a Find step must run before this one` }, "failed", 0);
    return step.next;
  }
  const rows = list.rows.slice(0, step.max);
  if (["task", "note"].includes(step.channel)) {
    const gate = await engine.permitted(id, { agent: step.agent, op: "crm.write", what: `add ${rows.length} ${step.channel === "task" ? "tasks" : "notes"} in Dynamics 365 (“${clip(step.subject, 60)}”)`, step: key });
    if (!gate.ok) {
      await close({ status: "failed", detail: "Not permitted to write to Dynamics 365" }, "blocked", 0);
      return step.next;
    }
  }
  const done = [];
  const previews = [];
  const failed = [];
  // Tasks and notes kept while Dynamics 365 is reconnecting: written as soon as it answers.
  const waiting = [];
  for (const row of rows) {
    const to = row.recipient ? personFor(w, row.recipient) : null;
    const extra = { agent: agent.name, record: row, recipient: to ? callName(to.name) : row.name, contact: to?.name ?? "" };
    const subject = fill(step.subject, w, extra);
    const message = fill(step.message, w, extra);
    try {
      if (step.channel === "task" || step.channel === "note") {
        const r = await crmActivity({ kind: step.channel, regarding: row.recipient, subject, description: message });
        (r.status === "done" ? done : r.status === "queued" ? waiting : r.status === "preview" ? previews : failed).push(row.name);
      } else if (!to) {
        failed.push(`${row.name} (no contact)`);
      } else if (step.channel === "email") {
        const email = await engine.email(id, { agentKey: step.agent, to, kind: "designed", whatsappCopy: false, subject, heading: subject, subheading: w.data.scenario.name, blocks: message.split(/\n\s*\n/).map((text) => ({ type: "paragraph", text: text.trim() })).filter((b) => b.text) });
        (!email.blocked && ["sent", "queued", "sending", "simulated"].includes(email.status) ? done : email.status === "preview" ? previews : failed).push(row.name);
      } else if (!to.phone) {
        previews.push(row.name);
      } else if (step.channel === "sms") {
        const m = await engine.sms(id, { to: to.phone, text: message, kind: "designed", agentKey: step.agent, author: "ai", name: to.name, role: to.role ?? null });
        (["sent", "queued", "delivered", "simulated"].includes(m.status) ? done : m.status === "preview" ? previews : failed).push(row.name);
      } else {
        const m = await engine.whatsapp(id, { to: to.phone, text: message, kind: "designed", agentKey: step.agent, author: "ai", name: to.name, role: to.role ?? null });
        (["sent", "held", "simulated"].includes(m.status) ? done : m.status === "preview" ? previews : failed).push(row.name);
      }
    } catch (error) {
      failed.push(`${row.name} (${clip(error.message, 60)})`);
    }
    await engine.pause(250);
  }
  const verb = { email: "Emailed", sms: "Texted", whatsapp: "Sent on WhatsApp to", task: "Added a Dynamics 365 task for", note: "Added a Dynamics 365 note for" }[step.channel];
  const capped = list.total > rows.length ? ` (the first ${rows.length} of ${list.total})` : "";
  const parts = [done.length ? `${verb} ${done.length}${capped}: ${clip(done.join(", "), 220)}` : null, waiting.length ? `${waiting.length} waiting to sync to Dynamics 365 (it is reconnecting): ${clip(waiting.join(", "), 120)}` : null, previews.length ? `${previews.length} as a preview: ${clip(previews.join(", "), 120)}` : null, failed.length ? `${failed.length} not reached: ${clip(failed.join(", "), 140)}` : null].filter(Boolean);
  await close({ status: done.length || waiting.length || previews.length ? "done" : rows.length ? "failed" : "skipped", detail: parts.join(" · ") || "No records to go through", reached: done.length + waiting.length, previews: previews.length, failed: failed.length, ...(waiting.length ? { waiting: waiting.length } : {}) }, done.length || waiting.length ? "done" : "none", done.length + waiting.length + previews.length);
  return step.next;
}

/**
 * The best vendor for the job from Dynamics 365 (category or service, area, strategy, requirements), with the ranking
 * shown; a work order raised for it when the step says so. Coming back here picks the next vendor (one that declined or
 * did not answer is not asked again); when none is left the "no vendor" route runs, else the mission goes to a person.
 */
async function runVendor(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const label = step.capture || "Vendor";
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: "Ranking the vendors in Dynamics 365…" });
    Object.assign(x, { status: "working", statusText: `${agent.name}: ${stepTitle(x, step)}` });
  });
  const tried = w.data.vendorTried?.[step.id] ?? [];
  // Coming back here means the vendor chosen last declined or did not answer: its work order is cancelled before the next.
  const previous = tried.length ? (w.data.picked?.[label.toLowerCase()] ?? null) : null;
  let cancelled = null;
  if (previous?.workOrder) {
    cancelled = await vendorDirectory
      .updateWorkOrder(previous.workOrder, { status: "Cancelled", notes: `Declined or not answered: ${agent.name} chose the next vendor (${w.data.scenario.name})` })
      .then(() => previous.workOrder)
      .catch((error) => (console.error(`[workflow] ${id}: work order ${previous.workOrder} could not be cancelled:`, error.message), null));
    await engine.update(id, (x) => {
      if (x.data.picked?.[label.toLowerCase()]) x.data.picked[label.toLowerCase()].workOrder = null;
    });
  }
  const area = fill(step.area ?? "", w);
  const { ranked, source } = await vendorDirectory.rank({ category: step.category, service: step.service, area: area.includes("(not recorded)") ? "" : area, strategy: step.strategy, security: step.security, allDay: step.allDay, exclude: tried });
  const pick = ranked.find((r) => r.eligible) ?? null;
  const ranking = ranked.slice(0, 5).map((r) => ({ id: r.id, name: r.name, score: r.score, eligible: r.eligible, blockers: r.blockers.slice(0, 2), rating: r.rating, onTimePct: r.onTimePct, responseMin: r.responseMin, chosen: r.id === pick?.id }));
  const from = source === "dynamics" ? "Dynamics 365" : "the vendor registry";
  const cancelNote = cancelled ? ` · work order ${cancelled} cancelled` : "";
  if (!pick) {
    const why = ranked.length ? ranked.map((r) => `${r.name}: ${r.blockers[0] ?? "not eligible"}`).join("; ") : `no ${step.category || step.service} vendors in ${from}`;
    await engine.update(id, (x) => {
      engine.step(x, key, { status: "failed", detail: `No vendor can be dispatched: ${clip(why, 300)}${cancelNote}`, ranking });
      x.data.log.push({ visit: key, stepId: step.id, type: "vendor", title: stepTitle(x, step), result: "none", clock: hotelClock.hhmm(), at: nowIso(), answers: { [`${label} work order`]: "(none: no vendor available)" } });
    });
    if (step.otherwise) return step.otherwise;
    await finish(engine, id, null, { status: "needs_attention", summary: `No ${step.category || step.service} vendor could be dispatched: a person decides` });
    return STOP;
  }
  const vendor = vendorDirectory.vendor(pick.id);
  // Ranking leaves out vendors without anyone to contact; this guards a list that changed in between.
  const contact = vendor.contacts.find((c) => c.primary) ?? vendor.contacts[0] ?? null;
  let workOrder = null;
  if (step.workOrder) {
    const gate = await engine.permitted(id, { agent: step.agent, op: "crm.write", what: `raise a work order for ${vendor.name} in Dynamics 365`, step: key });
    if (gate.ok) {
      const client = w.data.record?.recipient?.startsWith("client:") ? w.data.record.recipient.slice(7) : null;
      // The case or order the run is about goes on the work order, as on every work order raised from a ticket.
      const ticket = w.data.record?.source === "cases" ? w.data.record.id : null;
      const order = w.data.record?.source === "orders" ? w.data.record.id : null;
      const about = ticket ?? order;
      workOrder = await vendorDirectory.raiseWorkOrder({ vendorId: vendor.id, title: `${vendor.name} · ${step.service || vendor.category}${area ? ` · ${area}` : ""}${about ? ` · ${about}` : ""}`, workType: step.service || vendor.category, region: area || null, ticket, order, client, missionId: id, raisedBy: `${agent.name} (AI agent) · ${w.data.scenario.name}` }).catch((error) => {
        console.error(`[workflow] ${id}: the work order for ${vendor.name} could not be raised:`, error.message);
        return { id: null, status: "failed", detail: error.message };
      });
    }
  }
  const woNote = workOrder?.id ? ` · work order ${workOrder.id}${workOrder.status === "preview" ? " (kept in the app: Dynamics 365 is not connected)" : workOrder.status === "queued" ? " (waiting to sync: Dynamics 365 is reconnecting)" : ""}` : workOrder?.status === "failed" ? ` · the work order could not be raised in Dynamics 365 (${clip(workOrder.detail, 140)})` : "";
  const others = ranking.filter((r) => !r.chosen).slice(0, 3).map((r) => (r.eligible ? `${r.name} ${r.score}` : `${r.name}: ${r.blockers[0]}`));
  const answers = { [label]: vendor.name, [`${label} contact`]: contact?.name ?? vendor.name, [`${label} phone`]: contact?.phone ?? vendor.phone ?? "", [`${label} rating`]: pick.rating != null ? `${pick.rating} / 5` : "not rated yet", [`${label} ETA`]: `${pick.responseMin} minutes`, [`${label} work order`]: workOrder?.id ?? "(none raised)" };
  await engine.update(id, (x) => {
    x.data.picked = { ...(x.data.picked ?? {}), [label.toLowerCase()]: { vendor: vendor.id, contact: contact ? `vcon:${contact.id}` : null, workOrder: workOrder?.id ?? null } };
    x.data.vendorTried = { ...(x.data.vendorTried ?? {}), [step.id]: [...tried, vendor.id] };
    engine.step(x, key, { status: "done", detail: `${vendor.name} (${pick.score}/100 from ${from}: rating ${pick.rating ?? "n/a"}, on time ${pick.onTimePct ?? "n/a"}%, about ${pick.responseMin} min)${tried.length ? ` after ${tried.length} tried` : ""}${cancelNote}${others.length ? ` · then ${others.join(" · ")}` : ""}${woNote}`, ranking, vendor: { id: vendor.id, name: vendor.name, url: vendor.d365?.url ?? null }, ...(workOrder?.url ? { d365Url: workOrder.url } : vendor.d365?.url ? { d365Url: vendor.d365.url } : {}) });
    x.data.log.push({ visit: key, stepId: step.id, type: "vendor", title: stepTitle(x, step), result: "chosen", clock: hotelClock.hhmm(), at: nowIso(), answers });
  });
  // A work order raised for the vendor is what the vendor owes the case.
  if (workOrder?.id && contact) await partyAsked(engine, id, step, key, { kind: "workorder", channel: contact.email ? "email" : contact.phone ? "sms" : "call", to: crmPerson(`vcon:${contact.id}`), what: `Take on work order ${workOrder.id}: ${step.service || vendor.category}${area ? ` in ${area}` : ""}`, workOrder: { id: workOrder.id, label: `${vendor.name} · ${step.service || vendor.category}` }, result: { status: "sent" } });
  return step.next;
}

/** The agent weighs what the work knows and takes one of the routes, saying why (the first route when the AI cannot answer). */
async function runDecide(engine, id, step) {
  const w = engine.get(id);
  const agent = AGENTS[step.agent];
  const label = step.capture || "Decision";
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: "Weighing the options…" });
    Object.assign(x, { status: "working", statusText: `${agent.name} is deciding` });
  });
  const known = answersText(Object.assign({}, ...w.data.log.filter((e) => e.answers).map((e) => e.answers)));
  const record = w.data.record ? Object.entries(w.data.record.values ?? {}).map(([k, v]) => `${fieldOf(w.data.record.source, k)?.label ?? k}: ${v}`).join("; ") : "";
  let choice = null;
  let reason = "";
  try {
    const out = await chatJson(
      [
        { role: "system", content: `You are ${agent.name}, ${agent.title}. In a business process you choose exactly one route from the options, using only the facts given. Return JSON: {"route": one of the route labels exactly, "reason": one sentence citing the facts}.` },
        { role: "user", content: JSON.stringify({ decide: fill(step.question, w), facts: clip(known, 2400) || "(nothing captured yet)", record: record || undefined, routes: step.routes.map((r) => ({ label: r.label, when: fill(r.when, w) || undefined })) }) },
      ],
      { maxTokens: 500 },
    );
    choice = step.routes.find((r) => r.label.toLowerCase() === String(out?.route ?? "").trim().toLowerCase()) ?? null;
    reason = clip(out?.reason, 300);
  } catch (error) {
    reason = `The AI could not answer (${clip(error.message, 80)}): the first route was taken`;
  }
  choice ??= step.routes[0];
  await engine.update(id, (x) => {
    engine.step(x, key, { status: "done", detail: `“${choice.label}”${reason ? `: ${reason}` : ""}`, routes: step.routes.map((r) => ({ label: r.label, chosen: r === choice })) });
    x.data.log.push({ visit: key, stepId: step.id, type: "decide", title: stepTitle(x, step), result: choice.label, clock: hotelClock.hhmm(), at: nowIso(), answers: { [label]: choice.label, [`${label} reason`]: reason || "(no reason given)" } });
  });
  return choice.next;
}

// ---------- V6: several things at once, waits, time limits (SLA), sub-processes and Dynamics 365 records ----------

// The work a step belongs to while it runs: the engine and, inside a parallel step, its branch ({ group, index }:
// the parallel step's visit and the branch's place), so the step's relay row, its call and its time limit know it.
const flow = new AsyncLocalStorage();
// The flow carries on later: a wait, a sub-process or the branches of a parallel step take it on from there.
const LATER = Symbol("later");
// A relay row that has finished, one way or another.
const SETTLED = new Set(["done", "failed", "skipped", "preview"]);
// How deep sub-processes may start sub-processes.
const MAX_DEPTH = 3;
// A timer looks again at least this often: a reply is looked for, and a presenter may move the hotel clock on.
const LOOK_MS = 15_000;
const RECORD_NOUN = { opportunity: ["an opportunity", "the opportunity"], workorder: ["a work order", "the work order"], case: ["a case", "the case"], task: ["a task", "the task"], note: ["a note", "the note"], account: ["an account", "the account"] };
// The field an update finds its record by when it gives the record's own reference (work orders: QNBN's vendor work orders).
const ID_FIELD = { opportunity: "opportunityid", workorder: "qnbn_vendorworkorderid", case: "incidentid", task: "activityid", note: "annotationid", account: "accountid" };
const CHANNEL_WORD = { email: "by email", sms: "by SMS", whatsapp: "on WhatsApp", call: "on the call", partner: "over A2A", a2a: "over A2A", human: "on their task", link: "on their update link", manual: "by phone or in person" };

// The Dynamics 365 records the steps write (server/d365-records.js); tests put their own in.
let records = { createRecord, updateRecord };
// The time the timers go by (tests move it on).
let testNow = null;
const nowMs = () => testNow?.() ?? Date.now();
const isoAt = (ms) => new Date(ms).toISOString();
/** The hotel clock `minutes` from now (minutes after midnight), or null past midnight (then only real time counts). */
const clockIn = (minutes) => {
  const at = hotelClock.exact() + minutes;
  return at < 1440 ? Math.round(at * 100) / 100 : null;
};
/** Due by real time, or by the hotel clock when a presenter moved it on to that time. */
const isDue = (at, clock) => nowMs() >= Date.parse(at) || (clock != null && hotelClock.exact() >= clock);

function branchOf(w, ref) {
  return ref ? (w?.data.parallel?.[ref.group]?.branches?.[ref.index] ?? null) : null;
}
/** Whether a branch still runs: its parallel step has not joined or stopped, and neither has a branch it sits in. */
function branchOpen(w, ref) {
  if (!ref) return true;
  const g = w?.data.parallel?.[ref.group];
  const b = g?.branches?.[ref.index];
  return Boolean(g && g.status === "running" && b && ["running", "stalled"].includes(b.status) && branchOpen(w, g.parent));
}

// ---- timers: waits and time limits are kept on the mission, so a restart arms them again ----
const timers = new Map();
let clockWatched = false;

/** Looks at a wait or a time limit again at `dueMs`, and never later than LOOK_MS from now. */
function arm(engine, id, kind, key, dueMs) {
  const name = `${id}|${kind}|${key}`;
  clearTimeout(timers.get(name)?.handle);
  const handle = setTimeout(
    () => {
      timers.delete(name);
      look(engine, id, kind, key).catch((error) => console.error(`[workflow] ${id}: the ${kind} of ${key} could not be checked:`, error.message));
    },
    Math.max(0, Math.min(LOOK_MS, dueMs - nowMs())),
  );
  handle.unref?.();
  timers.set(name, { handle, engine, id, kind, key });
  // A presenter moving the demo clock on brings what falls due by then forward too.
  if (!clockWatched) {
    clockWatched = true;
    hotelClock.on("change", () => lookAll().catch(() => {}));
  }
}

async function look(engine, id, kind, key) {
  if (kind === "sla") return checkSla(engine, id, key);
  if (kind === "retry") {
    const r = await settleRetry(engine, id, key);
    if (r?.waiting) arm(engine, id, "retry", key, r.waiting);
    else if (r) await advance(engine, id, r.next, r.branch);
    return;
  }
  const r = await settleWait(engine, id, key);
  if (r?.waiting) arm(engine, id, "wait", key, r.waiting);
  else if (r) await advance(engine, id, r.next, r.branch);
}

/** Every armed wait and time limit looked at now, side by side (one that carries a flow on never holds up the others). */
async function lookAll() {
  const all = [...timers.values()];
  for (const t of all) {
    clearTimeout(t.handle);
    timers.delete(`${t.id}|${t.kind}|${t.key}`);
  }
  await Promise.all(all.map((t) => look(t.engine, t.id, t.kind, t.key).catch((error) => console.error(`[workflow] ${t.id}: the ${t.kind} of ${t.key} could not be checked:`, error.message))));
}

// ---- several things at once ----

/**
 * A parallel step: each branch runs side by side from its first step, with its own steps (calls, messages, partners'
 * agents, people's tasks, approvals, waits…), until a route to "join" (or no route) ends it. The process carries on at
 * "Then" when every branch is done ("all") or as soon as one is ("any": the others stop, their open work withdrawn).
 */
async function runParallel(engine, id, step) {
  const parent = flow.getStore()?.branch ?? null;
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    x.data.parallel = { ...(x.data.parallel ?? {}), [key]: { key, stepId: step.id, join: step.join, next: step.next || "", parent, status: "running", startedAt: nowIso(), branches: step.branches.map((start, i) => ({ n: i + 1, start, status: "running", keys: [], current: null, endedAt: null })) } };
    engine.step(x, key, { status: "running", detail: `${step.branches.length} branches side by side · carries on when ${step.join === "any" ? "the first one is" : "all are"} done` });
    Object.assign(x, { status: "working", statusText: `${AGENTS[step.agent]?.name ?? "The team"}: ${clip(stepTitle(x, step), 120)}` });
  });
  await Promise.all(step.branches.map((start, index) => advance(engine, id, start, { group: key, index }).catch((error) => branchFailed(engine, id, { group: key, index }, error))));
  return LATER;
}

/** A branch reached "join": the last one ("all") or the first one ("any") carries the process on. */
async function arriveAtJoin(engine, id, ref) {
  let after = null;
  await engine.update(id, (x) => {
    const g = x.data.parallel?.[ref.group];
    const b = g?.branches?.[ref.index];
    if (!g || g.status !== "running" || !b || !["running", "stalled"].includes(b.status)) return false;
    Object.assign(b, { status: "joined", current: null, endedAt: nowIso() });
    const step = stepOf(x, g.stepId);
    const joined = g.branches.filter((y) => y.status === "joined").length;
    if (g.join === "any" ? joined < 1 : joined < g.branches.length) {
      const stalled = g.branches.filter((y) => y.status === "stalled");
      engine.step(x, g.key, { status: "running", detail: `${joined} of ${g.branches.length} branches done${stalled.length ? ` · branch ${stalled.map((y) => y.n).join(" and ")} needs a person` : ""}` });
      // Only a branch that needs a person is left: the mission shows it.
      if (stalled.length && !g.branches.some((y) => y.status === "running")) Object.assign(x, { status: "needs_attention", statusText: `A branch of “${clip(step ? stepTitle(x, step) : "the parallel step", 80)}” needs a person · retry it` });
      return;
    }
    const stopped = g.branches.filter((y) => y.status !== "joined");
    for (const y of stopped) Object.assign(y, { status: "stopped", endedAt: nowIso() });
    Object.assign(g, { status: "joined", joinedAt: nowIso() });
    engine.step(x, g.key, { status: "done", detail: g.join === "any" ? `Branch ${b.n} finished first: carrying on${stopped.length ? ` (${stopped.length} other branch${stopped.length === 1 ? "" : "es"} stopped)` : ""}` : `All ${g.branches.length} branches done` });
    x.data.log.push({ visit: g.key, stepId: g.stepId, type: "parallel", title: step ? stepTitle(x, step) : "Parallel", result: g.join === "any" ? `branch ${b.n}` : "all", clock: hotelClock.hhmm(), at: nowIso() });
    after = { next: g.next, parent: g.parent ?? null, stopped: stopped.map((y) => y.n - 1) };
  });
  if (!after) return;
  if (after.stopped.length) await stopBranches(engine, id, ref.group, after.stopped, "Not needed: another branch finished first");
  return advance(engine, id, after.next, after.parent);
}

/**
 * Stops branches (and the parallel steps nested in them): their queued calls are cancelled, people's open tasks and
 * approvals withdrawn, their waits and sub-processes ended, and what had not happened yet is shown as not needed.
 */
async function stopBranches(engine, id, group, indexes, reason) {
  const w = engine.get(id);
  if (!w) return;
  const keys = new Set();
  const groups = new Set();
  const collect = (ref) => {
    for (const k of branchOf(w, ref)?.keys ?? []) {
      keys.add(k);
      const inner = w.data.parallel?.[k];
      if (inner && !groups.has(k)) {
        groups.add(k);
        inner.branches.forEach((_, i) => collect({ group: k, index: i }));
      }
    }
  };
  for (const index of indexes) collect({ group, index });
  if (!keys.size) return;
  const requests = (w.access?.pending ?? []).filter((p) => keys.has(p.step)).map((p) => ({ id: p.id, what: p.what }));
  const children = Object.values(w.data.subprocess ?? {}).filter((e) => e.status === "waiting" && keys.has(e.key)).map((e) => e.child);
  await engine.update(id, (x) => {
    for (const k of groups) {
      const g = x.data.parallel?.[k];
      if (g?.status !== "running") continue;
      g.status = "stopped";
      for (const y of g.branches) if (["running", "stalled"].includes(y.status)) Object.assign(y, { status: "stopped", endedAt: nowIso() });
    }
    for (const c of x.calls) if (keys.has(c.step) && ["held", "queued"].includes(c.status)) c.status = "cancelled";
    for (const e of Object.values(x.data.waits ?? {})) if (keys.has(e.key) && e.status === "waiting") e.status = "closed";
    for (const e of Object.values(x.data.retries ?? {})) if (keys.has(e.key) && e.status === "waiting") e.status = "closed";
    for (const e of Object.values(x.data.subprocess ?? {})) if (keys.has(e.key) && e.status === "waiting") e.status = "closed";
    for (const row of x.steps) if (keys.has(row.key) && ["pending", "waiting", "running"].includes(row.status)) Object.assign(row, { status: "skipped", detail: reason, at: nowIso() });
    const g = x.data.parallel?.[group];
    if (g && requests.length) g.withdrawn = [...(g.withdrawn ?? []), ...requests.map((r) => r.what)];
  });
  for (const r of requests) await agentAccess.withdraw(r.id, reason).catch(() => {});
  for (const child of children) await Promise.resolve(engine.cancel?.(child)).catch(() => {});
  // A person's task or approval handed over just as the branch stopped is withdrawn a moment later.
  const sweep = setTimeout(() => {
    const late = (engine.get(id)?.access?.pending ?? []).filter((p) => keys.has(p.step) && agentAccess.get(p.id)?.status === "pending");
    if (!late.length) return;
    Promise.resolve(
      engine.update(id, (x) => {
        const g = x.data.parallel?.[group];
        if (!g) return false;
        g.withdrawn = [...(g.withdrawn ?? []), ...late.map((p) => p.what)];
      }),
    )
      .then(() => Promise.all(late.map((p) => agentAccess.withdraw(p.id, reason))))
      .catch(() => {});
  }, 1000);
  sweep.unref?.();
}

/** Stops a parallel step whose branches still run (the process ended in one of them, or was cancelled). */
async function stopGroup(engine, id, groupKey, reason) {
  const g = engine.get(id)?.data.parallel?.[groupKey];
  if (!g || g.status !== "running") return;
  const open = g.branches.filter((y) => ["running", "stalled"].includes(y.status)).map((y) => y.n - 1);
  await engine.update(id, (x) => {
    const gg = x.data.parallel?.[groupKey];
    if (gg?.status !== "running") return false;
    gg.status = "stopped";
    for (const y of gg.branches) if (["running", "stalled"].includes(y.status)) Object.assign(y, { status: "stopped", endedAt: nowIso() });
    if (!SETTLED.has(x.steps.find((s) => s.key === gg.key)?.status)) engine.step(x, gg.key, { status: "skipped", detail: reason });
  });
  await stopBranches(engine, id, groupKey, open, reason);
}

/**
 * A branch found stopped after its step finished: a person's task or approval withdrawn by the stop reads as not
 * needed (not as refused), and leaves no "blocked by policy" note on the mission.
 */
async function settleStopped(engine, id, ref) {
  await engine.update(id, (x) => {
    const g = x.data.parallel?.[ref.group];
    const b = g?.branches?.[ref.index];
    if (b?.status !== "stopped" || !b.endedAt) return false;
    let changed = false;
    for (const row of x.steps) {
      if (!(b.keys ?? []).includes(row.key) || row.status !== "failed" || !row.at || row.at < b.endedAt) continue;
      Object.assign(row, { status: "skipped", detail: "Not needed: the process went on without this branch" });
      delete row.blocked;
      changed = true;
    }
    if (x.access?.blocked?.length && g.withdrawn?.length) {
      const before = x.access.blocked.length;
      x.access.blocked = x.access.blocked.filter((e) => !(e.at >= b.endedAt && g.withdrawn.includes(e.what)));
      changed ||= x.access.blocked.length !== before;
    }
    if (!changed) return false;
  });
}

/** A branch that could not carry on (an error in one of its steps): the mission goes to a person. */
async function branchFailed(engine, id, ref, error) {
  console.error(`[workflow] ${id}: a branch could not carry on:`, error);
  await Promise.resolve(
    engine.update(id, (x) => {
      const b = branchOf(x, ref);
      if (b?.status === "running") b.status = "stalled";
      if (!FINAL.has(x.status)) Object.assign(x, { status: "needs_attention", statusText: "Stopped: a branch could not carry on (see the server log)" });
    }),
  ).catch(() => {});
}

/** Branches side by side may leave a person's decision open while another branch works: the mission still shows it. */
async function showWaiting(engine, id) {
  const w = engine.get(id);
  const open = (w?.access?.pending ?? []).find((p) => agentAccess.get(p.id)?.status === "pending");
  if (!open || w.status !== "working") return;
  await engine.update(id, (x) => {
    if (x.status !== "working") return false;
    Object.assign(x, { status: "awaiting_approval", statusText: open.task ? `Waiting for ${open.assignee ?? "a person"}: ${clip(open.what, 90)}` : `Waiting for a person: ${AGENTS[open.agent]?.name ?? "an agent"} asks to ${clip(open.what, 90)}` });
  });
}

// ---- waits ----

/** Who replies to a step: the person a message or call went to, the partner's agent, the person given the task. */
function replierOf(w, from) {
  if (!from) return null;
  if (["email", "sms", "whatsapp"].includes(from.type)) return personFor(w, from.to)?.name ?? null;
  if (from.type === "call") return personFor(w, from.contact)?.name ?? null;
  if (from.type === "partner") return agentMesh.known(from.partner)?.name ?? null;
  if (from.type === "human") return assigneeOf(from, w)?.name ?? null;
  return null;
}

function waitTitle(w, step) {
  if (step.for === "time") return `Wait ${step.minutes} minute${step.minutes === 1 ? "" : "s"}`;
  if (step.for === "condition") return `Wait until ${clip(step.until, 80)}`;
  const who = replierOf(w, stepOf(w, step.from));
  return who ? `Wait for ${who}'s reply` : "Wait for the reply";
}

function waitDetail(w, step, wait) {
  if (step.for === "time") return `Waiting ${step.minutes} min, until ${wait.dueClock != null ? hhmm(wait.dueClock) : "later"}`;
  const by = wait.timeoutClock != null ? hhmm(wait.timeoutClock) : `${step.timeoutMinutes} min from now`;
  if (step.for === "condition") return `Waiting until ${clip(step.until, 120)} · at most until ${by}`;
  return `Waiting for ${replierOf(w, stepOf(w, step.from)) ?? "the reply"} to answer “${clip(stepOf(w, step.from) ? stepTitle(w, stepOf(w, step.from)) : "the step", 80)}” · at most until ${by}`;
}

/**
 * A wait: some minutes, a reply to an earlier step or a condition on what was captured. It is kept on the mission (so a
 * restart picks it up again) and looked at by a timer; a reply or condition that does not come in time takes the
 * time-out route, else "Then". A reply is captured for the steps after it.
 */
async function runWait(engine, id, step) {
  const branch = flow.getStore()?.branch ?? null;
  const start = nowMs();
  const minutes = step.for === "time" ? step.minutes : (step.timeoutMinutes ?? 60);
  const wait = { stepId: step.id, for: step.for, from: step.from || null, until: step.until || null, startedAt: isoAt(start), startClock: hotelClock.hhmm(), branch, status: "waiting", ...(step.for === "time" ? { dueAt: isoAt(start + minutes * 60_000), dueClock: clockIn(minutes) } : { timeoutAt: isoAt(start + minutes * 60_000), timeoutClock: clockIn(minutes) }) };
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    x.data.waits = { ...(x.data.waits ?? {}), [key]: { key, ...wait } };
    const detail = waitDetail(x, step, wait);
    engine.step(x, key, { status: "waiting", detail });
    Object.assign(x, { status: "working", statusText: `${AGENTS[step.agent]?.name ?? "The team"}: ${clip(detail, 120)}` });
  });
  const r = await settleWait(engine, id, key);
  if (r?.waiting) {
    arm(engine, id, "wait", key, r.waiting);
    return LATER;
  }
  return r ? r.next : LATER;
}

/** Whether a wait is over: { next, branch } to carry on, { waiting: ms } to look again then, or null (closed). */
async function settleWait(engine, id, key) {
  const w = engine.get(id);
  const wait = w?.data.waits?.[key];
  if (!wait || wait.status !== "waiting") return null;
  const step = stepOf(w, wait.stepId);
  if (!step || FINAL.has(w.status) || (wait.branch && !branchOpen(w, wait.branch))) {
    await engine.update(id, (x) => {
      const e = x.data.waits?.[key];
      if (e?.status !== "waiting") return false;
      e.status = "closed";
    });
    return null;
  }
  let outcome = null;
  let reply = null;
  if (wait.for === "time") outcome = isDue(wait.dueAt, wait.dueClock) ? "time" : null;
  else if (wait.for === "reply") {
    reply = await replyTo(w, step, wait).catch((error) => (console.error(`[workflow] ${id}: a reply could not be looked for:`, error.message), null));
    outcome = reply ? "reply" : null;
  } else outcome = untilHolds(w, step.until) ? "condition" : null;
  if (!outcome && wait.for !== "time" && isDue(wait.timeoutAt, wait.timeoutClock)) outcome = "timeout";
  if (!outcome) return { waiting: wait.for === "time" ? Date.parse(wait.dueAt) : Math.min(Date.parse(wait.timeoutAt), nowMs() + LOOK_MS) };
  const label = step.capture || "Reply";
  const next = outcome === "timeout" ? step.timeout || step.next : step.next;
  const detail =
    outcome === "time"
      ? `Waited ${step.minutes} min`
      : outcome === "reply"
        ? `${reply.from} replied${CHANNEL_WORD[reply.channel] ? ` ${CHANNEL_WORD[reply.channel]}` : ""}: “${clip(reply.text, 220)}”`
        : outcome === "condition"
          ? `${clip(step.until, 120)}: yes`
          : `No ${wait.for === "reply" ? "reply" : "change"} within ${step.timeoutMinutes} min: ${step.timeout ? "took the time-out route" : "carried on"}`;
  let claimed = false;
  await engine.update(id, (x) => {
    const e = x.data.waits?.[key];
    if (e?.status !== "waiting") return false;
    Object.assign(e, { status: "done", outcome, endedAt: nowIso(), ...(reply ? { reply: { channel: reply.channel, from: reply.from, at: reply.at } } : {}) });
    engine.step(x, key, { status: "done", detail, ...(outcome === "timeout" ? { timedOut: true } : {}) });
    x.data.log.push({ visit: key, stepId: step.id, type: "wait", title: stepTitle(x, step), result: outcome, clock: hotelClock.hhmm(), at: nowIso(), ...(reply ? { answers: { [label]: clip(reply.text, 600) } } : {}) });
    claimed = true;
  });
  return claimed ? { next, branch: wait.branch ?? null } : null;
}

/**
 * The reply a wait looks for: what the work already holds for that step (a partner's agent's answer, a person's report
 * on their task, a call's outcome), else a message from the person it wrote to (an email linked to this mission, a
 * WhatsApp or SMS from their number) since the step sent it.
 */
async function replyTo(w, step, wait) {
  const from = stepOf(w, step.from);
  if (!from) return null;
  const held = w.data.log
    .filter((e) => e.stepId === from.id && (e.type === "call" ? Boolean(e.outcome) : e.type === "human" ? ["done", "declined"].includes(e.result) : e.type === "partner" ? !["failed", "missing", "blocked"].includes(e.result) && e.answers : Boolean(e.answers && Object.keys(e.answers).length)))
    .at(-1);
  if (held) {
    // A party's answer the case captured for this step (partyReplied): in their own words.
    if (held.type === "reply") return { channel: held.channel ?? "reply", from: held.from ?? replierOf(w, from) ?? "They", at: held.at, text: held.text || answersText(held.answers) };
    const text = held.type === "call" ? [held.label, answersText(held.answers)].filter(Boolean).join(" · ") : answersText(held.answers) || (held.result === "done" ? "Done" : "Could not do it");
    return { channel: held.type === "human" ? "human" : held.type, from: held.contactName ?? held.assignee ?? replierOf(w, from) ?? "They", at: held.at, text };
  }
  if (!["email", "sms", "whatsapp"].includes(from.type)) return null;
  const person = personFor(w, from.to);
  if (!person) return null;
  const since = Date.parse(w.data.log.filter((e) => e.stepId === from.id).at(-1)?.at ?? wait.startedAt);
  if (from.type === "email") {
    const { inbox } = await import("../inbox.js");
    const m = inbox.list().find((r) => r.workflowId === w.id && Date.parse(r.receivedAt) > since && (!r.actingAs || r.actingAs.key === person.key || r.actingAs.name === person.name));
    return m ? { channel: "email", from: m.actingAs?.name ?? m.from?.name ?? person.name, at: m.receivedAt, text: m.own || m.text || m.subject || "(no text)" } : null;
  }
  const { toE164, whatsapp } = await import("../whatsapp.js");
  const phone = toE164(person.phone);
  if (!phone) return null;
  const list = from.type === "whatsapp" ? whatsapp.list() : (await import("../sms.js")).sms.list();
  const m = list.find((x) => x.direction === "in" && x.phone === phone && Date.parse(x.createdAt) > since);
  return m ? { channel: from.type, from: person.name, at: m.createdAt, text: m.text || "(no text)" } : null;
}

/** A wait's condition on what the work captured, read as Condition steps read theirs. */
function untilHolds(w, until) {
  const parsed = parseUntil(until);
  if (!parsed) return false;
  const results = parsed.clauses.map((c) => holds({ operator: c.operator, value: c.value }, fieldValue(w, c.field)));
  return parsed.any ? results.some(Boolean) : results.every(Boolean);
}

/**
 * A party answered what a step asked them, and the mission's case captured it (server/cases.js: by its reference, their
 * address or number, their partner agent or their update link): a wait for that step's reply carries on now, and a task
 * given to a contact outside the directory is done when they say it is. `engine`: the mission's (the app's when null).
 * { resumed }.
 */
export async function partyReplied(engine, missionId, { stepId, key = null, channel = null, from = "They", text = "", at = nowIso(), done = false } = {}) {
  engine ??= (await import("../workflows.js")).workflows;
  const w = engine.get(missionId);
  if (!w || w.type !== "custom" || FINAL.has(w.status) || !stepId) return { resumed: false };
  const task = (w.access?.pending ?? []).find((p) => p.task && p.step === key);
  if (task) {
    if (!done || agentAccess.get(task.id)?.status !== "pending") return { resumed: false };
    await agentAccess.decideRequest(task.id, true, `${from} (${CHANNEL_WORD[channel] ?? "in their reply"})`, { via: channel, comment: clip(text, 300) });
    return { resumed: true };
  }
  // Only a reply a wait reads (now, or later in the flow) is kept on the mission: a step's own answer stays the step's.
  if (!w.data.scenario.steps.some((s) => s.type === "wait" && s.for === "reply" && s.from === stepId)) return { resumed: false };
  await engine.update(missionId, (x) => void x.data.log.push({ visit: key ?? stepId, stepId, type: "reply", title: "Reply", result: done ? "done" : "reply", channel, from, text: clip(text, 600), answers: { Reply: clip(text, 600) }, clock: hotelClock.hhmm(), at }));
  const waits = Object.values(engine.get(missionId)?.data.waits ?? {}).filter((e) => e.status === "waiting" && e.for === "reply" && e.from === stepId);
  for (const wait of waits) await look(engine, missionId, "wait", wait.key);
  return { resumed: waits.length > 0 };
}

// ---- time limits (SLA) ----

/** A step with a time limit started: the limit is kept on the mission and a timer looks at it when it falls due. */
function startSla(x, step, key, engine) {
  const start = nowMs();
  const due = start + step.sla.minutes * 60_000;
  x.data.slas = { ...(x.data.slas ?? {}), [key]: { key, stepId: step.id, minutes: step.sla.minutes, escalateTo: step.sla.escalateTo, message: step.sla.message ?? "", startedAt: isoAt(start), startClock: hotelClock.hhmm(), dueAt: isoAt(due), dueClock: clockIn(step.sla.minutes), status: "open" } };
  if (engine) arm(engine, x.id, "sla", key, due);
}

/** A time limit fell due: met (the step is done, or the mission is over) or missed, and then escalated. */
async function checkSla(engine, id, key) {
  const w = engine.get(id);
  const sla = w?.data.slas?.[key];
  if (!sla || sla.status !== "open") return;
  const row = w.steps.find((s) => s.key === key);
  if (FINAL.has(w.status) || SETTLED.has(row?.status)) {
    const late = SETTLED.has(row?.status) && row.at && row.at > sla.dueAt;
    await engine.update(id, (x) => {
      const e = x.data.slas?.[key];
      if (e?.status !== "open") return false;
      Object.assign(e, { status: late ? "missed" : "met", closedAt: nowIso() });
    });
    return;
  }
  if (!isDue(sla.dueAt, sla.dueClock)) return arm(engine, id, "sla", key, Date.parse(sla.dueAt));
  let claimed = false;
  await engine.update(id, (x) => {
    const e = x.data.slas?.[key];
    if (e?.status !== "open") return false;
    e.status = "escalating";
    claimed = true;
  });
  if (claimed) await escalate(engine, id, key);
}

/**
 * A missed time limit: the step's agent tells the person named (by email, or by SMS when there is no address) or hands
 * it to the AI agent named; it is logged on the mission (a relay row and the mission's escalations) and the step
 * carries on. Sending goes through the agent's permissions like every message.
 */
async function escalate(engine, id, key) {
  const w = engine.get(id);
  const sla = w.data.slas[key];
  const step = stepOf(w, sla.stepId);
  const row = w.steps.find((s) => s.key === key);
  const by = AGENTS[step?.agent] ? step.agent : w.lead;
  const agent = AGENTS[by];
  const title = row?.title ?? (step ? stepTitle(w, step) : "A step");
  const target = slaTarget(sla.escalateTo) ?? sla.escalateTo;
  const toAgent = AGENTS[target] ? target : null;
  const person = toAgent ? null : personFor(w, target);
  const name = toAgent ? AGENTS[toAgent].name : (person?.name ?? sla.escalateTo);
  const text = fill(sla.message, w, { agent: agent?.name ?? "", recipient: person ? callName(person.name) : name }) || `“${title}” is not done within its ${sla.minutes}-minute time limit (it started at ${sla.startClock}). Please check on it.`;
  let result;
  try {
    if (toAgent) result = { ok: true, via: "agent", detail: `${AGENTS[toAgent].name} takes it over: “${clip(text, 220)}”` };
    else if (!person) result = { ok: false, via: "none", detail: `Nobody told: ${sla.escalateTo} is no longer in the contacts` };
    else if (person.email || person.realEmail || !person.phone) {
      const email = await engine.email(id, { agentKey: by, to: person, kind: "designed", whatsappCopy: false, smsCopy: false, subject: `Time limit missed: ${clip(title, 90)}`, heading: `Time limit missed: ${clip(title, 90)}`, subheading: w.data.scenario.name, blocks: [{ type: "paragraph", text }, { type: "facts", rows: [["Process", w.data.scenario.name], ["Step", title], ["Time limit", `${sla.minutes} minutes`], ["Started", sla.startClock], ["Mission", id]] }] });
      result = { ok: !email.blocked && !["failed", "cancelled"].includes(email.status), via: "email", detail: email.blocked ? email.reason : `Emailed ${person.name}${email.status === "preview" ? ` (preview: ${email.reason ?? "not sent"})` : ""}: “${clip(text, 160)}”`, emailId: email.id ?? null };
    } else {
      const m = await engine.sms(id, { to: person.phone, text: `${config.hotel.name}: ${text}`, kind: "designed", agentKey: by, author: "ai", name: person.name, role: person.role ?? null });
      result = { ok: ["sent", "queued", "delivered", "simulated"].includes(m.status), via: "sms", detail: m.blocked ? m.reason : `Texted ${person.name} (${m.status}): “${clip(text, 160)}”` };
    }
  } catch (error) {
    result = { ok: false, via: "none", detail: `Not sent: ${clip(error.message, 160)}` };
  }
  await engine.update(id, (x) => {
    const e = x.data.slas?.[key];
    if (e) Object.assign(e, { status: "escalated", escalatedAt: nowIso(), to: name, via: result.via, sent: result.ok });
    const rowKey = `${key}-sla`;
    if (!x.steps.some((s) => s.key === rowKey)) {
      const at = x.steps.findIndex((s) => s.key === key);
      x.steps.splice(at < 0 ? x.steps.length : at + 1, 0, { key: rowKey, actor: toAgent ?? by, title: `Time limit missed: ${name} ${toAgent ? "takes it over" : "is told"}`, status: "pending", detail: null, at: null, sla: true });
    }
    engine.step(x, rowKey, { status: result.ok ? "done" : "failed", detail: result.detail, ...(result.emailId ? { emailId: result.emailId } : {}) });
    x.data.log.push({ visit: rowKey, stepId: sla.stepId, type: "sla", title: `Time limit missed: ${title}`, result: result.ok ? "escalated" : "failed", to: name, via: result.via, minutes: sla.minutes, clock: hotelClock.hhmm(), at: nowIso() });
    x.data.escalations = [...(x.data.escalations ?? []), { key, stepId: sla.stepId, to: name, via: result.via, minutes: sla.minutes, at: nowIso(), clock: hotelClock.hhmm() }].slice(-20);
  });
}

// ---- sub-processes ----

/** A saved process by its id (any edition's) or its name (this edition's): what a sub-process step runs. */
function savedProcess(ref) {
  const text = String(ref ?? "").trim();
  if (!text) return null;
  const byId = designer.scenario(text);
  if (byId) return byId;
  const name = text.toLowerCase();
  return designer.editionScenarios().find((s) => s.name.toLowerCase() === name) ?? null;
}

/** The guest or record a sub-process is about: its own, else this run's when it is the same kind. */
function childGuest(child, w) {
  if (child.subject?.type !== "guest") return null;
  return (child.subject.guestId ? crm.get(child.subject.guestId) : null) ?? guestOf(w);
}
function childRecord(child, w) {
  if (child.subject?.type !== "record" || child.subject.recordId || !w.data.record) return null;
  return !child.subject.source || w.data.record.source === child.subject.source ? { ...w.data.record } : null;
}
/** What a finished sub-process captured (its calls' answers, partners' replies, people's reports, its records…). */
const childAnswers = (c) => Object.assign({}, ...(c?.data?.log ?? []).filter((e) => e.answers && e.type !== "handoff" && (e.type === "call" ? Boolean(e.outcome) : ANSWERING.has(e.type))).map((e) => e.answers));

/**
 * A sub-process: another saved process runs as a child mission (its own steps, calls and approvals), handed the inputs
 * as captured answers. Parent and child are linked (data.parent, data.children); this process waits for it (durably:
 * it carries on when the child ends, even after a restart) and captures its outcome and what it captured. Completed →
 * "Then"; ended needing a person, cancelled or not started → "If it does not complete" (else "Then").
 */
async function runSubprocess(engine, id, step) {
  const w = engine.get(id);
  const branch = flow.getStore()?.branch ?? null;
  const agentKey = AGENTS[step.agent] ? step.agent : w.lead;
  const agent = AGENTS[agentKey];
  const child = savedProcess(step.scenario);
  const name = child?.name ?? step.scenario;
  const label = step.capture || "Sub-process outcome";
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: `Starting “${name}”…` });
    Object.assign(x, { status: "working", statusText: `${agent?.name ?? "The team"}: ${clip(stepTitle(x, step), 120)}` });
  });
  const fail = async (detail, result = "failed") => {
    await engine.update(id, (x) => {
      if (detail) engine.step(x, key, { status: "failed", detail });
      x.data.log.push({ visit: key, stepId: step.id, type: "subprocess", title: stepTitle(x, step), result, clock: hotelClock.hhmm(), at: nowIso(), answers: { [label]: "(not run)" } });
    });
    return step.otherwise || step.next;
  };
  if (!child) return fail(`“${step.scenario}” is not a saved process in this edition: save it in the Designer first`);
  const depth = (w.data.parent?.depth ?? 0) + 1;
  if (child.id === w.data.scenarioId) return fail(`“${name}” is this process itself: it cannot run itself as a sub-process`);
  if (depth > MAX_DEPTH) return fail(`Sub-processes go at most ${MAX_DEPTH} deep: “${name}” was not started`);
  // Starting another mission is the agent's "Hand work to colleagues" permission.
  const gate = await engine.permitted(id, { agent: agentKey, op: "handoff.start", what: `start “${clip(name, 80)}” as a sub-process`, step: key });
  if (!gate.ok) return fail(null, "blocked");
  const inputs = Object.fromEntries(
    Object.entries(step.inputs ?? {})
      .map(([k, v]) => [k, clip(fill(String(v ?? ""), w, { agent: agent?.name ?? "" }), 400)])
      .filter(([, v]) => v),
  );
  let started;
  try {
    started = await engine.start("custom", {
      scenario: { ...child, known: [...new Set([...(child.known ?? []), ...Object.keys(inputs)])] },
      guest: childGuest(child, w),
      record: childRecord(child, w),
      trigger: w.trigger ?? "operator",
      autopilot: Boolean(w.data.autopilot),
      handoff: Object.keys(inputs).length ? { from: w.data.scenario.name, title: `Handed over by “${w.data.scenario.name}” (${id})`, answers: inputs } : null,
      parent: { id, visit: key, stepId: step.id, name: w.data.scenario.name, depth },
    });
  } catch (error) {
    return fail(`Could not start “${name}”: ${clip(error.message, 200)}`);
  }
  watchChildren(engine);
  await engine.update(id, (x) => {
    x.data.subprocess = { ...(x.data.subprocess ?? {}), [key]: { key, stepId: step.id, child: started.id, name, startedAt: nowIso(), branch, status: "waiting" } };
    x.data.children = [...(x.data.children ?? []), { id: started.id, name, visit: key, at: nowIso() }];
    engine.step(x, key, { status: "waiting", detail: `“${name}” runs as mission ${started.id}: this process carries on when it ends`, child: started.id });
    x.statusText = `Waiting for “${clip(name, 80)}” (${started.id})`;
  });
  const r = await settleChild(engine, id, key);
  return r ? r.next : LATER;
}

/** Whether a sub-process has ended: { next, branch } to carry on (its outcome captured), else null. */
async function settleChild(engine, parentId, key) {
  const p = engine.get(parentId);
  const entry = p?.data.subprocess?.[key];
  if (!entry || entry.status !== "waiting") return null;
  const step = stepOf(p, entry.stepId);
  if (!step || FINAL.has(p.status) || (entry.branch && !branchOpen(p, entry.branch))) {
    await engine.update(parentId, (x) => {
      const e = x.data.subprocess?.[key];
      if (e?.status !== "waiting") return false;
      e.status = "closed";
    });
    return null;
  }
  const child = engine.get(entry.child);
  // Ended: final, or needing a person because its own flow ended that way (not a step that stopped and can be retried).
  const ended = !child ? "missing" : FINAL.has(child.status) ? child.status : child.status === "needs_attention" && child.data?.log?.at(-1)?.type === "end" ? "needs_attention" : null;
  if (!ended) {
    if (child?.status === "needs_attention") {
      const note = `“${entry.name}” (${child.id}) needs a person: ${clip(child.statusText, 160) ?? "see its mission"}`;
      await engine.update(parentId, (x) => {
        const row = x.steps.find((s) => s.key === key);
        if (!row || row.detail === note) return false;
        engine.step(x, key, { status: "waiting", detail: note });
      });
    }
    return null;
  }
  const outcome = ended === "completed" ? child.statusText || "Completed" : ended === "missing" ? "The sub-process is no longer there" : `${{ needs_attention: "Needs a person", cancelled: "Cancelled", rejected: "Rejected" }[ended] ?? ended}: ${child.statusText ?? ""}`;
  const label = step.capture || "Sub-process outcome";
  let claimed = false;
  await engine.update(parentId, (x) => {
    const e = x.data.subprocess?.[key];
    if (e?.status !== "waiting") return false;
    Object.assign(e, { status: "done", outcome: ended, endedAt: nowIso() });
    engine.step(x, key, { status: ended === "completed" ? "done" : "failed", detail: `“${e.name}” ${ended === "completed" ? "completed" : ended === "needs_attention" ? "ended needing a person" : ended === "missing" ? "is no longer there" : ended} (${e.child}): ${clip(outcome, 240)}`, child: e.child });
    x.data.log.push({ visit: key, stepId: step.id, type: "subprocess", title: stepTitle(x, step), result: ended, child: e.child, clock: hotelClock.hhmm(), at: nowIso(), answers: { ...childAnswers(child), [label]: clip(outcome, 400) } });
    claimed = true;
  });
  return claimed ? { next: ended === "completed" ? step.next : step.otherwise || step.next, branch: entry.branch ?? null } : null;
}

// A child mission that ends lets its parent carry on (the engine says when any mission changes).
const watched = new WeakSet();
function watchChildren(engine) {
  if (watched.has(engine) || typeof engine.on !== "function") return;
  watched.add(engine);
  engine.on("workflow", (w) => {
    const parent = w?.data?.parent;
    if (!parent?.id || !(FINAL.has(w.status) || w.status === "needs_attention")) return;
    settleChild(engine, parent.id, parent.visit)
      .then((r) => (r ? advance(engine, parent.id, r.next, r.branch) : null))
      .catch((error) => console.error(`[workflow] ${parent.id} could not carry on after its sub-process ${w.id}:`, error.message));
  });
}

// ---- Dynamics 365 records ----

/**
 * Creates or updates a record in Dynamics 365 (an opportunity, a work order, a case, a task, a note or an account),
 * its fields filled from the work, through server/d365-records.js: while Dynamics 365 is away it waits to sync, and a
 * copy of the app without it keeps the record locally. The agent's permission to write to the CRM and the guardrails
 * apply; a large opportunity or work order (or one whose value is only known now) is approved by a person first. The
 * record's reference ({Opportunity}) and link are captured; written → "Then", else "If it can't be written".
 */
async function runD365Record(engine, id, step) {
  const w = engine.get(id);
  const agentKey = AGENTS[step.agent] ? step.agent : w.lead;
  const agent = AGENTS[agentKey];
  const label = step.capture || D365_RECORD_LABEL[step.table] || "Record";
  const extra = { agent: agent?.name ?? "" };
  const fields = Object.fromEntries(Object.entries(step.fields ?? {}).map(([k, v]) => [k, fill(String(v ?? ""), w, extra)]));
  const match = step.op === "update" && step.match ? { field: step.match.field, value: fill(String(step.match.value ?? ""), w, extra) } : null;
  const regarding = step.regarding ? { table: step.regarding.table, id: fill(String(step.regarding.id ?? ""), w, extra) } : null;
  const named = fields.name || fields.title || fields.subject || match?.value || "";
  const what = `${step.op === "update" ? "update" : "create"} ${RECORD_NOUN[step.table]?.[step.op === "update" ? 1 : 0] ?? "a record"} in Dynamics 365${named ? `: “${clip(named, 80)}”` : ""}`;
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: `${what[0].toUpperCase()}${what.slice(1)}…` });
    Object.assign(x, { status: "working", statusText: `${agent?.name ?? "The team"}: ${clip(stepTitle(x, step), 120)}` });
  });
  const close = (patch, result, more = {}) =>
    engine.update(id, (x) => {
      if (patch) engine.step(x, key, patch);
      x.data.log.push({ visit: key, stepId: step.id, type: "d365record", title: stepTitle(x, step), result, clock: hotelClock.hhmm(), at: nowIso(), ...more });
    });
  const needs = approvalFor({ table: step.table, op: step.op, fields });
  const gate = await engine.permitted(id, { agent: agentKey, op: "crm.write", amount: needs?.amount ?? null, what, step: key, signOff: Boolean(needs) });
  if (!gate.ok) {
    await close(null, "blocked", { answers: { [label]: "(not written)" } });
    return step.otherwise || step.next;
  }
  let out;
  try {
    const by = `${agent?.name ?? "An AI agent"} (AI agent) · ${w.data.scenario.name}`;
    const byId = match && (match.field === "id" || match.field.toLowerCase() === ID_FIELD[step.table]);
    out = step.op === "update" ? await records.updateRecord({ table: step.table, ...(byId ? { id: match.value } : { match }), fields, by }) : await records.createRecord({ table: step.table, fields, regarding, by });
  } catch (error) {
    out = { ok: false, summary: error.message };
  }
  if (!out?.ok) {
    await close({ status: "failed", detail: `Not written in Dynamics 365: ${clip(out?.summary || out?.error || "no answer", 260)}` }, "failed", { answers: { [label]: "(not written)" } });
    return step.otherwise || step.next;
  }
  const where = out.pending ? " · waiting to sync: Dynamics 365 is reconnecting" : out.local ? " · kept in the app (no Dynamics 365 connected)" : "";
  await close(
    { status: "done", detail: `${clip(out.summary || `${what} (${out.id ?? "done"})`, 300)}${where}`, ...(out.id ? { d365Id: out.id } : {}), ...(out.link ? { d365Url: out.link } : {}), ...(out.pending ? { sync: "waiting" } : {}), record: { table: step.table, op: step.op, id: out.id ?? null } },
    out.pending ? "queued" : "done",
    { answers: { [label]: out.id ?? "(recorded)", ...(out.link ? { [`${label} link`]: out.link } : {}) }, record: { table: step.table, op: step.op, id: out.id ?? null, link: out.link ?? null, pending: Boolean(out.pending), local: Boolean(out.local) } },
  );
  return step.next;
}

// ---- V7: platform actions, AI agents' jobs and values ----

// The AI agents' jobs (server/agent-work.js), loaded when a step first needs one; the tests put their own in.
let agentWork = null;
const PRACTICE = (w) => Boolean(w?.data?.autopilot);

/**
 * A platform action (server/platform-actions.js) run by the step's agent: its inputs filled from the work, the agent's
 * operation checked here as every step's is (allowed, a person asked, or blocked: a guardrail tightens it) and the action
 * then run as already checked. Its summary is kept under the step's title and each output under its label (`from`: a
 * path in the result's data). Done → "Then"; otherwise the step fails (see afterStep for where it goes).
 */
async function runActionStep(engine, id, step) {
  const w = engine.get(id);
  const agentKey = AGENTS[step.agent] ? step.agent : w.lead;
  const agent = AGENTS[agentKey];
  const action = getAction(step.action);
  const extra = { agent: agent?.name ?? "" };
  // A JSON input (a record's fields, an API's body) is filled so that it stays JSON.
  const json = (k) => action?.inputs?.find((i) => i.key === k)?.type === "json";
  const inputs = Object.fromEntries(Object.entries(step.inputs ?? {}).map(([k, v]) => [k, json(k) ? fillJson(String(v ?? ""), w, extra) : fill(String(v ?? ""), w, extra)]));
  const label = summaryLabel(step);
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: `${action?.title ?? step.action}…` });
    Object.assign(x, { status: "working", statusText: `${agent?.name ?? "The team"}: ${clip(stepTitle(x, step), 120)}` });
  });
  // The step's result and what it keeps are written together (a waiting workstream is handed both). The log keeps what
  // it ran with and what came back (JSON inputs read as JSON), clipped and without anything secret-looking.
  const ranWith = kept(Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, json(k) ? parsedOr(v) : v])), KEPT_CHARS);
  const close = (patch, result, more = {}) =>
    engine.update(id, (x) => {
      if (patch) engine.step(x, key, patch);
      x.data.log.push({ visit: key, stepId: step.id, type: "action", title: stepTitle(x, step), action: step.action, result, clock: hotelClock.hhmm(), at: nowIso(), inputs: ranWith, ...more });
    });
  const notRun = Object.fromEntries([label, ...(step.outputs ?? []).map((o) => o.label)].map((l) => [l, "(not run)"]));
  if (!action) {
    await close({ status: "failed", detail: `“${step.action}” is not one of the platform's actions here` }, "failed", { status: "invalid", answers: notRun });
    return step.otherwise || step.next;
  }
  if (action.agentOp) {
    const amount = action.amountFrom && Number.isFinite(Number(inputs[action.amountFrom])) ? Number(inputs[action.amountFrom]) : null;
    const named = inputs.title || inputs.subject || "";
    const gate = await engine.permitted(id, { agent: agentKey, op: action.agentOp, amount, what: `${action.title.toLowerCase()}${named ? `: “${clip(named, 80)}”` : ""}`, step: key });
    if (engine.get(id)?.status === "cancelled") return null;
    if (!gate.ok) {
      await close(null, "blocked", { status: "blocked", answers: notRun });
      return step.otherwise || step.next;
    }
  }
  const result = await runAction(step.action, inputs, { agent: agentKey, gated: true, missionId: id, step: key, via: "designer", practice: PRACTICE(w) });
  const answers = { [label]: clip(result.summary, 600) || (result.ok ? "Done" : "Not done") };
  for (const o of step.outputs ?? []) answers[o.label] = !result.ok ? "(not recorded)" : !o.from || o.from === "summary" ? answers[label] : outputText(result.data, o.from);
  await close(
    { status: result.ok ? "done" : "failed", detail: clip(result.summary, 400) || (result.ok ? "Done" : "Not done"), actionStatus: result.status, ...(result.link ? { link: result.link } : {}), ...(result.status === "blocked" ? { blocked: true } : {}) },
    result.ok ? "done" : result.status === "blocked" ? "blocked" : "failed",
    { status: result.status, answers, data: kept(result.data, KEPT_CHARS), ...(result.link ? { link: result.link } : {}) },
  );
  return result.ok ? step.next : step.otherwise || step.next;
}

// What a mission's log keeps of an action's inputs and results, and of an agent's tool calls: values under keys that
// name a secret (a password, a token, an API key, a sign-in) are left out, and the rest is clipped.
const KEPT_CHARS = 4_000;
const SECRETISH = /secret|password|passwd|token|api[-_]?key|authori[sz]ation|signature|cookie|credential/i;
const parsedOr = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};
/** A value as the log keeps it: no secret-looking keys (or bearer credentials), at most `max` characters of JSON. */
function kept(value, max) {
  if (value === undefined || value === null) return null;
  const json = JSON.stringify(value, (k, v) => (k && SECRETISH.test(k) ? undefined : typeof v === "string" && /^bearer\s/i.test(v) ? "[hidden]" : v));
  if (json === undefined) return null;
  return json.length <= max ? JSON.parse(json) : { clipped: true, preview: json.slice(0, max) };
}

/** A value at a path in an action's result, as the text a later step reads ("(not recorded)" when it is not there). */
function outputText(data, from) {
  let node = data;
  for (const part of String(from).split(".")) {
    if (node === null || node === undefined || typeof node !== "object") return "(not recorded)";
    node = Array.isArray(node) ? (/^\d+$/.test(part) ? node[Number(part)] : undefined) : node[part];
  }
  return valueText(node);
}

/**
 * An AI agent's job's tool calls, clipped for the mission view: each one's title and status as the job gave them, its
 * inputs without secrets, and for a question to a colleague the agent asked.
 */
const clipTrace = (trace) =>
  (Array.isArray(trace) ? trace : []).slice(0, 20).map((t) => {
    const asked = t?.kind === "delegate" ? String(t?.input?.agent ?? "") : "";
    return {
      at: t?.at ?? null,
      kind: clip(t?.kind, 20),
      tool: clip(t?.tool, 80),
      title: clip(t?.title, 120),
      status: clip(t?.status, 20),
      input: clip(typeof t?.input === "string" ? t.input : JSON.stringify(kept(t?.input, 600)), 300),
      ok: typeof t?.ok === "boolean" ? t.ok : null,
      summary: clip(t?.summary, 240),
      ...(asked ? { agent: clip(asked, 60), agentName: clip(AGENTS[asked]?.name ?? asked, 60) } : {}),
    };
  });

/**
 * An AI agent's job (server/agent-work.js): the agent works the goal out with the actions it is given (none: its skills'
 * tools) and the knowledge, and returns its summary and the results asked for, kept under their labels. The step itself
 * is not gated: every tool the agent uses is checked inside the job. Its trace (each tool call) is kept on the step.
 */
async function runAgentStep(engine, id, step) {
  const w = engine.get(id);
  const agentKey = AGENTS[step.agent] ? step.agent : w.lead;
  const agent = AGENTS[agentKey];
  const goal = fill(step.goal, w, { agent: agent?.name ?? "" });
  const label = summaryLabel(step);
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: `Working on it: “${clip(goal, 160)}”` });
    Object.assign(x, { status: "working", statusText: `${agent?.name ?? "The agent"}: ${clip(stepTitle(x, step), 120)}` });
  });
  const close = (patch, result, more = {}) =>
    engine.update(id, (x) => {
      engine.step(x, key, patch);
      x.data.log.push({ visit: key, stepId: step.id, type: "agent", title: stepTitle(x, step), result, clock: hotelClock.hhmm(), at: nowIso(), goal: clip(goal, 2_000), ...more });
    });
  const notRun = Object.fromEntries([label, ...(step.outputs ?? []).map((o) => o.label)].map((l) => [l, "(not run)"]));
  let work = agentWork;
  if (!work) work = await import("../agent-work.js").catch(() => null);
  if (typeof work?.runAgentJob !== "function") {
    await close({ status: "failed", detail: "AI agents' jobs are not available on this server" }, "failed", { status: "unavailable", answers: notRun });
    return step.otherwise || step.next;
  }
  let result;
  try {
    result = await work.runAgentJob({
      agent: agentKey,
      goal,
      context: { missionId: id, scenario: { id: w.data.scenarioId ?? null, name: w.data.scenario.name }, record: w.data.record ?? null, answers: answersOf(w) },
      actions: step.actions?.length ? step.actions : null,
      knowledge: step.knowledge !== false,
      outputs: step.outputs ?? [],
      maxSteps: step.maxSteps ?? 6,
      missionId: id,
      step: key,
      practice: PRACTICE(w),
    });
  } catch (error) {
    result = { ok: false, status: "failed", summary: `The job could not run: ${clip(error.message, 200)}`, outputs: {}, trace: [], needsApproval: [] };
  }
  if (engine.get(id)?.status === "cancelled") return null;
  const ok = Boolean(result?.ok);
  const summary = clip(result?.summary, 600) || (ok ? "Done" : "Not done");
  const answers = { [label]: summary };
  for (const o of step.outputs ?? []) {
    const v = result?.outputs?.[o.label];
    answers[o.label] = v === undefined || v === null || v === "" ? "(not recorded)" : valueText(v);
  }
  const trace = clipTrace(result?.trace);
  const asks = (Array.isArray(result?.needsApproval) ? result.needsApproval : []).slice(0, 10).map((n) => ({ action: clip(n?.action, 80), reason: clip(n?.reason, 200) }));
  const detail = !ok && asks.length ? `Needs a person's approval first: ${asks.map((n) => `${n.action}${n.reason ? ` (${n.reason})` : ""}`).join("; ")}` : summary;
  await close({ status: ok ? "done" : "failed", detail: clip(detail, 420), jobStatus: result?.status ?? (ok ? "done" : "failed"), trace, ...(asks.length ? { needsApproval: asks } : {}) }, ok ? "done" : "failed", { status: result?.status ?? (ok ? "done" : "failed"), answers, trace, ...(asks.length ? { needsApproval: asks } : {}) });
  return ok ? step.next : step.otherwise || step.next;
}

/**
 * Values worked out from the work, in order (a later value may use an earlier one): text with {placeholders}, or an
 * expression after "=" (server/expressions.js), in the organisation's time zone. Each is kept under its label; one that
 * can't be worked out fails the step with the reason.
 */
async function runSet(engine, id, step) {
  const agent = AGENTS[step.agent] ?? AGENTS[engine.get(id)?.lead];
  let key;
  await engine.update(id, (x) => {
    key = addVisit(x, step);
    engine.step(x, key, { status: "running", detail: "Working out the values…" });
  });
  const worked = {};
  let problem = null;
  for (const v of step.values ?? []) {
    const w = engine.get(id);
    try {
      worked[v.label] = clip(isExpression(v.value) ? formatResult(worksOut(v.value, w, { agent: agent?.name ?? "" }, worked)) : fill(v.value, w, { agent: agent?.name ?? "" }, worked), 2_000) ?? "";
    } catch (error) {
      problem = `${v.label}: ${clip(error.message, 200)}`;
      break;
    }
  }
  await engine.update(id, (x) => {
    engine.step(x, key, problem ? { status: "failed", detail: problem } : { status: "done", detail: clip(Object.entries(worked).map(([k, v]) => `${k}: ${clip(v, 80)}`).join(" · ") || "Nothing to set", 420) });
    x.data.log.push({ visit: key, stepId: step.id, type: "set", title: stepTitle(x, step), result: problem ? "failed" : "done", clock: hotelClock.hhmm(), at: nowIso(), ...(problem ? { error: problem } : { answers: worked }) });
  });
  return step.next;
}

const FLOW_RUNNERS = { parallel: runParallel, wait: runWait, subprocess: runSubprocess, d365record: runD365Record, action: runActionStep, agent: runAgentStep, set: runSet };

// ---- when a step fails: retries, its error route, or a person ----
//
// A step FAILS when its runner throws, or when the log entry it wrote for that visit ends "failed" or "blocked" (blocked:
// refused by the agent's permissions, a guardrail or a person who declined it; a call fails when it ends without an
// outcome). Outcomes a step routes by design are not failures: an approval declined, a person who could not do their
// task, nothing found, no vendor left, a time-out, a "No", a sub-process that ended needing a person.
// A step that fails then, in this order:
//   1. is tried again, `retry.times` times `retry.delayMinutes` apart (a timer kept on the mission, like a wait's, so it
//      survives a restart; each try is a new visit, logged as an attempt), unless it was blocked or an action refused
//      its inputs or its run: waiting changes no policy, no person's decision and no input;
//   2. takes its own route for not succeeding when it has one and it is set: "otherwise" of an action, an agent's job,
//      a Dynamics 365 record, a sub-process, a person's task and a verification;
//   3. takes its error route (onError);
//   4. else does what it did before error routes existed: an action, an agent's job, values and an expression that
//      can't be worked out leave the mission to a person (Retry runs the step again); any other step goes where its
//      runner sent it (a message that was not sent carries on, as it always has).
const FAILED_RESULTS = new Set(["failed", "blocked"]);
const OWN_FAILURE_ROUTE = new Set(["action", "agent", "d365record", "subprocess", "human"]);
const ownFailureRoute = (step) => OWN_FAILURE_ROUTE.has(step.type) || (step.type === "data" && step.verify === true);
const personOnFailure = (step) => ["action", "agent", "set"].includes(step.type) || (step.type === "condition" && step.operator === "expression");
const lastVisitOf = (w, stepId) => [...(w?.data.visits ?? [])].reverse().find((v) => v.stepId === stepId) ?? null;
const entryOf = (w, key, type) => [...(w?.data.log ?? [])].reverse().find((e) => e.visit === key && e.type === type) ?? null;

/**
 * After a step's runner returned `returned` (where it would go): the route the flow takes, LATER when the step is tried
 * again later, or STOP when it is left to a person. A step that did not fail clears its run of failed tries.
 */
async function afterStep(engine, id, step, returned, branch) {
  const w = engine.get(id);
  if (!w || FINAL.has(w.status)) return returned;
  const visit = lastVisitOf(w, step.id);
  const entry = visit && entryOf(w, visit.key, step.type);
  if (!visit || !FAILED_RESULTS.has(entry?.result)) {
    const tries = w.data.attempts?.[step.id];
    if (tries && visit)
      await engine.update(id, (x) => {
        delete x.data.attempts?.[step.id];
        const row = x.steps.find((s) => s.key === visit.key);
        if (row) Object.assign(row, { attempt: tries + 1, detail: `${row.detail ?? "Done"} (try ${tries + 1})` });
      });
    return returned;
  }
  return onFailure(engine, id, step, { key: visit.key, branch, returned, blocked: entry.result === "blocked" || ["invalid", "forbidden"].includes(entry.status), reason: entry.error ?? w.steps.find((s) => s.key === visit.key)?.detail ?? null });
}

/** A runner that threw: the step failed (its row and log say why) when a retry or a route handles it; else it stops as before. */
async function threw(engine, id, step, branch, error) {
  const w = engine.get(id);
  const visit = lastVisitOf(w, step.id);
  const handled = step.retry?.times || step.onError || (ownFailureRoute(step) && step.otherwise) || personOnFailure(step);
  if (!visit || !handled || FINAL.has(w?.status)) throw error;
  console.error(`[workflow] ${id}: step ${step.id} could not run:`, error);
  await engine.update(id, (x) => {
    engine.step(x, visit.key, { status: "failed", detail: `Could not run: ${clip(error.message, 200) ?? "an error"}` });
    x.data.log.push({ visit: visit.key, stepId: step.id, type: step.type, title: stepTitle(x, step), result: "failed", error: clip(error.message, 200), clock: hotelClock.hhmm(), at: nowIso() });
  });
  return onFailure(engine, id, step, { key: visit.key, branch, returned: step.next, blocked: false, reason: error.message });
}

async function onFailure(engine, id, step, { key, branch, returned, blocked, reason }) {
  const w = engine.get(id);
  const attempt = (w.data.attempts?.[step.id] ?? 0) + 1;
  if (!blocked && step.retry?.times && attempt <= step.retry.times) return scheduleRetry(engine, id, step, { key, branch, attempt });
  const to = ownFailureRoute(step) && step.otherwise ? step.otherwise : step.onError || null;
  if (attempt > 1 || (to && to === step.onError))
    await engine.update(id, (x) => {
      delete x.data.attempts?.[step.id];
      const row = x.steps.find((s) => s.key === key);
      const target = to && to !== JOIN ? stepOf(x, to) : null;
      const then = to === step.onError && to ? ` · error route: ${to === JOIN ? "the join" : target ? stepTitle(x, target) : to}` : "";
      if (row) Object.assign(row, { detail: `${row.detail ?? "Failed"}${attempt > 1 ? ` · gave up after ${attempt} tries` : ""}${then}` });
      if (then) x.data.log.push({ visit: key, stepId: step.id, type: "error", title: `${row?.title ?? stepTitle(x, step)}: error route`, result: "error route", to, attempts: attempt, clock: hotelClock.hhmm(), at: nowIso() });
    });
  if (to) return to;
  if (personOnFailure(step)) return stall(engine, id, step, { key, branch, reason });
  return returned;
}

/** A failed step tried again later: its retry is kept on the mission and a timer looks at it when it falls due. */
async function scheduleRetry(engine, id, step, { key, branch, attempt }) {
  const delay = step.retry.delayMinutes ?? 0;
  const start = nowMs();
  const due = start + delay * 60_000;
  const of = step.retry.times + 1;
  const entry = { key, stepId: step.id, attempt, of, branch, startedAt: isoAt(start), dueAt: isoAt(due), dueClock: clockIn(delay), status: "waiting" };
  await engine.update(id, (x) => {
    x.data.retries = { ...(x.data.retries ?? {}), [key]: entry };
    x.data.attempts = { ...(x.data.attempts ?? {}), [step.id]: attempt };
    const row = x.steps.find((s) => s.key === key);
    const when = delay ? `at ${entry.dueClock != null ? hhmm(entry.dueClock) : `${delay} min from now`}` : "now";
    if (row) Object.assign(row, { attempt, detail: `${row.detail ?? "Failed"} · try ${attempt} of ${of}: tries again ${when}` });
    x.data.log.push({ visit: key, stepId: step.id, type: "retry", title: `Try again: ${row?.title ?? stepTitle(x, step)}`, result: "scheduled", attempt: attempt + 1, of, dueAt: entry.dueAt, clock: hotelClock.hhmm(), at: nowIso() });
    if (x.status === "working") x.statusText = `${clip(row?.title ?? stepTitle(x, step), 80)} did not succeed: trying again ${when}`;
  });
  arm(engine, id, "retry", key, due);
  return LATER;
}

/** Whether a retry is due: { next, branch } to run the step again, { waiting: ms } to look again then, or null (closed). */
async function settleRetry(engine, id, key) {
  const w = engine.get(id);
  const r = w?.data.retries?.[key];
  if (!r || r.status !== "waiting") return null;
  if (!stepOf(w, r.stepId) || FINAL.has(w.status) || (r.branch && !branchOpen(w, r.branch))) {
    await engine.update(id, (x) => {
      const e = x.data.retries?.[key];
      if (e?.status !== "waiting") return false;
      e.status = "closed";
    });
    return null;
  }
  if (!isDue(r.dueAt, r.dueClock)) return { waiting: Date.parse(r.dueAt) };
  let claimed = false;
  await engine.update(id, (x) => {
    const e = x.data.retries?.[key];
    if (e?.status !== "waiting") return false;
    Object.assign(e, { status: "done", endedAt: nowIso() });
    claimed = true;
  });
  return claimed ? { next: r.stepId, branch: r.branch ?? null } : null;
}

/** A step left to a person: the mission needs attention (its branch stalls) and Retry runs the step again. */
async function stall(engine, id, step, { key, branch, reason }) {
  await engine.update(id, (x) => {
    x.data.stalled = [...(x.data.stalled ?? []).filter((e) => e.key !== key), { key, stepId: step.id, branch: branch ?? null, at: nowIso() }];
    const b = branchOf(x, branch);
    if (b?.status === "running") b.status = "stalled";
    const title = x.steps.find((s) => s.key === key)?.title ?? stepTitle(x, step);
    if (!FINAL.has(x.status)) Object.assign(x, { status: "needs_attention", statusText: `${clip(title, 80)} did not succeed${reason ? `: ${clip(String(reason), 140)}` : ""} · retry it, or change the process` });
  });
  return STOP;
}

/** Runs one step (not a call or an end): the route it took, LATER when the flow carries on later, or STOP. */
function runStep(engine, id, step) {
  if (FLOW_RUNNERS[step.type]) return FLOW_RUNNERS[step.type](engine, id, step);
  if (["crm", "each", "vendor", "decide"].includes(step.type)) return { crm: runCrm, each: runEach, vendor: runVendor, decide: runDecide }[step.type](engine, id, step);
  return step.type === "email"
    ? sendEmail(engine, id, step)
    : step.type === "whatsapp"
      ? sendWhatsApp(engine, id, step)
      : step.type === "sms"
        ? sendSms(engine, id, step)
        : step.type === "approval"
          ? runApproval(engine, id, step)
          : step.type === "d365"
            ? runD365(engine, id, step)
            : step.type === "record"
              ? runRecord(engine, id, step)
              : step.type === "condition"
                ? runCondition(engine, id, step)
                : step.type === "partner"
                  ? runPartner(engine, id, step)
                  : step.type === "human"
                    ? runHuman(engine, id, step)
                    : step.type === "data"
                      ? runData(engine, id, step)
                      : runTask(engine, id, step);
}

// ---- after a restart ----

// When this copy of the app started: a step still in progress from before then was cut off by a restart.
const BOOT = new Date().toISOString();
// Missions whose open work this copy of the app has picked up again.
const resumed = new Set();
// How often missions waiting on something else are looked at (see sweep).
const SWEEP_MS = 60_000;

const isOpen = (w) => Object.values(w.data?.waits ?? {}).some((e) => e.status === "waiting") || Object.values(w.data?.subprocess ?? {}).some((e) => e.status === "waiting") || Object.values(w.data?.parallel ?? {}).some((g) => g.status === "running") || Object.values(w.data?.slas ?? {}).some((e) => e.status === "open") || Object.values(w.data?.retries ?? {}).some((e) => e.status === "waiting");

/** A mission's open waits, retries and time limits armed (unless they are) and its sub-processes followed. */
function rearm(engine, w) {
  const id = w.id;
  for (const sla of Object.values(w.data.slas ?? {})) if (sla.status === "open" && !timers.has(`${id}|sla|${sla.key}`)) arm(engine, id, "sla", sla.key, Date.parse(sla.dueAt));
  for (const wait of Object.values(w.data.waits ?? {})) if (wait.status === "waiting" && !timers.has(`${id}|wait|${wait.key}`)) arm(engine, id, "wait", wait.key, nowMs());
  for (const r of Object.values(w.data.retries ?? {})) if (r.status === "waiting" && !timers.has(`${id}|retry|${r.key}`)) arm(engine, id, "retry", r.key, Date.parse(r.dueAt));
  const children = Object.values(w.data.subprocess ?? {}).filter((e) => e.status === "waiting");
  if (children.length) watchChildren(engine);
  for (const e of children)
    settleChild(engine, id, e.key)
      .then((r) => (r ? advance(engine, id, r.next, r.branch) : null))
      .catch((error) => console.error(`[workflow] ${id} could not carry on after its sub-process:`, error.message));
}

// The steps a restart can cut off that are picked up again; any other step in progress then goes to a person.
const RESUMABLE = new Set(["email", "sms", "whatsapp", "task", "action", "agent", "set"]);

/**
 * The message a step sent before the app stopped, found in the message records: the email, WhatsApp or SMS of this
 * mission, of a designed step, to this step's recipient, made after the step started and not another step's. { patch,
 * result } for the step's row and log, { unsure: true } when it was still being sent, or null when there is none.
 */
async function sentProof(w, step, row) {
  const person = personFor(w, step.to);
  const since = Date.parse(row?.at ?? w.createdAt) - 2_000;
  const claimed = new Set(w.steps.flatMap((s) => [s.emailId, s.whatsappId, s.smsId]).filter(Boolean));
  const ours = (m) => m.workflowId === w.id && m.kind === "designed" && !claimed.has(m.id) && Date.parse(m.createdAt) >= since;
  const first = (list) => list.filter(ours).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] ?? null;
  if (step.type === "email") {
    const { mailer } = await import("../mailer.js");
    const e = first(mailer.list().filter((m) => !person || m.to?.key === person.key || m.to?.name === person.name));
    if (!e) return null;
    if (e.status === "sending") return { unsure: true };
    return { patch: emailStep(e, `Emailed to ${e.to?.name ?? e.deliveredTo ?? "the contact"}`), result: e.status };
  }
  const { toE164, whatsapp } = await import("../whatsapp.js");
  const phone = person?.phone ? toE164(person.phone) : null;
  const list = step.type === "whatsapp" ? whatsapp.list() : (await import("../sms.js")).sms.list();
  const m = first(list.filter((x) => x.direction === "out" && (!phone || x.phone === phone)));
  if (!m) return null;
  if (m.status === "sending") return { unsure: true };
  const done = step.type === "whatsapp" ? ["sent", "held", "simulated"] : ["sent", "queued", "delivered", "simulated", "handset"];
  const status = done.includes(m.status) ? "done" : m.status === "preview" ? "preview" : m.status === "cancelled" ? "skipped" : "failed";
  const detail = status === "done" ? `${step.type === "whatsapp" ? "Sent on WhatsApp to" : "Texted"} ${m.phone ?? person?.name ?? "the contact"}` : status === "preview" ? `Preview only (${m.reason ?? "not sent"})` : `Not sent: ${m.reason ?? `${step.type === "whatsapp" ? "WhatsApp" : "SMS"} error`}`;
  return { patch: { status, detail, [step.type === "whatsapp" ? "whatsappId" : "smsId"]: m.id }, result: m.status };
}

/**
 * A step a restart cut off, picked up honestly: never reported as done without proof. A message is confirmed from the
 * message records (sentProof); a platform action from the action log (this mission's run of this step), and a read is
 * simply run again; values are worked out again. What can't be confirmed is marked "Interrupted by a restart: not
 * confirmed" and takes the step's error route when it has one; without one a message or an agent's task carries on (the
 * log says it was not confirmed) and an action or an agent's job goes to a person. Returns "resumed", "stalled" (any
 * other step: it goes to a person, or to its error route) or "skip".
 */
async function resumeStep(engine, id, key, branch) {
  const w = engine.get(id);
  const visit = w?.data.visits.find((v) => v.key === key);
  const step = visit && stepOf(w, visit.stepId);
  const row = w?.steps.find((s) => s.key === key);
  if (!step || !row) return "skip";
  const go = (next) => {
    if (next !== LATER && next !== STOP) advance(engine, id, next, branch).catch((error) => console.error(`[workflow] ${id} could not continue:`, error.message));
    return "resumed";
  };
  const log = (x, result, more = {}) => x.data.log.push({ visit: key, stepId: step.id, type: step.type, title: stepTitle(x, step), result, clock: hotelClock.hhmm(), at: nowIso(), ...more });
  const routeAfter = async () => go(await afterStep(engine, id, step, step.next, branch));
  const unconfirmed = async (why, { person = false } = {}) => {
    const to = step.onError || null;
    await engine.update(id, (x) => {
      const target = to && to !== JOIN ? stepOf(x, to) : null;
      engine.step(x, key, { status: "failed", detail: `Interrupted by a restart: not confirmed (${why})${to ? ` · error route: ${target ? stepTitle(x, target) : to}` : person ? " · a person decides" : " · the process carried on"}`, unconfirmed: true });
      log(x, "unconfirmed", { note: to ? "took its error route" : person ? "left to a person" : "carried on without confirmation" });
    });
    if (to) return go(to);
    if (person) {
      await stall(engine, id, step, { key, branch, reason: "interrupted by a restart: not confirmed" });
      return "resumed";
    }
    return go(step.next);
  };
  const again = async (why) => {
    await engine.update(id, (x) => engine.step(x, key, { status: "skipped", detail: `Interrupted by a restart: ${why}` }));
    return go(step.id);
  };
  if (["email", "sms", "whatsapp"].includes(step.type)) {
    const proof = await sentProof(w, step, row).catch((error) => (console.error(`[workflow] ${id}: the message records could not be read:`, error.message), null));
    if (!proof?.patch) return unconfirmed(proof?.unsure ? "it was being sent when the app stopped" : "no record of it was found");
    await engine.update(id, (x) => {
      engine.step(x, key, { ...proof.patch, detail: `${proof.patch.detail} (confirmed after a restart)` });
      if (!x.data.log.some((e) => e.visit === key && e.type === step.type)) log(x, proof.patch.blocked ? "failed" : proof.patch.status === "failed" ? "failed" : proof.result, { confirmed: "after a restart" });
    });
    return routeAfter();
  }
  if (step.type === "task") return unconfirmed("the agent's task was cut off");
  if (step.type === "set") return again("its values are worked out again");
  if (step.type === "agent") return unconfirmed("the agent's job was cut off", { person: true });
  if (step.type === "action") {
    const ran = actionLog.recent({ missionId: id, limit: 300 }).find((e) => e.step === key && e.action === step.action);
    if (ran) {
      const label = summaryLabel(step);
      await engine.update(id, (x) => {
        engine.step(x, key, { status: ran.ok ? "done" : "failed", detail: `${clip(ran.summary, 380) ?? (ran.ok ? "Done" : "Not done")} (confirmed after a restart)`, actionStatus: ran.status });
        if (!x.data.log.some((e) => e.visit === key && e.type === "action"))
          log(x, ran.ok ? "done" : ran.status === "blocked" ? "blocked" : "failed", { action: step.action, status: ran.status, confirmed: "after a restart", answers: { [label]: clip(ran.summary, 600) ?? "", ...Object.fromEntries((step.outputs ?? []).map((o) => [o.label, !o.from || o.from === "summary" ? (clip(ran.summary, 600) ?? "") : "(not recorded)"])) } });
      });
      return routeAfter();
    }
    // Not run yet: a read is safe to run again; anything that sends, writes or commits money may have happened.
    if (getAction(step.action)?.risk === "read") return again("it reads again");
    return unconfirmed("the action may or may not have run", { person: true });
  }
  if (step.onError) {
    await engine.update(id, (x) => {
      engine.step(x, key, { status: "failed", detail: `Interrupted by a restart · error route: ${step.onError === JOIN ? "the join" : stepTitle(x, stepOf(x, step.onError) ?? step)}` });
      log(x, "failed", { error: "Interrupted by a restart" });
    });
    return go(step.onError);
  }
  await engine.update(id, (x) => {
    engine.step(x, key, { status: "failed", detail: "Interrupted by a restart" });
    const b = branchOf(x, branch);
    if (b?.status === "running") b.status = "stalled";
    x.data.stalled = [...(x.data.stalled ?? []).filter((e) => e.key !== key), { key, stepId: step.id, branch: branch ?? null, at: nowIso() }];
  });
  return "stalled";
}

/**
 * A mission with V6 work open when the app stopped: its waits, retries and time limits are armed again, its
 * sub-processes followed, and branches (or the main flow) cut off in the middle of a step are picked up honestly
 * (resumeStep); a step a person or a partner's agent was in the middle of cannot be picked up, so the mission goes to a
 * person. `before`: only steps last changed before then count as cut off (the sweep's look at missions started since is
 * left alone).
 */
async function resumeFlow(engine, w, { before = null } = {}) {
  const id = w.id;
  resumed.add(id);
  rearm(engine, w);
  const inFlight = [];
  for (const g of Object.values(w.data.parallel ?? {})) {
    if (g.status !== "running") continue;
    g.branches.forEach((b, index) => {
      if (b.status === "running" && b.current) inFlight.push({ key: b.current, branch: { group: g.key, index } });
    });
  }
  const main = [...w.data.visits].reverse().find((v) => !v.branch);
  if (main) inFlight.push({ key: main.key, branch: null });
  let stalled = 0;
  for (const { key, branch } of inFlight) {
    const visit = w.data.visits.find((v) => v.key === key);
    const step = visit && stepOf(w, visit.stepId);
    const row = w.steps.find((s) => s.key === key);
    if (!step || !row || SETTLED.has(row.status) || ["wait", "subprocess", "parallel", "call", "end"].includes(step.type)) continue;
    if (before && !(row.at && row.at < before)) continue;
    if ((await resumeStep(engine, id, key, branch)) === "stalled") stalled++;
  }
  if (stalled) await engine.update(id, (x) => void Object.assign(x, { status: "needs_attention", statusText: "Interrupted by a restart: a step needs a person" }));
  return true;
}

/**
 * The engine hands a mission back after a restart only when it was working; one waiting on something else then (a
 * call, a person) is found here: every minute, open missions' waits, time limits and sub-processes are armed again
 * (and, the first time, their branches a restart cut off are picked up as above).
 */
function sweep(engine, { before = BOOT } = {}) {
  for (const w of engine.list?.() ?? []) {
    if (w.type !== "custom" || FINAL.has(w.status) || !isOpen(w)) continue;
    if (resumed.has(w.id)) rearm(engine, w);
    else resumeFlow(engine, w, { before }).catch((error) => console.error(`[workflow] ${w.id}: its open work could not be picked up:`, error.message));
  }
}
setInterval(() => {
  import("../workflows.js")
    .then(({ workflows }) => sweep(workflows))
    .catch((error) => console.error("[workflow] open waits and time limits could not be looked at:", error.message));
}, SWEEP_MS).unref?.();

async function finish(engine, id, step, fallback = null) {
  const w = engine.get(id);
  const status = (step ?? fallback)?.status === "needs_attention" ? "needs_attention" : "completed";
  const summary = fill(step?.summary ?? fallback?.summary ?? "", w) || (status === "completed" ? "Scenario completed" : "Needs a person");
  await engine.update(id, (x) => {
    if (step) {
      const key = addVisit(x, step);
      engine.step(x, key, { status: status === "completed" ? "done" : "failed", detail: summary });
    }
    x.data.log.push({ type: "end", title: summary, result: status, clock: hotelClock.hhmm(), at: nowIso() });
    Object.assign(x, { status, statusText: summary });
  });
  // Branches of a parallel step still running when the process ends stop with it.
  for (const g of Object.values(engine.get(id)?.data.parallel ?? {})) if (g.status === "running") await stopGroup(engine, id, g.key, "Stopped: the process ended");
  designer.runFinished(engine.get(id));
}

/**
 * Walks the designed flow from a step until it has to wait (for a call, a wait, a sub-process or the branches of a
 * parallel step), or ends. `branch` ({ group, index }): the branch of a parallel step it walks, which ends at "join".
 */
async function advance(engine, id, stepId, branch = null) {
  return withAi({ missionId: id }, () => flow.run({ engine, branch }, async () => {
    let next = stepId;
    for (let first = true; ; first = false) {
      if (branch && !first) await showWaiting(engine, id);
      const w = engine.get(id);
      if (!w) return;
      if (branch && !branchOpen(w, branch)) return settleStopped(engine, id, branch);
      if (FINAL.has(w.status)) return;
      if (branch && (!next || next === JOIN)) return arriveAtJoin(engine, id, branch);
      if (!next) return finish(engine, id, null, { status: "completed" });
      if (next === JOIN) return finish(engine, id, null, { status: "needs_attention", summary: "“Join” was reached outside the branches of a parallel step: check the process" });
      const step = stepOf(w, next);
      if (!step) return finish(engine, id, null, { status: "needs_attention", summary: "The next step is missing from the scenario" });
      if (w.data.visits.length >= MAX_VISITS) return finish(engine, id, null, { status: "needs_attention", summary: `Stopped after ${MAX_VISITS} steps: check the scenario for a loop` });
      if (step.type === "call") return queueCall(engine, id, step);
      if (step.type === "end") return finish(engine, id, step);
      let returned;
      try {
        returned = await runStep(engine, id, step);
      } catch (error) {
        returned = await threw(engine, id, step, branch, error);
      }
      if (returned === STOP || returned === LATER) return;
      // A parallel step carries on from its branches; any other step that failed is tried again, routed or left to a person.
      next = step.type === "parallel" ? returned : await afterStep(engine, id, step, returned, branch);
      if (next === STOP || next === LATER) return;
    }
  }));
}

// For the tests: the key a designed call is queued to, and some steps' runners.
export { callKey as callKeyForTests, runD365 as runD365ForTests, runHuman as runHumanForTests, runVendor as runVendorForTests };

/**
 * For the tests: the clock the waits and time limits go by (a function returning ms, or null for the real one), a look
 * at every armed one now, the timers armed, the Dynamics 365 records module the steps write through, and the sweep that
 * picks up missions waiting on something else after a restart.
 */
export const flowForTests = {
  setNow(fn) {
    testNow = fn ?? null;
  },
  lookAll,
  armed: () => [...timers.keys()],
  clear() {
    for (const t of timers.values()) clearTimeout(t.handle);
    timers.clear();
  },
  useRecords(stub) {
    records = stub ?? { createRecord, updateRecord };
  },
  /** The AI agents' jobs a step runs ({ runAgentJob }), or null for server/agent-work.js. */
  useAgentWork(stub) {
    agentWork = stub ?? null;
  },
  sweep,
};

export default {
  type: "custom",
  label: "Designed scenario",
  lead: "concierge",
  steps: [],

  title: (w) => `${w.data.scenario.name}${w.guestName ? ` · ${w.guestName}` : ""}`,

  /**
   * Snapshots the saved scenario, so edits in the designer never change a mission that is already running. `handoff`
   * ({ from, title, answers }): what the AI Orchestrator's other workstreams captured before this one started.
   * `stream` ({ label, index, of }): the workstream of an orchestrated plan this mission runs. `humanLoop` ({ caseId,
   * attemptId, accept }): a Human in the loop escalation call (server/human-loop.js), whose answer goes back to its item.
   * `parent` ({ id, visit, stepId, name, depth }): the mission whose sub-process step started this one.
   */
  async create(engine, { scenario, guest = null, record = null, trigger = "operator", conversationId = null, channel = null, alarm = null, handoff = null, stream = null, humanLoop = null, parent = null }) {
    // Started from a guest conversation: the same scenario asked for twice in it is one mission.
    const existing = conversationId && engine.list().find((w) => w.type === this.type && w.sourceConversationId === conversationId && w.data.scenarioId === scenario.id && w.status === "waiting_handoff");
    if (existing) return existing;
    // A process about a record runs on the record it was started for, else the one saved with it; never on none.
    if (!record && scenario.subject?.type === "record") {
      if (!scenario.subject.recordId) throw Object.assign(new Error(`“${scenario.name}” is about a record: run it from the Designer and choose the record, or save the record with it`), { status: 400 });
      record = await designerData.record(scenario.subject.source, scenario.subject.recordId);
      if (!record) throw Object.assign(new Error(`${scenario.subject.recordId} is no longer in Dynamics 365 (${scenario.subject.source}): choose another record for “${scenario.name}”`), { status: 404 });
    }
    const handed = handoff?.answers && Object.keys(handoff.answers).length ? [{ type: "handoff", title: handoff.title ?? "Handed over by another workstream", from: handoff.from ?? null, answers: handoff.answers, clock: hotelClock.hhmm(), at: nowIso() }] : [];
    const w = await engine.create(this, {
      guestId: guest?.id ?? null,
      // A run about a record (a client, an agreement, a vendor) shows its name where a guest's would be.
      guestName: guest?.fullName ?? record?.name ?? null,
      sourceConversationId: conversationId,
      sourceChannel: channel,
      trigger,
      lead: scenario.leadAgent,
      data: { scenarioId: scenario.id, scenarioVersion: scenario.version, scenario: structuredClone(scenario), visits: [], log: handed, ...(alarm ? { alarm } : {}), ...(stream ? { stream } : {}), ...(humanLoop ? { humanLoop } : {}), ...(parent ? { parent } : {}), ...(record ? { record: { source: record.source ?? scenario.subject?.source ?? null, id: record.id, name: record.name, recipient: record.recipient ?? null, link: record.link ?? null, values: record.values ?? {}, ...(record.event ? { event: record.event } : {}) } } : {}) },
    });
    designer.runStarted(w);
    return w;
  },

  async onRelease(engine, w) {
    await advance(engine, w.id, w.data.scenario.steps[0]?.id);
  },

  onCancel(engine, w) {
    designer.runFinished(w);
    // Its sub-processes still running stop with it.
    for (const e of Object.values(w.data?.subprocess ?? {})) if (e.status === "waiting") Promise.resolve(engine?.cancel?.(e.child)).catch(() => {});
  },

  calls: {
    step: {
      step: null,
      title: (w, call) => {
        const step = stepOf(w, call.data.stepId);
        return `${AGENTS[step?.agent]?.name ?? "An agent"} calls ${personFor(w, step?.contact)?.name ?? "a contact"}${step?.title ? `: ${fill(step.title, w)}` : ""}`;
      },
      brief(w, call) {
        const step = stepOf(w, call.data.stepId);
        const agent = AGENTS[step.agent];
        const contact = personFor(w, step.contact);
        const partner = step.partner ? CONTACTS[step.partner.contact] : null;
        const guest = guestOf(w);
        const earlier = w.data.log
          .filter((e) => e.type === "call" && e.outcome)
          .map((e) => `Earlier in this mission ${e.agentName} spoke with ${e.contactName}: ${e.label}${Object.keys(e.answers).length ? ` (${answersText(e.answers)})` : ""}.`);
        // What the team's other workstreams, its people, its data checks and its agents' jobs found before this call.
        const known = w.data.log
          .filter((e) => ["handoff", "human", "data", "partner", "agent", "action", "set"].includes(e.type) && e.answers && Object.keys(e.answers).length)
          .map((e) => (e.type === "handoff" ? `Handed over by another workstream${e.from ? ` (${e.from})` : ""}: ${answersText(e.answers)}.` : e.type === "human" ? `${e.assignee ?? "A colleague"} ${e.result === "done" ? "completed their task" : "could not complete their task"}: ${answersText(e.answers)}.` : e.type === "data" ? `Checked in the systems (${e.title}): ${answersText(e.answers)}.` : e.type === "partner" ? `A partner's agent replied: ${answersText(e.answers)}.` : `${e.title}: ${answersText(e.answers)}.`));
        const partnerOrg = partner?.organisation && !ownOrganisation(partner.organisation) ? `, ${partner.organisation}` : "";
        return {
          instructions: agentBrief({
            agent,
            contact,
            goal: fill(step.goal, w),
            facts: [...lines(fill(step.facts, w)), guest && step.contact !== "guest" && (guest.client ? `This is about ${guest.company}, our client: ${guest.fullName}${guest.role ? `, ${guest.role}` : ""}, is their contact.` : `This is about our guest ${guest.fullName}${guest.booking.roomNumber ? `, room ${guest.booking.roomNumber}` : ""}.`), w.data.alarm && `The monitoring alarm that started this mission: ${w.data.alarm.text}`, ...known, ...earlier],
            steps: [
              ...(step.script ? lines(fill(step.script, w)) : ["Say why you are calling in one short turn, then listen and ask what you need to know."]),
              partner &&
                `Bringing ${partner.name} (${partner.role}${partnerOrg}) into this call is part of the plan: as soon as ${fill(step.partner.when, w) || "it would help to talk directly"}, tell ${firstName(contact.name)} you are bringing ${firstName(partner.name)} into the call now (don't ask whether they want it) and call add_to_call, before you record the outcome or say goodbye. Wait for the call-system note that they joined. While three of you are on the call, begin every turn with the name of the person you are speaking to, and settle the details together. When everything is agreed, thank ${firstName(partner.name)} and call remove_from_call, then finish with ${firstName(contact.name)}.`,
              `${partner ? `Once everything is settled (after ${firstName(partner.name)} has left the call, if you added them)` : "As soon as you know the outcome"}, call record_outcome with one of: ${step.outcomes.map((o) => `"${o.key}" (${o.label})`).join(", ")}${step.capture.length ? `, and record what they said for: ${step.capture.join(", ")}` : ""}.`,
            ].filter(Boolean),
          }),
          tools: [recordTool(step, w), END_CALL, ...(partner ? conferenceTools(partner) : [])],
        };
      },
      standIn(w, call) {
        const step = stepOf(w, call.data.stepId);
        const agent = AGENTS[step.agent];
        const contact = personFor(w, step.contact);
        const guest = guestOf(w);
        const isGuest = step.contact === "guest";
        return standInBrief({
          contact: isGuest ? { ...contact, role: "a hotel guest" } : contact,
          greeting: isGuest ? `Hello, ${firstName(contact.name)} speaking.` : undefined,
          situation: `${agent.name}, the hotel's AI ${agent.title.replace(/ Agent$/, "").toLowerCase()} agent, calls you about this: ${fill(step.goal, w)}${guest && !isGuest ? (guest.client ? ` It concerns ${guest.company}, a client (${guest.fullName} is their contact).` : ` It concerns the hotel's guest ${guest.fullName}.`) : ""}`,
          behaviour: fill(step.behaviour, w) || contact.persona || "Answer naturally from your role. If you are asked something you don't know, say so and offer what you can.",
        });
      },
      conference(w, call) {
        const step = stepOf(w, call.data.stepId);
        const partner = step?.partner ? CONTACTS[step.partner.contact] : null;
        if (!partner) return null;
        const agent = AGENTS[step.agent];
        return {
          contact: step.partner.contact,
          standIn: standInBrief({
            contact: partner,
            situation: `${agent.name} from ${config.hotel.name} is on a call with ${personFor(w, step.contact)?.name ?? "someone"} and brings you into it. It is about: ${fill(step.goal, w)}`,
            behaviour: `${fill(step.partner.behaviour, w) || partner.persona || "Help sort it out from your role."} Only answer when you are addressed by name, in one or two short sentences.`,
          }),
        };
      },
      tools: {
        async record_outcome(engine, w, call, args) {
          const step = stepOf(w, call.data.stepId);
          const outcome = step?.outcomes.find((o) => o.key === args.outcome);
          if (!outcome) return { output: { error: `outcome must be one of: ${step?.outcomes.map((o) => o.key).join(", ")}` }, label: "Outcome not recognised" };
          const answers = Object.fromEntries(step.capture.map((label) => [label, clip(args[answerKey(label)], 200)]).filter(([, value]) => value));
          const contactName = personFor(w, step.contact)?.name ?? "the contact";
          const entry = { visit: call.data.visit, stepId: step.id, type: "call", title: stepTitle(w, step), agentName: AGENTS[step.agent]?.name, contactName, outcome: outcome.key, label: outcome.label, answers, notes: clip(args.notes, 300), clock: hotelClock.hhmm(), at: nowIso() };
          await engine.update(w.id, (x) => {
            const live = x.calls.find((c) => c.id === call.id);
            if (live) live.data.result = entry;
            x.data.log = [...x.data.log.filter((e) => e.visit !== entry.visit), entry];
            engine.step(x, call.step, { status: "done", detail: [outcome.label, answersText(answers), entry.notes].filter(Boolean).join(" · ") });
            x.statusText = `${contactName}: ${outcome.label}`;
          });
          const partnerOn = w.calls.find((c) => c.id === call.id)?.conference?.state === "connected";
          return {
            output: { ok: true, next: `${partnerOn ? "Thank the person you added and call remove_from_call. Then " : ""}Thank ${firstName(contactName)}, say goodbye and call end_call.` },
            label: outcome.label,
            detail: answersText(answers) || entry.notes,
          };
        },
      },
      async after(engine, w, call) {
        const step = stepOf(w, call.data.stepId);
        if (!step) return;
        // A call in a branch of a parallel step carries that branch on.
        const branch = call.data.branch ?? null;
        const result = call.data.result;
        if (result) {
          const next = await afterStep(engine, w.id, step, step.outcomes.find((o) => o.key === result.outcome)?.next ?? "", branch);
          return next === LATER || next === STOP ? undefined : advance(engine, w.id, next, branch);
        }
        const reason = call.status === "failed" ? "No answer" : "The call ended without an outcome";
        // With tries again or an error route (and no "no answer" route), a call without an outcome has failed.
        if (!step.noAnswer && (step.retry?.times || step.onError)) {
          await engine.update(w.id, (x) => {
            x.data.log.push({ visit: call.data.visit, stepId: step.id, type: "call", title: stepTitle(x, step), agentName: AGENTS[step.agent]?.name, contactName: personFor(x, step.contact)?.name, outcome: null, label: reason, answers: {}, result: "failed", clock: hotelClock.hhmm(), at: nowIso() });
            engine.step(x, call.step, { status: "failed", detail: reason });
          });
          const next = await onFailure(engine, w.id, step, { key: call.data.visit, branch, returned: "", blocked: false, reason });
          if (next === LATER || next === STOP) return;
          return advance(engine, w.id, next, branch);
        }
        await engine.update(w.id, (x) => {
          x.data.log.push({ visit: call.data.visit, stepId: step.id, type: "call", title: stepTitle(x, step), agentName: AGENTS[step.agent]?.name, contactName: personFor(x, step.contact)?.name, outcome: null, label: reason, answers: {}, clock: hotelClock.hhmm(), at: nowIso() });
          engine.step(x, call.step, { status: "failed", detail: step.noAnswer ? `${reason} · next: ${stepTitle(x, stepOf(x, step.noAnswer))}` : `${reason} · retry the call` });
          if (!step.noAnswer) Object.assign(x, { status: "needs_attention", statusText: `${reason} · retry the call` });
          const b = !step.noAnswer && branchOf(x, branch);
          if (b?.status === "running") b.status = "stalled";
        });
        if (step.noAnswer) return advance(engine, w.id, step.noAnswer, branch);
        designer.runFinished(engine.get(w.id));
      },
    },
  },

  /**
   * Retry: a step left to a person (an action, an agent's job or values that did not succeed, a step a restart cut off)
   * runs again; else a call that ended without an outcome (and has no "no answer" route) is placed again.
   */
  canRetry(w) {
    return (w?.status === "needs_attention" && (w.data?.stalled ?? []).length > 0) || Boolean(retryCall(w));
  },

  async retry(engine, w) {
    const stalled = w.status === "needs_attention" ? (w.data?.stalled ?? []) : [];
    if (stalled.length) {
      const updated = await engine.update(w.id, (x) => {
        x.data.stalled = [];
        for (const e of stalled) {
          const b = branchOf(x, e.branch);
          if (b?.status === "stalled") b.status = "running";
        }
        Object.assign(x, { status: "working", statusText: "Trying again" });
      });
      for (const e of stalled) advance(engine, w.id, e.stepId, e.branch ?? null).catch((error) => console.error(`[workflow] ${w.id} could not try again:`, error.message));
      return updated;
    }
    const found = retryCall(w);
    if (!found) return null;
    const { last, step } = found;
    const contact = personFor(w, step.contact);
    return engine.update(w.id, (x) => {
      x.data.log = x.data.log.filter((e) => e.visit !== last.data.visit);
      engine.addCall(x, { purpose: "step", agent: step.agent, contact: callKey(x, step.contact), status: "queued", step: last.step, data: { stepId: step.id, visit: last.data.visit, ...(last.data.branch ? { branch: last.data.branch } : {}) } });
      engine.step(x, last.step, { status: "waiting", detail: `Ready: ${AGENTS[step.agent].name} will call ${contact?.name} again` });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS[step.agent].name} will call ${contact?.name} again` });
      const b = branchOf(x, last.data.branch);
      if (b?.status === "stalled") b.status = "running";
    });
  },

  /**
   * After a restart a step a working mission was in the middle of is picked up honestly (resumeStep: a message confirmed
   * from the message records, or marked not confirmed); one that had finished carries on where it went. A mission with
   * waits, retries, time limits, sub-processes or parallel branches open picks them up again.
   */
  async recover(engine, w) {
    if (isOpen(w)) return resumed.has(w.id) || resumeFlow(engine, w);
    const visit = w.data.visits.at(-1);
    const step = visit && stepOf(w, visit.stepId);
    if (!step || !RESUMABLE.has(step.type)) return false;
    const row = w.steps.find((s) => s.key === visit.key);
    if (row && SETTLED.has(row.status)) {
      // The step had finished: the flow goes where it would have gone (a failed one is tried again or routed).
      const next = await afterStep(engine, w.id, step, step.next, null);
      if (next !== LATER && next !== STOP) advance(engine, w.id, next).catch((error) => console.error(`[workflow] ${w.id} could not continue:`, error.message));
      return true;
    }
    return (await resumeStep(engine, w.id, visit.key, null)) === "resumed";
  },
};
