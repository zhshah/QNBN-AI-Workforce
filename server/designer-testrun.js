// The Designer's safe test run: a process walked as a simulation, branches, waits, time limits and sub-processes
// included. Nothing is sent, nobody is called and no record is written: replies, answers and decisions are simulated
// (by rules, or by the AI when it is configured, with the rules as the fallback). It returns a timeline (each step, who
// acts, the simulated time, what would be sent or written, where it routes) and the problems a person should fix first:
// dead ends, steps never reached, placeholders never captured and people who cannot be reached.
import { createHash } from "node:crypto";
import { config } from "./config.js";
import { crm } from "./crm.js";
import { hhmm, hotelClock } from "./clock.js";
import { AGENTS, CONTACTS, ownOrganisation } from "./personas.js";
import { crmPerson } from "./crm-people.js";
import { agentMesh } from "./agent-mesh.js";
import { askToApprove, capturedLabels, checkScenario, D365_RECORD_LABEL, designer, JOIN, parseUntil, slaTarget, triggerText } from "./designer.js";
import { RECORD_ACTIONS } from "./qnbn-actions.js";
import { approvalFor, previewRecord } from "./d365-records.js";
import { builtInVendors, editionOf } from "./vendors.js";
import { CLIENTS } from "./qnbn-data.js";
import { industry } from "./industry.js";
import { chatJson } from "./azure.js";
import { getAction } from "./platform-actions.js";
import { agentAccess } from "./agent-access.js";
import { evaluate, formatResult, isExpression, isTrue } from "./expressions.js";

const SCENARIO_ID = /^SC-[0-9A-F]{6}$/;
// Minutes each kind of step takes in the simulation (a person's decision or task, the agents' own work).
const TAKES = { call: 4, email: 0.5, sms: 0.3, whatsapp: 0.3, approval: 12, task: 2, d365: 0.5, partner: 2, human: 30, data: 1, crm: 0.5, each: 1, vendor: 1, decide: 0.5, condition: 0, record: 1, d365record: 0.5, parallel: 0, wait: 0, subprocess: 0, action: 0.5, agent: 3, set: 0, end: 0 };
// How long a reply takes to come back in the simulation, by the step it answers (minutes).
const REPLY_AFTER = { partner: 0, human: 0, call: 0, email: 25, sms: 10, whatsapp: 8 };
const MAX_ITEMS = 160;
const MAX_DEPTH = 3;
const BUILT_INS = new Set(["guest", "room", "hotel", "time", "agent", "contact", "recipient", "outcome", "answers", "alarm"]);
const RECORD_PREFIX = { opportunity: "OP-26-", case: "SR-26-", workorder: "VWO-26-" };
const OPERATOR = { equals: (a, b) => a === b, not_equals: (a, b) => a !== b, contains: (a, b) => a.includes(b), not_contains: (a, b) => !a.includes(b), greater: (a, b) => a !== "" && num(a) > num(b), less: (a, b) => a !== "" && num(a) < num(b), is_empty: (a) => !a, not_empty: (a) => Boolean(a) };
const num = (v) => Number(String(v).replace(/[^\d.-]/g, ""));
const clip = (text, max) => {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};
const round = (n) => Math.round(n * 10) / 10;
const hash = (text) => createHash("sha256").update(String(text)).digest().readUInt32BE(0);
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const fail = (status, message, errors = null) => Object.assign(new Error(message), { status, ...(errors ? { errors } : {}) });

/** Who a recipient key is in a test run: { kind: person | partner | customer | agent, name, org, … }, or null when unknown. */
function partyOf(key, ctx) {
  const k = String(key ?? "");
  if (!k) return null;
  if (k === "guest") return { kind: "customer", key: k, name: ctx.guestName ?? "the customer", org: null, phone: true, email: true };
  if (k === "record") return { kind: "customer", key: k, name: ctx.recordName ? `${ctx.recordName}'s contact` : "the record's contact", org: ctx.recordName ?? null, phone: true, email: true };
  if (k.startsWith("pick:")) {
    const picked = ctx.picked[k.slice(5).toLowerCase()];
    return { kind: "partner", key: k, name: picked?.contact ?? `the chosen ${k.slice(5).toLowerCase()}`, org: picked?.vendor ?? null, phone: true, email: true };
  }
  if (AGENTS[k]) return { kind: "agent", key: k, name: AGENTS[k].name, org: brandName(), title: AGENTS[k].title };
  const c = CONTACTS[k] ?? crmPerson(k);
  if (!c) return null;
  const org = c.organisation ?? null;
  const kind = /^(client|rep|guest):/.test(k) || clientContact(k, org) ? "customer" : !org || own(org) ? "person" : "partner";
  return { kind, key: k, name: c.name, org, role: c.role ?? null, phone: Boolean(c.phone), email: Boolean(c.email || c.realEmail || c.deliverTo) };
}
const brandName = () => industry.active().brand?.short ?? config.hotel.name;
const own = (org) => ownOrganisation(org) || org === industry.active().brand?.name || org === config.hotel.name;
function clientContact(key, org) {
  const keys = new Set(CLIENTS.flatMap((c) => [c.contact, industry.contactKey(c.contact)]));
  return keys.has(key) || (org && CLIENTS.some((c) => c.name.toLowerCase() === org.toLowerCase()));
}
const agentActor = (key) => (AGENTS[key] ? { kind: "agent", key, name: AGENTS[key].name, org: brandName(), title: AGENTS[key].title } : { kind: "system", name: "The process", org: null });

/** A plausible answer for a captured label, the same for the same process every time (the rules; the AI may improve it). */
function ruleValue(label, step, ctx) {
  const l = label.toLowerCase();
  const h = hash(`${ctx.s.id}|${l}`);
  if (/\bcount\b/.test(l)) return String(2 + (h % 4));
  if (/\beta\b|arriv/.test(l)) return `${25 + (h % 40)} minutes`;
  if (/work order/.test(l)) return `VWO-26-${String(100000 + (h % 900000))}`;
  if (/\bphone\b/.test(l)) return "+974 4400 0000";
  if (/rating/.test(l)) return `${(4 + (h % 10) / 10).toFixed(1)} / 5`;
  if (/\blink\b/.test(l)) return "(the record's link in Dynamics 365)";
  if (/quote|price|amount|cost|value|budget|qar/.test(l)) return qar(((h % 90) + 10) * 1000);
  if (/reference|\bref\b|ticket|number|\bid\b|permit/.test(l)) return `REF-${(h % 0xffffff).toString(16).toUpperCase().padStart(6, "0")}`;
  if (/date|slot|window|when|time/.test(l)) return ["Tuesday 01:00-04:00", "tomorrow at 09:00", "Thursday 22:00-02:00"][h % 3];
  if (/decision/.test(l)) return step?.routes?.[0]?.label ?? "Go ahead";
  if (/reason/.test(l)) return "the facts captured so far support it";
  if (step?.type === "partner") return `${agentMesh.known(step.partner)?.organisation?.split(" (")[0] ?? "The partner"} confirms: done as asked`;
  if (/reply|answer|response|confirm|outcome|report|note/.test(l)) return "Confirmed: done as asked";
  return `(${label}, as the test run assumes it)`;
}

