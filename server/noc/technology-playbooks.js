// The CTO's playbooks (Network today › Technology & resilience): each starts a real mission of the AI workforce with
// QNBN's people, its partners' agents and its clients, filled with the live facts of what it was started for. Found by
// the NOC registry like the other *-playbooks.js files and started through server/noc/workforce.js.
// Agents are named by their role keys and the specialists' refs (aya, basel, lina, ziad, rania), contacts by the pack's
// keys (c_…): the workforce maps them to the running app's keys before the Designer checks the scenario.
import { NETWORK } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { CLIENTS, DAY, H } from "../qnbn-data.js";
import { TELECOM } from "../industry-telecom.js";
import { cachedTechnology, technologyView } from "./technology.js";
import { CTO_PLAYBOOKS, dohaMidnightOf, MITIGATIONS, placeOf } from "./technology-workforce.js";

const SEGMENT = Object.assign(Object.create(null), Object.fromEntries(NETWORK.segments.map((s) => [s.id, s])));
const SITE = Object.assign(Object.create(null), Object.fromEntries(NETWORK.sites.map((s) => [s.id, s])));
const CIRCUIT = Object.assign(Object.create(null), Object.fromEntries(NETWORK.circuits.map((c) => [c.id, c])));
// The clients QNBN can write to: those whose representative the pack brings as a contact.
const PACK_CONTACTS = new Set((TELECOM.contacts ?? []).map((c) => c.key));
const CLIENT = Object.assign(Object.create(null), Object.fromEntries(CLIENTS.filter((c) => PACK_CONTACTS.has(c.contact)).map((c) => [c.id, c])));
const CLIENT_BY_NAME = Object.assign(Object.create(null), Object.fromEntries(Object.values(CLIENT).map((c) => [c.name, c])));
const PARTNER_NAME = { "VND-GFW": "Gulf FiberWorks", "VND-AWC": "Al Waab Civil Contracting", "VND-AKC": "Al Khor Civil & Ducting", "VND-GMS": "Gulf MEP Services" };
const DRIVERS = Object.keys(MITIGATIONS);
const SIGN = "QNBN Service Desk (24/7) · 800 7626";
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const andList = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? ""));
const fail = (status, message) => Object.assign(new Error(message), { status });
const safe = (fn, fallback) => {
  try {
    return fn() ?? fallback;
  } catch {
    return fallback;
  }
};
const dayText = (t) => new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" });
const cableName = (id) => (SEGMENT[id] ? `${id} (${SEGMENT[id].name})` : id);

/** The first maintenance window (00:00–04:00) at least `hours` from now: urgent preventive works give clients 48 hours. */
export function windowAfter(now, hours = 48) {
  const t = now + hours * H;
  const morning = dohaMidnightOf(t) < t ? dohaMidnightOf(t) + DAY : dohaMidnightOf(t);
  return { start: morning, end: morning + 4 * H, label: `${dayText(morning)} 00:00–04:00` };
}

/** The clients that a fault on a cable would take down (else those riding it), most exposed first, with their contacts. */
function clientsOn(segment, limit = 2) {
  const impact = segment ? safe(() => qnbn.impactOf([segment]), null) : null;
  const list = impact?.clients ?? [];
  const down = list.filter((c) => c.down > 0);
  return (down.length ? down : list)
    .map((c) => ({ ...CLIENT[c.id], down: c.down, critical: c.critical }))
    .filter((c) => c?.contact)
    .slice(0, limit);
}
const impactWords = (segment) => {
  const impact = segment ? safe(() => qnbn.impactOf([segment]), null) : null;
  if (!impact) return { down: 0, rerouted: 0, clients: 0, text: "" };
  return { down: impact.services.down, rerouted: impact.services.rerouted, clients: impact.clients.length, text: `${plural(impact.services.down, "service")} on it have no diverse route (${plural(impact.clients.filter((c) => c.down).length, "client")}); ${plural(impact.services.rerouted, "protected service")} move to their other path` };
};

/** A linear scenario: the main steps in order, each going to the next; `otherwise: "<end>"` goes to that named end. */
function linear(main, ends) {
  const ids = main.map((_, i) => `s${i + 1}`);
  const names = Object.keys(ends);
  const endId = Object.fromEntries(names.map((k, i) => [k, `s${main.length + i + 1}`]));
  const steps = main.map((s, i) => {
    const { otherwise, ...step } = s;
    return { ...step, id: ids[i], next: ids[i + 1] ?? endId[names[0]], ...(otherwise ? { otherwise: endId[otherwise] } : {}) };
  });
  for (const k of names) steps.push({ id: endId[k], type: "end", ...ends[k] });
  return steps;
}
const scenario = ({ name, description, lead, steps }) => ({ name: clip(name, 80), description: clip(description, 400), leadAgent: lead, trigger: { type: "manual" }, subject: { type: "none" }, industry: "telecom", steps });
const email = (agent, to, subject, message) => ({ type: "email", agent, to, subject: clip(subject, 120), message: String(message ?? "").slice(0, 1500) });
const task = (agent, title, detail) => ({ type: "task", agent, title: clip(title, 80), detail: clip(detail, 400) });
const record = (agent, title, detail) => ({ type: "d365", agent, title: clip(title, 120), detail: clip(detail, 800) });
const ask = (agent, partner, title, message, capture) => ({ type: "partner", agent, partner, title: clip(title, 100), message: clip(message, 1500), capture });
const signOff = (agent, title, detail, otherwise = "declined") => ({ type: "approval", agent, op: "handoff.start", signOff: true, title: clip(title, 120), detail: clip(detail, 400), otherwise });
const spend = (agent, title, amount, detail, otherwise = "declined") => ({ type: "approval", agent, op: "po.approve", amount: Math.round(amount), signOff: false, title: clip(title, 120), detail: clip(detail, 400), otherwise });
const notice = (client, subject, body, agent = "rania") => email(agent, client.contact, subject, `Dear {recipient},\n\n${body}\n\n{agent}, ${SIGN}`);

/** The CTO's view to build from: the caller's (tests), else the live one (cached for a few seconds). */
async function viewOf(ctx) {
  return ctx?.view ?? (await technologyView({ now: ctx?.now ?? Date.now() }));
}
const driverOf = (t, id) => t.risk?.drivers?.find((d) => d.id === id) ?? null;
const meta = (id) => CTO_PLAYBOOKS[id];

