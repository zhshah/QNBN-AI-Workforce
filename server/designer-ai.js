// The Designer's AI: it drafts a process from plain words, changes one as asked ("add a fallback vendor if the first
// does not answer"), reviews one for robustness (dead ends, missing fallbacks, spend without approval, people never told)
// and rehearses one on live data: what it would find in Dynamics 365 today, which vendor it would choose, who would be
// contacted, how long it would take and what it would save. Every draft passes the same validation as a hand-made one,
// and nothing is saved by itself: the person reviews the change in the editor first.
import { chatJson } from "./azure.js";
import { config } from "./config.js";
import { AGENTS, CONTACTS, inEdition } from "./personas.js";
import { AGENT_OUTPUT_TYPES, APPROVAL_OPS, capturedLabels, checkScenario, CLOCK_DAYS, CONDITION_FIELDS, CONDITION_OPERATORS, D365_RECORD_TABLES, d365ListOf, designer, EACH_CHANNELS, EVERY_RANGE, JOIN, parseUntil, PER_HOUR_RANGE, REPLY_STEPS, RETRY_RANGE, slaTarget, WAIT_FOR, WATCH_EVERY } from "./designer.js";
import { cleanFilters, designerData, fieldOf, OPERATORS, recordValue, rowsText, sourcesFor } from "./designer-data.js";
import { crmPerson } from "./crm-people.js";
import { hotelClock } from "./clock.js";
import { callName } from "./playbooks/common.js";
import { vendorDirectory } from "./vendor-directory.js";
import { editionOf, STRATEGIES, VENDOR_CATEGORIES } from "./vendors.js";
import { agentMesh } from "./agent-mesh.js";
import { agentKeyOf, downgrade, engineGaps, templatesFor } from "./designer-templates.js";
import { industry } from "./industry.js";
import { crm, isAutopilot } from "./crm.js";
import { CLIENTS } from "./qnbn-data.js";
import { RECORD_ACTIONS } from "./qnbn-actions.js";
import { getAction, listActions } from "./platform-actions.js";
import { checkFilter, OPERATORS as EVENT_OPERATORS, platformEvents } from "./platform-events.js";
import { checkExpression, evaluate, formatResult, FUNCTION_LIST, isExpression, isTrue } from "./expressions.js";

const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const edition = () => editionOf(industry.active().id);
/** The AI model as the Designer calls it (Azure OpenAI); tests replace `ready` and `chat` to run without the network. */
export const designerModel = {
  ready: () => Boolean(config.chat.endpoint && config.chat.deployment),
  chat: (messages, options) => chatJson(messages, options),
};
/** Whether the AI model is configured (CHAT_DEPLOYMENT): without it, drafts are made from the words by rules. */
export const aiReady = () => designerModel.ready();
/** The newer steps (side by side, waits, sub-processes, Dynamics 365 records) this server's engine runs. */
const newSteps = () => ["parallel", "wait", "subprocess", "d365record"].filter((t) => !engineGaps().has(t));
// Dynamics 365 tables a "Write to Dynamics 365" step can create or update, with the fields people usually fill.
export const D365_FIELDS = {
  opportunity: ["name", "description", "estimatedvalue", "estimatedclosedate", "stepname", "client"],
  workorder: ["title", "description", "site", "worktype", "status", "client", "vendor"],
  case: ["title", "description", "prioritycode", "statuscode", "client", "kind"],
  task: ["subject", "description", "scheduledend", "status", "client"],
  note: ["subject", "notetext", "client"],
  account: ["name", "description", "telephone1", "emailaddress1"],
};

function orgContext() {
  const pack = industry.active();
  return pack.id === "hospitality" ? `${config.hotel.name}, a five-star hotel in West Bay, Doha, Qatar` : `${config.hotel.name}, ${config.hotel.description}`;
}

/** The scenario format the AI writes, with this edition's Dynamics 365 lists, vendor categories and strategies. */
export function scenarioSchema(ed = edition()) {
  const sources = sourcesFor(ed).map((s) => s.key);
  return `{"name": string (max 80), "description": string (max 400), "leadAgent": agent key,
"trigger": {"type":"manual"} | {"type":"clock","at":"HH:MM" or null,"every": null or minutes ${EVERY_RANGE.min}-${EVERY_RANGE.max} (exactly one of "at" and "every"),"days": some of ${JSON.stringify(CLOCK_DAYS)} (none: every day),"armed": false} (a schedule in the organisation's time zone) | {"type":"event","events":[an event type from "events", or "<module>.*" for all of a module's],"where":[{"field": one of the event's fields,"op": one of ${JSON.stringify(EVENT_OPERATORS)},"value"}],"perHour": ${PER_HOUR_RANGE.min}-${PER_HOUR_RANGE.max} (most runs it starts an hour),"armed": false} (starts once for each matching platform event: {record.<field>} reads the event's fields, {event} says what happened) | {"type":"request","when":"what is asked for"} | {"type":"signal","signal":{"kind":"predictive"|"detection"|"business"|"any","match":"words in the signal's title"}}${d365Schema(ed)} | {"type":"record","record":{"source": one of ${JSON.stringify(sources)},"filters":[filter],"every": one of ${JSON.stringify(WATCH_EVERY)} (minutes),"max": 1-5 (runs per look),"armed": false}} (starts once for each record of a Dynamics 365 list that matches),
"subject": {"type":"none"} | {"type":"guest","guestId":null} | {"type":"record","source": one of ${JSON.stringify(sources)},"recordId":null} (a record trigger's subject is its record; an event trigger's is none: the event is its record),
"steps": [step]}
filter: {"field": a field key of the source, "op": an operator of the field's type, "value": string (days for within_next/within_last; omit for is_empty, not_empty, passed, is_true, is_false)}
step types (ids "s1", "s2"...; every "next"/"otherwise"/"noAnswer"/"onError"/route "next" is a step id or "" to finish):
- {"id","type":"call","agent","contact": a recipient,"title","goal","facts" (lines),"script" (lines),"outcomes":[{"label","next"}],"capture":[labels],"noAnswer","behaviour" (how the person answers in rehearsal)}
- {"id","type":"email","agent","to": a recipient,"subject","message","next"}
- {"id","type":"whatsapp","agent","to","message","next"} and {"id","type":"sms","agent","to","message" (short),"next"}
- {"id","type":"approval","agent","title","op": one of ${JSON.stringify(APPROVAL_OPS)},"amount": QAR number or null,"amountFrom": a captured label holding the price (or omit),"signOff": true|false,"next" (approved),"otherwise" (declined)}
- {"id","type":"task","agent","title","detail","next"} (the agent works on it) and {"id","type":"d365","agent","title","detail","next"} (a task in Dynamics 365 on the mission's case)
- {"id","type":"human","agent","to": a contact key,"title","message","dueMinutes","channel":"sms"|"whatsapp"|"email"|null,"capture","next" (done),"otherwise" (not done)}
- {"id","type":"data","agent","title","question" (asked of Fabric, Dynamics 365 and the operations, read only),"capture","next"}
- {"id","type":"partner","agent","partner": a partner agent's key from "partners","title","message": what the agent asks the partner's agent (A2A),"capture": label for its reply,"next"}
${recordSchema(ed)}- {"id","type":"crm","agent","title","source": one of ${JSON.stringify(sources)},"filters":[filter],"sort":{"field","dir":"asc"|"desc"}|null,"limit": 1-50,"capture": label for the records,"next","otherwise" (when nothing matches)} (find records in Dynamics 365)
- {"id","type":"each","agent","title","list": the capture label of a crm step,"channel": one of ${JSON.stringify(EACH_CHANNELS)},"subject" (email subject, task subject or note title),"message" (with {record.<Field label>} placeholders),"max": 1-25,"capture","next"} (the same message, Dynamics 365 task or note for each record found)
- {"id","type":"vendor","agent","title","category": one of the vendor categories,"service": words (optional),"area": a region or {placeholder} (optional),"strategy": one of ${JSON.stringify(Object.keys(STRATEGIES))},"security": true|false (security-cleared only),"allDay": true|false (24×7 only),"workOrder": true|false (raise a Vendor Work Order in Dynamics 365),"capture": label (default "Vendor"),"next","otherwise" (no eligible vendor)} (choose the best vendor from Dynamics 365; going back to this step picks the next vendor)
- {"id","type":"decide","agent","title","question","routes":[{"label","when","next"}] (2-4),"capture"} (the agent decides from what the work knows)
- {"id","type":"condition","title","field": a captured label or one of ${JSON.stringify(CONDITION_FIELDS)},"operator": one of ${JSON.stringify(CONDITION_OPERATORS.filter((o) => o !== "expression"))},"value","next","otherwise"}, or {"id","type":"condition","title","operator":"expression","value":"=an expression that is true or false, e.g. ={Score} > 7 and {Urgency} = \\"high\\"","next","otherwise"}
- {"id","type":"action","agent","title": short (the action's summary is kept as {<title>}),"action": an action id from "actions","inputs":{"<input key>": "text with {placeholders}"} (every input it needs; a JSON input as JSON text),"outputs":[{"label","from": a path in the action's result, like "id" or "rows.0.name"}],"next","otherwise": the step when it does not succeed} (a platform action: sends, writes, reads or calls another system)
- {"id","type":"agent","agent","title": short (its summary is kept as {<title>}),"goal": the job in plain words with {placeholders},"actions":[action ids from "actions" it may use] ([]: its skills decide),"knowledge": true|false (searches the knowledge),"outputs":[{"label","type": one of ${JSON.stringify(AGENT_OUTPUT_TYPES)},"description"}] (the results later steps read as {<label>}),"maxSteps": 1-12,"next","otherwise"} (an AI agent works the job out with tools, each call checked against its permissions)
- {"id","type":"set","agent","title","values":[{"label","value": text with {placeholders}, or an expression after "=" such as "=round({Quote} * 1.05, 2)", "=addDays(today(), 3)" or "=if({Score} > 7, \\"high\\", \\"low\\")"}],"next"} (works out values kept as {<label>}; functions: ${FUNCTION_LIST.join(", ")}; dates in the organisation's time zone)
${newStepsSchema()}- {"id","type":"end","status":"completed"|"needs_attention","summary"}
Any step but an end or a parallel step may carry "onError": the step to go to when it fails after its tries, and "retry":{"times": 0-${RETRY_RANGE.times},"delayMinutes": 0-${RETRY_RANGE.delayMinutes}} (tries again before the error route).
A recipient: a contact key, "guest" (the run's guest), "record" (the primary contact of the run's record), "pick:<label>" (the vendor a vendor step chose and kept as <label>), "vendor:<vendor id>" (a vendor's primary contact)${ed === "telecom" ? ', "client:<client id>" (a client\'s primary representative)' : ""}. An action's "to" input: "contact:<contact key>", "user:<colleague>", or the person's email address or number on file.
Placeholders: {guest} {room} {time} {agent} {contact} {recipient} {outcome} {answers} {record} {record.<Field label>} {event} and any captured label like {Vendor}, {Vendor ETA}, {Vendor work order}, {Renewals due}, {Renewals due count}.`;
}

/** The "d365" trigger in the AI's format: a booking, or the record that plays its part in this edition (none where nothing does). */
function d365Schema(ed) {
  const id = actionEdition(ed);
  const list = d365ListOf(id);
  if (list) return ` | {"type":"d365","d365":{"event":"created"|"changed"}} (a ${list.noun} created or changed in Dynamics 365: the run is about it, its subject {"type":"record","source":"${list.source}","recordId":null})`;
  return ed === "hospitality" && industry.pack?.(id)?.bookingWatch !== false ? ' | {"type":"d365","d365":{"event":"created"|"changed"}} (a booking created or changed in Dynamics 365)' : "";
}

/** QNBN's record actions (Telecommunications): complaints, billing disputes, central office access, planned works, tickets, orders and spare parts. */
function recordSchema(ed) {
  if (ed !== "telecom") return "";
  const actions = Object.entries(RECORD_ACTIONS).map(([key, a]) => `${key} (${a.needs.join(", ")})`).join(", ");
  return `- {"id","type":"record","agent","title","record":{"action": one of ${actions} (the fields in brackets are needed),"<field>": text with {placeholders} for those fields and any of id, client, contact, subject, text, reason, site, service, priority, step, outcome, related, sku, warehouse, engineer, "amount": a number},"next"} (acts on QNBN's records)\n`;
}

/** The newer steps in the AI's format, as far as this server's engine runs them (none while it does not). */
function newStepsSchema() {
  const have = new Set(newSteps());
  const lines = [];
  if (have.has("parallel")) lines.push(`- {"id","type":"parallel","agent","title","branches":[step ids, 2-4],"join":"all"|"any","next"} (work done side by side: each branch is a chain of steps from its first step whose last step has "next":"join"; after the join, "next")`);
  if (have.has("wait")) lines.push(`- {"id","type":"wait","agent","title","for":"reply"|"time"|"condition","from": the id of an email, sms, whatsapp, call, partner or human step (for "reply"),"minutes": 1-10080 (for "time"),"until": plain words on a captured label like "{Crew ETA} is filled in" (for "condition"),"timeoutMinutes": 1-10080,"capture": label for the reply,"next","timeout": step id when nothing comes in time}`);
  if (have.has("subprocess")) lines.push(`- {"id","type":"subprocess","agent","title","scenario": the name of a saved process,"inputs":{"Label":"{Captured label}"},"capture","next"} (runs another saved process as a child mission)`);
  if (have.has("d365record")) lines.push(`- {"id","type":"d365record","agent","title","op":"create"|"update","table": one of ${JSON.stringify(Object.keys(D365_FIELDS))},"fields":{field: "text with {Captured label}"} (fields per table: ${Object.entries(D365_FIELDS).map(([t, f]) => `${t}: ${f.join(", ")}`).join("; ")}; "client" is the QNBN client's ID or name),"match":{"field","value"} (update only: the record whose field has that value),"capture","next"} (writes a record to Dynamics 365)`);
  if (lines.length) lines.push(`Any step but an end may carry "sla":{"minutes": 1-10080,"escalateTo": a contact key or an agent key,"message"} (when the step is not done in time, that person or agent is told; the step carries on).`);
  return lines.length ? `${lines.join("\n")}\n` : "";
}

/** What the AI may use: agents, contacts, partner agents, Dynamics 365 lists with their fields, vendors and categories. */
export function designContext(ed = edition()) {
  const agents = Object.values(AGENTS).map((a) => ({ key: a.key, name: a.name, title: a.title }));
  const contacts = Object.values(CONTACTS)
    .filter(inEdition)
    .map((c) => ({ key: c.key, name: c.name, role: c.role, organisation: c.organisation }));
  const sources = sourcesFor(ed).map((s) => ({ key: s.key, label: s.label, fields: s.fields.map((f) => ({ key: f.key, label: f.label, type: f.type })) }));
  const vendors = vendorDirectory.listNow(ed).map((v) => ({ id: v.id, name: v.name, category: v.category, status: v.status }));
  const partners = agentMesh.partners().map((p) => ({ key: p.id, name: p.name, organisation: p.organisation }));
  // Saved processes another one can run as a sub-process, by name.
  const processes = newSteps().includes("subprocess") ? designer.editionScenarios().map((s) => s.name).slice(0, 40) : undefined;
  return { agents, contacts, sources, operators: OPERATORS, vendorCategories: VENDOR_CATEGORIES[ed], strategies: Object.keys(STRATEGIES), vendors, partners, ...(processes ? { processes } : {}), actions: actionsFor(ed), events: eventsFor() };
}

/** The edition's key for the platform's actions: the running one's when `ed` is its kind, else `ed`. */
const actionEdition = (ed) => (editionOf(industry.active().id) === ed ? industry.active().id : ed);
const neededInputs = (a) => a.inputs.filter((i) => i.required && i.default === undefined);

/** The platform actions of the edition, compactly: id, title, the inputs it needs and the others (JSON ones said). */
export function actionsFor(ed = edition()) {
  return listActions({ edition: actionEdition(ed) }).map((a) => {
    const needs = neededInputs(a).map((i) => i.key);
    const takes = a.inputs.filter((i) => !needs.includes(i.key)).map((i) => i.key);
    const json = a.inputs.filter((i) => i.type === "json").map((i) => i.key);
    return { id: a.id, title: a.title, needs, ...(takes.length ? { takes } : {}), ...(json.length ? { json } : {}) };
  });
}

/** The platform's event types an event trigger can start on: type, title and the fields its conditions can check. */
export function eventsFor() {
  return platformEvents
    .catalog()
    .filter((d) => d.defined && d.type !== "webhook.test")
    .map((d) => ({ type: d.type, title: d.title, fields: d.fields.map((f) => f.key) }));
}

/** A ready-made process of the edition, as an example of the format: one with side-by-side work and Dynamics 365 records when the engine runs them, else one with a vendor step and its fallback. */
const exampleOf = (ed) => {
  const list = templatesFor(ed);
  const rich = newSteps().length === 4 ? list.find((t) => t.key === "operator-towers") : null;
  return (rich ?? list.find((t) => t.scenario.steps.some((s) => s.type === "vendor")) ?? list[0])?.scenario ?? null;
};

const RULES = `Rules: use only the given agent keys, contact keys, vendor categories, list (source) keys and field keys; keep every path ending in an "end" step; every call has 2-4 outcomes and a noAnswer route; a call to a chosen vendor ("pick:<label>") routes a decline or no answer back to its vendor step so the next vendor is tried, and that vendor step has an "otherwise" route; put an approval before spending money or changing a contract; write messages so the reader knows who is writing and why, using {record.<Field label>} for the record's own facts; amounts in QAR; keep ids of steps you do not change.`;
// How the AI co-designer uses platform actions, agents' jobs, values, error routes and the triggers that start by themselves.
const ACTION_RULES = ` Use only the action ids in "actions", with every input in its "needs" (a JSON input as JSON text, placeholders inside its strings); give an "agent" step a job that needs judgement with tools (investigate, classify, find, summarise), the actions it may use and the results later steps read as outputs; work values and dates out with a "set" step; give a step that reaches another system or a person outside a "retry" and an "onError" route to a person's task or an end that needs attention; a schedule ("clock") or an "event" trigger, like a record trigger, stays "armed": false and uses only event types from "events".`;
// How the AI co-designer uses the newer steps, when the engine runs them.
const flowRules = () =>
  newSteps().length
    ? ` Give each kind of work to the agent whose job it is (specialists too). Put work that does not depend on each other (a permit and a crew booking, notices to several clients) in a "parallel" step; wait for a partner's or a client's reply with a "wait" step and a time-out route; put an "sla" on steps where a delay matters, escalating to the duty manager; log the work in Dynamics 365 with "d365record" steps (create the record early, update it at the end); "keep them updated weekly" is a loop: a 10080-minute wait, a progress check, the update, then a decision that goes back to the wait until done.`
    : "";

/**
 * A whole process from plain words (not saved): the AI's draft, made valid where it can be without asking anyone
 * (repairDraft) and sent back once with any problems left. Without the AI model, when it cannot answer, or when its draft
 * still needs too many fixes, the draft is made from the words by rules (ruleDraft): the agents, people, partners and
 * steps the words name, said in the warnings so the person checks them. A draft returned always passes the checks.
 */