/** The AI's plausible values for every label the process captures (one request), or {} when it is not configured or fails. */
async function aiValues(ctx) {
  const labels = [];
  for (const step of ctx.s.steps) for (const label of capturedLabels(step)) labels.push({ label, step: step.title || step.goal || step.question || step.message || step.type });
  if (!labels.length) return {};
  try {
    const out = await chatJson(
      [
        { role: "system", content: `You simulate a test run of a business process of ${config.hotel.name}. For each label, give the short value the work would plausibly capture there (a few words; money in QAR; times as HH:MM or minutes; references like PRM-2611-0042). Return JSON: {"values": {"<label>": "<value>"}}.` },
        { role: "user", content: JSON.stringify({ process: ctx.s.name, description: clip(ctx.s.description, 300) || undefined, labels: labels.slice(0, 40).map((x) => ({ label: x.label, at: clip(x.step, 120) })) }) },
      ],
      { maxTokens: 900, timeoutMs: 20_000 },
    );
    return Object.fromEntries(Object.entries(out?.values ?? {}).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => [k.toLowerCase(), clip(v, 160)]));
  } catch {
    return {};
  }
}

/** The route the AI would take on what the test run knows, or null (then the first route). */
async function aiRoute(step, ctx, t) {
  if (!ctx.ai || ctx.decisions >= 4) return null;
  ctx.decisions++;
  try {
    const out = await chatJson(
      [
        { role: "system", content: `You choose exactly one route of a business decision from the options, using only the facts given. Return JSON: {"route": one of the route labels exactly, "reason": one sentence citing the facts}.` },
        { role: "user", content: JSON.stringify({ decide: fillAt(step.question, ctx, t), facts: clip(Object.entries(ctx.answers).map(([k, v]) => `${k}: ${v.value}`).join("; "), 1500) || "(nothing yet)", routes: step.routes.map((r) => ({ label: r.label, when: r.when || undefined })) }) },
      ],
      { maxTokens: 300, timeoutMs: 20_000 },
    );
    const route = step.routes.find((r) => r.label.toLowerCase() === String(out?.route ?? "").trim().toLowerCase());
    return route ? { route, reason: clip(out?.reason, 200) } : null;
  } catch {
    return null;
  }
}

/** Captures a label at simulated time `t` (the AI's value when it gave one, else the rules'). */
function capture(ctx, label, t, step, value = null) {
  if (!label) return null;
  const v = value ?? ctx.aiValues[label.toLowerCase()] ?? ruleValue(label, step, ctx);
  const known = ctx.answers[label.toLowerCase()];
  if (!known || known.at > t) ctx.answers[label.toLowerCase()] = { label, value: v, at: t, by: step?.id ?? null };
  return v;
}

/** A text with its placeholders filled as the engine would at simulated time `t`; problems are noted for the step. */
function fillAt(text, ctx, t, item = null, extra = {}) {
  return String(text ?? "").replace(/\{([^{}\n]{1,60})\}/g, (match, name) => {
    const key = name.trim().toLowerCase();
    if (Object.hasOwn(extra, key)) return extra[key];
    if (BUILT_INS.has(key)) return { guest: ctx.guestName ?? "the customer", room: "(port)", hotel: config.hotel.name, time: hhmm(ctx.start + t), alarm: "(the alarm that starts it)", answers: "(what was captured)", outcome: ctx.lastOutcome ?? "", contact: ctx.lastContact ?? "" }[key] ?? match;
    if (key === "record" || key.startsWith("record.")) return ctx.recordName ? (key === "record" ? ctx.recordName : `(${name.trim().slice(7)})`) : "(the record)";
    if (key === "event" || key.startsWith("event.")) return ctx.event ? (key === "event" ? `(${ctx.event})` : `(the event's ${name.trim().slice(6)})`) : "(not started by an event)";
    const a = ctx.answers[key];
    if (a && a.at <= t) return a.value;
    if (item && ctx.labels.has(key)) {
      const by = a ? ctx.byId.get(a.by) : null;
      note(item, by ? `“{${name.trim()}}” is captured by step ${by.n} only later: it would read “(not recorded)” here` : `“{${name.trim()}}” is not captured yet at this point: it would read “(not recorded)”`);
      if (!by) problem(ctx, "info", item.id, `Step ${item.n} uses “{${name.trim()}}” before any step captures it: it would read “(not recorded)”`);
      return "(not recorded)";
    }
    return match;
  });
}

/** What an expression reads for a {placeholder} at simulated time `t` (`worked`: the values its own step set before it). */
function lookupAt(ctx, t, name, worked = {}) {
  const key = name.trim().toLowerCase();
  const own = Object.entries(worked).find(([k]) => k.toLowerCase() === key);
  if (own) return own[1];
  if (BUILT_INS.has(key)) return fillAt(`{${name}}`, ctx, t);
  if (key === "record" || key.startsWith("record.") || key === "event" || key.startsWith("event.")) return key === "record" || key === "event" ? fillAt(`{${name}}`, ctx, t) : null;
  const a = ctx.answers[key];
  if (a && a.at <= t) return a.value;
  return ctx.labels.has(key) ? null : undefined;
}

/** Works out an expression in a test run; { value } or { error } (a simulated value may not be a number, say). */
function workOut(text, ctx, t, worked = {}) {
  try {
    return { value: evaluate(text, { lookup: (name) => lookupAt(ctx, t, name, worked), timeZone: config.hotel.timeZone, now: Date.now() }) };
  } catch (error) {
    return { error: error.message };
  }
}

const note = (item, text) => {
  item.note = item.note ? `${item.note} · ${text}` : text;
  if (item.status === "ok") item.status = "warn";
};
function problem(ctx, severity, stepId, message) {
  if (ctx.problems.some((p) => p.message === message)) return;
  ctx.problems.push({ severity, step: stepId ?? null, n: stepId ? (ctx.byId.get(stepId)?.n ?? null) : null, message });
}
function castOf(ctx, party) {
  if (!party?.name) return;
  const group = { agent: ctx.cast.agents, person: ctx.cast.people, partner: ctx.cast.partners, customer: ctx.cast.customers }[party.kind];
  if (group && !group.has(party.name)) group.set(party.name, { name: party.name, ...(party.org ? { org: party.org } : {}), ...(party.role ? { role: party.role } : {}), ...(party.title ? { title: party.title } : {}) });
}

// ---------- the walk ----------

function newItem(ctx, step, n, t, branch) {
  const item = { seq: ctx.seq++, n, id: step.id, type: step.type, title: step.title ? clip(fillAt(step.title, ctx, t), 140) : defaultTitle(step, ctx), at: round(t), clock: hhmm(ctx.start + t), minutes: 0, actor: agentActor(step.agent ?? ctx.s.leadAgent), with: [], does: "", sends: [], writes: [], branch: branch?.label ?? null, status: "ok", note: null, outcome: null, routedTo: null, captures: {}, assumed: false, ...(ctx.depth ? { depth: ctx.depth } : {}) };
  ctx.items.push(item);
  castOf(ctx, item.actor);
  return item;
}

function defaultTitle(step, ctx) {
  const who = (key) => partyOf(key, ctx)?.name ?? "someone";
  return (
    {
      call: () => `${AGENTS[step.agent]?.name ?? "An agent"} calls ${who(step.contact)}`,
      email: () => `Email ${who(step.to)}: ${clip(step.subject, 80)}`,
      sms: () => `SMS ${who(step.to)}`,
      whatsapp: () => `WhatsApp ${who(step.to)}`,
      partner: () => `${AGENTS[step.agent]?.name ?? "The agent"} asks ${agentMesh.known(step.partner)?.name ?? "a partner's agent"} (A2A)`,
      approval: () => `Approval: ${clip(step.title, 80)}`,
      human: () => `${step.assignee?.name ?? who(step.to)}: ${clip(step.title, 80)}`,
      d365: () => `Dynamics 365: ${clip(step.title, 80)}`,
      parallel: () => `${step.branches.length} things at once`,
      wait: () => (step.for === "time" ? `Wait ${step.minutes} minutes` : step.for === "condition" ? `Wait until ${clip(step.until, 80)}` : "Wait for the reply"),
      subprocess: () => `Run “${step.scenario}”`,
      d365record: () => `Dynamics 365: ${step.op === "update" ? "update" : "create"} ${D365_RECORD_LABEL[step.table]?.toLowerCase() ?? "a record"}`,
      action: () => `Run “${getAction(step.action)?.title ?? step.action}”`,
      agent: () => `${AGENTS[step.agent]?.name ?? "The agent"} works on a job`,
      set: () => `Set ${(step.values ?? []).map((v) => v.label).join(", ") || "values"}`,
      end: () => (step.status === "needs_attention" ? "Hand over to a person" : "Wrap up"),
    }[step.type]?.() ?? clip(step.title || step.question || step.type, 120)
  );
}