// ---------- the network risk drivers, handed to the AI workforce ----------
/** The cable a driver's top evidence sits on: a cable, a closure's cable, or the cable named in it. */
function cableOf(items = []) {
  for (const i of items) {
    if (SEGMENT[i.id]) return i.id;
    const closure = NETWORK.closures.find((c) => c.id === i.id);
    if (closure) return closure.segment;
    const named = NETWORK.segments.find((s) => `${i.label} ${i.detail}`.includes(s.id));
    if (named) return named.id;
  }
  return null;
}

function fibreMission(t, now, item = null) {
  const d = driverOf(t, "fibre");
  const items = item ? [{ id: item.segment ?? item.id, label: item.title, detail: [item.asset, item.recommendation].filter(Boolean).join(" · ") }] : (d?.items ?? []).filter((i) => i.id !== "recent").slice(0, 3);
  const cable = (item?.segment ?? cableOf(items)) || cableOf(t.fixes?.items?.map((x) => ({ id: x.segment ?? "", label: x.title, detail: "" })) ?? []) || "WB-MS-01";
  // A fault likely within two days cannot wait for 48 hours' notice: the next window, as an urgent change.
  const urgent = item ? item.daysToFailure != null && item.daysToFailure < 2 : items.some((i) => i.tone === "bad");
  const window = urgent ? (item?.window ? { label: item.window } : windowAfter(now, 0)) : windowAfter(now);
  const impact = impactWords(cable);
  const clients = clientsOn(cable, 2);
  const what = items.length ? items.map((i) => i.label).join("; ") : `Loss rising on ${cable}`;
  const fix = item?.recommendation ?? "re-splice the high-loss fibres and reseal the closure";
  const main = [
    task("aya", `Confirm the degrading fibres on ${cable}`, `${what}. ${cableName(cable)}: ${impact.text || "no client service rides it without protection"}.`),
    ask("ziad", "gulf-fiberworks", `Book Gulf FiberWorks for ${window.label}`, `QNBN needs a splicing crew on ${cableName(cable)} in the maintenance window ${window.label}: ${fix}. Please confirm the crew, the work order number and the price at the framework rates.`, "Gulf FiberWorks booking"),
    signOff("operations", `Approve the ${urgent ? "urgent " : ""}preventive change on ${cable} (${window.label})`, `${urgent ? "Short notice: a hard fault is likely before 48 hours' notice runs out. " : ""}${impact.text || "Protected services only"}. Gulf FiberWorks: {Gulf FiberWorks booking}`),
    ...clients.map((c) => notice(c, `${urgent ? "Urgent" : "Planned"} preventive works on ${cable}: ${window.label}`, `QNBN's fibre monitoring shows a fault developing on ${cable} (${SEGMENT[cable]?.name ?? cable}). To prevent an unplanned outage, our maintenance contractor will repair it in the maintenance window ${window.label}.${urgent ? " This is urgent preventive work, so we are giving you as much notice as we can." : ""}\n\nYour circuits on this cable that have no diverse route may be interrupted for up to 2 hours in that window; protected circuits move to their diverse route. Please reply within 24 hours if this clashes with critical activity and we will propose another window.`)),
    record("operations", `Preventive repair on ${cable}: ${window.label}`, `Predicted failure: ${what}. Gulf FiberWorks: {Gulf FiberWorks booking}. ${plural(clients.length, "client")} told ahead of the window.`),
  ];
  return scenario({
    name: `${item ? "Fix before it fails" : "Degrading fibre"}: ${cable}, ${window.label}`,
    description: `Aya confirms the degrading fibre on ${cable}, Ziad books Gulf FiberWorks over A2A for ${window.label}, the duty NOC manager approves the urgent change and Rania tells the clients on the cable.`,
    lead: "aya",
    steps: linear(main, { done: { status: "completed", summary: `${cable} booked for repair in ${window.label} before it fails · ${plural(clients.length, "client")} told` }, declined: { status: "needs_attention", summary: `The urgent change on ${cable} was not approved: agree another window with the duty NOC manager` } }),
  });
}

function spofMission(t) {
  const decision = t.decisions?.items?.find((x) => x.kind === "diverse") ?? null;
  const ranked = t.resilience?.ranked?.[0] ?? null;
  const circuitId = decision?.ref ?? ranked?.id ?? t.resilience?.named?.[0]?.id ?? null;
  const circuit = CIRCUIT[circuitId] ?? null;
  const clientName = circuit?.client ?? ranked?.client ?? decision?.title?.split(" · ")[1] ?? "the client";
  const byContact = circuit && PACK_CONTACTS.has(circuit.contact) ? { contact: circuit.contact } : null;
  const client = byContact ?? CLIENT_BY_NAME[clientName] ?? null;
  const cable = t.resilience?.cables?.[0]?.segment ?? ranked?.segment ?? null;
  const where = circuitId ? `${circuitId} (${clientName})` : `the critical services on ${cable ?? "one cable"}`;
  const route = decision ? decision.case.join(" ") : `A diverse route that shares no cable, duct or central office with ${cable ?? "the main path"}, on QNBN's existing cables where it can.`;
  const monthly = circuit?.monthlyQar ?? null;
  const main = [
    task("frontoffice", `Design the diverse route for ${circuitId ?? cable ?? "the exposed circuit"}`, `${t.risk?.drivers?.find((d) => d.id === "spof")?.headline ?? ""} ${route}`),
    task("finance", "Price it from the CRA-approved tariff", monthly ? `A second connection on the same tariff: about ${qar(monthly)} a month for ${clientName}; ${decision ? `capex ${qar(decision.capexQar)}, payback ${decision.paybackMonths} months` : "no capex where existing cables carry it"}.` : `A second connection on the same tariff, quoted with the main route's band.`),
    ...(client?.contact ? [email("lina", client.contact, `A diverse route for ${circuitId ?? "your critical circuit"}`, `Dear {recipient},\n\nYour circuit ${circuitId ?? ""} runs on a single path today: one cut on ${cable ?? "the shared cable"} would take it down. QNBN can give it a diverse route that shares no cable or duct with the main path.\n\n${route}\n\nPrice: a second connection on QNBN's CRA-approved tariff${monthly ? `, about ${qar(monthly)} a month` : ""}. Your account manager will call you to agree the dates.\n\n{agent}, Wholesale & Enterprise Sales, QNBN`)] : []),
    email("lina", "c_account_manager", `Follow up: diverse route offer for ${clientName}`, `Dear {recipient},\n\nI have offered ${clientName} a diverse route for ${where}. ${route}\n\nPlease call them this week to agree the order.\n\n{agent}, Wholesale & Enterprise Sales`),
    record("lina", `Opportunity: diverse route for ${clientName}${circuitId ? ` (${circuitId})` : ""}`, `${route}${monthly ? ` About ${qar(monthly)} a month on the tariff.` : ""}`),
  ];
  return scenario({
    name: `Single point of failure: diverse route for ${circuitId ?? clientName}`,
    description: `Reem designs the diverse route for ${where}, Amira prices it, Lina offers it to ${clientName} and the key account manager follows up.`,
    lead: "frontoffice",
    steps: linear(main, { done: { status: "completed", summary: `Diverse route offered to ${clientName} · the key account manager follows up` } }),
  });
}