export async function draftProcess(description) {
  const text = clip(description, 1500);
  if (text.length < 20) throw Object.assign(new Error("Describe the process in a few sentences: what starts it, who does what, and how it ends"), { status: 400 });
  if (!aiReady()) return ruleDraft(text, { note: "Drafted from your words without the AI model (it is not configured here): check the agents, people and partners it chose." });
  const ed = edition();
  const messages = [
    { role: "system", content: `You turn a manager's description of a business process into a multi-agent workflow for ${orgContext()}. The AI agents phone people, email, WhatsApp and text, find records in Dynamics 365 and act on each of them, choose the best vendor from Dynamics 365 and raise its work order, work with partners' AI agents over A2A, run the platform's actions (messages, records, other systems), work jobs out with their tools, ask a designated person to approve, hand tasks to people, decide between routes, and finish. A process starts when someone runs it, on a schedule, or when something happens on the platform.\nReturn JSON only, exactly this shape:\n${scenarioSchema(ed)}\nWhat you can use: ${JSON.stringify(designContext(ed))}\n${RULES}${ACTION_RULES}${flowRules()} 3-20 steps; "guestId" and "recordId" stay null (the person who runs it chooses); a record trigger stays "armed": false.\nAn example of the format: ${JSON.stringify(exampleOf(ed))}` },
    { role: "user", content: text },
  ];
  try {
    const out = await modelDraft(messages, { text });
    return { scenario: out.scenario, warnings: [...adjustedNote(out.fixes), ...out.warnings], changes: out.changes };
  } catch (error) {
    if (error.status === 422) {
      console.warn(`[designer-ai] the AI's draft still did not pass the checks (${clip(error.message, 300)}); drafting it by rules`);
      return ruleDraft(text, { note: "The AI's draft needed too many fixes, so this one was drafted from your words by rules: check the agents, people and partners it chose." });
    }
    console.warn(`[designer-ai] the AI could not draft the process (${error.message}); drafting it by rules`);
    return ruleDraft(text, { note: "The AI model could not draft it just now, so it was drafted from your words by rules: check the agents, people and partners it chose." });
  }
}

/** One line on what was changed in the AI's draft to make it pass (none when nothing was). */
export function adjustedNote(fixes = []) {
  if (!fixes.length) return [];
  return [`The AI's draft was adjusted to pass the checks: ${fixes.slice(0, 4).join("; ")}${fixes.length > 4 ? `; and ${fixes.length - 4} more` : ""}.`];
}

/**
 * The AI's answer as a valid process: repaired (repairDraft), checked (`check`, checkScenario by default), and when it
 * still does not pass, sent back to the AI once with the problems. Returns { out (the AI's answer), scenario, warnings,
 * fixes, changes }; throws with status 422 (and the problems) when even the second answer does not pass. `pick` takes
 * the process out of the answer; `keep` is the process being changed, whose chosen guest or record stays chosen.
 */
export async function modelDraft(messages, { id = "SC-000000", text = "", hire = null, keep = null, pick = (out) => [out?.scenario, out?.process].find((x) => x && typeof x === "object" && !Array.isArray(x)) ?? out, check = (s) => checkScenario(s, id) } = {}) {
  let out = await designerModel.chat(messages, { maxTokens: 9000 });
  for (let attempt = 0; ; attempt++) {
    const picked = pick(out);
    const candidate = picked && typeof picked === "object" && !Array.isArray(picked) ? structuredClone(picked) : {};
    settle(candidate, keep);
    const { scenario: repaired, fixes } = repairDraft(candidate, { text, hire });
    try {
      const { scenario, warnings } = salvage(repaired, check, fixes, hire);
      return { out, scenario, warnings, fixes, changes: Array.isArray(out?.changes) ? out.changes.map((c) => clip(c, 200)).filter(Boolean).slice(0, 10) : [] };
    } catch (error) {
      if (!error.errors) throw error;
      if (attempt >= 1) throw Object.assign(new Error(`The AI's draft did not pass the checks: ${error.message}`), { status: 422, errors: error.errors });
      messages.push({ role: "assistant", content: JSON.stringify(out) }, { role: "user", content: `Fix these problems and return the whole corrected JSON in the same shape: ${error.errors.join("; ")}` });
      out = await designerModel.chat(messages, { maxTokens: 9000 });
    }
  }
}

// The AI never picks the guest or the record, and never arms a record trigger, a schedule or an event trigger: the person
// does. A process being changed keeps the guest or record its person chose, and a schedule or event trigger they turned
// on stays on while it starts the same way.
function settle(draft, keep = null) {
  if (!draft || typeof draft !== "object") return;
  if (draft.subject && typeof draft.subject !== "object") draft.subject = null;
  if (draft.subject?.guestId != null && !crm.get(String(draft.subject.guestId))) draft.subject.guestId = null;
  if (draft.subject?.recordId) draft.subject.recordId = null;
  const same = keep?.subject && draft.subject?.type === keep.subject.type && (draft.subject.type !== "record" || draft.subject.source === keep.subject.source);
  if (same && keep.subject.guestId) draft.subject.guestId = keep.subject.guestId;
  if (same && keep.subject.recordId) draft.subject.recordId = keep.subject.recordId;
  if (draft.trigger?.type === "clock" && draft.subject?.type === "guest" && !draft.subject.guestId) draft.trigger = { type: "manual" };
  if (draft.trigger?.type === "record" && draft.trigger.record && typeof draft.trigger.record === "object") draft.trigger.record.armed = false;
  if (["clock", "event"].includes(draft.trigger?.type) && typeof draft.trigger === "object") draft.trigger.armed = keep?.trigger?.armed === true && sameStart(draft.trigger, keep.trigger);
}

/** Whether two schedules or event triggers start a process the same way (what is armed stays armed only then). */
function sameStart(a, b) {
  if (a?.type !== b?.type) return false;
  const days = (t) => JSON.stringify([...(Array.isArray(t.days) ? t.days : [])].map(String).sort());
  if (a.type === "clock") return String(a.at ?? "") === String(b.at ?? "") && Number(a.every ?? 0) === Number(b.every ?? 0) && days(a) === days(b);
  return JSON.stringify([...(a.events ?? [])].sort()) === JSON.stringify([...(b.events ?? [])].sort()) && JSON.stringify(a.where ?? []) === JSON.stringify(b.where ?? []);
}

/**
 * The repaired draft checked; when only one or two of its steps still fail (not a side-by-side step or an end), those
 * become tasks for their agent, said in the fixes, and it is checked again. Throws the checks' problems otherwise.
 */
function salvage(scenario, check, fixes, hire) {
  try {
    return check(scenario);
  } catch (error) {
    if (!error.errors) throw error;
    const failing = [...new Set(error.errors.map((e) => Number(/^Step (\d+):/.exec(e)?.[1])).filter(Boolean))];
    if (!failing.length || failing.length > 2 || error.errors.some((e) => !/^Step \d+:/.test(e))) throw error;
    const steps = scenario.steps.map((s, i) => (failing.includes(i + 1) && !["parallel", "end"].includes(s.type) ? taskFrom(s, AGENTS[s.agent] || s.agent === hire ? s.agent : scenario.leadAgent) : s));
    if (steps.every((s, i) => s === scenario.steps[i])) throw error;
    steps.forEach((s, i) => s !== scenario.steps[i] && fixes.push(`“${stepLabel(scenario.steps[i])}” could not be used as the AI wrote it, so it is a task for ${s.agent === hire ? "the new agent" : (AGENTS[s.agent]?.name ?? s.agent)}`));
    return check({ ...scenario, steps });
  }
}