function route(ctx, item, nextId, why) {
  if (!nextId) item.routedTo = { id: null, n: null, title: item.branch ? "the join" : "the end of the process", why };
  else if (nextId === JOIN) item.routedTo = { id: JOIN, n: null, title: "the join", why };
  else {
    const target = ctx.byId.get(nextId);
    item.routedTo = { id: nextId, n: target?.n ?? null, title: target ? (target.step.title ? clip(target.step.title, 80) : defaultTitle(target.step, ctx)) : "a missing step", why };
  }
  return nextId;
}

/** Walks from a step until the branch joins or the process ends: { t, ended } (ended: { status, summary } or null). */
async function walk(ctx, startId, t, branch) {
  let id = startId;
  for (;;) {
    if (branch && (!id || id === JOIN)) return { t, ended: null };
    if (!id) return { t, ended: { status: "completed", summary: "Finishes as completed (no End step)" } };
    if (id === JOIN) {
      problem(ctx, "error", null, "“join” is reached outside a parallel step's branches");
      return { t, ended: { status: "needs_attention", summary: "“join” reached outside a branch" } };
    }
    const entry = ctx.byId.get(id);
    if (!entry) return { t, ended: { status: "needs_attention", summary: "The next step is missing" } };
    ctx.visits[id] = (ctx.visits[id] ?? 0) + 1;
    if (ctx.visits[id] > 3 || ctx.items.length >= MAX_ITEMS) {
      problem(ctx, "warn", id, `The process comes back to step ${entry.n} again and again: give the loop a way out`);
      return { t, ended: { status: "needs_attention", summary: "Stopped: the process loops" } };
    }
    const r = await simulate(ctx, entry.step, entry.n, t, branch);
    if (r.ended) return { t: r.t, ended: r.ended };
    t = r.t;
    id = r.next;
  }
}