function ageingMission(t) {
  const worst = t.ages?.worst?.[0] ?? null;
  const cable = worst?.id ?? "LUS-KH-01";
  const closures = Math.max(1, Math.min(12, worst?.oldClosures || 4));
  const cost = closures * 1600;
  const main = [
    task("aya", "Rank the oldest closures by the circuits they carry", (t.ages?.worst ?? []).slice(0, 3).map((c) => `${c.id} laid ${c.year}: ${c.oldClosures} of ${c.closures} closures not re-entered for 10+ years`).join("; ") || `${cable}: the oldest closures`),
    ask("ziad", "gulf-fiberworks", `Plan the closure re-entries on ${cable}`, `QNBN plans to re-enter and reseal ${plural(closures, "splice closure")} on ${cableName(cable)} not re-entered for ten years or more: one a night in the 00:00–05:00 window from next week (new gaskets, desiccant and a pressure test). Which crews and nights can you offer, and your price per closure?`, "Gulf FiberWorks plan"),
    task("finance", "Price the re-entry programme", `${plural(closures, "closure")} × QAR 1,600 (re-entry, reseal, gaskets, desiccant and test) = ${qar(cost)}.`),
    spend("ziad", `Raise the work order for ${plural(closures, "closure re-entry", "closure re-entries")} on ${cable}`, cost, `Gulf FiberWorks: {Gulf FiberWorks plan}`),
    record("aya", `Closure re-entry programme on ${cable}`, `${plural(closures, "closure")} re-entered one a night with Gulf FiberWorks: {Gulf FiberWorks plan}. ${qar(cost)}.`),
  ];
  return scenario({
    name: `Ageing plant: closure re-entries on ${cable}`,
    description: `Aya ranks the oldest closures on ${cable}, Ziad books Gulf FiberWorks over A2A for the re-entries, Amira prices the programme and Ziad raises the work order within his limit.`,
    lead: "aya",
    steps: linear(main, { done: { status: "completed", summary: `${plural(closures, "closure")} on ${cable} booked for re-entry · ${qar(cost)}` }, declined: { status: "needs_attention", summary: "The work order was not approved: a person decides the re-entry programme" } }),
  });
}

function diggingMission(t, item = null) {
  const d = driverOf(t, "digging");
  const permits = safe(() => qnbn.permits(), []);
  const ids = item ? [] : (d?.items ?? []).map((i) => i.id);
  const permit = permits.find((p) => ids.includes(p.id)) ?? (item ? permits.filter((p) => p.segment === item.segment && p.state !== "closed").sort((a, b) => (a.distanceM ?? 99) - (b.distanceM ?? 99))[0] : null) ?? permits.filter((p) => p.state === "active").sort((a, b) => (b.risk ?? 0) - (a.risk ?? 0))[0] ?? null;
  const cable = permit?.segment ?? item?.segment ?? cableOf(d?.items ?? []) ?? "LUS-WB-02";
  const where = permit ? `km ${permit.km} of ${cable}` : cable;
  const list = item ? [`${item.title}`] : (d?.items ?? []).slice(0, 3).map((i) => `${i.label} (${i.detail})`);
  const main = [
    task("basel", `Check the dig permits near ${cable}`, list.join("; ") || `The works near ${cable}`),
    ask("basel", "ashghal-permits", `Ask Ashghal's agent about ${permit?.id ?? `the works near ${cable}`}`, permit ? `Permit ${permit.id} (${permit.holder}: ${permit.project}) is ${permit.distanceM} m from QNBN's ${cableName(cable)} duct at km ${permit.km}. Please confirm the dates of the works and remind the permit holder: hand-dig within 2 m of the duct and call QNBN's NOC before any mechanical excavation.` : `Which excavation permits are active or coming near QNBN's ${cableName(cable)} duct, and how close do the works come to it?`, "Ashghal reply"),
    email("basel", "c_ashghal_engineer", `QNBN duct near ${permit?.id ?? cable}: hand-dig zone at ${where}`, `Dear {recipient},\n\nQNBN's ${cableName(cable)} trunk runs ${permit ? `${permit.distanceM} m from the works under permit ${permit.id} (${permit.project})` : "close to the works on your project"}. Please make sure the contractor hand-digs within 2 m of our duct and calls the QNBN NOC (24/7) before any mechanical excavation; our field engineer will mark the duct on site.\n\nYour permits agent replied: {Ashghal reply}\n\n{agent}, Permits & Third-Party Damage, QNBN`),
    task("transport", "Send a field engineer to watch the closest works", `Khalid Al-Marri (duty field engineer) to ${where} at the start of the works with the duct drawings, to mark the duct and watch the excavator.`),
    record("basel", `Third-party works watch: ${permit?.id ?? cable} near ${cable}`, `${list[0] ?? ""}. Ashghal: {Ashghal reply}. Field engineer on site to mark the duct.`),
  ];
  return scenario({
    name: `Digging near ${cable}: ${permit?.id ?? "works watch"}`,
    description: `Basel checks the permits near ${cable} with Ashghal's agent over A2A, asks Ashghal's engineer for hand-digging near the duct and Karim sends a field engineer to watch the works.`,
    lead: "basel",
    steps: linear(main, { done: { status: "completed", summary: `Works near ${cable} watched: Ashghal told, the duct marked on site` } }),
  });
}