// ---------- the AI's draft, made valid ----------
const DRAFT_STEP_ID = /^s[0-9a-z]{1,10}$/;
const DRAFT_MAX_STEPS = 30;
const MAX_DRAFT_BRANCHES = 6;
// Words every made-up person key or name has, which say nothing about who is meant.
const KEY_STOP_WORDS = new Set(["the", "and", "for", "with", "from", "team", "desk", "group", "staff", "person", "people", "contact", "lead", "head", "officer", "manager", "duty", "qnbn", "client", "customer", "rep", "representative", "agent"]);
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const RECORD_FIELD = /^[A-Za-z][A-Za-z0-9_]{0,49}$/;
const PERSON_KEY = /^[\w.:@-]{1,120}$/;
const EMAIL_ADDRESS = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const STEP_TYPES = new Set(["call", "email", "whatsapp", "sms", "approval", "task", "d365", "partner", "record", "human", "data", "crm", "each", "vendor", "decide", "condition", "parallel", "wait", "subprocess", "d365record", "action", "agent", "set", "end"]);
// Steps that may name no agent (they run under the lead agent).
const LEAD_RUN = new Set(["parallel", "wait", "subprocess", "d365record", "action", "agent", "set"]);
const ACTION_ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,2}$/;
const INPUT_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const RESULT_PATH = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/;
const TEXT_INPUTS = new Set(["subject", "title", "message", "text", "body", "description", "summary", "question", "query"]);
// Event trigger conditions written as signs or words.
const EVENT_OP_WORDS = { "=": "equals", "==": "equals", is: "equals", eq: "equals", "!=": "not_equals", "<>": "not_equals", ne: "not_equals", "is not": "not_equals", ">": "greater", gt: "greater", "<": "less", lt: "less", includes: "contains", has: "contains", empty: "is_empty", exists: "not_empty", "one of": "in" };
// An agent job's result types as a model may write them.
const OUTPUT_TYPE_WORDS = { string: "text", str: "text", integer: "number", int: "number", float: "number", decimal: "number", bool: "boolean", yesno: "boolean", array: "list", strings: "list" };
// Whether the platform's actions have loaded (server/actions/): until then an action id is only checked for its form.
const catalogLoaded = () => listActions({ edition: null }).length > 0;
/** A label a step keeps a value under, as the designer takes it: up to 40 characters, no braces ("" when there is none). */
const labelOf = (value) => clip(String(value ?? "").replace(/[{}]/g, ""), 40);
// Which Dynamics 365 list a process is about, from its words: the first that fits, else client accounts (Telecommunications).
const SOURCE_WORDS = [
  ["cases", /\b(cases?|tickets?|faults?|complaints?|incidents?|outages?|disputes?)\b/],
  ["invoices", /\b(invoices?|billing|bills?|payments?|overdue|collections?)\b/],
  ["workorders", /\bwork orders?\b/],
  ["orders", /\b(orders?|ordered|provisioning|activations?)\b/],
  ["contracts", /\b(renew\w*|agreements?|msfa)\b/],
  ["vendors", /\b(vendors?|suppliers?|contractors?)\b/],
  ["clients", /\b(clients?|customers?|accounts?)\b/],
];
const D365_TABLE_WORDS = [
  ["opportunity", /opportunit|sale|deal|quote/],
  ["workorder", /work ?order|crew|dispatch/],
  ["case", /case|ticket|incident|complaint|dispute|fault/],
  ["note", /note|comment/],
  ["account", /account|client|customer/],
];
const TABLE_KEY_FIELD = { opportunity: "name", workorder: "title", case: "title", task: "subject", note: "subject", account: "name" };
// Recipients written as words: the record's contact, the guest, and routes that mean "finish here".
const RECORD_ALIAS = /^(the\s+)?(record|client|customer|account)('s)?(\s+(contact|representative|rep|owner))?$/i;
const GUEST_ALIAS = /^(the\s+)?guest('s)?$/i;
const FINISH_ALIAS = /^(end|finish(ed)?|done|stop|complete(d)?|close|exit)$/i;

const stepLabel = (s) => clip(s?.title || s?.subject || s?.goal || s?.question || s?.summary || String(s?.message ?? "").split("\n")[0] || s?.detail || "", 70) || TYPE_WORDS[s?.type] || "a step";
/** A step as a task for `agent`, carrying on where the step would have gone first. */
function taskFrom(s, agent) {
  const next = s.next ?? (s.outcomes ?? []).find((o) => o?.next)?.next ?? (s.routes ?? []).find((r) => r?.next)?.next ?? s.otherwise ?? s.noAnswer ?? s.timeout ?? "";
  const detail = clip([s.goal, s.question, s.message, s.detail].filter((x) => typeof x === "string" && x.trim()).join(" "), 400);
  return { id: s.id, type: "task", agent, title: clip(stepLabel(s), 120) || "Do this step", detail, next: typeof next === "string" ? next : "", ...(s.sla ? { sla: s.sla } : {}) };
}

/** The organisation's own people by role: the edition's pack people first (as installed), then the directory. */
function staffFinder() {
  const pack = industry.active();
  const own = new Set([config.hotel.name, pack.brand?.name].filter(Boolean));
  const directory = Object.values(CONTACTS).filter((c) => inEdition(c) && (!c.organisation || own.has(c.organisation)));
  const packPeople = (pack.contacts ?? []).filter((c) => !c.organisation || own.has(c.organisation));
  const installed = (c) => (c && CONTACTS[industry.contactKey(c.key)] ? industry.contactKey(c.key) : null);
  return (re) => installed(packPeople.find((c) => re.test(`${c.role ?? ""} ${c.department ?? ""}`))) ?? directory.find((c) => re.test(`${c.role ?? ""} ${c.department ?? ""}`))?.key ?? null;
}

/** A Dynamics 365 list key from what the AI wrote (a key, a label or a noun), or null. */
function sourceKeyOf(value, sources) {
  const v = String(value ?? "").trim().toLowerCase();
  if (!v) return null;
  const exact = sources.find((s) => s.key === v || s.label.toLowerCase() === v || (s.noun ?? []).includes(v));
  if (exact) return exact.key;
  const squashed = v.replace(/[^a-z]/g, "");
  if (squashed.length < 4) return null;
  // The longest key first, so a "workorder" is a work order, not an order.
  const byLength = [...sources].sort((a, b) => b.key.length - a.key.length);
  return byLength.find((s) => squashed.includes(s.key) || s.key.includes(squashed) || (s.noun ?? []).some((n) => squashed.includes(n.replace(/[^a-z]/g, ""))))?.key ?? null;
}

/** The list a process is about, from its words (`keys`: the edition's lists). */
function sourceFromWords(words, keys) {
  const t = ` ${String(words ?? "").toLowerCase()} `;
  return SOURCE_WORDS.find(([key, re]) => keys.includes(key) && re.test(t))?.[0] ?? (keys.includes("clients") ? "clients" : (keys[0] ?? null));
}

/**
 * The AI's draft made valid where that needs nobody's judgement, before it is checked:
 * - what the process is about follows the people its steps reach (the record's contact, the guest), or those steps go
 *   to the client the words name, else to a manager;
 * - agents it made up become the team's (by key, a specialist's reference or a name), else the lead (or the agent being
 *   hired, `hire`); people it made up become the directory's (by key, name or client), else a sensible one;
 * - routes to steps that do not exist go on to the next step (a decline or a time-out to the step that hands over to a
 *   person); broken branches, waits, partners, lists and records are made whole, and missing words are filled from the
 *   step's own.
 * Returns { scenario, fixes } (fixes: what changed, in plain words). Nothing is invented when the draft has no steps.
 */
export function repairDraft(input, { text = "", hire = null } = {}) {
  const fixes = [];
  const fixed = (message) => fixes.includes(message) || fixes.push(message);
  const p = input && typeof input === "object" && !Array.isArray(input) ? structuredClone(input) : {};
  const edId = /^[a-z][a-z0-9-]{1,30}$/.test(p.industry ?? "") ? p.industry : industry.active().id;
  const ed = editionOf(edId);
  // Where the edition's customers have no bookings, "when a booking arrives" is about the record that plays their part.
  const d365List = d365ListOf(edId);
  const telecom = ed === "telecom";
  const sources = sourcesFor(ed);
  const sourceKeys = sources.map((s) => s.key);
  const words = `${text} ${typeof p.name === "string" ? p.name : ""} ${typeof p.description === "string" ? p.description : ""}`;
  const named = (s) => `“${stepLabel(s)}”`;

  if (!clip(p.name, 80)) {
    p.name = clip(String(text).split(/[.!?]/)[0], 80) || "New process";
    fixed("it is named from your words");
  }

  // Step ids: valid and unique, every route rewritten to match (steps given as a map by id become a list).
  const given = Array.isArray(p.steps) ? p.steps : p.steps && typeof p.steps === "object" ? Object.entries(p.steps).map(([id, s]) => (s && typeof s === "object" && !Array.isArray(s) ? { ...s, id: String(s.id ?? "").trim() ? s.id : id } : s)) : [];
  let steps = given.filter((s) => s && typeof s === "object" && !Array.isArray(s));
  if (steps.length > DRAFT_MAX_STEPS) {
    steps = steps.slice(0, DRAFT_MAX_STEPS);
    fixed(`only its first ${DRAFT_MAX_STEPS} steps are kept`);
  }
  const taken = new Set();
  const was = steps.map((s) => String(s.id ?? "").trim());
  for (const s of steps) {
    const id = String(s.id ?? "").trim().toLowerCase();
    s.id = DRAFT_STEP_ID.test(id) && !taken.has(id) ? (taken.add(id), id) : null;
  }
  let counter = 0;
  for (const s of steps)
    if (!s.id) {
      do s.id = `s${++counter}`;
      while (taken.has(s.id));
      taken.add(s.id);
    }
  const idMap = new Map();
  steps.forEach((s, i) => was[i] && !idMap.has(was[i]) && idMap.set(was[i], s.id));
  const ids = new Set(steps.map((s) => s.id));
  /** A route as a step id, "join", "" (finish), or null when it goes to a step that does not exist. */
  const ref = (value) => {
    const k = String(value ?? "").trim();
    if (!k) return "";
    if (k.toLowerCase() === JOIN) return JOIN;
    if (idMap.has(k)) return idMap.get(k);
    const low = k.toLowerCase();
    return ids.has(low) ? low : (idMap.get(low) ?? null);
  };

  // Agents: the team's, by key, a specialist's reference or a name.
  const agentNames = new Map(Object.entries(AGENTS).map(([k, a]) => [String(a?.name ?? "").toLowerCase(), k]).filter(([n]) => n));
  const agentOf = (value) => {
    const k = String(value ?? "").trim();
    if (!k) return null;
    if (hire && k === hire) return k;
    if (AGENTS[k]) return k;
    const low = k.toLowerCase();
    if (AGENTS[low]) return low;
    // A specialist by its reference ("aya"), its key here ("x_aya") or the pack's key when it is not installed.
    const viaRef = agentKeyOf(low.replace(/^x_/, ""));
    if (AGENTS[viaRef]) return viaRef;
    if (AGENTS[`x_${low}`]) return `x_${low}`;
    const byName = agentNames.get(low) ?? agentNames.get(low.split(/[\s(·,]/)[0]);
    if (byName) return byName;
    // A made-up key or label with an agent's name, job or reference in it ("aya_specialist", "Karim (Transport)").
    for (const word of low.split(/[^a-z0-9]+/).filter((w) => w.length >= 3)) {
      const hit = agentNames.get(word) ?? (AGENTS[word] ? word : null) ?? (AGENTS[agentKeyOf(word)] ? agentKeyOf(word) : null);
      if (hit) return hit;
    }
    return null;
  };
  const agentName = (k) => (k === hire ? "the new agent" : (AGENTS[k]?.name ?? k));
  const counts = new Map();
  for (const s of steps) {
    const a = agentOf(s.agent);
    if (a && a !== hire) counts.set(a, (counts.get(a) ?? 0) + 1);
  }
  let lead = agentOf(p.leadAgent);
  if (!lead) {
    lead = hire ?? [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (AGENTS.frontoffice ? "frontoffice" : Object.keys(AGENTS)[0]);
    fixed(p.leadAgent ? `“${clip(p.leadAgent, 30)}” is not one of your agents, so ${agentName(lead)} leads it` : `${agentName(lead)} leads it`);
  }
  // The agent being hired has work to do: it leads when no step is given to it.
  if (hire && lead !== hire && !steps.some((s) => agentOf(s.agent) === hire)) lead = hire;
  p.leadAgent = lead;
  const doer = hire ?? lead;

  // People: the organisation's own by role, and the client the words name (not a partner the words use as one).
  const staff = staffFinder();
  const manager = staff(/duty (noc )?manager/i) ?? staff(/duty manager|operations manager|front office manager/i) ?? staff(/manager/i);
  const engineer = staff(/duty (field )?engineer/i) ?? staff(/engineer|technician/i) ?? manager;
  const own = new Set([config.hotel.name, industry.active().brand?.name].filter(Boolean));
  const partnerOrgs = new Set(agentMesh.partners().map((x) => x.organisation).filter(Boolean));
  const clientOfContact = (key) => (CONTACTS[key] ? CLIENTS.find((x) => x.name === CONTACTS[key].organisation) : null);
  const clientContact = telecom ? (peopleNamed(words, own).find((c) => clientOfContact(c.key) && !partnerOrgs.has(c.organisation))?.key ?? null) : null;
  const clientKey = (c) => {
    const key = industry.contactKey(c.contact);
    return CONTACTS[key] ? key : CONTACTS[c.contact] ? c.contact : crmPerson(`client:${c.id}`) ? `client:${c.id}` : null;
  };
  const vendorLabels = steps.filter((s) => String(s.type ?? "").trim().toLowerCase() === "vendor").map((s) => clip(s.capture, 40) || "Vendor");
  const directory = Object.values(CONTACTS).filter(inEdition);
  // The words of a made-up key or name ("c_facilities_team" → "facilities"), without the ones every key has.
  const wordsOf = (value) =>
    String(value ?? "")
      .toLowerCase()
      .replace(/^(?:c|x|contact|client|rep)[_:]/, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !KEY_STOP_WORDS.has(w));
  /** The directory's person a made-up key or name means: the most of its words in their role, department, organisation or name. */
  const byWords = (value) => {
    const ws = wordsOf(value);
    if (!ws.length) return null;
    let best = null;
    let most = 0;
    for (const c of directory) {
      const hay = `${c.name ?? ""} ${c.role ?? ""} ${c.department ?? ""} ${c.organisation ?? ""}`.toLowerCase();
      const n = ws.filter((w) => new RegExp(`\\b${w}`).test(hay)).length;
      // The organisation's own people first when two fit as well.
      if (n > most || (n === most && n > 0 && best?.organisation && !c.organisation)) [best, most] = [c, n];
    }
    return best?.key ?? null;
  };
  /** A recipient the directory, the CRM or the process knows, or null. "guest" and "record" are settled with the subject. */
  const known = (value) => {
    const k = String(value ?? "").trim();
    if (!k) return null;
    if (k === "guest" || k === "record") return k;
    if (k.startsWith("pick:")) {
      const label = k.slice(5).trim().toLowerCase();
      const hit = vendorLabels.find((l) => l.toLowerCase() === label) ?? (vendorLabels.length === 1 ? vendorLabels[0] : null);
      return hit ? `pick:${hit}` : null;
    }
    if (CONTACTS[k]) return k;
    const installed = industry.contactKey(k);
    if (CONTACTS[installed]) return installed;
    if (crmPerson(k)) return k;
    const low = (/^(?:client|rep|contact):\s*(.+)$/i.exec(k)?.[1] ?? k).trim().toLowerCase();
    const person = directory.find((c) => c.key.toLowerCase() === low || String(c.name ?? "").toLowerCase() === low || String(c.email ?? "").toLowerCase() === low);
    if (person) return person.key;
    if (telecom) {
      const c = CLIENTS.find((x) => [x.id, x.name, x.short].some((v) => v && v.toLowerCase() === low));
      if (c) return clientKey(c);
    }
    return null;
  };
  /** A partner organisation's agent (Agent Mesh) the words name, or null. */
  const meshMatch = (value) => {
    const hay = ` ${String(value ?? "").toLowerCase().replace(/[_-]+/g, " ")} `;
    if (!hay.trim()) return null;
    return (
      agentMesh.partners().find((m) => {
        const org = String(m.organisation ?? "");
        const names = [m.id.replace(/-/g, " "), m.name, org, /\(([^)]+)\)/.exec(org)?.[1], org.replace(/\s*\([^)]*\)\s*/g, " ").trim()].filter((x) => x && x.length >= 3);
        return names.some((n) => new RegExp(`\\b${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(hay));
      }) ?? null
    );
  };
  const personName = (k) => (k === "record" ? "the record's contact" : k === "guest" ? "the guest" : k?.startsWith("pick:") ? `the chosen ${k.slice(5)}` : (CONTACTS[k]?.name ?? crmPerson(k)?.name ?? k));

  // "The client", "customer", "{record}", "the guest": the person the run is about, as the designer says it.
  for (const s of steps) {
    if (!["call", "email", "sms", "whatsapp"].includes(String(s.type ?? "").toLowerCase())) continue;
    const field = String(s.type).toLowerCase() === "call" ? "contact" : "to";
    const said = typeof s[field] === "string" ? s[field].replace(/[{}]/g, "").trim() : "";
    const alias = RECORD_ALIAS.test(said) ? (!telecom && /client|customer/i.test(said) ? "guest" : "record") : GUEST_ALIAS.test(said) ? (telecom ? "record" : "guest") : null;
    if (alias && said !== alias) s[field] = alias;
  }

  // How it starts.
  const trigger = p.trigger && typeof p.trigger === "object" && !Array.isArray(p.trigger) ? { ...p.trigger } : { type: "manual" };
  const manual = (why) => {
    for (const k of Object.keys(trigger)) delete trigger[k];
    trigger.type = "manual";
    if (why) fixed(why);
  };
  if (!["manual", "clock", "request", "signal", "d365", "record", "event"].includes(trigger.type)) manual(trigger.type ? "it starts when you run it" : null);
  if (trigger.type === "clock") {
    // "8:00" and "08:00:00" are 08:00; a schedule runs at a time of day or every so many minutes.
    const hhmm = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(String(trigger.at ?? "").trim());
    if (hhmm) trigger.at = `${hhmm[1].padStart(2, "0")}:${hhmm[2]}`;
    const every = trigger.every === null || trigger.every === undefined || String(trigger.every).trim() === "" ? null : Math.round(Number(trigger.every));
    if (CLOCK_TIME.test(String(trigger.at ?? ""))) {
      if (every !== null) fixed(`it starts at ${trigger.at} (a schedule runs at a time of day or every so many minutes, not both)`);
      trigger.every = null;
    } else if (every !== null && Number.isFinite(every) && every > 0) {
      const clamped = Math.min(EVERY_RANGE.max, Math.max(EVERY_RANGE.min, every));
      if (clamped !== every) fixed(`it starts every ${clamped} minutes (a schedule repeats every ${EVERY_RANGE.min} to ${EVERY_RANGE.max} minutes)`);
      Object.assign(trigger, { at: null, every: clamped });
    } else manual("it starts when you run it (no valid time of day was given)");
  }
  if (trigger.type === "clock") {
    if (trigger.days !== undefined && trigger.days !== null) {
      const given = (Array.isArray(trigger.days) ? trigger.days : [trigger.days]).map((d) => String(d ?? "").trim().toLowerCase().slice(0, 3));
      const days = CLOCK_DAYS.filter((d) => given.includes(d));
      if (given.some((d) => !CLOCK_DAYS.includes(d))) fixed(`its schedule runs ${days.length ? `on ${days.join(", ")}` : "every day"} (only days of the week are kept)`);
      trigger.days = days;
    }
    trigger.armed = trigger.armed === true;
  }
  if (trigger.type === "event") {
    // The platform's own event types (or all of one of its modules'), and conditions its event bus can check.
    const catalog = new Set(eventsFor().map((e) => e.type));
    const modules = new Set([...catalog].map((t) => t.split(".")[0]));
    const given = [trigger.events, trigger.event, trigger.types].flat().filter((t) => t !== undefined && t !== null).map((t) => String(t).trim().toLowerCase()).filter(Boolean);
    const usable = (t) => t !== "*" && (catalog.size ? catalog.has(t) || (t.endsWith(".*") && modules.has(t.slice(0, -2))) : /^[a-z][a-z0-9-]*\.([a-z0-9-]+|\*)$/.test(t));
    const events = [...new Set(given.filter(usable))].slice(0, 20);
    if (events.length && events.length < given.length) fixed(`it starts on ${events.join(", ")} (the other events it named are not the platform's)`);
    const where = [];
    for (const c of Array.isArray(trigger.where) ? trigger.where.slice(0, 10) : []) {
      const op = EVENT_OPERATORS.includes(c?.op) ? c.op : (EVENT_OP_WORDS[String(c?.op ?? "").trim().toLowerCase()] ?? null);
      try {
        where.push(checkFilter({ types: ["platform.event"], where: [{ ...c, op }] }).where[0]);
      } catch {
        fixed(`a condition of its trigger is left out (“${clip(c?.field, 30) || "?"}” can't be checked)`);
      }
    }
    const perHour = Math.round(Number(trigger.perHour ?? PER_HOUR_RANGE.default));
    if (!events.length) manual("it starts when you run it (it named no event the platform has)");
    else {
      for (const k of Object.keys(trigger)) delete trigger[k];
      Object.assign(trigger, { type: "event", events, where, perHour: Number.isFinite(perHour) ? Math.min(PER_HOUR_RANGE.max, Math.max(PER_HOUR_RANGE.min, perHour)) : PER_HOUR_RANGE.default, armed: p.trigger?.armed === true });
    }
  }
  if (trigger.type === "request") {
    if (telecom) manual("it starts when you run it (a client's request is not a guest's)");
    else if (clip(trigger.when, 300).length < 8) {
      const when = clip(text, 300);
      trigger.when = when.length >= 8 ? when : `a guest asks for ${clip(p.name, 120) || "it"}`;
    }
  }
  if (trigger.type === "d365" && !d365List && (ed !== "hospitality" || industry.pack?.(edId)?.bookingWatch === false)) manual("it starts when you run it (no bookings come from Dynamics 365 in this edition)");
  if (trigger.type === "signal") {
    trigger.signal = trigger.signal && typeof trigger.signal === "object" ? { ...trigger.signal } : {};
    if (clip(trigger.signal.match, 80).length < 3) {
      const match = clip(String(text).split(/[,.;:]/)[0].replace(/^\s*(when|whenever|if|once)\s+/i, ""), 60);
      if (match.length >= 3) trigger.signal.match = match;
      else manual("it starts when you run it: say which signals start it to have it start by itself");
    }
  }
  let subject = p.subject && typeof p.subject === "object" ? p.subject : { type: "none" };
  if (trigger.type === "record") {
    const record = trigger.record && typeof trigger.record === "object" ? trigger.record : {};
    const source = sourceKeyOf(record.source, sources);
    const filters = source ? cleanFilters(source, record.filters) : [];
    if (source && filters.length) trigger.record = { ...record, source, filters, armed: false };
    else {
      manual(source ? "it starts when you run it, about a record you choose: add the record trigger's conditions to have it start by itself" : "it starts when you run it (the AI chose a Dynamics 365 list that does not exist)");
      if (source) subject = { type: "record", source, recordId: null };
    }
  }
  p.trigger = trigger;

  // What it is about: what its trigger gives, else what its messages need (in Telecommunications there are no guests:
  // the person it is about is a client's, on a record).
  if (telecom && subject?.type === "guest") subject = { type: "none" };
  const forced = trigger.type === "request" || (trigger.type === "d365" && !d365List) ? "guest" : trigger.type === "record" || trigger.type === "d365" ? "record" : null;
  if (forced === "guest") subject = { type: "guest", guestId: null };
  else if (forced === "record") subject = { type: "record", source: trigger.type === "record" ? trigger.record.source : d365List.source, recordId: null };
  else if (trigger.type === "event") subject = { type: "none" };
  else if (subject.type === "guest") subject = { type: "guest", guestId: subject.guestId ?? null };
  else if (subject.type === "record") {
    const source = sourceKeyOf(subject.source, sources) ?? sourceFromWords(words, sourceKeys);
    subject = source ? { type: "record", source, recordId: subject.recordId ?? null } : { type: "none" };
  } else subject = { type: "none" };
  if (trigger.type === "clock" && subject.type === "guest" && !subject.guestId) manual("it starts when you run it, for a guest you choose");
  if (subject.type === "record" && !subject.recordId && ["clock", "signal"].includes(trigger.type)) {
    subject = { type: "none" };
    fixed("it is not about one record: a process that starts by itself has nobody to choose it");
  }
  const reaches = (key) => steps.some((s) => [s.contact, s.to, s.partner?.contact].includes(key));
  if (!forced && !["clock", "signal", "event"].includes(trigger.type)) {
    const toGuest = !telecom && reaches("guest");
    const toRecord = reaches("record") || (telecom && reaches("guest"));
    if (toGuest && (subject.type === "none" || (subject.type === "record" && !reaches("record")))) {
      subject = { type: "guest", guestId: null };
      fixed("it is about a guest you choose when you run it, as its messages go to the guest");
    } else if (toRecord && subject.type === "none" && sourceKeys.length) {
      const source = sourceFromWords(words, sourceKeys);
      const def = sources.find((x) => x.key === source);
      subject = { type: "record", source, recordId: null };
      fixed(`it is about ${def?.noun?.[0] ? `a ${def.noun[0]}` : "a record"} from ${def?.label ?? source} you choose when you run it, as its messages go to the record's contact`);
    }
  }
  p.subject = subject;

  /** Who a step reaches: as given when valid, else the record's contact or the guest it means, the person a made-up key names, the named client, or a fallback. */
  const reach = (value, s, fallback) => {
    const given = typeof value === "string" ? value.trim() : "";
    let k = known(given);
    if (k === "record" && subject.type !== "record") k = subject.type === "guest" ? "guest" : clientContact;
    else if (k === "guest" && subject.type !== "guest") k = subject.type === "record" && telecom ? "record" : clientContact;
    else if (!k && given) k = byWords(given);
    if (!k) k = fallback ?? null;
    if (k && given !== k) fixed(`${named(s)} goes to ${personName(k)}${given ? ` (“${clip(given, 40)}” is not one the process can reach)` : ""}`);
    return k;
  };
  const clientOrManager = subject.type === "record" ? "record" : subject.type === "guest" ? "guest" : (clientContact ?? manager);
  const convert = (s, why) => {
    fixed(`${named(s)} is a task for ${agentName(agentOf(s.agent) ?? doer)}: ${why}`);
    return taskFrom(s, agentOf(s.agent) ?? doer);
  };
  /** A message or call to a partner organisation nobody in the directory works for: a request to its agent over A2A. */
  const partnerFor = (s, value) => {
    const given = typeof value === "string" ? value.trim() : "";
    if (!given || known(given) || byWords(given)) return null;
    const m = meshMatch(given);
    if (!m) return null;
    const t = taskFrom(s, agentOf(s.agent) ?? doer);
    fixed(`${named(s)} asks ${m.name} over A2A (${m.organisation} works with us through its agent)`);
    const ask = [s.message, s.goal, s.subject, s.title].find((x) => typeof x === "string" && x.trim()) ?? p.name;
    return { id: s.id, type: "partner", agent: t.agent, partner: m.id, title: t.title, message: clip(ask, 1500), capture: `${String(m.organisation).split(" (")[0]} reply`, next: t.next, ...(s.sla ? { sla: s.sla } : {}) };
  };

  /** An action's or an agent job's results: labels that are unique and not the step's own, an action's with a path in its result. */
  const outputsOf = (s, kind) => {
    const own = (clip(s.title, 60) || (kind === "action" ? clip(getAction(String(s.action ?? ""))?.title, 60) : "") || (kind === "action" ? "Action result" : "Agent's job")).toLowerCase();
    const seen = new Set([own]);
    const out = [];
    for (const o of Array.isArray(s.outputs) ? s.outputs : []) {
      const label = labelOf(typeof o === "string" ? o : o?.label);
      if (!label || seen.has(label.toLowerCase())) {
        fixed(`${named(s)} keeps each result once, under its own label`);
        continue;
      }
      seen.add(label.toLowerCase());
      if (kind === "action") {
        const from = clip(o?.from ?? o?.path ?? "", 120);
        if (from && !RESULT_PATH.test(from)) fixed(`${named(s)} keeps its summary as “${label}” (“${clip(from, 30)}” is not a path in the action's result)`);
        out.push({ label, from: from && RESULT_PATH.test(from) ? from : "" });
      } else {
        const type = AGENT_OUTPUT_TYPES.includes(o?.type) ? o.type : (OUTPUT_TYPE_WORDS[String(o?.type ?? "").toLowerCase()] ?? "text");
        out.push({ label, type, description: clip(o?.description, 300) });
      }
      if (out.length >= 12) break;
    }
    return out;
  };

  // Each step: its kind, its agent, the people it reaches and the words it needs.
  steps = steps.map((raw) => {
    const s = raw;
    const said = s.type;
    s.type = String(s.type ?? "").trim().toLowerCase();
    if (STEP_TYPES.has(s.type) && s.type !== "end" && s.type !== "condition") {
      const a = agentOf(s.agent);
      if (a) s.agent = a;
      else if (s.agent || !LEAD_RUN.has(s.type)) {
        if (s.agent) fixed(`${named(s)}: “${clip(s.agent, 30)}” is not one of your agents, so ${agentName(doer)} does it`);
        s.agent = doer;
      }
    }
    // A time limit (SLA): 1 minute to 7 days, told to someone who can be told (else the duty manager); an empty one is none.
    const slaGiven = s.sla && typeof s.sla === "object" && (String(s.sla.minutes ?? "").trim() || String(s.sla.escalateTo ?? "").trim());
    if (slaGiven && s.type !== "end") {
      const minutes = Math.round(Number(s.sla.minutes));
      const given = String(s.sla.escalateTo ?? "").trim();
      const to = given && given !== hire && slaTarget(given) ? slaTarget(given) : given && given !== hire ? (agentOf(given) ?? known(given)) : null;
      const target = to && slaTarget(to) ? to : (manager ?? lead);
      if (target && target !== hire && slaTarget(target)) {
        if (target !== given) fixed(`${named(s)}: when it is late, ${CONTACTS[target]?.name ?? AGENTS[target]?.name ?? target} is told`);
        s.sla = { minutes: Number.isFinite(minutes) && minutes >= 1 ? Math.min(10_080, minutes) : 60, escalateTo: target, message: typeof s.sla.message === "string" ? s.sla.message : "" };
      } else delete s.sla;
    } else delete s.sla;
    // If it fails: tried again some times, some minutes apart (its error route is checked with the other routes below);
    // an end and a parallel step have neither.
    if (["end", "parallel"].includes(s.type)) {
      if (String(s.onError ?? "").trim() || s.retry) fixed(`${named(s)} has no error route or retries (${s.type === "end" ? "an end does not fail" : "its branches have their own"})`);
      delete s.onError;
      delete s.retry;
    } else if (s.retry !== undefined) {
      const times = Math.round(Number(s.retry?.times ?? 0));
      const delay = Math.round(Number(s.retry?.delayMinutes ?? s.retry?.delay ?? 0));
      if (Number.isFinite(times) && times > 0) {
        s.retry = { times: Math.min(RETRY_RANGE.times, times), delayMinutes: Number.isFinite(delay) ? Math.min(RETRY_RANGE.delayMinutes, Math.max(0, delay)) : 0 };
        if (s.retry.times !== times || s.retry.delayMinutes !== delay) fixed(`${named(s)} tries again ${s.retry.times} times, ${s.retry.delayMinutes} minutes apart (at most ${RETRY_RANGE.times} times, ${RETRY_RANGE.delayMinutes} minutes apart)`);
      } else delete s.retry;
    }
    if (!STEP_TYPES.has(s.type)) return convert(s, `“${clip(said, 20) || "?"}” is not a kind of step`);
    const title = stepLabel(s);
    switch (s.type) {
      case "call": {
        const asked = partnerFor(s, s.contact);
        if (asked) return asked;
        const to = reach(s.contact, s, clientOrManager);
        if (!to) return convert(s, "nobody it can call was given");
        s.contact = to;
        if (!clip(s.goal, 400)) s.goal = title === TYPE_WORDS.call ? `Agree the next step on ${p.name}` : title;
        let outcomes = (Array.isArray(s.outcomes) ? s.outcomes : []).map((o) => (typeof o === "string" ? { label: o, next: "" } : o)).filter((o) => o && typeof o === "object" && clip(o.label, 60));
        if (!outcomes.length) {
          outcomes = [{ label: "Agreed", next: s.next ?? "" }, { label: "Not now", next: "" }];
          fixed(`${named(s)} has the outcomes “Agreed” and “Not now”`);
        }
        s.outcomes = outcomes.slice(0, 6);
        // What the call captures: labels that are not too alike.
        const labels = new Map();
        for (const c of Array.isArray(s.capture) ? s.capture : typeof s.capture === "string" ? [s.capture] : []) {
          const label = clip(c, 40);
          const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "");
          if (label && key && !labels.has(key)) labels.set(key, label);
        }
        s.capture = [...labels.values()].slice(0, 6);
        if (s.partner) {
          const pc = s.partner && typeof s.partner === "object" ? known(s.partner.contact) : null;
          if (pc && CONTACTS[pc] && pc !== s.contact) s.partner = { ...s.partner, contact: pc };
          else {
            s.partner = null;
            fixed(`${named(s)} calls one person (the second one is not in your contacts)`);
          }
        }
        return s;
      }
      case "email":
      case "sms":
      case "whatsapp": {
        const asked = partnerFor(s, s.to);
        if (asked) return asked;
        const to = reach(s.to, s, clientOrManager);
        if (!to) return convert(s, "nobody to write to was given");
        s.to = to;
        if (s.type === "email" && !clip(s.subject, 120)) s.subject = clip(title === TYPE_WORDS.email ? p.name : title, 120);
        if (!String(s.message ?? "").trim()) s.message = `Dear {recipient},\n\n${clip(s.title || s.subject || p.name, 300)}\n\n{agent}`;
        return s;
      }
      case "approval": {
        if (!clip(s.title, 120)) s.title = clip(`Approve: ${p.name}`, 120);
        const amount = s.amount === null || s.amount === undefined || s.amount === "" ? null : Math.round(Number(String(s.amount).replace(/[^\d.-]/g, "")));
        s.amount = Number.isFinite(amount) && amount >= 0 && amount <= 100_000_000 ? amount : null;
        if (s.approver && !(s.approver && typeof s.approver === "object" && clip(s.approver.name, 80) && (PERSON_KEY.test(String(s.approver.id ?? "")) || EMAIL_ADDRESS.test(String(s.approver.upn ?? ""))))) delete s.approver;
        return s;
      }
      case "task":
      case "d365":
        if (!clip(s.title, 120)) s.title = clip(s.detail, 120) || "Do the work";
        return s;
      case "partner": {
        const given = s.partner && typeof s.partner === "object" ? (s.partner.id ?? s.partner.key ?? s.partner.name ?? "") : String(s.partner ?? "");
        if (!agentMesh.known(given)) {
          const match = meshMatch(given) ?? (given.trim() ? null : meshMatch(`${s.title ?? ""} ${s.message ?? ""}`));
          if (!match) {
            // A person rather than an organisation's agent: an email to them with the same words.
            const person = given.trim() ? (known(given) ?? byWords(given)) : null;
            if (person && !["guest", "record"].includes(person) && !person.startsWith("pick:")) {
              fixed(`${named(s)} is an email to ${personName(person)} (no partner agent like that is connected)`);
              return { id: s.id, type: "email", agent: s.agent, to: person, subject: clip(s.title || p.name, 120), message: clip(s.message || s.title || p.name, 1500), next: s.next ?? "", ...(s.sla ? { sla: s.sla } : {}) };
            }
            return convert(s, "no partner agent like that is connected");
          }
          if (given) fixed(`${named(s)} asks ${match.name}`);
          s.partner = match.id;
        } else s.partner = given;
        if (!String(s.message ?? "").trim()) s.message = clip(s.title || p.name, 1500);
        return s;
      }
      case "record":
        return RECORD_ACTIONS[s.record?.action] ? s : convert(s, "it is not one of QNBN's record actions");
      case "human": {
        const assignee = s.assignee && typeof s.assignee === "object" && clip(s.assignee.name, 80) && (PERSON_KEY.test(String(s.assignee.id ?? "")) || EMAIL_ADDRESS.test(String(s.assignee.upn ?? "")));
        if (!assignee) delete s.assignee;
        if (!assignee) {
          let to = reach(s.to, s, engineer);
          if (to === "guest") {
            to = engineer;
            fixed(`${named(s)} goes to ${personName(to)} (a task goes to a colleague, not the guest)`);
          }
          if (!to) return convert(s, "nobody to hand it to was given");
          s.to = to;
        }
        if (!clip(s.title, 120)) s.title = clip(s.message, 120) || "Do this and tell the agent when it is done";
        return s;
      }
      case "data":
        if (clip(s.question, 400).length < 8) s.question = `What do the systems say about this: ${clip(title === TYPE_WORDS.data ? text || p.name : title, 300)}?`;
        return s;
      case "crm": {
        const source = sourceKeyOf(s.source, sources) ?? (s.source ? sourceFromWords(`${s.source} ${s.title ?? ""}`, sourceKeys) : null);
        if (!source) {
          fixed(`${named(s)} asks the systems instead (no Dynamics 365 list like “${clip(s.source, 30)}”)`);
          return { ...s, type: "data", question: `Which records does this need: ${clip(title, 300)}?`, capture: clip(s.capture, 40) || "Records" };
        }
        if (source !== s.source) fixed(`${named(s)} looks in ${sources.find((x) => x.key === source)?.label ?? source}`);
        s.source = source;
        return s;
      }
      case "each":
        if (!EACH_CHANNELS.includes(s.channel)) s.channel = "email";
        if (!String(s.message ?? "").trim()) s.message = clip(s.title || p.name, 1500);
        if (["email", "task", "note"].includes(s.channel) && !clip(s.subject, 120)) s.subject = clip(s.title || p.name, 120);
        return s;
      case "vendor":
        if (!VENDOR_CATEGORIES[ed]?.includes(s.category) && !clip(s.service, 80)) s.service = clip(s.category || s.title || s.capture, 80) || "Field services";
        return s;
      case "decide": {
        if (clip(s.question, 400).length < 8) s.question = clip(`What should happen next: ${title}?`, 400);
        const routes = [];
        for (const r of Array.isArray(s.routes) ? s.routes : []) if (r && typeof r === "object" && clip(r.label, 60) && !routes.some((x) => x.label.toLowerCase() === clip(r.label, 60).toLowerCase())) routes.push({ ...r, label: clip(r.label, 60) });
        if (routes.length < 2) return convert(s, "it had fewer than two routes to choose between");
        s.routes = routes.slice(0, 4);
        return s;
      }
      case "condition": {
        // An expression that is true or false ("={Score} > 7"): the field is not used.
        if (s.operator === "expression" || (!clip(s.field, 40) && isExpression(s.value))) {
          const raw = String(s.value ?? "").trim();
          const value = isExpression(raw) ? raw : `=${raw}`;
          const problem = raw ? checkExpression(value) : "it has no expression";
          if (problem) return convert(s, `its expression can't be worked out (${problem})`);
          Object.assign(s, { operator: "expression", value });
          return s;
        }
        const field = clip(s.field, 40).replace(/[{}]/g, "");
        if (!field) return convert(s, "it checked nothing");
        s.field = field;
        if (!CONDITION_OPERATORS.includes(s.operator)) s.operator = "equals";
        if (!["is_empty", "not_empty"].includes(s.operator) && !clip(s.value, 100)) s.operator = "not_empty";
        return s;
      }
      case "action": {
        const actionId = String(s.action ?? "").trim();
        const action = getAction(actionId);
        if (!action && (catalogLoaded() || !ACTION_ID.test(actionId))) return convert(s, actionId ? `“${clip(actionId, 40)}” is not one of the platform's actions` : "it named no platform action");
        // Its inputs by their keys, as text (a JSON input as JSON text); those the action does not take are left out.
        const inputs = {};
        const given = s.inputs && typeof s.inputs === "object" && !Array.isArray(s.inputs) ? Object.entries(s.inputs) : [];
        for (const [k, v] of given.slice(0, 30)) {
          const key = String(k).trim();
          if (!INPUT_KEY.test(key) || (action && !action.inputs.some((i) => i.key === key))) {
            fixed(`${named(s)} leaves out “${clip(key, 30)}” (${action?.title ?? "the action"} does not take it)`);
            continue;
          }
          if (v === null || v === undefined || v === "") continue;
          inputs[key] = typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v);
        }
        for (const spec of action ? neededInputs(action) : []) {
          if (String(inputs[spec.key] ?? "").trim()) continue;
          if (!TEXT_INPUTS.has(spec.key)) return convert(s, `${action.title} needs “${spec.label}”, which it did not say`);
          inputs[spec.key] = clip(s.title || p.name, ["message", "text", "body", "description"].includes(spec.key) ? 2000 : 150);
          fixed(`${named(s)}: its “${spec.label}” is the step's title`);
        }
        s.inputs = inputs;
        s.outputs = outputsOf(s, "action");
        return s;
      }
      case "agent": {
        if (clip(s.goal, 2000).length < 8) {
          s.goal = clip([s.goal, s.title, s.detail, s.question].filter((x) => typeof x === "string" && x.trim()).join(": "), 2000);
          if (s.goal.length < 8) s.goal = clip(`Work this out: ${p.name}`, 2000);
          fixed(`${named(s)}: its goal is said in the step's words`);
        } else if (String(s.goal).length > 2000) s.goal = String(s.goal).slice(0, 2000);
        const actions = [];
        for (const a of Array.isArray(s.actions) ? s.actions : []) {
          const id = String(a ?? "").trim();
          if (getAction(id) || (!catalogLoaded() && ACTION_ID.test(id))) {
            if (!actions.includes(id)) actions.push(id);
          } else fixed(`${named(s)} works without “${clip(id, 40)}” (not one of the platform's actions)`);
        }
        s.actions = actions.slice(0, 20);
        s.knowledge = s.knowledge !== false;
        const maxSteps = Math.round(Number(s.maxSteps ?? 6));
        s.maxSteps = Number.isFinite(maxSteps) ? Math.min(12, Math.max(1, maxSteps)) : 6;
        s.outputs = outputsOf(s, "agent");
        return s;
      }
      case "set": {
        const values = [];
        const list = Array.isArray(s.values) ? s.values : s.values && typeof s.values === "object" ? Object.entries(s.values).map(([label, value]) => ({ label, value })) : [];
        for (const v of list.slice(0, 20)) {
          const label = labelOf(v?.label);
          if (!label || values.some((x) => x.label.toLowerCase() === label.toLowerCase())) {
            fixed(`${named(s)} sets each value once, under its own label`);
            continue;
          }
          const raw = v?.value;
          const value = typeof raw === "string" ? raw : raw === null || raw === undefined ? "" : typeof raw === "object" ? JSON.stringify(raw) : String(raw);
          const problem = isExpression(value) ? checkExpression(value.trim()) : null;
          if (problem) {
            fixed(`${named(s)} leaves out “${label}”: ${problem}`);
            continue;
          }
          values.push({ label, value: isExpression(value) ? value.trim() : value.slice(0, 2000) });
        }
        if (!values.length) return convert(s, "it worked out no value that can be used");
        s.values = values;
        return s;
      }
      case "subprocess": {
        const ref = clip(s.scenario, 80);
        if (!ref || ref.toLowerCase() === clip(p.name, 80).toLowerCase()) return convert(s, "it named no other process to run");
        return s;
      }
      case "d365record": {
        const tableOf = (value) => {
          const t = String(value ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
          return D365_RECORD_TABLES.includes(t) ? t : null;
        };
        if (tableOf(s.table)) s.table = tableOf(s.table);
        else {
          const hay = `${s.table ?? ""} ${s.title ?? ""}`.toLowerCase();
          const table = D365_TABLE_WORDS.find(([, re]) => re.test(hay))?.[0] ?? "task";
          fixed(`${named(s)} writes ${RECORD_NOUNS[table] ?? "a record"} in Dynamics 365`);
          s.table = table;
        }
        // Field names as Dynamics 365 takes them ("Estimated value" → "Estimated_value"); empty values are left out.
        const fields = {};
        for (const [k, v] of Object.entries(s.fields && typeof s.fields === "object" && !Array.isArray(s.fields) ? s.fields : {}).slice(0, 20)) {
          const key = clip(k, 50).replace(/[^A-Za-z0-9_]+/g, "_").replace(/^[^A-Za-z]+|_+$/g, "").slice(0, 50);
          const value = typeof v === "number" || typeof v === "boolean" ? String(v) : typeof v === "string" ? v : "";
          if (RECORD_FIELD.test(key) && value.trim() && !(key in fields)) fields[key] = value;
        }
        if (!Object.keys(fields).length) fields[TABLE_KEY_FIELD[s.table]] = clip(title === TYPE_WORDS.d365record ? p.name : title, 120);
        s.fields = fields;
        if (s.op !== "update") s.op = "create";
        else {
          const field = String(s.match?.field ?? "").trim().replace(/[^A-Za-z0-9_]+/g, "_").replace(/^[^A-Za-z]+|_+$/g, "");
          if (s.match && RECORD_FIELD.test(field) && String(s.match.value ?? "").trim()) s.match = { field, value: String(s.match.value) };
          else {
            s.op = "create";
            delete s.match;
            fixed(`${named(s)} creates the record (it did not say which one to update)`);
          }
        }
        if (s.regarding && typeof s.regarding === "object" && tableOf(s.regarding.table)) s.regarding = { ...s.regarding, table: tableOf(s.regarding.table) };
        if (s.regarding && !(s.regarding.table && D365_RECORD_TABLES.includes(s.regarding.table) && String(s.regarding.id ?? "").trim())) delete s.regarding;
        return s;
      }
      case "end":
        s.status = s.status === "needs_attention" ? "needs_attention" : "completed";
        return s;
      default:
        return s;
    }
  });
  // The agent being hired leads: the steps that run under the lead (side by side, waits, records) are its own.
  if (hire && lead === hire) for (const s of steps) if (LEAD_RUN.has(s.type) && !s.agent) s.agent = hire;

  // Routes: to steps that exist ("" finishes the process); work side by side in branches that each end at "join".
  const byId = (id) => steps.find((s) => s.id === id);
  /** Calls `fn(holder, key, main)` for each route out of a step (main: where it goes when it works out). */
  const eachRoute = (s, fn) => {
    if (!s || s.type === "end") return;
    if ("next" in s) fn(s, "next", true);
    for (const key of ["otherwise", "noAnswer", "timeout", "onError"]) if (key in s) fn(s, key, false);
    for (const list of ["outcomes", "routes"]) if (Array.isArray(s[list])) for (const o of s[list]) fn(o, "next", true);
  };
  const outs = (s) => {
    if (!s || s.type === "end") return [];
    if (s.type === "parallel") return [s.next].filter(Boolean);
    const found = [];
    eachRoute(s, (h, key) => found.push(h[key]));
    return found.filter(Boolean);
  };
  const relink = (s, from, to) => eachRoute(s, (h, key) => h[key] === from && (h[key] = to === s.id ? "" : to));
  /** The steps a branch runs, from its first one (the walk stops at "join" and at the steps in `stopAt`). */
  const membersOf = (start, stopAt = new Set()) => {
    const found = new Set();
    const stack = [start];
    while (stack.length) {
      const id = stack.pop();
      if (!id || id === JOIN || found.has(id) || stopAt.has(id) || !byId(id)) continue;
      found.add(id);
      stack.push(...outs(byId(id)));
    }
    return found;
  };
  // Every route as a step id, "join" or ""; the ones that went nowhere are put right once the branches are known.
  const loose = [];
  for (const s of steps) {
    if (s.type === "end") continue;
    // A call goes on by its outcomes and a decision by its routes: neither has a "Then" of its own.
    if (s.type === "decide" || s.type === "call") delete s.next;
    else s.next ??= "";
    for (const list of ["outcomes", "routes"]) if (Array.isArray(s[list])) s[list] = s[list].map((o) => ({ ...o }));
    eachRoute(s, (h, key, main) => {
      const k = ref(h[key]);
      if (k !== null && k !== s.id) h[key] = k;
      else {
        const said = String(h[key] ?? "").trim();
        loose.push({ s, h, key, main, finish: FINISH_ALIAS.test(said), why: k === s.id ? "went back to itself" : FINISH_ALIAS.test(said) ? `went to “${clip(said, 20)}”` : "went to a step that does not exist" });
        h[key] = "";
      }
    });
  }
  const parallels = () => steps.filter((s) => s.type === "parallel");
  for (const par of parallels()) {
    const branches = [];
    for (const b of Array.isArray(par.branches) ? par.branches : []) {
      // A branch as its first step, or as the list of its steps (chained here when they are not).
      const chain = (Array.isArray(b) ? b : [b && typeof b === "object" ? (b.id ?? b.start ?? b.first) : b]).map((x) => ref(x)).filter((k) => k && k !== JOIN && k !== par.id);
      if (!chain.length || branches.includes(chain[0])) continue;
      branches.push(chain[0]);
      chain.forEach((id, i) => {
        const m = byId(id);
        if (m && "next" in m && !m.next) m.next = chain[i + 1] ?? JOIN;
      });
    }
    if (branches.length > MAX_DRAFT_BRANCHES) fixed(`${named(par)} runs its first ${MAX_DRAFT_BRANCHES} branches`);
    par.branches = branches.slice(0, MAX_DRAFT_BRANCHES);
    if (!["all", "any"].includes(par.join)) par.join = "all";
    if (par.branches.includes(par.next)) par.next = "";
  }
  // Fewer than two branches: the work runs one step after another.
  for (const par of parallels().filter((s) => s.branches.length < 2)) {
    const onward = par.next || "";
    const first = par.branches[0] ?? onward;
    if (par.branches[0]) for (const id of membersOf(par.branches[0], new Set([par.id, onward]))) relink(byId(id), JOIN, onward);
    for (const s of steps) if (s !== par) relink(s, par.id, first);
    for (const q of parallels()) if (q !== par) q.branches = [...new Set(q.branches.map((b) => (b === par.id ? first : b)).filter(Boolean))];
    const at = steps.indexOf(par);
    steps.splice(at, 1);
    // The process starts at its first step: the work the parallel step started comes first.
    const i = at === 0 && first ? steps.findIndex((s) => s.id === first) : -1;
    if (i > 0) steps.unshift(...steps.splice(i, 1));
    fixed(`${named(par)} had fewer than two branches, so its work runs one step after another`);
  }
  // No branches left: a route to "join" carries on instead.
  if (!parallels().length)
    for (const s of steps)
      eachRoute(s, (h, key, main) => {
        if (h[key] !== JOIN) return;
        h[key] = "";
        loose.push({ s, h, key, main, why: "had nothing to join" });
      });
  // A parallel step that does not say where the work goes after the join: where its branches meet.
  for (const par of parallels().filter((s) => !s.next)) {
    const sets = par.branches.map((b) => membersOf(b, new Set([par.id])));
    const meet = steps.find((s) => s !== par && !par.branches.includes(s.id) && sets.every((set) => set.has(s.id)));
    if (meet) {
      par.next = meet.id;
      fixed(`${named(par)} carries on at ${named(meet)} once its branches are done`);
    }
  }
  // The steps in a branch: the walk stops at the parallel step and where it carries on.
  const inBranch = new Set();
  const branchOf = new Map();
  for (const par of parallels())
    for (const b of par.branches)
      for (const id of membersOf(b, new Set([par.id, par.next].filter(Boolean)))) {
        inBranch.add(id);
        if (!branchOf.has(id)) branchOf.set(id, par);
      }
  const attentionEnd = (s) => steps.find((x) => x !== s && x.type === "end" && x.status === "needs_attention")?.id ?? "";
  /** Where a step on the main path goes on to: the next step listed that is not in a branch (a hand-over only when nothing else is). */
  const onwardOf = (s) => {
    const later = steps.slice(steps.indexOf(s) + 1).filter((x) => !inBranch.has(x.id));
    return (later.find((x) => !(x.type === "end" && x.status === "needs_attention")) ?? later[0])?.id ?? "";
  };
  /** Where a route that means "finish" goes: the end of a branch, else the process's first end that completes it. */
  const finishOf = (s) => (inBranch.has(s.id) ? JOIN : (steps.find((x) => x !== s && x.type === "end" && x.status !== "needs_attention" && !inBranch.has(x.id))?.id ?? ""));
  for (const { s, h, key, main, why, finish } of loose) {
    if (h[key] !== "" || !steps.includes(s)) continue;
    // An error route that went nowhere: to the hand-over to a person when there is one, else none.
    if (key === "onError") {
      const to = attentionEnd(s);
      if (to) h[key] = to;
      else delete h[key];
      fixed(`${named(s)}: its error route ${why}, so ${to ? `it goes on to ${named(byId(to))} when it fails` : "it has none"}`);
      continue;
    }
    const to = finish ? finishOf(s) : !main ? attentionEnd(s) : inBranch.has(s.id) ? JOIN : onwardOf(s);
    h[key] = to;
    fixed(`${named(s)} ${why}, so it ${to === JOIN ? "joins the other branches" : to ? `goes on to ${named(byId(to))}` : "finishes there"}`);
  }
  // A step outside the branches that goes into one starts the side-by-side work instead.
  for (const s of steps) {
    if (inBranch.has(s.id) || s.type === "end") continue;
    eachRoute(s, (h, key) => {
      const par = branchOf.get(h[key]);
      if (!par || par === s) return;
      fixed(`${named(s)} starts ${named(par)} instead of going into one of its branches`);
      h[key] = par.id;
    });
  }
  if (parallels().length) {
    // "join" only ends a branch: a step on the main path that goes to it carries on instead (walked again after each change).
    for (let round = 0; round <= steps.length; round++) {
      const main = new Set();
      const walk = (id) => {
        if (!id || id === JOIN || main.has(id) || !byId(id)) return;
        main.add(id);
        for (const next of outs(byId(id))) walk(next);
      };
      walk(steps[0]?.id);
      const s = [...main].map(byId).find((x) => !inBranch.has(x.id) && outs(x).includes(JOIN));
      if (!s) break;
      const to = onwardOf(s);
      relink(s, JOIN, to);
      fixed(`${named(s)} is not in a branch, so it ${to ? `goes on to ${named(byId(to))}` : "finishes there"} instead of joining`);
    }
    // Every branch reaches the join: where it went on to the step after the join, then where it ended the whole process,
    // then from its last step.
    const reachesJoin = (start) => {
      const seen = new Set();
      const stack = [start];
      while (stack.length) {
        const id = stack.pop();
        if (id === JOIN) return true;
        if (seen.has(id) || !byId(id)) continue;
        seen.add(id);
        const step = byId(id);
        if (step.type === "end") continue;
        const out = outs(step);
        if (!out.length) return true;
        stack.push(...out);
      }
      return false;
    };
    for (const par of parallels())
      par.branches.forEach((b, n) => {
        if (!byId(b) || reachesJoin(b)) return;
        const members = [...membersOf(b, new Set([par.id, par.next].filter(Boolean)))].map(byId);
        if (par.next) for (const m of members) relink(m, par.next, JOIN);
        if (!reachesJoin(b))
          for (const m of members)
            if (m.type !== "end" && m.next && byId(m.next)?.type === "end" && byId(m.next).status !== "needs_attention") m.next = JOIN;
        if (!reachesJoin(b)) {
          const last = members.filter((m) => "next" in m && m.type !== "parallel").sort((x, y) => steps.indexOf(y) - steps.indexOf(x))[0];
          if (last) last.next = JOIN;
        }
        fixed(`branch ${n + 1} of ${named(par)} ends at the join`);
      });
  }
  // No step goes back to itself.
  for (const s of steps)
    eachRoute(s, (h, key, main) => {
      if (h[key] !== s.id) return;
      h[key] = main ? (inBranch.has(s.id) ? JOIN : onwardOf(s)) : attentionEnd(s);
      fixed(`${named(s)} went back to itself, so it ${h[key] === JOIN ? "joins the other branches" : h[key] ? `goes on to ${named(byId(h[key]))}` : "finishes there"}`);
    });

  // Waits: for a reply to a step that gets one, a time, or what was captured.
  const captured = () => new Set(steps.flatMap((x) => capturedLabels(x)).map((l) => String(l).toLowerCase()));
  const minutesOr = (value, fallback) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) && n >= 1 ? Math.min(10_080, n) : fallback;
  };
  for (const w of steps.filter((s) => s.type === "wait")) {
    w.for = WAIT_FOR.includes(w.for) ? w.for : "time";
    const asTime = (why) => {
      w.minutes = minutesOr(w.timeoutMinutes ?? w.minutes, 60);
      w.for = "time";
      w.timeout = "";
      fixed(`${named(w)} waits ${waitText(w.minutes)}: ${why}`);
    };
    if (w.for === "reply") {
      let from = ref(w.from);
      const answers = (id) => id && id !== JOIN && id !== w.id && REPLY_STEPS.includes(byId(id)?.type);
      if (!answers(from)) from = steps.slice(0, steps.indexOf(w)).reverse().find((x) => REPLY_STEPS.includes(x.type))?.id ?? null;
      if (from) w.from = from;
      else asTime("there is no message, call or task before it to wait for");
    }
    if (w.for === "condition") {
      const parsed = parseUntil(w.until);
      const have = captured();
      if (!parsed || !parsed.clauses.every((c) => have.has(c.field.toLowerCase()) || CONDITION_FIELDS.includes(c.field.toLowerCase()))) asTime("what it waited for is not something the process captures");
    }
    if (w.for === "time") w.minutes = minutesOr(w.minutes, 60);
    else w.timeoutMinutes = minutesOr(w.timeoutMinutes, w.for === "reply" ? 1440 : 240);
  }

  // Answers other steps read: an approval's amount, a "for each" list.
  const have = captured();
  const lists = steps.filter((s) => s.type === "crm").map((s) => clip(s.capture, 40) || "Records");
  steps = steps.map((s) => {
    if (s.type === "approval" && s.amountFrom && !have.has(String(s.amountFrom).replace(/[{}]/g, "").trim().toLowerCase())) {
      delete s.amountFrom;
      fixed(`${named(s)} asks for approval without an amount (no step captures it)`);
    }
    if (s.type === "each" && !lists.some((l) => l.toLowerCase() === clip(s.list, 40).toLowerCase())) {
      if (lists.length === 1) s.list = lists[0];
      else return convert(s, "no “Find in Dynamics 365” step keeps the records it goes through");
    }
    return s;
  });

  p.steps = steps;
  // A step type this server's engine does not run yet becomes the closest one it does.
  const { scenario, simplified } = downgrade(p);
  if (simplified.length) fixed(`its ${simplified.join(", ")} steps are simple tasks on this server`);
  return { scenario, fixes };
}

/** Which steps a change added, changed or removed (by step id). */
export function stepDiff(before, after) {
  const was = new Map((before?.steps ?? []).map((s) => [s.id, JSON.stringify(s)]));
  const now = new Map((after?.steps ?? []).map((s) => [s.id, JSON.stringify(s)]));
  return {
    added: [...now.keys()].filter((id) => !was.has(id)),
    changed: [...now.keys()].filter((id) => was.has(id) && was.get(id) !== now.get(id)),
    removed: [...was.keys()].filter((id) => !now.has(id)),
  };
}

/** The process changed as the person asks, with what changed in plain words (not saved). */
export async function assistScenario({ scenario, instruction }) {
  const ask = clip(instruction, 800);
  if (ask.length < 6) throw Object.assign(new Error("Say what to change"), { status: 400 });
  if (!scenario || !Array.isArray(scenario.steps)) throw Object.assign(new Error("Open a scenario to change"), { status: 400 });
  const ed = editionOf(scenario.industry ?? industry.active().id);
  const { id, version, createdAt, updatedAt, ...current } = scenario;
  const messages = [
    { role: "system", content: `You change a designed business process of ${orgContext()} exactly as the person asks and keep everything else as it is. Return JSON only: {"scenario": the whole changed process in this shape: ${scenarioSchema(ed)}, "changes": ["what you changed, one short sentence each"]}\nWhat you can use: ${JSON.stringify(designContext(ed))}\n${RULES}${ACTION_RULES}${flowRules()} New steps get new ids; keep the scenario's name unless asked.` },
    { role: "user", content: JSON.stringify({ process: current, change: ask }) },
  ];
  let out;
  try {
    out = await modelDraft(messages, { id: id ?? "SC-000000", text: `${clip(current.name, 80)}. ${clip(current.description, 400)} ${ask}`, keep: scenario });
  } catch (error) {
    if (error.status === 422) throw Object.assign(new Error("The AI's change did not make a valid process, even after it was corrected once. Try saying it differently, or make the change in the editor."), { status: 422, errors: error.errors });
    throw error;
  }
  const { id: _id, ...rest } = out.scenario;
  return { scenario: { ...rest, id: id ?? null, ...(version ? { version } : {}) }, warnings: [...adjustedNote(out.fixes), ...out.warnings], changes: out.changes, diff: stepDiff(scenario, out.scenario) };
}

// ---------- review ----------
const KIND = { call: "ai", email: "ai", whatsapp: "ai", sms: "ai", task: "ai", data: "ai", crm: "system", each: "ai", vendor: "ai", decide: "ai", record: "system", d365: "system", partner: "partner", approval: "person", human: "person", condition: "ai", parallel: "ai", wait: "ai", subprocess: "ai", d365record: "system", action: "ai", agent: "ai", set: "system", end: "end" };

/**
 * A process checked for robustness: findings (with how to fix each, in words the AI can apply) and scores out of 100
 * for robustness, human oversight, use of business data, communication and automation; the AI adds what the rules miss.
 */
export async function reviewScenario(scenario, { ai = true } = {}) {
  const steps = Array.isArray(scenario?.steps) ? scenario.steps.slice(0, 40) : [];
  const findings = [];
  const add = (severity, title, why, fix = null, step = null) => findings.push({ severity, title, why, fix, step });
  const byId = new Map(steps.map((s, i) => [s.id, { s, n: i + 1 }]));
  const reached = new Set();
  const visit = (id) => {
    if (!id || reached.has(id) || !byId.has(id)) return;
    reached.add(id);
    const s = byId.get(id).s;
    for (const next of [s.next, s.otherwise, s.noAnswer, s.timeout, s.onError, ...(s.branches ?? []), ...(s.outcomes ?? []).map((o) => o.next), ...(s.routes ?? []).map((r) => r.next)]) visit(next);
  };
  visit(steps[0]?.id);
  for (const s of steps) if (!reached.has(s.id)) add("warn", `Step ${byId.get(s.id).n} never runs`, "Nothing leads to it.", `Connect step ${byId.get(s.id).n} into the flow or remove it.`, s.id);
  const picks = new Map(steps.filter((s) => s.type === "vendor").map((s) => [(s.capture || "Vendor").toLowerCase(), s]));
  for (const s of steps) {
    const n = byId.get(s.id).n;
    if (s.type === "call" && !s.noAnswer) add("warn", `Call in step ${n} has no route for no answer`, "If nobody picks up, the process just carries on as if they had.", `Give step ${n} a no-answer route (a retry, a text message or a person).`, s.id);
    if (s.type === "vendor" && !s.otherwise) add("warn", `No plan if no vendor is available (step ${n})`, "When every vendor is on hold, unqualified or already tried, the run stops and waits for a person.", `Add an "otherwise" route on step ${n} that tells the duty manager, then finishes needing a person.`, s.id);
    if (s.type === "vendor" && !steps.some((x) => [x.to, x.contact].includes(`pick:${s.capture || "Vendor"}`))) add("info", `The chosen vendor is never contacted (step ${n})`, "The vendor is chosen but no step calls, texts or emails them.", `After step ${n}, call the chosen vendor ("pick:${s.capture || "Vendor"}") to confirm the job, with outcomes Accepted and Declined.`, s.id);
    if ((s.type === "call" || s.type === "sms" || s.type === "whatsapp" || s.type === "email") && String(s.contact ?? s.to ?? "").startsWith("pick:")) {
      const v = picks.get(String(s.contact ?? s.to).slice(5).toLowerCase());
      const back = s.type === "call" && [...(s.outcomes ?? []).map((o) => o.next), s.noAnswer].includes(v?.id);
      if (s.type === "call" && v && !back) add("tip", `No fallback to the next vendor (step ${n})`, "If the chosen vendor declines or does not answer, nobody else is tried.", `Route the "Declined" outcome and the no-answer route of step ${n} back to step ${byId.get(v.id).n}, so the next-best vendor is tried.`, s.id);
    }
    if (s.type === "each" && s.max > 10) add("info", `${s.max} messages in one go (step ${n})`, "Large outreach is worth a person's sign-off first.", `Add an approval before step ${n} so a manager signs off the outreach.`, s.id);
    if (s.type === "crm" && !(s.filters ?? []).length) add("warn", `Step ${n} reads the whole list`, "Without a condition it finds every record of the list.", `Add a condition to step ${n} so it finds only the records that matter.`, s.id);
    if (s.type === "vendor" && s.workOrder && !steps.some((x) => x.type === "approval")) add("tip", "Spend without an approval", "A work order commits money with the vendor, and nobody approves it.", `Add an approval for the call-out before raising the work order in step ${n}.`, s.id);
    if (s.type === "wait" && s.for !== "time" && !s.timeout) add("warn", `No route if nothing comes in time (step ${n})`, "When the reply or the condition does not come before the time-out, the process carries on as if it had.", `Give step ${n} a time-out route: a follow-up call, or a person who takes over.`, s.id);
    if (s.type === "parallel" && s.join === "any") add("info", `Only the first branch counts (step ${n})`, "The process carries on as soon as one branch is done; the others stop.", null, s.id);
    if ((s.type === "action" || s.type === "agent") && !s.onError && !s.otherwise && !s.retry?.times) add("tip", `No plan if step ${n} does not succeed`, "When the action or the agent's job does not succeed, the mission stops and waits for a person.", `Give step ${n} a retry and an error route to a person's task or to an end that hands over to a person.`, s.id);
    if (s.type === "agent" && !(s.outputs ?? []).length && steps.some((x) => x !== s && x.type === "condition")) add("info", `The agent's job in step ${n} returns no results`, "Later steps only read its summary: a condition can't check what it found.", `Name the results step ${n} returns (for example a category or a figure) as its outputs.`, s.id);
  }
  if (["clock", "event"].includes(scenario?.trigger?.type) && !scenario.trigger.armed) add("info", scenario.trigger.type === "clock" ? "The schedule is switched off" : "The event trigger is switched off", "It only runs when you run it; switch it on to start by itself.", null);
  const slow = steps.filter((s) => ["partner", "human"].includes(s.type));
  if (newSteps().length && slow.length >= 2 && !steps.some((s) => s.sla)) add("tip", "No time limits on partners and people", "When a partner's agent or a person is slow, nobody hears about it until the process is late.", `Add an SLA to step ${byId.get(slow[0].id).n} and step ${byId.get(slow[1].id).n} that tells the duty manager when they are not done in time.`);
  if (!steps.some((s) => s.type === "end" && s.status === "needs_attention")) add("tip", "No hand-over to a person", "When something goes wrong, the process has no route that hands the work to a person.", "Add an end that hands over to a person, and route the failures (declined approval, no vendor, no answer) to it.");
  if (!steps.some((s) => ["approval", "human"].includes(s.type))) add("info", "Fully automatic", "No person approves or acts in this process.", null);
  if (scenario?.trigger?.type === "record" && !scenario.trigger.record?.armed) add("info", "The record trigger is not armed", "It only runs when you run it; arm it to start by itself for new matching records.", null);
  const customer = steps.some((s) => ["record", "guest"].includes(s.to ?? s.contact) || String(s.to ?? s.contact ?? "").startsWith("client:") || (s.type === "each" && ["email", "sms", "whatsapp"].includes(s.channel)));
  if (!customer && (scenario?.subject?.type === "record" || scenario?.subject?.type === "guest")) add("tip", "The customer is never told", "The run is about a customer but no step writes to them.", "Add a short message to the record's contact (\"record\") telling them what was done.");

  const counts = Object.fromEntries(Object.keys(KIND).map((k) => [k, steps.filter((s) => s.type === k).length]));
  const actors = { ai: 0, person: 0, vendor: 0, partner: 0, system: 0 };
  for (const s of steps) {
    if (String(s.contact ?? s.to ?? "").startsWith("pick:") || String(s.to ?? "").startsWith("vendor:") || s.type === "vendor") actors.vendor++;
    else if (KIND[s.type] && KIND[s.type] !== "end") actors[KIND[s.type]]++;
  }
  const penalty = (sev) => ({ warn: 12, tip: 7, info: 2 })[sev] ?? 0;
  const robustness = Math.max(20, 100 - findings.reduce((s, f) => s + penalty(f.severity), 0));
  const oversight = Math.min(100, (counts.approval + counts.human) * 35 + (steps.some((s) => s.type === "end" && s.status === "needs_attention") ? 30 : 0));
  // Business data: Dynamics 365 lists and records, vendors (with their work orders), data checks, record triggers, the
  // platform actions that read or write records and the agents' jobs that read them.
  const actionsOf = (risks) => steps.filter((s) => s.type === "action" && risks.includes(getAction(s.action)?.risk)).length;
  const data = Math.min(100, (counts.crm + counts.vendor + counts.data + counts.record + counts.d365 + counts.d365record + counts.agent + actionsOf(["read", "write"])) * 30 + (scenario?.trigger?.type === "record" || scenario?.trigger?.type === "d365" ? 25 : 0) + (scenario?.subject?.type === "record" ? 25 : 0) + (counts.each ? 15 : 0) + (steps.some((s) => s.type === "vendor" && s.workOrder) ? 15 : 0));
  const communication = Math.min(100, (counts.call + counts.email + counts.sms + counts.whatsapp + counts.each + actionsOf(["send"])) * 18);
  const work = steps.filter((s) => s.type !== "end");
  const automation = work.length ? Math.round((work.filter((s) => !["approval", "human"].includes(s.type)).length / work.length) * 100) : 0;
  const scores = { robustness, oversight, data, communication, automation };
  const overall = Math.round(robustness * 0.4 + oversight * 0.15 + data * 0.15 + communication * 0.15 + automation * 0.15);

  let notes = [];
  if (ai && steps.length) {
    try {
      const out = await designerModel.chat(
        [
          { role: "system", content: `You review a designed business process of ${orgContext()} like an experienced operations manager. Given the process and the findings already made, add at most 3 further improvements that matter in practice (resilience, customer experience, compliance, cost), each concrete for this process. Return JSON: {"notes":[{"title": short, "why": one sentence, "fix": an instruction an editor can apply, naming steps by number}]}. Do not repeat the findings given.` },
          { role: "user", content: JSON.stringify({ process: { name: scenario.name, description: scenario.description, trigger: scenario.trigger, subject: scenario.subject, steps: steps.map((s, i) => ({ n: i + 1, ...s })) }, findings: findings.map((f) => f.title) }) },
        ],
        { maxTokens: 1200 },
      );
      notes = (Array.isArray(out?.notes) ? out.notes : []).slice(0, 3).map((x) => ({ severity: "ai", title: clip(x.title, 90), why: clip(x.why, 240), fix: clip(x.fix, 300) || null, step: null })).filter((x) => x.title);
    } catch {
      notes = [];
    }
  }
  return { overall, scores, actors, counts, findings: [...findings, ...notes], steps: steps.length };
}

// ---------- rehearsal on live data ----------
// Minutes each kind of step takes (a person's work for approvals and tasks), and what it would take a person by hand.
const TAKES = { call: 3, email: 0.3, sms: 0.2, whatsapp: 0.2, approval: 12, task: 1, d365: 0.3, partner: 1.5, human: 30, data: 0.6, crm: 0.2, each: 0.1, vendor: 0.3, decide: 0.3, condition: 0, record: 0.5, parallel: 0, wait: 0, subprocess: 5, d365record: 0.3, action: 0.3, agent: 1.5, set: 0, end: 0 };
const MANUAL = { call: 8, email: 6, sms: 2, whatsapp: 2, approval: 0, task: 10, d365: 4, partner: 15, human: 0, data: 12, crm: 15, each: 5, vendor: 25, decide: 5, condition: 1, record: 6, parallel: 0, wait: 0, subprocess: 30, d365record: 5, action: 5, agent: 20, set: 1, end: 0 };
const RECORD_NOUNS = { opportunity: "an opportunity", workorder: "a work order", case: "a case", task: "a task", note: "a note", account: "a client account" };
const TYPE_WORDS = { call: "a call", email: "an email", sms: "a text", whatsapp: "a WhatsApp", approval: "an approval", task: "a task", d365: "a Dynamics 365 task", partner: "a partner's agent", human: "a person's task", data: "a data check", wait: "a wait", subprocess: "another process", d365record: "a Dynamics 365 record", action: "a platform action", agent: "an agent's job", set: "values" };
const waitText = (m) => (m >= 1440 ? `${Math.round((m / 1440) * 10) / 10} days` : m >= 60 ? `${Math.round((m / 60) * 10) / 10} hours` : `${m} minutes`);

/** The guest a rehearsal of a guest's process uses: the one chosen, else a staying guest with a room. */
function rehearsalGuest(guestId) {
  if (guestId) return crm.get(String(guestId)) ?? null;
  const guests = crm.list().filter((g) => !isAutopilot(g) && g.booking);
  return guests.find((g) => g.booking.roomNumber && g.loyalty?.tier) ?? guests.find((g) => g.booking.roomNumber) ?? guests[0] ?? null;
}

/** Whom a recipient key reaches in a rehearsal: { name, organisation } (nobody is contacted). */
function whoIs(key, ctx) {
  const k = String(key ?? "");
  if (k.startsWith("pick:")) {
    const p = ctx.picked[k.slice(5).toLowerCase()];
    return p ? { name: p.contact ?? p.vendor, organisation: p.vendor } : { name: `the chosen ${k.slice(5).toLowerCase()}`, organisation: null };
  }
  if (k === "record") {
    if (!ctx.record) return { name: "the record's contact", organisation: null };
    const p = ctx.record.recipient ? whoIs(ctx.record.recipient, { ...ctx, record: null }) : null;
    return p?.known ? p : { name: ctx.record.values?.contact ?? "the contact", organisation: ctx.record.values?.name ?? ctx.record.name };
  }
  if (k === "guest") return ctx.guest ? { name: ctx.guest.fullName, organisation: null, known: true } : { name: "the guest", organisation: null };
  if (k.startsWith("guest:")) {
    const g = crm.get(k.slice(6));
    return g ? { name: g.fullName, organisation: null, known: true } : { name: "a guest", organisation: null };
  }
  const p = CONTACTS[k] ?? crmPerson(k);
  return p ? { name: p.name, organisation: p.organisation ?? null, known: true } : { name: k || "someone", organisation: null };
}
const whoText = (w) => (w.organisation && w.organisation !== w.name ? `${w.name} (${w.organisation})` : w.name);

/** Placeholders filled as the engine fills them, from the rehearsal's record, guest and what earlier steps found. */
function fill(text, ctx, extra = {}) {
  const guest = ctx.guest;
  const values = {
    guest: guest?.fullName ?? "the guest",
    room: guest?.booking?.roomNumber ?? "(room not assigned yet)",
    hotel: config.hotel.name,
    time: hotelClock.hhmm(),
    contact: ctx.lastContact ?? "",
    outcome: ctx.lastOutcome ?? "",
    answers: Object.entries(ctx.answers).map(([k, v]) => `${k}: ${v}`).join("; ") || "no details recorded",
    ...extra,
  };
  const record = extra.record ?? ctx.record;
  return String(text ?? "").replace(/\{([^{}\n]{1,60})\}/g, (match, name) => {
    const key = name.trim().toLowerCase();
    if (key === "record" || key.startsWith("record.")) return recordValue(record, key === "record" ? "name" : name.trim().slice(7)) ?? (record ? "(not recorded)" : match);
    if (key === "event" || key === "event.type") return ctx.event ? (key === "event" ? ctx.event.summary : ctx.event.type) : match;
    if (Object.hasOwn(values, key)) return values[key];
    const a = Object.entries(ctx.answers).find(([k]) => k.toLowerCase() === key);
    if (a) return String(a[1]);
    return ctx.labels.has(key) ? "(not recorded)" : match;
  });
}

/** What an expression reads in a rehearsal: what earlier steps found, the record's fields and the built-in values. */
const lookupIn = (ctx) => (name) => {
  const raw = String(name).trim();
  const key = raw.toLowerCase();
  if (key === "record" || key.startsWith("record.")) return ctx.record ? (recordValue(ctx.record, key === "record" ? "name" : raw.slice(7)) ?? null) : undefined;
  if (key === "event") return ctx.event?.summary;
  const a = Object.entries(ctx.answers).find(([k]) => k.toLowerCase() === key);
  if (a) return a[1];
  if (key === "time") return hotelClock.hhmm();
  if (key === "guest") return ctx.guest?.fullName;
  return ctx.labels.has(key) ? null : undefined;
};

/** The route the AI would take on what the rehearsal knows (the first route when it cannot answer). */
async function rehearseDecision(s, ctx, ai) {
  const routes = s.routes ?? [];
  if (ai && routes.length > 1) {
    try {
      const facts = ctx.record ? Object.entries(ctx.record.values ?? {}).map(([k, v]) => `${fieldOf(ctx.record.source, k)?.label ?? k}: ${v ?? "(none)"}`).join("; ") : "";
      const out = await designerModel.chat(
        [
          { role: "system", content: `You choose exactly one route of a business decision from the options, using only the facts given. Return JSON: {"route": one of the route labels exactly, "reason": one sentence citing the facts}.` },
          { role: "user", content: JSON.stringify({ decide: fill(s.question, ctx), facts: clip(Object.entries(ctx.answers).map(([k, v]) => `${k}: ${v}`).join("; "), 1500) || "(nothing yet)", record: facts || undefined, routes: routes.map((r) => ({ label: r.label, when: fill(r.when, ctx) || undefined })) }) },
        ],
        { maxTokens: 300 },
      );
      const route = routes.find((r) => r.label.toLowerCase() === String(out?.route ?? "").trim().toLowerCase());
      if (route) return { route, reason: clip(out?.reason, 240) || null, ai: true };
    } catch {
      // The first route, as the engine takes when the AI cannot answer.
    }
  }
  return { route: routes[0] ?? null, reason: routes[0]?.when ? clip(routes[0].when, 200) : null, ai: false };
}

/**
 * The process walked once on today's data, without contacting anyone: Find steps read Dynamics 365, vendor steps rank
 * the vendors, decisions are taken by the AI on the record's facts, conditions are checked where the values are known;
 * calls, approvals and people's tasks take their most likely route (marked as assumed). A timeline of who does what
 * when, the systems touched and the figures.
 */
export async function simulateScenario(scenario, { recordId = null, guestId = null, ai = true } = {}) {
  const steps = Array.isArray(scenario?.steps) ? scenario.steps.slice(0, 40) : [];
  if (!steps.length) throw Object.assign(new Error("The scenario has no steps"), { status: 400 });
  const byId = new Map(steps.map((s, i) => [s.id, { s, n: i + 1 }]));
  const trace = [];
  const lists = {};
  const tried = {};
  const systems = new Set();
  const ctx = { record: null, guest: null, answers: {}, picked: {}, lastContact: null, lastOutcome: null, labels: new Set(steps.flatMap((s) => capturedLabels(s)).map((l) => String(l).toLowerCase())) };
  if (scenario.subject?.type === "guest") ctx.guest = rehearsalGuest(scenario.subject.guestId ?? guestId);
  if (scenario.subject?.type === "record" || scenario.trigger?.type === "record") {
    const source = scenario.subject?.source ?? scenario.trigger?.record?.source;
    const q = scenario.trigger?.type === "record" ? scenario.trigger.record : { source, filters: [] };
    const r = await designerData.query({ source, filters: recordId ? [] : q.filters, limit: 50 });
    const row = (recordId ? r.rows.find((x) => x.id === recordId) : null) ?? r.rows[0] ?? null;
    if (row) ctx.record = { ...row, source };
    systems.add(r.system);
  }
  // A process started by a platform event is rehearsed on that event type's example.
  if (scenario.trigger?.type === "event") {
    const types = scenario.trigger.events ?? [];
    const def = types.map((t) => platformEvents.type(t)).find(Boolean) ?? platformEvents.catalog().find((d) => types.some((t) => t.endsWith(".*") && d.type.startsWith(t.slice(0, -1))));
    if (def) {
      ctx.record = { source: "event", id: null, name: def.title, recipient: null, values: def.sample ?? {} };
      ctx.event = { type: def.type, summary: def.title };
    }
  }
  let clock = 0;
  let id = steps[0].id;
  let messages = 0;
  let calls = 0;
  let writes = 0;
  let cost = 0;
  let manual = 0;
  const people = new Set();
  const vendors = new Set();
  const visits = {};
  // At most a few decisions are put to the AI in one rehearsal (the rest take their first route).
  let decisions = 0;
  // Side-by-side branches being walked: { starts, i, from, until, any, then } (a parallel inside a branch nests).
  const frames = [];
  for (let guard = 0; id && guard < 60; guard++) {
    const entry = byId.get(id);
    if (!entry) break;
    const { s, n } = entry;
    visits[s.id] = (visits[s.id] ?? 0) + 1;
    const item = { n, id: s.id, type: s.type, title: s.title ? fill(s.title, ctx) : null, agent: AGENTS[s.agent]?.name ?? null, start: Math.round(clock * 10) / 10, minutes: TAKES[s.type] ?? 1, actor: KIND[s.type] ?? "ai", outcome: null, detail: null, assumed: false, data: null };
    let next = s.next ?? "";
    if (s.type === "end") {
      Object.assign(item, { minutes: 0, actor: "end", outcome: s.status === "needs_attention" ? "Hands over to a person" : "Completed", detail: fill(s.summary, ctx) || null });
      trace.push(item);
      break;
    }
    if (s.type === "crm") {
      const r = await designerData.query({ source: s.source, filters: (s.filters ?? []).map((q) => ({ ...q, value: q.value == null ? q.value : fill(String(q.value), ctx) })), sort: s.sort, limit: s.limit });
      const label = s.capture || "Records";
      lists[label.toLowerCase()] = r;
      Object.assign(ctx.answers, { [label]: rowsText(r, { max: 4 }), [`${label} count`]: String(r.total) });
      systems.add(r.system);
      Object.assign(item, { outcome: `${r.total} ${r.total === 1 ? r.noun[0] : r.noun[1]} found`, detail: rowsText(r, { max: 5 }), data: { kind: "matches", system: r.system, query: r.text, total: r.total, rows: r.rows.slice(0, 6).map((x) => ({ id: x.id, name: x.name, link: x.link })) } });
      next = r.total === 0 && s.otherwise ? s.otherwise : s.next;
    } else if (s.type === "each") {
      const list = lists[String(s.list).toLowerCase()];
      const rows = (list?.rows ?? []).slice(0, s.max);
      const first = rows[0] ? { ...rows[0], source: list.source } : null;
      const to = first?.recipient ? whoIs(first.recipient, ctx) : null;
      const sample = first ? clip(fill(s.message, ctx, { record: first, recipient: to?.known ? callName(to.name) : first.name, contact: to?.name ?? "", agent: AGENTS[s.agent]?.name ?? "" }), 240) : null;
      const what = { task: "Dynamics 365 tasks", note: "Dynamics 365 notes", email: "emails", sms: "texts", whatsapp: "WhatsApp messages" }[s.channel] ?? "messages";
      Object.assign(item, { minutes: Math.max(0.2, rows.length * 0.15), outcome: `${rows.length} ${what}`, detail: sample ? `First one${to?.known ? `, to ${whoText(to)}` : ""}: “${sample}”` : "Nothing to go through", data: { kind: "each", channel: s.channel, count: rows.length, records: rows.slice(0, 6).map((x) => x.name) } });
      if (s.capture) ctx.answers[s.capture] = String(rows.length);
      if (["task", "note"].includes(s.channel)) {
        writes += rows.length;
        systems.add("Dynamics 365");
      } else messages += rows.length;
      manual += MANUAL.each * rows.length;
    } else if (s.type === "vendor") {
      const area = fill(s.area ?? "", ctx);
      const r = await vendorDirectory.rank({ category: s.category, service: s.service, area: /[{(]/.test(area) ? "" : area, strategy: s.strategy, security: s.security, allDay: s.allDay, exclude: tried[s.id] ?? [] });
      systems.add(r.source === "dynamics" ? "Dynamics 365" : "Vendor registry");
      const pick = r.ranked.find((x) => x.eligible);
      const label = s.capture || "Vendor";
      if (pick) {
        tried[s.id] = [...(tried[s.id] ?? []), pick.id];
        vendors.add(pick.name);
        const v = vendorDirectory.vendor(pick.id);
        const contact = v?.contacts?.find((c) => c.primary) ?? v?.contacts?.[0] ?? null;
        ctx.picked[label.toLowerCase()] = { vendor: pick.name, contact: contact?.name ?? null };
        Object.assign(ctx.answers, { [label]: pick.name, [`${label} contact`]: contact?.name ?? pick.name, [`${label} phone`]: contact?.phone ?? "", [`${label} rating`]: pick.rating != null ? `${pick.rating} / 5` : "not rated yet", [`${label} ETA`]: `${pick.responseMin} minutes`, [`${label} work order`]: s.workOrder ? "VWO-… (raised on the run)" : "(none raised)" });
        cost += (pick.callOut ?? 0) + (pick.hourly ?? 0) * 2;
        if (s.workOrder) {
          writes++;
          systems.add("Dynamics 365");
        }
      }
      Object.assign(item, { outcome: pick ? `${pick.name} chosen (${pick.score}/100)` : "No eligible vendor", detail: pick ? `Responds in about ${pick.responseMin} min · rating ${pick.rating ?? "n/a"} · on time ${pick.onTimePct ?? "n/a"}%${s.workOrder ? " · work order raised in Dynamics 365" : ""}${(tried[s.id]?.length ?? 0) > 1 ? ` · after ${tried[s.id].length - 1} tried` : ""}` : r.ranked.map((x) => `${x.name}: ${x.blockers[0] ?? "not eligible"}`).join("; ") || "No vendors in this category", data: { kind: "ranking", strategy: s.strategy, ranked: r.ranked.slice(0, 5).map((x) => ({ name: x.name, score: x.score, eligible: x.eligible, blockers: x.blockers.slice(0, 1), chosen: x.id === pick?.id })) } });
      next = pick ? s.next : s.otherwise || "";
      if (!pick && !s.otherwise) {
        trace.push(item);
        trace.push({ n: null, id: null, type: "end", title: null, start: Math.round((clock + item.minutes) * 10) / 10, minutes: 0, actor: "end", outcome: "Hands over to a person", detail: "No vendor could be dispatched", assumed: false });
        break;
      }
    } else if (s.type === "call") {
      calls++;
      const who = whoIs(s.contact, ctx);
      people.add(who.name);
      // A call to a chosen vendor that came back here after a decline is assumed to succeed with the next vendor.
      const outcome = s.outcomes?.[0];
      Object.assign(item, { outcome: outcome ? `Most likely: “${outcome.label}”` : "Call", detail: `Calls ${whoText(who)}`, assumed: true, actor: String(s.contact).startsWith("pick:") ? "vendor" : "ai" });
      ctx.lastContact = who.name;
      ctx.lastOutcome = outcome?.label ?? "";
      next = outcome?.next ?? "";
      for (const c of s.capture ?? []) ctx.answers[c] = "(given on the call)";
    } else if (["email", "sms", "whatsapp"].includes(s.type)) {
      messages++;
      const who = whoIs(s.to, ctx);
      people.add(who.name);
      const text = fill(s.message, ctx, { recipient: who.known || String(s.to).startsWith("pick:") ? callName(who.name) : who.name, agent: AGENTS[s.agent]?.name ?? "" });
      Object.assign(item, { outcome: `${s.type === "email" ? "Email" : s.type === "sms" ? "Text" : "WhatsApp"} to ${whoText(who)}`, detail: clip(s.type === "email" ? `${fill(s.subject, ctx)} · ${text}` : text, 240) || null });
    } else if (s.type === "approval") {
      const amount = s.amount ?? (s.amountFrom ? Number(String(ctx.answers[s.amountFrom] ?? "").replace(/[^\d.]/g, "")) || null : null);
      Object.assign(item, { outcome: "Assumed approved", detail: `${fill(s.title, ctx)}${amount != null ? ` · QAR ${Number(amount).toLocaleString("en-US")}` : ""}`, assumed: true });
      next = s.next ?? "";
    } else if (s.type === "human") {
      const who = whoIs(s.to, ctx);
      people.add(who.name);
      Object.assign(item, { minutes: s.dueMinutes ? Math.min(s.dueMinutes, 120) : 30, outcome: `Assumed done by ${whoText(who)}`, detail: fill(s.title, ctx), assumed: true, actor: "person" });
      if (s.capture) ctx.answers[s.capture] = "(reported by the person)";
    } else if (s.type === "decide") {
      const d = await rehearseDecision(s, ctx, ai && decisions++ < 4);
      const label = s.capture || "Decision";
      Object.assign(ctx.answers, { [label]: d.route?.label ?? "", [`${label} reason`]: d.reason ?? "(no reason given)" });
      Object.assign(item, { outcome: d.route ? `${d.ai ? "Decides" : "Likely"} “${d.route.label}”` : "Decision", detail: d.reason ?? clip(fill(s.question, ctx), 160), assumed: !d.ai, data: { kind: "routes", routes: (s.routes ?? []).map((r) => ({ label: r.label, chosen: r === d.route })) } });
      next = d.route?.next ?? "";
    } else if (s.type === "condition" && s.operator === "expression") {
      let yes = true;
      let known = true;
      try {
        yes = isTrue(evaluate(s.value, { lookup: lookupIn(ctx), timeZone: config.hotel.timeZone }));
      } catch {
        known = false;
      }
      Object.assign(item, { outcome: known ? `${clip(s.value, 60)} → ${yes ? "yes" : "no"}` : "Assumed yes", assumed: !known });
      next = yes ? s.next : s.otherwise;
    } else if (s.type === "condition") {
      const value = conditionValue(s.field, ctx.record, ctx.answers);
      const known = value !== undefined;
      const yes = known ? holds(s, value) : true;
      Object.assign(item, { outcome: known ? `${s.field} = ${value === "" ? "(empty)" : value} → ${yes ? "yes" : "no"}` : "Assumed yes", assumed: !known });
      next = yes ? s.next : s.otherwise;
    } else if (s.type === "data") {
      systems.add("Microsoft Fabric");
      Object.assign(item, { outcome: "Reads the systems", detail: clip(fill(s.question, ctx), 160), assumed: true });
      ctx.answers[s.capture || "Data check"] = "(read from the systems)";
    } else if (s.type === "partner") {
      systems.add("Agent Mesh (A2A)");
      Object.assign(item, { outcome: `Asks ${agentMesh.known(s.partner)?.name ?? s.partner}`, assumed: true, actor: "partner" });
    } else if (s.type === "d365" || s.type === "record") {
      writes++;
      systems.add("Dynamics 365");
      Object.assign(item, { outcome: s.type === "d365" ? "Task in Dynamics 365" : "Updates the records", detail: s.title ? fill(s.title, ctx) : null });
    } else if (s.type === "d365record") {
      writes++;
      systems.add("Dynamics 365");
      const label = s.capture || "Record";
      Object.assign(ctx.answers, { [label]: "(the record's reference)", [`${label} link`]: "(its link in Dynamics 365)" });
      const fields = Object.entries(s.fields ?? {}).slice(0, 3).map(([k, v]) => `${k}: ${fill(v, ctx)}`).join(" · ");
      Object.assign(item, { actor: "system", outcome: `${s.op === "update" ? "Updates" : "Creates"} ${RECORD_NOUNS[s.table] ?? "a record"} in Dynamics 365`, detail: clip(fields, 240) || null });
    } else if (s.type === "parallel") {
      const starts = (s.branches ?? []).filter((b) => byId.has(b));
      Object.assign(item, { outcome: `${starts.length} branches side by side`, detail: starts.map((b) => byId.get(b).s.title || TYPE_WORDS[byId.get(b).s.type] || "a step").join(" · ") || null });
      if (starts.length) {
        frames.push({ starts, i: 0, from: clock, until: clock, any: s.join === "any", then: s.next ?? "" });
        next = starts[0];
      }
    } else if (s.type === "wait") {
      if (s.for === "time") Object.assign(item, { actor: "system", minutes: s.minutes ?? 0, outcome: `Waits ${waitText(s.minutes ?? 0)}` });
      else {
        const source = byId.get(s.from)?.s;
        const label = s.capture || "Reply";
        if (s.for === "reply") ctx.answers[label] = "(the reply)";
        Object.assign(item, { actor: s.for === "reply" ? (source?.type === "partner" ? "partner" : "person") : "system", minutes: Math.min(s.timeoutMinutes ?? 60, 60), outcome: s.for === "reply" ? "Assumed: the reply comes in time" : "Assumed: the condition is met", detail: s.for === "reply" ? `Waits up to ${waitText(s.timeoutMinutes ?? 60)} for the answer to step ${byId.get(s.from)?.n ?? "?"}` : clip(fill(s.until, ctx), 160), assumed: true });
      }
      next = s.next ?? "";
    } else if (s.type === "subprocess") {
      ctx.answers[s.capture || "Sub-process outcome"] = "(the other process's outcome)";
      Object.assign(item, { outcome: `Runs “${s.scenario}”`, detail: "As its own mission; assumed to complete", assumed: true });
    } else if (s.type === "action") {
      const a = getAction(s.action);
      const extra = { agent: AGENTS[s.agent]?.name ?? "" };
      const inputs = Object.entries(s.inputs ?? {}).slice(0, 3).map(([k, v]) => `${k}: ${clip(fill(v, ctx, extra), 80)}`).join(" · ");
      if (a?.risk === "send") messages++;
      else if (a?.risk === "write" || a?.risk === "money") writes++;
      systems.add(a?.module ?? "Platform actions");
      ctx.answers[capturedLabels(s)[0]] = `(what “${a?.title ?? s.action}” returns)`;
      for (const o of s.outputs ?? []) ctx.answers[o.label] = `(${o.from || "its summary"}, from the action)`;
      Object.assign(item, { actor: a?.risk === "read" ? "system" : "ai", outcome: `Runs “${a?.title ?? s.action}”`, detail: inputs || null, assumed: true });
    } else if (s.type === "agent") {
      ctx.answers[capturedLabels(s)[0]] = "(the agent's summary)";
      for (const o of s.outputs ?? []) ctx.answers[o.label] = `(the agent's ${{ number: "figure", boolean: "yes or no", list: "list" }[o.type] ?? "answer"})`;
      const tools = s.actions?.length ? `${s.actions.length} action${s.actions.length === 1 ? "" : "s"}` : "its skills' tools";
      Object.assign(item, { outcome: `Works it out with ${tools}${s.knowledge !== false ? " and the knowledge" : ""}`, detail: clip(fill(s.goal, ctx, { agent: AGENTS[s.agent]?.name ?? "" }), 200) || null, assumed: true });
    } else if (s.type === "set") {
      const done = [];
      for (const v of s.values ?? []) {
        let value;
        try {
          value = isExpression(v.value) ? formatResult(evaluate(v.value, { lookup: lookupIn(ctx), timeZone: config.hotel.timeZone })) : fill(v.value, ctx);
        } catch (error) {
          value = `(can't be worked out yet: ${clip(error.message, 80)})`;
        }
        ctx.answers[v.label] = value;
        done.push(`${v.label}: ${clip(value, 60)}`);
      }
      Object.assign(item, { actor: "system", outcome: "Works out the values", detail: done.join(" · ") || null });
    } else {
      Object.assign(item, { outcome: "Works on it", detail: s.title ? fill(s.title, ctx) : null });
    }
    if (s.sla?.minutes) item.detail = [item.detail, `SLA ${waitText(s.sla.minutes)}`].filter(Boolean).join(" · ");
    if (visits[s.id] > 3) next = "";
    manual += s.type === "each" ? 0 : (MANUAL[s.type] ?? 3);
    trace.push(item);
    clock += item.minutes;
    id = next;
    // A branch ends at "join" (or with no route out): the next branch starts when this one did; after the last, the
    // process carries on when all of them (or the first, for "any") are done.
    while ((id === "join" || !id) && frames.length) {
      const f = frames.at(-1);
      f.until = f.i === 0 ? clock : f.any ? Math.min(f.until, clock) : Math.max(f.until, clock);
      f.i++;
      if (f.i < f.starts.length) {
        clock = f.from;
        id = f.starts[f.i];
      } else {
        frames.pop();
        clock = f.until;
        id = f.then;
      }
    }
    if (id === "join") id = "";
  }
  const total = Math.round(clock * 10) / 10;
  const kinds = trace.reduce((m, t) => ((m[t.actor] = (m[t.actor] ?? 0) + 1), m), {});
  const personMinutes = trace.filter((t) => ["approval", "human"].includes(t.type)).reduce((sum, t) => sum + t.minutes, 0);
  return {
    record: ctx.record ? { id: ctx.record.id, name: ctx.record.name, source: ctx.record.source, link: ctx.record.link ?? null } : null,
    guest: ctx.guest ? { id: ctx.guest.id, name: ctx.guest.fullName, room: ctx.guest.booking?.roomNumber ?? null } : null,
    trace,
    systems: [...systems],
    kpis: { steps: trace.filter((t) => t.type !== "end").length, minutes: total, messages, calls, writes, people: people.size, vendors: [...vendors], vendorCost: Math.round(cost), manualMinutes: Math.round(manual), savedMinutes: Math.max(0, Math.round(manual - personMinutes)), assumed: trace.filter((t) => t.assumed).length },
    actors: kinds,
    path: trace.map((t) => t.id).filter(Boolean),
  };
}

function conditionValue(field, record, answers) {
  const key = String(field ?? "").toLowerCase();
  const a = Object.entries(answers).find(([k]) => k.toLowerCase() === key);
  if (a) return a[1];
  if (record?.values) {
    const def = sourcesFor(edition())
      .find((x) => x.key === record.source)
      ?.fields.find((f) => f.label.toLowerCase() === key || f.key.toLowerCase() === key);
    if (def) return record.values[def.key] ?? "";
  }
  return undefined;
}

function holds(step, actual) {
  const a = String(actual ?? "").trim().toLowerCase();
  const b = String(step.value ?? "").trim().toLowerCase();
  const num = (v) => Number(String(v).replace(/[^\d.-]/g, ""));
  return { equals: a === b, not_equals: a !== b, contains: a.includes(b), not_contains: !a.includes(b), greater: a !== "" && num(a) > num(b), less: a !== "" && num(a) < num(b), is_empty: !a, not_empty: Boolean(a) }[step.operator] ?? Boolean(a);
}

// ---------- a draft from the words, without the AI ----------
// Without the AI model (or when it cannot answer), the words still give a sensible multi-agent draft: the client and
// the partners they name, the kinds of work they ask for (plan, permits, crews, power, approval, updates, a test, a
// record in Dynamics 365) in the order a QNBN team would do them, each given to the agent whose job it is.
const GENERIC_ORG_WORDS = new Set(["ministry", "public", "national", "general", "supreme", "qatar", "communications", "government", "doha", "gulf", "aspire", "hamad", "the"]);
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const capital = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);
const THINGS = /(\d{1,4})\s+((?:new\s+)?(?:[a-z0-9-]+\s+){0,2}(?:links?|towers?|sites?|circuits?|buildings?|cabinets?|homes?|ports?|wavelengths?|fibres?|fibers?|pairs?|engineers?|cameras?|offices?|racks?))\b/i;
const PARTNER_WORDS = [
  ["ashghal-permits", /\b(ashghal|permits?|wayleaves?|road[- ]opening)\b/, "permit"],
  ["gulf-fiberworks", /\b(gulf fiberworks|fiberworks|splic\w*|crews?|contractors?|civil works?)\b/, "crew"],
  ["kahramaa-grid", /\b(kahramaa|power cuts?|power outages?|electricity|mains power)\b/, "power"],
  ["cra-reporting", /\b(cra|regulator)\b/, "regulator"],
  ["karwa-limousine", /\b(limousine|chauffeur|taxi|airport transfer)\b/, "car"],
  ["qatar-airways", /\b(flights?|airline|qatar airways)\b/, "flight"],
  ["doha-linen", /\b(linen|towels?)\b/, "linen"],
  ["visit-qatar", /\b(tours?|safari|dhow|excursions?)\b/, "tour"],
];

/** Step ids s1, s2… in the order the steps are listed, with every route and branch rewritten to match. */
export function renumber(steps) {
  const map = new Map(steps.map((s, i) => [s.id, `s${i + 1}`]));
  const re = (id) => (id && map.has(id) ? map.get(id) : id);
  return steps.map((s) => ({
    ...s,
    id: map.get(s.id),
    ...("next" in s ? { next: re(s.next) } : {}),
    ...("otherwise" in s ? { otherwise: re(s.otherwise) } : {}),
    ...("noAnswer" in s ? { noAnswer: re(s.noAnswer) } : {}),
    ...("timeout" in s ? { timeout: re(s.timeout) } : {}),
    ...("onError" in s ? { onError: re(s.onError) } : {}),
    ...("from" in s ? { from: re(s.from) } : {}),
    ...(s.branches ? { branches: s.branches.map(re) } : {}),
    ...(s.outcomes ? { outcomes: s.outcomes.map((o) => ({ ...o, next: re(o.next) })) } : {}),
    ...(s.routes ? { routes: s.routes.map((r) => ({ ...r, next: re(r.next) })) } : {}),
  }));
}

/** The people of the running edition the words name (by organisation, its short form or their name), in the order named. */
function peopleNamed(text, own) {
  const t = ` ${text.toLowerCase()} `;
  const found = [];
  for (const c of Object.values(CONTACTS).filter(inEdition)) {
    if (!c.organisation || own.has(c.organisation)) continue;
    const abbr = /\(([^)]{2,8})\)\s*$/.exec(c.organisation)?.[1];
    const base = c.organisation.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const first = base.split(/\s+/)[0];
    const aliases = [c.organisation, base, abbr, first.length >= 5 && !GENERIC_ORG_WORDS.has(first.toLowerCase()) ? first : null, c.name].filter(Boolean);
    let best = null;
    for (const alias of aliases) {
      const m = new RegExp(`(^|[^a-z0-9])${escapeRe(alias.toLowerCase())}(?:'s)?(?=[^a-z0-9]|$)`).exec(t);
      if (m && (!best || alias.length > best.len)) best = { at: m.index, len: alias.length, alias: alias.toLowerCase() };
    }
    if (best) found.push({ c, ...best });
  }
  return found.sort((a, b) => a.at - b.at || b.len - a.len).map((f) => ({ ...f.c, said: f.alias }));
}

// The jobs the words give an agent by name ("Yousef plans…", "Layla emails…", "Ziad books…"), from the verb that follows.
const CORE_AGENTS = new Set(["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"]);
const AGENT_JOBS = [
  ["record", /^(opens?|closes?|logs?|records?)$/],
  ["plan", /^(plans?|designs?|surveys?|checks?|finds?|reviews?|works?|looks?|studies|investigates?)$/],
  ["tell", /^(emails?|tells?|updates?|informs?|keeps?|sends?|writes?|texts?|messages?|notifies|calls?|phones?)$/],
  ["crew", /^(books?|dispatch(es)?|schedules?)$/],
  ["permit", /^(gets?|requests?|applies|obtains?|asks?)$/],
  ["price", /^(prices?|quotes?|proposes?|offers?)$/],
];

/**
 * Which agent the words give each kind of work to: { plan, tell, crew, permit, price, record } (the first named wins).
 * `clientWords` are the ways the words name the client: a message is "tell" only when it goes to them.
 */
function agentJobs(text, clientWords = []) {
  const roster = [...new Map([...Object.entries(AGENTS).filter(([k]) => CORE_AGENTS.has(k)).map(([k, a]) => [a.name, k]), ...(industry.active().specialists ?? []).map((sp) => [sp.name, agentKeyOf(sp.ref)])].filter(([name, k]) => name && AGENTS[k]))];
  if (!roster.length) return {};
  const jobs = {};
  const re = new RegExp(`\\b(${roster.map(([name]) => escapeRe(name)).join("|")})\\s+(?:then\\s+|also\\s+|now\\s+)?([a-z]+)([^.;]{0,80})`, "g");
  for (const m of text.matchAll(re)) {
    const key = new Map(roster).get(m[1]);
    const verb = m[2].toLowerCase();
    const rest = m[3].toLowerCase();
    const clause = rest.split(/,|\b(?:and|then|while|but)\b/)[0];
    let job = AGENT_JOBS.find(([, v]) => v.test(verb))?.[0];
    // "updates the case in Dynamics 365" is a record; "gets the permit" a permit; a call or a message to a crew books it,
    // to the client tells them, and to anyone else (a colleague, the regulator) is not the client's messages.
    if (job === "tell" && /^\s+(the |a |an )?(case|record|opportunit|work order|ticket)|dynamics|d365|\bcrm\b/.test(clause)) job = "record";
    else if (job === "tell" && /\b(crews?|splic\w*|fiberworks|contractors?)\b/.test(rest)) job = "crew";
    else if (job === "tell" && !(/\b(clients?|customers?|guests?|them|the operator)\b/.test(clause) || clientWords.some((w) => w && clause.includes(w)))) job = null;
    if (job === "permit" && !/permit|wayleave|road[- ]opening|ashghal/.test(rest)) job = null;
    if (job && !jobs[job]) jobs[job] = key;
  }
  return jobs;
}

/**
 * A process drafted from the words by rules (not saved), validated like a hand-made one: { scenario, warnings, changes,
 * source: "rules" }. `hire` ({ key: "@new", standIn }) drafts it for an agent being hired: the new agent leads and does
 * the coordinating steps (messages, records, waits, decisions) while the specialists keep theirs; it is checked with the
 * stand-in agent in its place and returned with the new agent's key.
 */
export function ruleDraft(description, { hire = null, note = null } = {}) {
  const text = clip(description, 1500);
  const t = ` ${text.toLowerCase()} `;
  const has = (re) => re.test(t);
  const telecom = edition() === "telecom";
  const pack = industry.active();
  const own = new Set([config.hotel.name, pack.brand?.name].filter(Boolean));
  const have = new Set(newSteps());
  const meshIds = new Set(agentMesh.partners().map((p) => p.id));
  const is = {
    incident: has(/\b(cut|outage|down|fault|incident|alarm|broken)\b/) && !has(/\bclaim\b/),
    works: has(/\b(planned works?|maintenance window|change window|diversion)\b/),
    billing: has(/\b(invoice|billing|dispute|credit note|overcharg\w*)\b/),
    renewal: has(/\brenew\w*/),
    review: has(/\b(quarterly|service review|review meeting)\b/),
    joiner: has(/\b(new joiner|joiner|new starter|onboard\w*|new hire)\b/),
    access: has(/\b(access|badge|escort|rack)\b/) && has(/\b(central office|colocation|data cent\w*)\b/),
    claim: has(/\b(claim|cost recovery|recover the cost)\b/),
    sale: has(/\b(quote|offer|pric\w+|tariff|sell|proposal)\b/),
    build: has(/\b(orders?|ordered|connect\w*|build|install\w*|provision\w*|deliver\w*|activat\w*|towers?|links?|buildings?|campus|wavelength|capacity|ftth|circuits?|new site)\b/),
  };
  // Building and delivering something, rather than a dispute, a review or an access request that mentions circuits.
  const building = is.build && !is.billing && !is.renewal && !is.review && !is.joiner && !is.access && !is.claim;
  const selling = is.sale && !is.incident && !is.billing;

  // The client the words name (a QNBN client in Telecommunications), its record and its short name; a hotel's guest. An
  // organisation the words use as a partner ("permits from Ashghal") is not the client unless the work is for it.
  const named = peopleNamed(text, own);
  const clientOf = (c) => (telecom ? (CLIENTS.find((x) => x.name === c.organisation) ?? null) : null);
  const partnerOrgs = new Set(agentMesh.partners().map((p) => p.organisation).filter(Boolean));
  const theirs = (c) => new RegExp(`\\bfor\\s+(the\\s+)?${escapeRe(c.said)}\\b|\\b${escapeRe(c.said)}(?:'s)?\\s+(orders?|ordered|wants?|asks? (?:for|us)|requests?|needs?|disputes?|circuits?|links?|services?|sites?|offices?|invoices?|contract|renewal|account)\\b`).test(t);
  const clients = telecom ? named.filter((c) => clientOf(c) && (!partnerOrgs.has(c.organisation) || theirs(c))) : named;
  const customer = clients.find((c) => !/\bGBI\b/.test(c.organisation)) ?? clients[0] ?? null;
  const client = customer ? clientOf(customer) : null;
  const guest = !telecom && has(/\bguests?\b/);
  const to = customer?.key ?? (guest ? "guest" : null);
  const who = customer ? (client?.short ?? customer.organisation.replace(/\s*\([^)]*\)\s*$/, "")) : guest ? "the guest" : null;
  const operatorNoc = client ? { "ACC-OOREDOO": "ooredoo-noc", "ACC-VODAFONE": "vodafone-noc" }[client.id] : null;
  // The organisation's own people, by role (the edition's own first, as its pack installed them); those the words name are told.
  const staffAll = Object.values(CONTACTS).filter((c) => inEdition(c) && (!c.organisation || own.has(c.organisation)));
  const packPeople = (pack.contacts ?? []).filter((c) => !c.organisation || own.has(c.organisation));
  const installed = (c) => (c && CONTACTS[industry.contactKey(c.key)] ? industry.contactKey(c.key) : null);
  const staff = (re) => installed(packPeople.find((c) => re.test(`${c.role ?? ""} ${c.department ?? ""}`))) ?? staffAll.find((c) => re.test(`${c.role ?? ""} ${c.department ?? ""}`))?.key ?? null;
  const dutyManager = staff(/duty (noc )?manager/i) ?? staff(/duty manager|operations manager/i) ?? staff(/manager/i);
  const engineer = staff(/duty (field )?engineer/i) ?? staff(/engineer/i);
  const ashghalEngineer = installed((pack.contacts ?? []).find((c) => /ashghal/i.test(c.organisation ?? "") && /engineer/i.test(c.role ?? ""))) ?? Object.values(CONTACTS).find((c) => inEdition(c) && /ashghal/i.test(c.organisation ?? "") && /engineer/i.test(c.role ?? ""))?.key ?? null;
  const ROLE_WORDS = ["duty noc manager", "noc manager", "duty manager", "account manager", "facilities", "soc", "regulatory", "procurement", "finance manager", "front office manager", "chef", "housekeeping", "security"];
  const seenStaff = new Set();
  const staffNamed = ROLE_WORDS.filter((w) => has(new RegExp(`\\b${w}\\b`)))
    .map((w) => staff(new RegExp(w, "i")))
    .filter((k) => k && !seenStaff.has(k) && seenStaff.add(k));
  // The agents: the ones the words give a job by name, else the edition's specialists where it has them, else the
  // closest of the seven.
  const ag = (ref, core) => {
    const key = agentKeyOf(ref);
    return AGENTS[key] ? key : core;
  };
  const jobs = agentJobs(text, customer ? [customer.said, customer.name, customer.organisation.replace(/\s*\([^)]*\)\s*$/, "")].filter(Boolean).map((w) => w.toLowerCase()) : []);
  const planner = jobs.plan ?? (telecom ? ag("aya", "operations") : "operations");
  const permitsAgent = jobs.permit ?? (telecom ? ag("basel", "transport") : "transport");
  const sales = jobs.price ?? (telecom ? ag("lina", "frontoffice") : "frontoffice");
  const supply = jobs.crew ?? (telecom ? ag("ziad", "transport") : "transport");
  const comms = telecom ? ag("rania", "concierge") : "concierge";
  const lead = is.incident || is.works ? "operations" : is.billing || is.renewal || is.review ? "finance" : is.joiner ? "hr" : is.access ? "concierge" : is.claim ? permitsAgent : selling && !building ? sales : guest ? "concierge" : "frontoffice";
  const coord = hire?.key ?? lead;
  const writer = jobs.tell ?? (selling ? (hire?.key ?? sales) : is.incident || is.works ? (hire?.key ?? comms) : coord);
  const recorder = jobs.record ?? coord;
  const checker = jobs.plan ?? "finance";

  // What is being delivered: "12 tower links", else the kind of work the words name.
  const m = THINGS.exec(text);
  const count = m ? Number(m[1]) : 1;
  const SERVICE = [
    [/\b(point[- ]to[- ]point|p2p)\b/, "the P2P link"],
    [/\bwavelength\b/, "the wavelength"],
    [/\bcampus\b/, "the campus network"],
    [/\b(ftth|buildings?)\b/, "the building connection"],
    [/\btowers?\b/, "the tower links"],
    [/\bnew site\b/, "the new site"],
    [/\bcircuits?\b/, "the circuit"],
    [/\blinks?\b/, "the link"],
  ];
  const kindWords = is.incident ? "the restoration" : is.works ? "the planned works" : is.billing ? "the billing dispute" : is.renewal ? "the renewal" : is.review ? "the service review" : is.joiner ? "the new joiner's access" : is.access ? "the access visit" : is.claim ? "the claim" : null;
  const things = m ? `${m[1]} ${m[2].toLowerCase()}` : (kindWords ?? SERVICE.find(([re]) => has(re))?.[1] ?? null);
  const bare = (x) => String(x ?? "").replace(/^the /, "");
  const opening = capital(clip(text.split(/[,.;:!?]/)[0].replace(/^\s*(when|whenever|if|each time|every time|once)\s+/i, ""), 60));
  const name = clip(things ? `${who && !guest ? `${who}: ` : ""}${capital(bare(things))}${building && !is.incident && !selling ? " from order to live" : selling ? ", quote to live" : ""}` : opening || "New process", 80);
  const work = things ?? "the work";

  const steps = [];
  let seq = 0;
  let open = [];
  const stopRefs = [];
  const deferred = [];
  const step = (fields) => ({ id: `s${++seq}`, ...fields });
  const push = (s) => {
    for (const [owner, key] of open) owner[key] = s.id;
    open = [];
    steps.push(s);
    return s;
  };
  const then = (owner, key = "next") => open.push([owner, key]);
  const stop = (owner, key) => stopRefs.push([owner, key]);
  const chain = (s) => then(push(s));

  // The facts first: a plan, who is hit, the charges or the client's service.
  let facts = null;
  if (is.incident) facts = { title: "Who is hit, and how badly", question: "Which services are down, who is hit, which are on their diverse route, and which critical circuits must be restored first?", capture: "Impact", agent: planner };
  else if (is.works) facts = { title: "Who rides the section", question: "Which clients and circuits does the work affect, which are protected, and what would the window affect?", capture: "Affected clients", agent: planner };
  else if (is.billing) facts = { title: "Check every charge", question: `Check the disputed charges${who ? ` of ${who}` : ""} against the circuits' activation dates, the tariff and the SLA credits due.`, capture: "Charge check", agent: checker };
  else if (is.review || is.renewal) facts = { title: "The client's service", question: `For ${who ?? "the client"}: availability against the SLA, incidents, late orders and complaints in the last quarter.`, capture: "Service figures", agent: checker };
  else if (telecom && (building || selling || has(/\b(plan|design|survey|feasib\w*|route)\b/))) facts = { title: clip(`Plan ${work}`, 120), question: `Plan ${work} for ${who ?? "the client"}: which central office and spare fibres serve ${count > 1 ? "each" : "it"}, which need new duct, and which have a diverse path?`, capture: "Plan", agent: planner };
  else if (has(/\b(check|find|look up|plan|data)\b/)) facts = { title: "Check the facts", question: `What do the systems say about this: ${clip(text, 200)}`, capture: "Facts", agent: planner };
  if (facts) chain(step({ type: "data", agent: facts.agent, title: facts.title, question: facts.question, capture: facts.capture }));
  const F = facts ? `{${facts.capture}}` : "";
  // A price from the tariff, for an offer or a quote.
  if (selling) chain(step({ type: "data", agent: jobs.price ?? "finance", title: "Price it from the tariff", question: `Price ${work} for ${who ?? "the client"} from the approved tariff${F ? `: ${F}` : ""}. Give the set-up and the monthly charge.`, capture: "Quote" }));

  // A record in Dynamics 365 for the work, created early and closed at the end.
  const logs = has(/\b(dynamics|d365|crm|log\w*|track\w*|record (?:it|everything|each|every))\b/);
  const crews = has(PARTNER_WORDS[1][1]) && meshIds.has("gulf-fiberworks");
  const table = is.incident || is.works || is.billing || is.claim ? "case" : is.joiner || is.access ? "task" : building && crews && !selling ? "workorder" : "opportunity";
  const recordName = clip(name, 100);
  const keyField = { opportunity: "name", workorder: "title", case: "title", task: "subject" }[table];
  let record = null;
  if (logs) {
    if (have.has("d365record")) {
      const fields = { [keyField]: recordName, description: F || clip(text, 300), ...(table === "workorder" ? { worktype: "Civil works and splicing", site: capital(work) } : {}), ...(table === "opportunity" ? { stepname: selling ? "Quoted" : "Ordered" } : {}), ...(table === "case" ? { prioritycode: is.incident ? "High" : "Normal" } : {}), ...(client && table !== "task" ? { client: client.id } : {}) };
      record = push(step({ type: "d365record", agent: recorder, title: "Log it in Dynamics 365", op: "create", table, fields, capture: { opportunity: "Opportunity", workorder: "Work order", case: "Case", task: "Task" }[table], next: "" }));
    } else record = push(step({ type: "d365", agent: recorder, title: clip(`Log in Dynamics 365: ${name}`, 120), detail: F || clip(text, 300), next: "" }));
    then(record);
  }

  // What partners' agents do (over A2A), and the message to the client.
  const asks = [];
  for (const [id, re, kindOf] of PARTNER_WORDS) {
    if (!meshIds.has(id) || !has(re) || kindOf === "regulator") continue;
    const doing = `${work} for ${who ?? "a client"}`;
    if (kindOf === "permit") asks.push({ type: "partner", agent: permitsAgent, partner: id, title: "Get the permits", message: `QNBN is working on ${doing}: ${F || clip(text, 200)}. Which permits can you issue, from which dates, and with what conditions?`, capture: "Permits", ...(have.size && (ashghalEngineer || dutyManager) ? { sla: { minutes: 120, escalateTo: ashghalEngineer ?? dutyManager, message: "The permits have waited two hours: please help." } } : {}) });
    else if (kindOf === "crew") asks.push({ type: "partner", agent: supply, partner: id, title: is.incident ? "Send the nearest crew" : "Book the crews", message: is.incident ? `QNBN has a fault: ${F || clip(text, 200)}. Dispatch your nearest splicing crew with a fusion splicer and an OTDR, and confirm the ETA and the work order.` : `Please book civil works and splicing crews for ${doing}: ${F || clip(text, 200)}. Confirm the crews, the dates and your work order numbers.`, capture: is.incident ? "Crew ETA" : "Crew booking", ...(have.size && is.incident && dutyManager ? { sla: { minutes: 30, escalateTo: dutyManager, message: "No crew is confirmed 30 minutes after the fault." } } : {}) });
    else if (kindOf === "power") asks.push({ type: "partner", agent: "operations", partner: id, title: "Check the power plans", message: `QNBN is working on ${doing}. Are planned power outages scheduled at the sites, and when would mains be back?`, capture: "Power check" });
    else asks.push({ type: "partner", agent: coord, partner: id, title: clip(`Ask ${agentMesh.known(id)?.organisation ?? "the partner"}`, 100), message: clip(text, 600), capture: `${capital(kindOf)} reply` });
  }
  const crewLabel = asks.find((a) => a.partner === "gulf-fiberworks")?.capture;
  const subject = is.incident ? "Your services: what happened and our plan" : is.billing ? "Your billing dispute: our findings" : selling ? `Your quote for ${work}` : is.works ? "Planned works: what to expect" : is.review ? "Your quarterly service review" : is.renewal ? "Your renewal" : `Your ${bare(work)}: the plan`;
  const tellLines = (withAsks) => [F && `${facts.capture}: ${F}`, selling ? "Our quote: {Quote}" : null, ...(withAsks ? asks.map((a) => `${a.title}: {${a.capture}}`) : [])].filter(Boolean);
  const sign = hire ? "{agent}" : `{agent}, ${pack.brand?.short ?? config.hotel.name}`;
  const tellStep = (withAsks) => (to ? step({ type: guest ? "whatsapp" : "email", agent: writer, to, ...(guest ? {} : { subject: clip(subject, 120) }), message: `${guest ? "Hello {recipient}," : "Dear {recipient},"}\n\n${is.incident ? "We are restoring your services now." : selling ? "Here is our offer." : "Here is where things stand."}\n${tellLines(withAsks).join("\n")}${selling ? "\n\nReply to accept and we will book the work." : ""}\n\n${sign}`, next: "" }) : null);
  const craStep = () => (is.incident && has(/\b(cra|regulator)\b/) && meshIds.has("cra-reporting") ? step({ type: "partner", agent: "finance", partner: "cra-reporting", title: "Notify the regulator", message: `QNBN notifies a major incident: ${F || clip(text, 200)}. We will update you every 4 hours.`, capture: "CRA reference", next: "" }) : null);
  let told = null;
  let progressed = false;

  // For an offer, the client answers before anyone is booked.
  const waitForAnswer = () => {
    if (!told || !have.has("wait") || !customer || !(selling || has(/\b(reply|replies|answer|confirm\w*|accept\w*|agree\w*)\b/))) return;
    const call = { id: `s${++seq}`, type: "call", agent: writer, contact: customer.key, title: clip(`Follow up with ${who}`, 80), goal: clip(`Get ${who}'s answer on ${work}.`, 400), facts: tellLines(false).join("\n"), script: "Say who you are and why you are calling.\nAsk for their answer.", outcomes: [{ label: "Agreed", next: "" }, { label: "Not yet", next: "" }], capture: ["Their answer"], noAnswer: "", partner: null, behaviour: "Agrees and asks to be kept informed." };
    const w = push(step({ type: "wait", agent: coord, title: clip(`Wait for ${who}'s answer`, 120), for: "reply", from: told.id, timeoutMinutes: 2880, capture: "Reply", next: "", timeout: call.id }));
    then(w);
    then(call.outcomes[0]);
    stop(call.outcomes[1], "next");
    stop(call, "noAnswer");
    deferred.push(call);
    progressed = true;
  };
  if (selling) {
    told = tellStep(false);
    if (told) chain(told);
    waitForAnswer();
  }

  // Partners' work side by side; in an incident the clients and the regulator hear the facts at the same time.
  const branches = asks.map((a) => [step({ ...a, next: "" })]);
  if (is.incident && !selling) {
    told = tellStep(false);
    const cra = craStep();
    const tellBranch = [told, cra].filter(Boolean);
    if (tellBranch.length) branches.push(tellBranch);
  }
  if (branches.length >= 2 && have.has("parallel")) {
    const p = push(step({ type: "parallel", agent: coord, title: clip(`Side by side: ${branches.map((b) => (b[0].title ?? (b[0].type === "email" ? "tell the client" : "the client")).toLowerCase()).join(", ")}`, 120), branches: [], join: "all", next: "" }));
    for (const b of branches) {
      b.forEach((s, i) => {
        s.next = i < b.length - 1 ? b[i + 1].id : "join";
        const pushed = push(s);
        if (i === 0) p.branches.push(pushed.id);
      });
    }
    then(p);
  } else for (const s of branches.flat()) chain({ ...s, next: "" });

  // A person approves the spend (or the credit, the offer, the change window).
  if (has(/\b(approv\w*|budget|spend|purchase order|sign[- ]off|credit)\b/) || crews) {
    const amount = Number(/\bqar\s*([\d,]{3,})/i.exec(text)?.[1]?.replace(/,/g, "")) || null;
    const op = is.billing ? "fee.waive" : is.works ? "bms.control" : (selling || is.renewal) && !crews ? "rate.change" : "po.approve";
    const a = push(step({ type: "approval", agent: crews ? supply : "finance", title: clip(is.billing ? "Approve the credit" : is.works ? "Approve the change window" : is.incident ? "Approve the emergency spend" : `Approve the build of ${work}`, 120), op, amount, signOff: true, detail: crewLabel ? `{${crewLabel}}` : F, next: "", otherwise: "" }));
    then(a);
    stop(a, "otherwise");
  }

  // An operator's NOC agrees the cut-over over A2A.
  if (operatorNoc && meshIds.has(operatorNoc) && building && !is.incident) chain(step({ type: "partner", agent: coord, partner: operatorNoc, title: clip(`Agree the cut-over with ${who}'s NOC`, 100), message: `QNBN will connect ${work} for ${who}: ${F || clip(text, 200)}. Which nights suit your cut-over, and who is your contact on site?`, capture: "Cut-over windows", next: "" }));

  // The client hears the plan (unless it already did), and the people the words name are told.
  if (!told) {
    told = tellStep(true);
    if (told) chain(told);
    const cra = craStep();
    if (cra) chain(cra);
  }
  for (const key of staffNamed) chain(step({ type: "email", agent: coord, to: key, subject: clip(`For your information: ${name}`, 120), message: `Dear {recipient},\n\n${clip(text, 600)}\n\n${tellLines(true).join("\n")}\n\n${sign}`.trim(), next: "" }));

  // Updates on a rhythm ("weekly", "daily", "every 4 hours"), or a wait for the client's answer.
  const everyMatch = /\bevery (\d{1,2}) (hours?|days?)\b/.exec(t);
  const every = has(/\b(weekly|every week|each week)\b/) ? 10080 : has(/\b(daily|every day|each day)\b/) ? 1440 : everyMatch ? Math.min(10080, Number(everyMatch[1]) * (everyMatch[2].startsWith("hour") ? 60 : 1440)) : null;
  if (every && have.has("wait") && to && !guest) {
    const w = push(step({ type: "wait", agent: coord, title: `Wait ${waitText(every)}`, for: "time", minutes: every, next: "" }));
    then(w);
    chain(step({ type: "data", agent: planner, title: "Check the progress", question: `How far along is ${work} for ${who}: what is done, what is late, and what comes next?`, capture: "Progress", next: "" }));
    chain(step({ type: "email", agent: writer, to, subject: clip(`Update: your ${bare(work)}`, 120), message: `Dear {recipient},\n\nSince the last update: {Progress}\n\nThe next update comes in ${waitText(every)}.\n\n${sign}`, next: "" }));
    const d = push(step({ type: "decide", agent: coord, title: "All done?", question: `Is ${work} for ${who} complete? {Progress}`, routes: [{ label: "All done", when: "Everything is delivered and tested", next: "" }, { label: "Still in progress", when: "Anything is still being built, tested or waited for", next: w.id }], capture: "Status" }));
    then(d.routes[0]);
    progressed = true;
  } else if (!selling) waitForAnswer();

  // A person confirms the work in the field: the acceptance test, or the restoration.
  if (telecom && engineer && (is.incident || (building && !(selling && !has(/\b(book|splic\w*|build|test\w*)\b/))) || has(/\b(test\w*|acceptance|otdr|hand ?over|go live)\b/))) {
    const minutes = is.incident ? 360 : 2880;
    const h = push(step({ type: "human", agent: "transport", to: engineer, title: is.incident ? "Confirm service is restored" : "Run the acceptance test", message: is.incident ? `Confirm every fibre is spliced and the OTDR traces are clean.${crewLabel ? ` Crew: {${crewLabel}}.` : ""}` : `Bidirectional OTDR and insertion loss against the link budget on ${work}.${crewLabel ? ` Crews: {${crewLabel}}.` : ""}`, dueMinutes: minutes, channel: null, capture: is.incident ? "Restoration report" : "Acceptance results", ...(have.size && dutyManager ? { sla: { minutes, escalateTo: dutyManager, message: is.incident ? "Service is not confirmed restored in time." : "The acceptance test is late." } } : {}), next: "", otherwise: "" }));
    then(h);
    stop(h, "otherwise");
    progressed = true;
  }
  const result = steps.some((s) => s.capture === "Acceptance results") ? "{Acceptance results}" : steps.some((s) => s.capture === "Restoration report") ? "{Restoration report}" : steps.some((s) => s.capture === "Progress") ? "{Progress}" : F;

  // The record closes, the client hears the outcome, and the process ends.
  if (record?.type === "d365record") {
    const done = { opportunity: { stepname: "Won" }, workorder: { status: "Completed" }, case: { statuscode: "Resolved" }, task: { status: "Completed" } }[table];
    chain(step({ type: "d365record", agent: recorder, title: "Close it in Dynamics 365", op: "update", table, match: { field: keyField, value: recordName }, fields: { ...done, description: result || "Done" }, capture: `${record.capture} closed`, next: "" }));
  }
  if (to && progressed) chain(step({ type: guest ? "whatsapp" : "email", agent: writer, to, ...(guest ? {} : { subject: clip(is.incident ? "Your services are restored" : `Your ${bare(work)}: done`, 120) }), message: `${guest ? "Hello {recipient}," : "Dear {recipient},"}\n\n${is.incident ? "Your services are restored and tested" : "It is done"}: ${result || "as planned"}.\n\n${sign}`, next: "" }));
  if (!steps.length) chain(step({ type: "task", agent: coord, title: clip(text.split(/[.!?]/)[0], 80) || "Do the work", detail: clip(text, 400), next: "" }));
  push(step({ type: "end", status: "completed", summary: clip(`${name}: ${result || "done"}`, 200) }));
  for (const call of deferred) steps.push(call);
  if (stopRefs.length) {
    const end = step({ type: "end", status: "needs_attention", summary: clip(`${name}: a person takes over`, 200) });
    for (const [owner, key] of stopRefs) owner[key] = end.id;
    steps.push(end);
  }

  const ordered = renumber(steps);
  const draft = { name, description: clip(text, 400), leadAgent: hire?.key ?? lead, trigger: { type: "manual" }, subject: guest ? { type: "guest", guestId: null } : { type: "none" }, ...(telecom ? { industry: pack.id } : {}), steps: ordered };
  // The new agent is not in the team yet: its stand-in is checked in its place.
  const mine = new Set(ordered.filter((s) => s.agent === hire?.key).map((s) => s.id));
  const candidate = hire ? { ...draft, leadAgent: hire.standIn, steps: ordered.map((s) => (mine.has(s.id) ? { ...s, agent: hire.standIn } : s)) } : draft;
  const { scenario: simple, simplified } = downgrade(candidate);
  const { scenario, warnings } = checkScenario(simple, "SC-000000");
  const { id: _id, ...out } = scenario;
  if (hire) {
    out.leadAgent = hire.key;
    out.steps = out.steps.map((s) => (mine.has(s.id) ? { ...s, agent: hire.key } : s));
  }
  const notes = [note, !to && telecom ? "No client was named: add a step that tells the client, or name them and draft it again." : null, simplified.length ? `Shown without ${simplified.join(", ")} steps, which this server does not run yet.` : null].filter(Boolean);
  return { scenario: out, warnings: [...notes, ...warnings], changes: [], source: "rules" };
}

export { capturedLabels };