/** One step simulated at time `t`: { t (after it), next, ended }. */
async function simulate(ctx, step, n, t, branch) {
  const item = newItem(ctx, step, n, t, branch);
  const agent = AGENTS[step.agent]?.name ?? "The agent";
  let minutes = TAKES[step.type] ?? 1;
  let next = step.next ?? "";
  let ended = null;
  const who = (key) => {
    const p = partyOf(key, ctx);
    if (!p) {
      note(item, "nobody to reach");
      item.status = "problem";
      problem(ctx, "error", step.id, `Step ${n}: “${key}” is not in the contacts any more: nobody would be reached`);
    }
    return p;
  };
  const send = (channel, party, subject, text) => {
    item.sends.push({ channel, to: party?.name ?? "nobody", ...(party?.org ? { org: party.org } : {}), ...(subject ? { subject: clip(subject, 160) } : {}), text: clip(text, 400) });
    if (party) {
      item.with.push({ kind: party.kind, name: party.name, org: party.org ?? null });
      castOf(ctx, party);
    }
    if (channel === "call") ctx.counts.calls++;
    else ctx.counts.messages++;
  };
  const captureAll = (labels, value = null) => {
    for (const label of labels) item.captures[label] = capture(ctx, label, t + minutes, step, value);
  };

  switch (step.type) {
    case "call": {
      const p = who(step.contact);
      const outcome = step.outcomes?.[0];
      send("call", p, null, fillAt(step.goal, ctx, t, item));
      item.does = `${agent} phones ${p?.name ?? "someone"}${step.partner?.contact ? ` and can bring ${partyOf(step.partner.contact, ctx)?.name ?? "a colleague"} into the call` : ""}`;
      item.outcome = outcome ? `Most likely: “${outcome.label}”` : "Call";
      item.assumed = true;
      captureAll(step.capture ?? []);
      ctx.lastContact = p?.name ?? "";
      ctx.lastOutcome = outcome?.label ?? "";
      next = route(ctx, item, outcome?.next ?? "", outcome ? `the most likely outcome, “${outcome.label}”` : "no outcome");
      break;
    }
    case "email":
    case "sms":
    case "whatsapp": {
      const p = who(step.to);
      const extra = { recipient: p?.name?.split(" ")[0] ?? "", agent };
      send(step.type, p, step.type === "email" ? fillAt(step.subject, ctx, t, item, extra) : null, fillAt(step.message, ctx, t, item, extra));
      item.does = `${agent} ${step.type === "email" ? "emails" : step.type === "sms" ? "texts" : "sends a WhatsApp message to"} ${p?.name ?? "someone"}`;
      item.outcome = "Would be sent (not in a test run)";
      if (p && step.type !== "email" && !p.phone) {
        note(item, `${p.name} has no mobile number: only a preview would be made`);
        problem(ctx, "warn", step.id, `Step ${n}: ${p.name} has no mobile number, so the ${step.type === "sms" ? "SMS" : "WhatsApp message"} would only be a preview`);
      }
      next = route(ctx, item, step.next, "then");
      break;
    }
    case "partner": {
      const partner = agentMesh.known(step.partner);
      const party = { kind: "partner", name: partner?.name ?? step.partner, org: partner?.organisation ?? null };
      send("a2a", party, null, fillAt(step.message, ctx, t, item, { agent, recipient: party.name }));
      item.does = `${agent} asks ${party.name} over A2A`;
      captureAll(capturedLabels(step));
      item.outcome = `Simulated reply: “${clip(item.captures[step.capture] ?? "", 160)}”`;
      item.assumed = true;
      if (!agentMesh.partner(step.partner)) {
        note(item, "not in this edition's Agent Mesh");
        problem(ctx, "warn", step.id, `Step ${n}: ${party.name} is not in this edition's Agent Mesh: the request would fail`);
      }
      next = route(ctx, item, step.next, "then");
      break;
    }
    case "approval": {
      item.actor = { kind: "person", name: step.approver?.name ?? "A designated approver", org: brandName() };
      castOf(ctx, item.actor);
      const amount = step.amount ?? (step.amountFrom ? num(ctx.answers[step.amountFrom.toLowerCase()]?.value ?? "") || null : null);
      item.does = `${agent} asks ${item.actor.name} to ${clip(askToApprove(fillAt(step.title, ctx, t, item)), 120)}${amount ? ` (${qar(amount)})` : ""}`;
      item.outcome = "Assumed approved";
      item.assumed = true;
      ctx.counts.approvals++;
      if (!step.otherwise) problem(ctx, "warn", step.id, `Step ${n}: if it is declined the process ends as completed: route “Declined” to a step (a person, or an End that needs attention)`);
      next = route(ctx, item, step.next, "approved (assumed)");
      break;
    }
    case "human": {
      const p = step.assignee?.name ? { kind: "person", name: step.assignee.name, org: brandName() } : who(step.to);
      item.actor = p ? { kind: p.kind === "agent" ? "person" : p.kind, name: p.name, org: p.org ?? null } : { kind: "person", name: "A person", org: null };
      castOf(ctx, item.actor);
      minutes = step.dueMinutes ? Math.min(step.dueMinutes, 240) : TAKES.human;
      item.does = `${agent} hands ${item.actor.name} a task: ${clip(fillAt(step.title, ctx, t, item), 120)}`;
      item.outcome = `Assumed done by ${item.actor.name}`;
      item.assumed = true;
      if (step.capture) captureAll([step.capture]);
      if (!step.otherwise) problem(ctx, "warn", step.id, `Step ${n}: if ${item.actor.name} can't do it the process ends as completed: route “Not done” to a step`);
      next = route(ctx, item, step.next, "done (assumed)");
      break;
    }
    case "task":
      item.does = `${agent} works on it${step.detail ? `: ${clip(fillAt(step.detail, ctx, t, item), 160)}` : ""}`;
      item.outcome = "Done";
      next = route(ctx, item, step.next, "then");
      break;
    case "data":
      item.does = `${agent} reads the systems (read only): ${clip(fillAt(step.question, ctx, t, item), 160)}`;
      captureAll(capturedLabels(step));
      item.outcome = step.verify ? "Assumed verified (PASS)" : "Answer simulated";
      item.assumed = true;
      next = route(ctx, item, step.next, step.verify ? "verified (assumed)" : "then");
      break;
    case "decide": {
      const chosen = (await aiRoute(step, ctx, t)) ?? { route: step.routes[0], reason: step.routes[0]?.when ? clip(step.routes[0].when, 160) : null, rules: true };
      item.does = `${agent} decides: ${clip(fillAt(step.question, ctx, t, item), 160)}`;
      item.outcome = `${chosen.rules ? "Likely" : "Decides"} “${chosen.route?.label ?? ""}”${chosen.reason ? `: ${chosen.reason}` : ""}`;
      item.assumed = Boolean(chosen.rules);
      captureAll([step.capture || "Decision"], chosen.route?.label ?? "");
      item.captures[`${step.capture || "Decision"} reason`] = capture(ctx, `${step.capture || "Decision"} reason`, t, step, chosen.reason ?? "(no reason given)");
      next = route(ctx, item, chosen.route?.next ?? "", `the route “${chosen.route?.label ?? ""}”`);
      break;
    }
    case "condition": {
      if (step.operator === "expression") {
        const r = workOut(step.value, ctx, t);
        const yes = r.error ? true : isTrue(r.value);
        item.does = `Checks: ${clip(step.value, 160)}`;
        item.outcome = r.error ? "Not known in a test run: assumed Yes" : `→ ${yes ? "Yes" : "No"}`;
        item.assumed = Boolean(r.error);
        if (r.error) note(item, `it depends on values a test run only simulates (${clip(r.error, 120)})`);
        next = route(ctx, item, yes ? step.next : step.otherwise, yes ? "yes" : "no");
        break;
      }
      const a = ctx.answers[String(step.field).toLowerCase()];
      const known = a && a.at <= t;
      const yes = known ? OPERATOR[step.operator]?.(String(a.value).toLowerCase(), String(step.value ?? "").toLowerCase()) : true;
      item.does = `Checks: ${step.field} ${step.operator.replace(/_/g, " ")} ${step.value ?? ""}`.trim();
      item.outcome = known ? `${step.field} = ${a.value} → ${yes ? "Yes" : "No"}` : "Not known in a test run: assumed Yes";
      item.assumed = !known;
      next = route(ctx, item, yes ? step.next : step.otherwise, yes ? "yes" : "no");
      break;
    }
    case "crm":
      item.does = `${agent} finds records in Dynamics 365 (${step.source})`;
      captureAll([step.capture || "Records"], `(3 ${step.source} records)`);
      item.captures[`${step.capture || "Records"} count`] = capture(ctx, `${step.capture || "Records"} count`, t, step, "3");
      item.outcome = "Assumed: 3 found";
      item.assumed = true;
      next = route(ctx, item, step.next, "found");
      break;
    case "each": {
      const what = { email: "emails", sms: "texts", whatsapp: "WhatsApp messages", task: "Dynamics 365 tasks", note: "Dynamics 365 notes" }[step.channel] ?? "messages";
      item.does = `${agent} sends ${what} to each of ${step.list}`;
      if (["task", "note"].includes(step.channel)) {
        item.writes.push({ system: "Dynamics 365", table: step.channel, op: "create", fields: { subject: clip(step.subject, 120), description: clip(step.message, 300) }, summary: `A ${step.channel} for each of ${step.list}` });
        ctx.counts.writes += 3;
      } else {
        item.sends.push({ channel: step.channel, to: `each of ${step.list}`, ...(step.subject ? { subject: clip(step.subject, 160) } : {}), text: clip(step.message, 400) });
        ctx.counts.messages += 3;
      }
      captureAll([step.capture || `${step.list} reached`], "3");
      item.outcome = `Assumed: 3 ${what}`;
      item.assumed = true;
      next = route(ctx, item, step.next, "then");
      break;
    }
    case "vendor": {
      const vendor = builtInVendors(editionOf(industry.active().id)).find((v) => (step.category ? v.category === step.category : `${v.category} ${v.services ?? ""}`.toLowerCase().includes(String(step.service).toLowerCase())) && !["On hold", "Suspended"].includes(v.status));
      const contact = vendor?.contacts?.find((c) => c.primary) ?? vendor?.contacts?.[0] ?? null;
      const label = step.capture || "Vendor";
      ctx.picked[label.toLowerCase()] = { vendor: vendor?.name ?? `a ${step.category || step.service} vendor`, contact: contact?.name ?? null };
      item.does = `${agent} chooses the best ${step.category || step.service} vendor (${step.strategy})`;
      item.with.push({ kind: "partner", name: vendor?.name ?? "a vendor", org: vendor?.name ?? null });
      castOf(ctx, { kind: "partner", name: vendor?.name ?? `a ${step.category || step.service} vendor`, org: null });
      for (const l of capturedLabels(step)) item.captures[l] = capture(ctx, l, t, step, l === label ? (vendor?.name ?? `a ${step.category || step.service} vendor`) : l === `${label} contact` ? (contact?.name ?? vendor?.name ?? "") : null);
      if (step.workOrder) {
        item.writes.push({ system: "Dynamics 365", table: "workorder", op: "create", fields: { vendor: vendor?.name ?? "", workType: step.service || step.category }, summary: `A work order for ${vendor?.name ?? "the vendor"}` });
        ctx.counts.writes++;
      }
      item.outcome = vendor ? `Likely ${vendor.name}` : "No vendor known for it";
      item.assumed = true;
      next = route(ctx, item, vendor || !step.otherwise ? step.next : step.otherwise, vendor ? "a vendor chosen" : "no vendor");
      break;
    }
    case "record": {
      const meta = RECORD_ACTIONS[step.record?.action];
      item.does = `${agent}: ${meta?.label ?? "updates QNBN's records"}`;
      item.writes.push({ system: "QNBN records", table: step.record?.action ?? "record", op: "write", fields: Object.fromEntries(Object.entries(step.record ?? {}).filter(([k]) => k !== "action").map(([k, v]) => [k, typeof v === "string" ? clip(fillAt(v, ctx, t, item), 160) : v])), summary: meta?.label ?? "A record" });
      ctx.counts.writes++;
      if (meta?.capture) captureAll([meta.capture]);
      item.outcome = "Would be written (not in a test run)";
      next = route(ctx, item, step.next, "then");
      break;
    }
    case "d365":
      item.does = `${agent} adds a task on the mission's case in Dynamics 365`;
      item.writes.push({ system: "Dynamics 365", table: "task", op: "create", fields: { subject: clip(fillAt(step.title, ctx, t, item), 160), description: clip(fillAt(step.detail, ctx, t, item), 300) }, summary: "A task on the case" });
      ctx.counts.writes++;
      item.outcome = "Would be written (not in a test run)";
      next = route(ctx, item, step.next, "then");
      break;
    case "d365record": {
      const fields = Object.fromEntries(Object.entries(step.fields ?? {}).map(([k, v]) => [k, fillAt(v, ctx, t, item, { agent })]));
      const match = step.match ? { field: step.match.field, value: fillAt(step.match.value, ctx, t, item, { agent }) } : null;
      const regarding = step.regarding ? { table: step.regarding.table, id: fillAt(step.regarding.id, ctx, t, item) } : null;
      const preview = await previewRecord({ op: step.op, table: step.table, fields, regarding, ...(match ? { match } : {}) }).catch((error) => ({ ok: false, summary: error.message }));
      const needs = approvalFor({ table: step.table, op: step.op, fields });
      item.does = `${agent} ${step.op === "update" ? "updates" : "creates"} ${D365_RECORD_LABEL[step.table]?.toLowerCase() ?? "a record"} in Dynamics 365`;
      item.writes.push({ system: "Dynamics 365", table: step.table, op: step.op, fields, ...(match ? { match } : {}), ...(regarding ? { regarding } : {}), summary: clip(preview?.summary, 300) || null });
      ctx.counts.writes++;
      if (needs) {
        minutes += TAKES.approval;
        note(item, `a person approves this write first: ${needs.reason}`);
        ctx.counts.approvals++;
      }
      if (preview && !preview.ok) {
        note(item, `Dynamics 365 would not take it: ${clip(preview.summary, 160)}`);
        problem(ctx, "warn", step.id, `Step ${n}: ${clip(preview.summary, 200)}`);
      }
      const label = step.capture || D365_RECORD_LABEL[step.table] || "Record";
      item.captures[label] = capture(ctx, label, t + minutes, step, step.op === "update" ? (match?.value ?? "(the record)") : `${RECORD_PREFIX[step.table] ?? "REC-"}${String(100000 + (hash(`${ctx.s.id}|${step.id}`) % 900000))}`);
      item.captures[`${label} link`] = capture(ctx, `${label} link`, t + minutes, step, "(the record's link in Dynamics 365)");
      item.outcome = preview?.ok === false ? "Would not be written" : "Would be written (not in a test run)";
      next = route(ctx, item, preview?.ok === false && step.otherwise ? step.otherwise : step.next, preview?.ok === false ? "not written" : "written");
      break;
    }
    case "parallel": {
      const results = [];
      ctx.counts.branches += step.branches.length;
      item.does = `${step.branches.length} branches run side by side; the process carries on when ${step.join === "any" ? "the first one is" : "all are"} done`;
      for (const [i, start] of step.branches.entries()) {
        const sub = { label: `${branch ? `${branch.label} › ` : ""}Branch ${i + 1} of step ${n}`, of: step.id, n: i + 1 };
        const from = ctx.items.length;
        const r = await walk(ctx, start, t, sub);
        results.push({ i, from, to: ctx.items.length, ...r });
      }
      const ending = results.filter((r) => r.ended).sort((a, b) => a.t - b.t)[0] ?? null;
      const joined = results.filter((r) => !r.ended);
      const first = [...joined].sort((a, b) => a.t - b.t)[0] ?? null;
      const joinAt = step.join === "any" ? (first?.t ?? Infinity) : joined.length === results.length ? Math.max(...joined.map((r) => r.t)) : Infinity;
      if (ending && ending.t <= joinAt) {
        ended = ending.ended;
        minutes = ending.t - t;
        stopAfter(ctx, results, ending.i, ending.t, `Stopped: the process ended in branch ${ending.i + 1}`);
        item.outcome = `The process ends in branch ${ending.i + 1}`;
        break;
      }
      minutes = joinAt - t;
      if (step.join === "any") stopAfter(ctx, results, first.i, joinAt, `Stopped: branch ${first.i + 1} finished first`);
      item.outcome = step.join === "any" ? `Branch ${first.i + 1} finishes first, after ${round(minutes)} min` : `All ${results.length} branches done after ${round(minutes)} min`;
      next = route(ctx, item, step.next || (branch ? JOIN : ""), "the branches joined");
      break;
    }
    case "wait":
      ({ minutes, next } = simulateWait(ctx, step, n, t, item));
      ctx.counts.waits++;
      break;
    case "subprocess": {
      const r = await simulateChild(ctx, step, n, t, item);
      minutes = r.minutes;
      next = r.next;
      ctx.counts.subprocesses++;
      break;
    }
    case "action": {
      const action = getAction(step.action);
      const inputs = Object.fromEntries(Object.entries(step.inputs ?? {}).map(([k, v]) => [k, clip(fillAt(v, ctx, t, item, { agent }), 300)]));
      item.does = `${agent} runs “${action?.title ?? step.action}”`;
      if (!action) {
        note(item, "not one of the platform's actions here");
        item.status = "problem";
        problem(ctx, "warn", step.id, `Step ${n}: “${step.action}” is not one of the platform's actions here: the step would not succeed`);
      } else if (action.risk === "send") {
        item.sends.push({ channel: "action", to: inputs.to ?? inputs.recipient ?? inputs.channel ?? action.title, ...(inputs.subject ? { subject: clip(inputs.subject, 160) } : {}), text: clip(inputs.message ?? inputs.text ?? inputs.body ?? Object.values(inputs).join(" · "), 400) });
        ctx.counts.messages++;
      } else if (action.risk !== "read") {
        item.writes.push({ system: action.module, table: action.id, op: action.risk === "money" ? "commit" : "run", fields: inputs, summary: action.title });
        ctx.counts.writes++;
      }
      // What the agent's permissions (and the guardrails) say about it.
      const verdict = action?.agentOp ? agentAccess.decide(AGENTS[step.agent] ? step.agent : ctx.s.leadAgent, action.agentOp) : null;
      if (verdict?.mode === "deny") {
        note(item, `blocked: ${verdict.because ?? verdict.reason ?? "not permitted"}`);
        item.status = "problem";
        problem(ctx, "error", step.id, `Step ${n}: ${agent} may not ${action.title.toLowerCase()} (${verdict.because ?? verdict.reason ?? "its permissions"}): the step would be blocked`);
      } else if (verdict?.mode === "ask") {
        minutes += TAKES.approval;
        ctx.counts.approvals++;
        note(item, `a person approves it first: ${verdict.because ?? verdict.reason ?? "the agent's permissions ask for it"}`);
      }
      const [label, ...outputs] = capturedLabels(step);
      item.captures[label] = capture(ctx, label, t + minutes, step, `${action?.title ?? step.action}: done (simulated)`);
      for (const l of outputs) item.captures[l] = capture(ctx, l, t + minutes, step);
      item.outcome = action?.risk === "read" ? "Would read (not in a test run)" : "Would run (not in a test run)";
      item.assumed = true;
      next = route(ctx, item, step.next, "done (assumed)");
      break;
    }
    case "agent": {
      const tools = step.actions?.length ? step.actions.map((a) => getAction(a)?.title ?? a) : ["the tools its skills give it"];
      item.does = `${agent} works out a job: ${clip(fillAt(step.goal, ctx, t, item), 160)}`;
      const [label] = capturedLabels(step);
      item.captures[label] = capture(ctx, label, t + minutes, step, "(the agent's summary)");
      const typical = { number: "3", boolean: "true", list: "first, second" };
      for (const o of step.outputs ?? []) item.captures[o.label] = capture(ctx, o.label, t + minutes, step, ctx.aiValues[o.label.toLowerCase()] ?? typical[o.type] ?? null);
      item.outcome = `Assumed done, with ${clip(tools.join(", "), 160)}${step.knowledge !== false ? " and the knowledge" : ""}`;
      item.assumed = true;
      next = route(ctx, item, step.next, "done (assumed)");
      break;
    }
    case "set": {
      const worked = {};
      for (const v of step.values ?? []) {
        let value;
        if (isExpression(v.value)) {
          const r = workOut(v.value, ctx, t, worked);
          if (r.error) {
            value = "(could not be worked out in a test run)";
            note(item, `${v.label}: ${clip(r.error, 120)}`);
            problem(ctx, "info", step.id, `Step ${n}: “${v.label}” depends on values a test run only simulates (${clip(r.error, 120)})`);
          } else value = formatResult(r.value);
        } else value = fillAt(v.value, ctx, t, item, Object.fromEntries(Object.entries(worked).map(([k, x]) => [k.toLowerCase(), x])));
        worked[v.label] = value;
        item.captures[v.label] = capture(ctx, v.label, t, step, value);
      }
      item.does = `Works out ${(step.values ?? []).map((v) => v.label).join(", ")}`;
      item.outcome = clip(Object.entries(worked).map(([k, v]) => `${k}: ${v}`).join(" · "), 300) || "Nothing to set";
      next = route(ctx, item, step.next, "then");
      break;
    }
    case "end":
      item.actor = { kind: "system", name: "The process", org: null };
      item.does = step.status === "needs_attention" ? "Hands over to a person" : "Finishes";
      item.outcome = fillAt(step.summary, ctx, t, item) || (step.status === "needs_attention" ? "Needs a person" : "Completed");
      ended = { status: step.status, summary: item.outcome };
      break;
    default:
      item.does = "Works on it";
      next = route(ctx, item, step.next, "then");
  }
  item.minutes = round(minutes);
  // What happens if the step fails (a test run assumes it succeeds): its tries again and its error route.
  if (step.onError || step.retry) {
    const to = step.onError ? (step.onError === JOIN ? { id: JOIN, n: null, title: "the join" } : { id: step.onError, n: ctx.byId.get(step.onError)?.n ?? null, title: ctx.byId.get(step.onError) ? (ctx.byId.get(step.onError).step.title ? clip(ctx.byId.get(step.onError).step.title, 80) : defaultTitle(ctx.byId.get(step.onError).step, ctx)) : "a missing step" }) : null;
    item.ifFails = { ...(step.retry ? { retry: step.retry } : {}), ...(to ? { to } : {}) };
  }
  if (step.sla) slaCheck(ctx, step, n, t, minutes, item, branch);
  return { t: t + minutes, next, ended };
}