function plantMission(t, item = null, now = Date.now()) {
  const d = driverOf(t, "plant");
  const fix = item ?? t.fixes?.items?.find((x) => x.site) ?? null;
  const site = fix?.site ?? placeOf({ entity: { kind: "plant" }, asset: d?.items?.[0]?.label ?? "", title: "" }).site ?? "CO-WB";
  const siteName = SITE[site]?.name ?? "West Bay CO";
  const asset = fix?.asset ?? d?.items?.[0]?.label ?? `${siteName} power and cooling`;
  const window = fix?.window ?? windowAfter(now, 24).label;
  const what = fix?.recommendation ?? d?.items?.[0]?.detail ?? "the quarterly check of the generators, UPS and cooling";
  const cost = fix?.jobCostQar ?? 3500;
  const main = [
    task("aya", `Read ${siteName}'s plant`, (d?.items ?? []).slice(0, 3).map((i) => `${i.label}${i.detail ? ` (${i.detail})` : ""}`).join("; ") || `${siteName}: every plant asset within its baseline; ${what}`),
    ask("ziad", "kahramaa-grid", `Check the mains at ${siteName} with Kahramaa's agent`, `QNBN plans maintenance on the power and cooling plant at ${siteName} (${window}). Is any planned or unplanned mains outage expected there in that window?`, "Kahramaa reply"),
    email("ziad", "c_mep_contractor", `Work order: ${clip(asset, 60)} at ${siteName}, ${window}`, `Dear {recipient},\n\nPlease send an engineer to ${siteName} for ${clip(asset, 120)}: ${what}. Window: ${window}.\n\nKahramaa's grid agent says: {Kahramaa reply}\n\nThe central office facilities team will escort your engineer. Please confirm the engineer's name and arrival time.\n\n{agent}, Supply Chain & Partners, QNBN`),
    spend("ziad", `Approve the work order for Gulf MEP Services (${qar(cost)})`, cost, `${clip(asset, 120)} at ${siteName}, ${window}`),
    email("operations", "c_co_facilities", `Escorted access for Gulf MEP Services: ${siteName}, ${window}`, `Dear {recipient},\n\nGulf MEP Services will work on ${clip(asset, 120)} at ${siteName} in ${window}: ${what}. Please arrange the escort and the permit to work; I will watch the plant's readings during the work.\n\n{agent}, NOC Incident Agent`),
    record("operations", `Preventive plant work at ${siteName}: ${clip(asset, 70)}`, `${what}. Gulf MEP Services, ${window}, ${qar(cost)}. Kahramaa: {Kahramaa reply}`),
  ];
  return scenario({
    name: `${item ? "Fix before it fails" : "Central office plant"}: ${siteName}`,
    description: `Aya reads ${siteName}'s plant, Ziad checks the mains with Kahramaa's agent and books Gulf MEP Services within his limit, and the central office facilities team escorts the engineer.`,
    lead: "aya",
    steps: linear(main, { done: { status: "completed", summary: `Gulf MEP Services booked at ${siteName} for ${window}` }, declined: { status: "needs_attention", summary: "The work order was not approved: a person books Gulf MEP Services" } }),
  });
}

function cyberMission(t) {
  const d = driverOf(t, "cyber");
  const alert = d?.items?.[0] ?? null;
  const due = (t.security?.ncsaDue ?? 0) > 0;
  const list = (d?.items ?? []).slice(0, 3).map((i) => `${i.label} (${i.detail})`);
  const main = [
    task("it", "Review the open alerts with the SOC", list.join("; ") || "No open cyber alert: a check of the week's containment with the SOC"),
    email("it", "c_soc_analyst", `Contain: ${clip(alert?.label ?? "the open alerts", 90)}`, `Dear {recipient},\n\nPlease contain ${alert ? `“${alert.label}”` : "the open alerts"}: disable the account, isolate the host and keep the logs, then confirm the SOC ticket number to me.\n\n{agent}, Cyber & OSS Agent, QNBN`),
    signOff("it", `Contain ${clip(alert?.label ?? "the open alerts", 80)}`, "Disable the account, isolate the host and keep the logs: the duty NOC manager decides."),
    ...(due ? [email("it", "c_ncsa", `Incident report: ${clip(alert?.label ?? "a cyber incident at QNBN", 90)}`, `Dear {recipient},\n\nQNBN reports a cyber incident: ${alert ? `“${alert.label}”` : "an incident on our management network"}. It has been contained (the account disabled, the host isolated, the logs kept). No client's fibre service was affected: QNBN's network is passive. We will send the full report within the national timeline.\n\n{agent}, Cyber & OSS Agent, QNBN`)] : []),
    record("it", `Security incident contained: ${clip(alert?.label ?? "open alerts", 80)}`, `${list[0] ?? ""}. Contained with the SOC shift lead${due ? "; NCSA report filed" : ""}.`),
  ];
  const open = (d?.items ?? []).length;
  return scenario({
    name: open ? `Cyber: ${plural(open, "open alert")} contained with the SOC` : "Cyber: the week's containment checked with the SOC",
    description: `Sam contains ${alert ? `“${clip(alert.label, 120)}”` : "the open alerts"} with the SOC shift lead, the duty NOC manager approves the containment${due ? " and Sam files the NCSA report" : ""}.`,
    lead: "it",
    steps: linear(main, { done: { status: "completed", summary: `Contained with the SOC${due ? " · NCSA report filed" : ""}` }, declined: { status: "needs_attention", summary: "The containment was not approved: the SOC shift lead keeps watching" } }),
  });
}

const MITIGATE = { fibre: (t, now) => fibreMission(t, now), spof: (t) => spofMission(t), ageing: (t) => ageingMission(t), digging: (t) => diggingMission(t), plant: (t, now) => plantMission(t, null, now), cyber: (t) => cyberMission(t) };

// ---------- the CTO's own reviews and decisions ----------
function riskReview(t, now) {
  const top = (t.risk?.drivers ?? []).slice(0, 3);
  const spofClients = (t.resilience?.cables?.[0]?.topClients ?? []).slice(0, 3);
  const main = [
    task("aya", `Read this week's network risk: ${t.risk?.score ?? "–"} (${t.risk?.band ?? "–"})`, top.map((d) => `${d.label} +${d.points}: ${d.headline}`).join(" · ")),
    task("finance", "Price the exposure", [t.fixes?.totals ? `${qar(t.fixes.totals.avoidedQar)} of failure cost avoided by fixing ${plural(t.fixes.totals.predicted, "predicted failure")} first` : null, t.decisions?.totals ? `${qar(t.decisions.totals.capexQar)} of capex waiting for the CTO against ${qar(t.decisions.totals.revenueAtRiskQar)} of revenue at risk` : null, t.work?.totals ? `${Math.round(t.work.totals.week.hours)} engineer-hours given back this week` : null].filter(Boolean).join(" · ") || "The exposure on the week's risks"),
    ask("basel", "ashghal-permits", "Ask Ashghal's agent about this week's digging", "Which excavation permits near QNBN's trunks start this week, and which of them come within 15 m of a duct?", "Ashghal permits"),
    ask("ziad", "gulf-fiberworks", "Ask Gulf FiberWorks' agent about the crews", "Which splicing crews can QNBN have in the maintenance windows this week, and where are they based?", "Gulf FiberWorks crews"),
    signOff("operations", "Agree this week's risk actions", top.map((d) => `${d.label}: ${d.mitigation?.story?.map((s) => `${s.name} ${s.does}`).join(", then ") ?? "watch"}`).join(" · ")),
    email("rania", "c_noc_manager", `Weekly network risk review: index ${t.risk?.score ?? "–"} (${t.risk?.band ?? "–"})`, `Dear {recipient},\n\nThis week's network risk index is ${t.risk?.score ?? "–"} (${t.risk?.band ?? "–"}). What drives it:\n${top.map((d) => `- ${d.label} (+${d.points}): ${d.headline}`).join("\n")}\n\nDigging this week (Ashghal): {Ashghal permits}\nCrews this week (Gulf FiberWorks): {Gulf FiberWorks crews}\n\nEach driver is with the AI workforce; the decisions waiting for the CTO are on the Technology tab.\n\n{agent}, QNBN NOC`),
    email("rania", "c_account_manager", "Client-facing risks this week", `Dear {recipient},\n\nThe clients most exposed this week${spofClients.length ? ` are ${andList(spofClients)}` : ""}: their critical services ride a cable with no other way round it. Lina is preparing diverse-route offers; please plan the calls with them.\n\n{agent}, QNBN NOC`),
    record("aya", `Weekly network risk review: index ${t.risk?.score ?? "–"}`, `${top.map((d) => `${d.label} +${d.points}`).join("; ")}. Ashghal: {Ashghal permits}. Gulf FiberWorks: {Gulf FiberWorks crews}.`),
  ];
  return scenario({
    name: `Weekly network risk review · ${dayText(now)}`,
    description: meta("cto.risk-review").describe,
    lead: "aya",
    steps: linear(main, { done: { status: "completed", summary: `Risk review agreed: index ${t.risk?.score ?? "–"} (${t.risk?.band ?? "–"}) · ${plural(top.length, "driver")} handed to the AI workforce` }, declined: { status: "needs_attention", summary: "The duty NOC manager did not agree the actions: review them with the CTO" } }),
  });
}

/**
 * The five biggest risks across the drivers: each driver's points shared among its evidence by what each item adds (at
 * most two per driver, so one noisy driver does not take every place), each with the step that starts its fix.
 */
export function topRisks(t, limit = 5) {
  const all = [];
  for (const d of t.risk?.drivers ?? []) {
    if (!(d.points > 0)) continue;
    const items = (d.items ?? []).filter((i) => i.id !== "recent");
    const weights = items.map((i) => (Number.isFinite(Number(i.points)) && Number(i.points) > 0 ? Number(i.points) : 1));
    const total = weights.reduce((s, w) => s + w, 0) || 1;
    items.slice(0, 2).forEach((item, k) => all.push({ driver: d.id, item, rank: (d.points * weights[k]) / total }));
  }
  return all.sort((a, b) => b.rank - a.rank).slice(0, limit);
}
function fixStep({ driver, item }) {
  const cable = cableOf([item]);
  if (driver === "fibre") return ask("ziad", "gulf-fiberworks", `Book a crew for ${clip(item.label, 60)}`, `QNBN needs a splicing crew for ${item.label} (${item.detail}) in a maintenance window this week. Please confirm the crew, the night and the work order number.`, `Crew for ${clip(item.id, 20)}`);
  if (driver === "digging") return ask("basel", "ashghal-permits", `Check ${clip(item.id, 30)} with Ashghal's agent`, `${item.label} (${item.detail}). Please confirm the works' dates and remind the holder to hand-dig within 2 m of QNBN's duct.`, `Ashghal on ${clip(item.id, 20)}`);
  if (driver === "plant") return email("ziad", "c_mep_contractor", `Work order: ${clip(item.label, 80)}`, `Dear {recipient},\n\nPlease plan the work on ${item.label} (${item.detail}) this week and confirm the engineer and the window.\n\n{agent}, Supply Chain & Partners, QNBN`);
  if (driver === "cyber") return email("it", "c_soc_analyst", `Contain: ${clip(item.label, 90)}`, `Dear {recipient},\n\nPlease contain “${item.label}” (${item.detail}) and confirm the SOC ticket.\n\n{agent}, Cyber & OSS Agent, QNBN`);
  if (driver === "spof") return task("lina", `Prepare the diverse-route offer: ${clip(item.label, 50)}`, `${item.label}: ${item.detail}. A second connection on the tariff, on a route that shares nothing with the main path.`);
  return task("aya", `Add ${cable ?? clip(item.id, 20)} to the re-entry programme`, `${item.label}: ${item.detail}.`);
}
function topFixes(t) {
  const top = topRisks(t);
  const jobs = (t.fixes?.items ?? []).slice(0, 5);
  const cost = jobs.reduce((s, x) => s + (x.jobCostQar ?? 0), 0);
  const main = [
    task("aya", "Rank the five biggest risks", top.map((x, i) => `${i + 1}. ${x.item.label}`).join(" · ") || "Nothing adds to the risk now"),
    ...top.map(fixStep),
    task("finance", "Price the plan", `${plural(top.length, "fix", "fixes")}${cost ? `; the planned jobs come to about ${qar(cost)}` : ""}${t.fixes?.totals?.avoidedQar ? ` against ${qar(t.fixes.totals.avoidedQar)} of failure cost avoided` : ""}.`),
    signOff("operations", "Approve the plan for the top five risks", top.map((x) => clip(x.item.label, 70)).join(" · ")),
    email("rania", "c_account_manager", "The fixes planned for the top five risks", `Dear {recipient},\n\nThe AI workforce is fixing the five biggest network risks this week:\n${top.map((x, i) => `${i + 1}. ${x.item.label}`).join("\n")}\n\nThe clients concerned are told before any work touches their circuits.\n\n{agent}, QNBN NOC`),
    record("aya", "Fixes for the top five risks", top.map((x) => x.item.label).join("; ")),
  ];
  return scenario({ name: "Fixes for the top five network risks", description: meta("cto.top5-fixes").describe, lead: "aya", steps: linear(main, { done: { status: "completed", summary: `${plural(top.length, "fix", "fixes")} in hand for the top risks` }, declined: { status: "needs_attention", summary: "The plan was not approved: review it with the duty NOC manager" } }) });
}