/** After a race ("any") or an end inside a branch, the other branches' later steps would not happen. */
function stopAfter(ctx, results, winner, at, text) {
  for (const r of results) {
    if (r.i === winner) continue;
    for (const item of ctx.items.slice(r.from, r.to)) {
      if (item.at <= at) continue;
      item.stopped = true;
      note(item, text);
    }
  }
}

/** A wait simulated: the time passes, the reply comes (or not, by its time-out) or the condition is met. */
function simulateWait(ctx, step, n, t, item) {
  item.actor = agentActor(step.agent);
  if (step.for === "time") {
    item.does = `Waits ${step.minutes} minutes`;
    item.outcome = `Carries on at ${hhmm(ctx.start + t + step.minutes)}`;
    return { minutes: step.minutes, next: route(ctx, item, step.next, "the time passed") };
  }
  const timeout = step.timeoutMinutes ?? 60;
  const timedOut = (why) => {
    item.outcome = `No ${step.for === "reply" ? "reply" : "change"} in ${timeout} min: ${step.timeout ? "takes the time-out route" : "carries on"}`;
    note(item, why);
    return { minutes: timeout, next: route(ctx, item, step.timeout || step.next, "timed out") };
  };
  if (!step.timeout) problem(ctx, "info", step.id, `Step ${n}: when nothing comes within ${timeout} minutes the process carries on as if it had: give it a time-out route`);
  if (step.for === "condition") {
    item.does = `Waits until ${clip(step.until, 120)} (at most ${timeout} min)`;
    const parsed = parseUntil(step.until);
    if (!parsed) return timedOut("the condition can't be read");
    let when = t;
    const results = [];
    for (const c of parsed.clauses) {
      const a = ctx.answers[c.field.toLowerCase()];
      if (!a) {
        results.push(false);
        continue;
      }
      when = Math.max(when, a.at);
      results.push(OPERATOR[c.operator]?.(String(a.value).toLowerCase(), String(c.value).toLowerCase()) ?? false);
    }
    const holds = parsed.any ? results.some(Boolean) : results.every(Boolean);
    if (!holds) return timedOut("with the simulated answers the condition is not met");
    if (when - t > timeout) return timedOut("what it waits for comes after the time-out");
    item.outcome = when > t ? `Met after ${round(when - t)} min` : "Already met";
    return { minutes: when - t, next: route(ctx, item, step.next, "the condition is met") };
  }
  const from = ctx.byId.get(step.from);
  const replier = from ? replierOf(from.step, ctx) : null;
  item.does = `Waits for ${replier?.name ?? "the reply"}${from ? ` to answer step ${from.n}` : ""} (at most ${timeout} min)`;
  if (replier) {
    item.with.push({ kind: replier.kind, name: replier.name, org: replier.org ?? null });
    item.actor = { kind: replier.kind === "agent" ? "agent" : replier.kind, name: replier.name, org: replier.org ?? null };
    castOf(ctx, replier);
  }
  if (!from) return timedOut("the step it waits for is missing");
  if (!ctx.visits[from.step.id]) {
    problem(ctx, "warn", step.id, `Step ${n} waits for a reply to step ${from.n}, which has not run by then: it would wait until its time-out`);
    return timedOut(`step ${from.n} has not run yet`);
  }
  if (["sms", "whatsapp"].includes(from.step.type) && replier && !replier.phone) {
    problem(ctx, "warn", step.id, `Step ${n} waits for ${replier.name} to reply to a message they can't receive (no mobile number): it would time out`);
    return timedOut(`${replier.name} has no mobile number`);
  }
  const after = REPLY_AFTER[from.step.type] ?? 15;
  if (after > timeout) return timedOut(`a reply usually takes about ${after} min`);
  const label = step.capture || "Reply";
  item.captures[label] = capture(ctx, label, t + after, step);
  item.outcome = `${replier?.name ?? "They"} reply${after ? ` after about ${after} min` : " (already in)"}: “${clip(item.captures[label], 160)}”`;
  item.assumed = true;
  return { minutes: after, next: route(ctx, item, step.next, "the reply came") };
}