/** A cable's capacity facts for the capex case: the decision's when it is one, else Network planning › Capacity's. */
async function capacityFacts(t, cable) {
  const decision = t.decisions?.items?.find((x) => x.kind === "capacity" && x.ref === cable) ?? null;
  let detail = null;
  try {
    const cap = await import("./capacity.js");
    detail = cap.cableDetail(cap.liveCapacity(), cable);
  } catch {
    detail = null;
  }
  return { decision, detail };
}
async function capexCase(t, cable) {
  const seg = SEGMENT[cable];
  if (!seg) throw fail(404, `No cable ${clip(cable, 30)} on QNBN's network`);
  const { decision, detail } = await capacityFacts(t, cable);
  const f = detail?.fibres;
  const options = (detail?.upgrades ?? []).map((o) => `${o.title}: ${qar(o.capex.totalQar)}, ${o.leadTime.label.split(":")[0]}${o.recommended ? " (recommended)" : ""}`);
  const pick = detail?.upgrades?.find((o) => o.recommended) ?? null;
  const capex = decision?.capexQar ?? pick?.capex?.totalQar ?? null;
  const joints = NETWORK.closures.filter((c) => c.segment === cable).length;
  const main = [
    task("aya", `Measure ${cable}'s fill and growth`, f ? `${f.committed} of ${f.total} fibres committed (${Math.round(f.utilisation * 100)}%), ${f.spare} spare; ${detail.exhaustion?.label ?? "no exhaustion in sight"} at ${detail.growth?.monthlyNetAdds ?? 0} fibres a month.` : `${cableName(cable)}: ${seg.fibres} fibres over ${seg.lengthKm} km.`),
    task("lina", `List the orders and the operators' plans on ${cable}`, detail ? `${plural(detail.orders?.length ?? 0, "order")} and ${plural((detail.plans ?? []).reduce((s, p) => s + (p.sites ?? 0), 0), "planned 5G site")} ride the cable; ${qar(detail.revenue?.pipelineQar ?? 0)} of pipeline.` : `The orders and the operators' plans on ${cable}.`),
    task("frontoffice", "Compare the build options", options.join(" · ") || "Blow a new 288-fibre cable into a spare sub-duct, or build a new duct route."),
    ask("basel", "ashghal-permits", `Ask Ashghal's agent about the permits on ${cable}`, `QNBN plans works along ${cableName(cable)} (${seg.lengthKm} km) next quarter. Which road-opening permits would we need, and are any works or closures planned on that route?`, "Ashghal permits"),
    ask("ziad", "gulf-fiberworks", "Ask Gulf FiberWorks' agent for a price", `Please price blowing a new 288-fibre cable along ${cableName(cable)} (${seg.lengthKm} km) with jointing at ${plural(Math.max(1, joints), "closure")} and the bidirectional OTDR acceptance test, and give your earliest start.`, "Gulf FiberWorks quote"),
    task("finance", "Write the business case", decision ? decision.case.join(" ") : capex ? `Capex ${qar(capex)}; ${pick?.economics?.paybackMonths ? `payback ${pick.economics.paybackMonths} months` : "payback once the cable fills"}.` : `The business case for ${cable}.`),
    email("finance", "c_procurement", `Capex case for ${cable}${capex ? `: ${qar(capex)}` : ""}`, `Dear {recipient},\n\nThe capex case for ${cableName(cable)} is ready for the CTO${capex ? `: ${qar(capex)}` : ""}. ${decision ? decision.case.join(" ") : ""}\n\nGulf FiberWorks' price: {Gulf FiberWorks quote}\nAshghal: {Ashghal permits}\n\nPlease check it against the framework contract's remaining cap before the CTO decides.\n\n{agent}, SLA & Regulatory Agent, QNBN`),
    record("finance", `Capex case: ${cable}${capex ? ` (${qar(capex)})` : ""}`, `${decision ? decision.case.join(" ") : options.join(" · ")} Gulf FiberWorks: {Gulf FiberWorks quote}. Ashghal: {Ashghal permits}.`),
  ];
  return scenario({ name: `Capex case for ${cable}`, description: meta("cto.capex-case").describe, lead: "aya", steps: linear(main, { done: { status: "completed", summary: `Capex case for ${cable} ready${capex ? `: ${qar(capex)}` : ""} · with the CTO's decisions` } }) });
}