/** Who answers a step a wait waits on. */
function replierOf(step, ctx) {
  if (["email", "sms", "whatsapp"].includes(step.type)) return partyOf(step.to, ctx);
  if (step.type === "call") return partyOf(step.contact, ctx);
  if (step.type === "partner") {
    const p = agentMesh.known(step.partner);
    return { kind: "partner", name: p?.name ?? step.partner, org: p?.organisation ?? null };
  }
  if (step.type === "human") return step.assignee?.name ? { kind: "person", name: step.assignee.name, org: brandName() } : partyOf(step.to, ctx);
  return null;
}

/** A sub-process simulated: the saved process walked as its own test run (nested), its outcome captured. */
async function simulateChild(ctx, step, n, t, item) {
  const ref = String(step.scenario ?? "").trim();
  const child = designer.scenario(ref) ?? designer.editionScenarios().find((s) => s.name.toLowerCase() === ref.toLowerCase()) ?? null;
  const label = step.capture || "Sub-process outcome";
  item.does = `${AGENTS[step.agent]?.name ?? "The agent"} starts “${child?.name ?? ref}” as a sub-process and waits for it`;
  if (!child) {
    note(item, "not a saved process");
    problem(ctx, "warn", step.id, `Step ${n} runs “${ref}”, which is not a saved process yet: save it first, or the step takes “If it does not complete”`);
    item.captures[label] = capture(ctx, label, t, step, "(not run)");
    item.outcome = "Would not start";
    return { minutes: 0, next: route(ctx, item, step.otherwise || step.next, "not started") };
  }
  if (ctx.depth + 1 >= MAX_DEPTH || ctx.chain.includes(child.id)) {
    note(item, ctx.chain.includes(child.id) ? "it would run itself again (a loop)" : "too deep: sub-processes go three deep");
    problem(ctx, "warn", step.id, `Step ${n}: “${child.name}” ${ctx.chain.includes(child.id) ? "leads back to a process already running above it" : "is more than three sub-processes deep"}: it would not start`);
    item.captures[label] = capture(ctx, label, t, step, "(not run)");
    return { minutes: 0, next: route(ctx, item, step.otherwise || step.next, "not started") };
  }
  const inputs = Object.fromEntries(Object.entries(step.inputs ?? {}).map(([k, v]) => [k, fillAt(v, ctx, t, item)]));
  const sub = await run(child, { ...ctx.options, warnings: [], depth: ctx.depth + 1, chain: [...ctx.chain, child.id], handed: inputs, start: ctx.start + t, aiValues: ctx.aiValues });
  for (const p of sub.problems) problem(ctx, p.severity, step.id, `In “${child.name}” (step ${n}): ${p.message}`);
  for (const [group, names] of Object.entries(sub.cast)) for (const c of names) castOf(ctx, { kind: { agents: "agent", people: "person", partners: "partner", customers: "customer" }[group], ...c });
  for (const k of ["messages", "calls", "writes", "approvals", "waits", "escalations", "subprocesses", "branches"]) ctx.counts[k] += sub.summary[k] ?? 0;
  for (const a of Object.values(sub.answers)) capture(ctx, a.label, t + sub.minutes, step, a.value);
  const completed = sub.end?.status === "completed";
  item.captures[label] = capture(ctx, label, t + sub.minutes, step, sub.end?.summary ?? "Completed");
  item.sub = { id: child.id, name: child.name, minutes: sub.minutes, steps: sub.steps.length, end: sub.end };
  item.outcome = `“${child.name}” ${completed ? "completes" : "ends needing a person"} after ${round(sub.minutes)} min: ${clip(sub.end?.summary, 140)}`;
  return { minutes: sub.minutes, next: route(ctx, item, completed ? step.next : step.otherwise || step.next, completed ? "it completed" : "it did not complete") };
}

/** A step's time limit (SLA): kept, or missed and escalated (what would be sent to whom). */
function slaCheck(ctx, step, n, t, minutes, item, branch) {
  if (minutes <= step.sla.minutes) {
    item.note = item.note ? `${item.note} · within its ${step.sla.minutes}-minute time limit` : `Within its ${step.sla.minutes}-minute time limit`;
    return;
  }
  const key = slaTarget(step.sla.escalateTo) ?? step.sla.escalateTo;
  const party = AGENTS[key] ? { kind: "agent", name: AGENTS[key].name, org: brandName() } : partyOf(key, ctx);
  if (!party) problem(ctx, "error", step.id, `Step ${n}: the time limit escalates to “${step.sla.escalateTo}”, who is not in the contacts or agents`);
  const title = item.title;
  const text = fillAt(step.sla.message, ctx, t + step.sla.minutes, null, { agent: AGENTS[step.agent]?.name ?? "", recipient: party?.name?.split(" ")[0] ?? "" }) || `“${title}” is not done within its ${step.sla.minutes}-minute time limit. Please check on it.`;
  ctx.counts.escalations++;
  const esc = { seq: ctx.seq++, n, id: step.id, type: "sla", title: `Time limit missed: ${party?.name ?? step.sla.escalateTo} ${party?.kind === "agent" ? "takes it over" : "is told"}`, at: round(t + step.sla.minutes), clock: hhmm(ctx.start + t + step.sla.minutes), minutes: 0, actor: agentActor(step.agent ?? ctx.s.leadAgent), with: party ? [{ kind: party.kind, name: party.name, org: party.org ?? null }] : [], does: `“${title}” takes about ${round(minutes)} min, over its ${step.sla.minutes}-minute time limit`, sends: [{ channel: party?.kind === "agent" ? "agent" : party?.email || !party?.phone ? "email" : "sms", to: party?.name ?? step.sla.escalateTo, subject: `Time limit missed: ${clip(title, 90)}`, text: clip(text, 400) }], writes: [], branch: branch?.label ?? null, status: "warn", note: "Escalated; the step carries on", outcome: "Escalation sent (not in a test run)", routedTo: null, captures: {}, assumed: true, ...(ctx.depth ? { depth: ctx.depth } : {}) };
  ctx.items.push(esc);
  if (party) castOf(ctx, party);
  if (party?.kind !== "agent") ctx.counts.messages++;
}

// ---------- the checks before the walk ----------

/** Every text a step fills: its placeholders are checked against what the process captures. */
function textsOf(step) {
  const out = [step.title, step.goal, step.facts, step.script, step.subject, step.message, step.detail, step.question, step.summary, step.until, step.area, step.sla?.message, step.operator === "expression" ? step.value : null, ...(step.routes ?? []).map((r) => r.when), ...Object.values(step.fields ?? {}), ...Object.values(step.inputs ?? {}), ...(step.values ?? []).map((v) => v.value), step.match?.value, step.regarding?.id, ...Object.values(step.record ?? {}), ...(step.filters ?? []).map((f) => f.value)];
  return out.filter((x) => typeof x === "string" && x.includes("{"));
}