/** The clients to tell about an approved build: the circuit's client, or the cable's orders and planned operators. */
async function buildClients(decision) {
  if (decision.kind === "diverse") {
    const c = CIRCUIT[decision.ref];
    return c && PACK_CONTACTS.has(c.contact) ? [{ contact: c.contact, name: c.client }] : [];
  }
  try {
    const cap = await import("./capacity.js");
    const detail = cap.cableDetail(cap.liveCapacity(), decision.ref);
    const ids = [...new Set([...(detail?.orders ?? []).map((o) => o.client), ...(detail?.plans ?? []).map((p) => p.client)])];
    return ids.map((id) => CLIENT[id]).filter((c) => c?.contact).slice(0, 2);
  } catch {
    return [];
  }
}
async function approveBuild(t, args, ctx) {
  const id = `${args.kind}:${args.id}`;
  const d = t.decisions?.items?.find((x) => x.id === id);
  if (!d) throw fail(404, `${clip(args.id, 40)} is no longer waiting for a decision`);
  const now = ctx?.now ?? Date.now();
  const weeks = Number(/(\d+)\s*-\s*(\d+)\s*weeks/.exec(d.leadTime ?? "")?.[2] ?? 8);
  const ready = now + weeks * 7 * DAY;
  const clients = await buildClients(d);
  const route = d.kind === "capacity" ? cableName(d.ref) : `${d.ref} (${d.title.split(" · ")[1] ?? "the client"})`;
  const what = d.what ?? `${d.action.toLowerCase()} for ${route}`;
  const main = [
    task("finance", "Record the CTO's approval and the business case", `Approved by ${ctx?.by ?? "the CTO"} on ${dayText(now)}: ${d.case.join(" ")}`),
    email("ziad", "c_procurement", `Purchase order to raise: ${d.ref}, ${qar(d.capexQar)}`, `Dear {recipient},\n\nThe CTO approved ${what} (${qar(d.capexQar)}). Please raise the purchase order under Gulf FiberWorks' framework contract; I am booking the crews now.\n\nBusiness case (Amira): ${d.case.join(" ")}\n\n{agent}, Supply Chain & Partners, QNBN`),
    ask("ziad", "gulf-fiberworks", "Book Gulf FiberWorks for the build", `QNBN approved ${what}. Please reserve the crews for the build (${d.leadTime ?? "the coming weeks"}), confirm your earliest start and the work order number. The purchase order follows from QNBN procurement.`, "Gulf FiberWorks booking"),
    task("frontoffice", "Plan the build", `${d.action}: survey and design in week 1, permits from week 2, the works, jointing and the bidirectional OTDR acceptance test, ready for service by about ${dayText(ready)} (${d.leadTime ?? `${weeks} weeks`}).`),
    ask("basel", "ashghal-permits", "Apply for the permits with Ashghal's agent", `QNBN will build ${what}. Please open the road-opening permit application for the route and tell us of any works or closures planned on it.`, "Ashghal permit"),
    ...clients.map((c) => notice(c, d.kind === "capacity" ? `More fibre on ${d.ref}: ready by ${dayText(ready)}` : `A diverse route for ${d.ref}: ready by ${dayText(ready)}`, d.kind === "capacity" ? `QNBN has approved new capacity on ${cableName(d.ref)}: ${what}, ready for service by about ${dayText(ready)}. Your orders and plans on this route will be served from it; your account manager will confirm the dates.` : `QNBN has approved ${what}, ready by about ${dayText(ready)}. Once it is in service, a cut on the main path no longer takes your circuit down.`)),
    record("frontoffice", `Build approved: ${d.ref} (${qar(d.capexQar)})`, `${d.case.join(" ")} Gulf FiberWorks: {Gulf FiberWorks booking}. Ashghal: {Ashghal permit}. Ready by about ${dayText(ready)}.`),
  ];
  return scenario({ name: `Build approved: ${d.title}`, description: meta("cto.approve-build").describe, lead: "finance", steps: linear(main, { done: { status: "completed", summary: `Build under way: ${d.ref} · PO with procurement, Gulf FiberWorks booked, permits applied for, ${plural(clients.length, "client")} told` } }) });
}

function preventMission(t, args, now) {
  const item = t.fixes?.items?.find((x) => x.id === args.prediction) ?? null;
  if (!item) throw fail(404, "That prediction is no longer on the list: the trend may have recovered");
  if (item.kind === "dig") return diggingMission(t, item);
  if (item.site && !item.segment) return plantMission(t, item, now);
  return fibreMission(t, now, item);
}