function staticProblems(ctx, warnings) {
  const s = ctx.s;
  for (const w of warnings) {
    const unreached = /^Step (\d+) is never reached$/.exec(w);
    const n = Number(unreached?.[1] ?? /^Step (\d+)/.exec(w)?.[1]);
    problem(ctx, "warn", s.steps[n - 1]?.id ?? null, unreached ? `${w}: nothing leads to it` : w);
  }
  // Placeholders no step captures stay as written ("{Crew ETA}") in what is sent.
  for (const [i, step] of s.steps.entries()) {
    for (const text of textsOf(step)) {
      for (const [, name] of text.matchAll(/\{([^{}\n]{1,60})\}/g)) {
        const key = name.trim().toLowerCase();
        if (BUILT_INS.has(key) || key === "record" || key.startsWith("record.") || key === "event" || key.startsWith("event.") || ctx.labels.has(key)) continue;
        problem(ctx, "warn", step.id, `Step ${i + 1} uses “{${name.trim()}}”, which no step captures: it would go out as “{${name.trim()}}”`);
      }
    }
  }
  // A step with no route out (not an End) finishes the process as completed, which may not be what was meant.
  const inBranch = new Set();
  const mark = (id, seen = new Set()) => {
    const st = ctx.byId.get(id)?.step;
    if (!st || seen.has(id)) return;
    seen.add(id);
    inBranch.add(id);
    for (const nxt of st.type === "parallel" ? [st.next] : [st.next, st.otherwise, st.noAnswer, st.timeout, st.onError, ...(st.outcomes ?? []).map((o) => o.next), ...(st.routes ?? []).map((r) => r.next)]) if (nxt && nxt !== JOIN) mark(nxt, seen);
  };
  for (const st of s.steps) if (st.type === "parallel") st.branches.forEach((b) => mark(b));
  for (const [i, st] of s.steps.entries()) {
    if (st.type === "end" || inBranch.has(st.id)) continue;
    const out = st.type === "call" ? [...(st.outcomes ?? []).map((o) => o.next), st.noAnswer] : st.type === "decide" ? (st.routes ?? []).map((r) => r.next) : [st.next];
    if (!out.some(Boolean)) problem(ctx, "info", st.id, `Step ${i + 1} is a dead end: the process stops there as completed. Add an End step to say how it ends`);
  }
  // People who cannot be reached, and time limits nobody would hear about.
  for (const [i, st] of s.steps.entries()) {
    const key = st.type === "call" ? st.contact : ["email", "sms", "whatsapp"].includes(st.type) ? st.to : st.type === "human" && !st.assignee ? st.to : null;
    if (key && !partyOf(key, ctx)) problem(ctx, "error", st.id, `Step ${i + 1}: “${key}” is not in the contacts: nobody would be reached`);
    if (st.sla && !slaTarget(st.sla.escalateTo)) problem(ctx, "error", st.id, `Step ${i + 1}: the time limit escalates to “${st.sla.escalateTo}”, who is not in the contacts or agents`);
  }
}

// ---------- the run ----------

async function run(s, options) {
  // What a sub-process captures is known to the steps after it, as the engine hands it over.
  const childLabels = s.steps
    .filter((step) => step.type === "subprocess")
    .flatMap((step) => {
      const child = designer.scenario(String(step.scenario ?? "")) ?? designer.editionScenarios().find((x) => x.name.toLowerCase() === String(step.scenario ?? "").toLowerCase());
      return child ? child.steps.flatMap((x) => capturedLabels(x)) : [];
    });
  const ctx = {
    s,
    options,
    depth: options.depth ?? 0,
    chain: options.chain ?? [s.id],
    byId: new Map(s.steps.map((step, i) => [step.id, { step, n: i + 1 }])),
    labels: new Set([...s.steps.flatMap((step) => [...capturedLabels(step), ...(step.type === "record" && RECORD_ACTIONS[step.record?.action] ? [RECORD_ACTIONS[step.record.action].capture] : [])]), ...childLabels, ...(s.known ?? []), ...Object.keys(options.handed ?? {})].map((l) => String(l).toLowerCase())),
    answers: {},
    picked: {},
    items: [],
    problems: [],
    visits: {},
    seq: 0,
    decisions: 0,
    cast: { agents: new Map(), people: new Map(), partners: new Map(), customers: new Map() },
    counts: { messages: 0, calls: 0, writes: 0, approvals: 0, waits: 0, escalations: 0, subprocesses: 0, branches: 0 },
    ai: options.ai,
    aiValues: options.aiValues ?? {},
    start: options.start ?? hotelClock.minutes(),
    guestName: options.guestName ?? null,
    recordName: options.recordName ?? null,
    event: options.event ?? null,
    lastContact: null,
    lastOutcome: null,
  };
  for (const [k, v] of Object.entries(options.handed ?? {})) ctx.answers[k.toLowerCase()] = { label: k, value: v, at: 0, by: null };
  if (ctx.ai && !options.aiValues) ctx.aiValues = await aiValues(ctx);
  castOf(ctx, agentActor(s.leadAgent));
  staticProblems(ctx, options.warnings ?? []);
  const { t, ended } = await walk(ctx, s.steps[0]?.id, 0, null);
  const items = [...ctx.items].sort((a, b) => a.at - b.at || a.seq - b.seq);
  const cast = Object.fromEntries(Object.entries(ctx.cast).map(([k, m]) => [k, [...m.values()]]));
  return {
    minutes: round(t),
    steps: items,
    end: ended ?? { status: "completed", summary: "Completed" },
    problems: ctx.problems.sort((a, b) => ["error", "warn", "info"].indexOf(a.severity) - ["error", "warn", "info"].indexOf(b.severity) || (a.n ?? 99) - (b.n ?? 99)),
    cast,
    answers: ctx.answers,
    summary: { steps: items.filter((x) => x.type !== "sla").length, messages: ctx.counts.messages, calls: ctx.counts.calls, writes: ctx.counts.writes, people: cast.people.length, partners: cast.partners.length, customers: cast.customers.length, agents: cast.agents.length, approvals: ctx.counts.approvals, waits: ctx.counts.waits, escalations: ctx.counts.escalations, subprocesses: ctx.counts.subprocesses, branches: ctx.counts.branches },
  };
}

/**
 * A safe test run of a process: a draft (`scenario`) or a saved one (`scenarioId`). Returns the simulated timeline and
 * the problems found; a process that does not pass the Designer's checks returns its errors as problems, with no walk.
 * Nothing is sent, nobody is called and nothing is written.
 */
export async function testRun({ scenario = null, scenarioId = null, recordId = null, guestId = null, ai = true } = {}) {
  let input = scenario;
  if (!input && scenarioId) {
    input = designer.scenario(String(scenarioId).slice(0, 40));
    if (!input) throw fail(404, "That process is not saved");
  }
  if (!input || typeof input !== "object" || !Array.isArray(input.steps)) throw fail(400, "Open a process to test-run");
  const id = SCENARIO_ID.test(String(input.id ?? "")) ? input.id : "SC-000000";
  let s;
  let warnings = [];
  try {
    ({ scenario: s, warnings } = checkScenario(input, id));
  } catch (error) {
    if (!error.errors) throw error;
    const problems = error.errors.map((message) => {
      const n = Number(/^Step (\d+)/.exec(message)?.[1]) || null;
      return { severity: "error", step: n ? (input.steps[n - 1]?.id ?? null) : null, n, message };
    });
    return { ok: false, id, name: String(input.name ?? ""), minutes: 0, steps: [], problems, errors: error.errors, summary: { steps: 0, messages: 0, calls: 0, writes: 0, people: 0, partners: 0, customers: 0, agents: 0, approvals: 0, waits: 0, escalations: 0, subprocesses: 0, branches: 0 }, cast: { agents: [], people: [], partners: [], customers: [] }, end: null, simulated: true };
  }
  const useAi = ai !== false && Boolean(config.chat.deployment);
  const start = hotelClock.minutes();
  const guest = s.subject.type === "guest" ? crm.get(String(guestId ?? s.subject.guestId ?? "")) : null;
  // A process an event starts is about that event: {record.<field>} reads its data, {event} is its summary.
  const event = s.trigger.type === "event" ? `${s.trigger.events.join(" or ")} event` : null;
  const r = await run(s, { ai: useAi, warnings, start, guestName: guest?.fullName ?? null, recordName: event ? `the ${event}` : s.subject.type === "record" ? String(recordId ?? s.subject.recordId ?? "").slice(0, 60) || null : null, event });
  return {
    ok: true,
    id,
    name: s.name,
    simulated: true,
    ai: useAi,
    trigger: triggerText(s.trigger, s.industry ?? industry.active().id),
    startClock: hhmm(start),
    endClock: hhmm(start + r.minutes),
    minutes: r.minutes,
    steps: r.steps,
    problems: r.problems,
    end: r.end,
    summary: { ...r.summary, minutes: r.minutes },
    cast: r.cast,
  };
}