function partnerReview(t, args) {
  const row = t.partners?.rows?.find((r) => r.id === args.partner);
  if (!row) throw fail(404, "No field jobs for that partner this month");
  const m = row.month;
  const late = row.lateRegions?.[0] ?? null;
  const card = `${row.name} this month: ${plural(m.jobs, "job")} (${m.repairs} repairs, ${m.works} works); ${m.onTimePct ?? "–"}% of repairs reached on time against the ${row.contractMin}-minute contract, ${m.avgToSiteMin ?? "–"} min to site on average; repairs took ${m.repairH ?? "–"} h on site, ${m.withinSlaPct ?? "–"}% inside their SLA; ${plural(row.open, "work order")} open; spend about ${qar(m.spendQar)}.`;
  const ask2 = late ? `Late arrivals were mostly in ${late.region} (${plural(late.count, "repair")}). Can you station a crew nearer there from next week?` : "Thank you: every repair reached on time.";
  const contact = row.id === "VND-GMS" ? "c_mep_contractor" : row.id === "VND-AWC" ? "c_civil_contractor" : "c_splicing_lead";
  const main = [
    task("finance", `Score ${row.name}'s month`, card),
    row.a2a ? ask("ziad", "gulf-fiberworks", `Send ${row.name} its scorecard over A2A`, `${card} ${ask2}`, "Partner reply") : email("ziad", contact, `Your month with QNBN: scorecard`, `Dear {recipient},\n\n${card}\n\n${ask2}\n\n{agent}, Supply Chain & Partners, QNBN`),
    task("transport", "Agree where the crews wait", late ? `With ${row.name}: a crew on standby nearer ${late.region} in the evenings, so repairs there reach site inside the contract.` : `${row.name}'s crews stay where they are: every repair reached on time.`),
    email("ziad", "c_procurement", `Partner scorecard: ${row.name}`, `Dear {recipient},\n\nFor the contract file (${row.contract ?? "framework contract"}): ${card}\n\n${row.a2a ? `${row.name}'s agent replied: {Partner reply}` : ask2}\n\n{agent}, Supply Chain & Partners, QNBN`),
    record("ziad", `Partner scorecard: ${row.name}`, card),
  ];
  return scenario({ name: `Partner scorecard: ${row.name}`, description: meta("cto.partner-review").describe, lead: "ziad", steps: linear(main, { done: { status: "completed", summary: `${row.name}'s scorecard sent${late ? ` · a crew nearer ${late.region} agreed` : ""}` } }) });
}

function controlReview(t) {
  const c = t.control;
  const week = c?.week ?? {};
  const facts = `${plural(week.approvals ?? 0, "approval")} given by people this week${week.people?.length ? ` (${andList(week.people)})` : ""}, ${week.declined ?? 0} declined, ${week.waiting ?? 0} waiting; ${plural(week.holds ?? 0, "action")} held for a person, ${plural(week.stops ?? 0, "action")} stopped by policy, ${week.redacted ?? 0} data items held back from partners; ${plural(c?.audit?.week ?? 0, "entry", "entries")} in the audit trail.`;
  const main = [
    task("finance", "Gather the week's approvals, holds and stops", facts),
    task("it", "Check nothing ran outside its limits", `${c?.paused ? `Autonomy is paused by ${c.paused.by}. ` : ""}Guardrails in force: ${(c?.guardrails ?? []).map((g) => g.name).join("; ") || "none"}. Every stop and hold above is in the audit trail.`),
    signOff("operations", "Sign off the week's control review", facts),
    email("finance", "c_regulatory", "AI workforce control record for the week", `Dear {recipient},\n\nThe AI workforce's control record for the week, signed off by the duty NOC manager: ${facts}\n\nEach agent's limits are unchanged; the audit trail is kept with the missions.\n\n{agent}, SLA & Regulatory Agent, QNBN`),
    record("finance", "AI workforce control review", facts),
  ];
  return scenario({ name: "Weekly control review of the AI workforce", description: meta("cto.control-review").describe, lead: "finance", steps: linear(main, { done: { status: "completed", summary: "Control review signed off and sent to regulatory affairs" }, declined: { status: "needs_attention", summary: "The review was not signed off: the duty NOC manager reviews the holds and stops" } }) });
}

// ---------- the playbooks ----------
const play = (id, more) => ({ label: meta(id).label, describe: meta(id).describe, service: null, area: "cto", agents: meta(id).agents, ...more });
const lookup = () => cachedTechnology();

export const playbooks = {
  "cto.mitigate": play("cto.mitigate", {
    label: "Hand the risk to the AI workforce",
    context: (args) => {
      const driver = DRIVERS.includes(args?.driver) ? args.driver : "fibre";
      return { kind: "network-risk", id: driver, label: MITIGATIONS[driver].label };
    },
    value: (args) => {
      const t = lookup();
      const fixes = (t?.fixes?.items ?? []).filter((x) => (args?.driver === "plant" ? x.site : args?.driver === "fibre" ? x.segment && x.kind !== "dig" : args?.driver === "digging" ? x.kind === "dig" : false));
      const avoided = fixes.reduce((s, x) => s + (x.costAvoidedQar ?? 0), 0);
      return { creditsAvoidedQar: avoided || null, hoursReturned: 3 };
    },
    build: async (args, ctx = {}) => {
      if (!DRIVERS.includes(args?.driver)) throw fail(400, `Choose a risk driver: ${DRIVERS.join(", ")}`);
      const t = await viewOf(ctx);
      return MITIGATE[args.driver](t, ctx.now ?? Date.now());
    },
  }),
  "cto.prevent": play("cto.prevent", {
    context: (args) => ({ kind: "prediction", id: String(args?.prediction ?? ""), label: clip(args?.label, 90) || "Fix it before it fails" }),
    value: (args) => {
      const item = lookup()?.fixes?.items?.find((x) => x.id === args?.prediction);
      return { creditsAvoidedQar: item?.costAvoidedQar ?? null, revenueProtectedQar: item?.impact?.monthlyQar ?? null, hoursReturned: 2.5 };
    },
    build: async (args, ctx = {}) => preventMission(await viewOf(ctx), args ?? {}, ctx.now ?? Date.now()),
  }),
  "cto.risk-review": play("cto.risk-review", {
    context: () => ({ kind: "cto", id: "risk-review", label: "Weekly network risk review" }),
    value: () => ({ hoursReturned: 4 }),
    build: async (_args, ctx = {}) => riskReview(await viewOf(ctx), ctx.now ?? Date.now()),
  }),
  "cto.top5-fixes": play("cto.top5-fixes", {
    context: () => ({ kind: "cto", id: "top5-fixes", label: "Fixes for the top five risks" }),
    value: () => ({ creditsAvoidedQar: lookup()?.fixes?.totals?.avoidedQar ?? null, hoursReturned: 6 }),
    build: async (_args, ctx = {}) => topFixes(await viewOf(ctx)),
  }),
  "cto.capex-case": play("cto.capex-case", {
    context: (args) => ({ kind: "capex", id: String(args?.cable ?? ""), label: `Capex case for ${clip(args?.cable, 20) || "a cable"}` }),
    value: () => ({ hoursReturned: 6 }),
    build: async (args, ctx = {}) => {
      const t = await viewOf(ctx);
      const cable = String(args?.cable ?? t.actions?.find((a) => a.id === "cto.capex-case")?.args?.cable ?? "").trim().toUpperCase();
      if (!cable) throw fail(400, "Choose the cable for the capex case");
      return capexCase(t, cable);
    },
  }),
  "cto.approve-build": play("cto.approve-build", {
    context: (args) => ({ kind: "decision", id: `${args?.kind}:${args?.id}`, label: args?.kind === "diverse" ? `Diverse route for ${clip(args?.id, 30)}` : `Relieve ${clip(args?.id, 30)}` }),
    value: (args) => {
      const d = lookup()?.decisions?.items?.find((x) => x.id === `${args?.kind}:${args?.id}`);
      return { revenueProtectedQar: d?.revenueAtRiskQar ?? null, hoursReturned: 8 };
    },
    build: async (args, ctx = {}) => {
      if (!["capacity", "diverse"].includes(args?.kind) || !args?.id) throw fail(400, "Choose the decision to approve");
      return approveBuild(await viewOf(ctx), args, ctx);
    },
  }),
  "cto.partner-review": play("cto.partner-review", {
    context: (args) => ({ kind: "partner", id: String(args?.partner ?? ""), label: PARTNER_NAME[args?.partner] ? `${PARTNER_NAME[args.partner]}'s scorecard` : "Partner scorecard" }),
    value: () => ({ hoursReturned: 2 }),
    build: async (args, ctx = {}) => partnerReview(await viewOf(ctx), args ?? {}),
  }),
  "cto.control-review": play("cto.control-review", {
    context: () => ({ kind: "cto", id: "control-review", label: "Weekly control review" }),
    value: () => ({ hoursReturned: 3 }),
    build: async (_args, ctx = {}) => controlReview(await viewOf(ctx)),
  }),
};
