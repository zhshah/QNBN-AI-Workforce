// The CEO's playbooks: what Eng. Ahmad hands to the AI workforce from his page (Network today → CEO). Each builds a
// real mission from the live facts of what it is about, with QNBN's agents, its people, its partners' agents and its
// clients: a save plan for a client at risk, pursuing an opportunity, a brief before a client meeting, recovering the
// largest revenue assurance findings and the CRA's quarterly QoS submission. The workforce foundation
// (server/noc/workforce.js) finds this file, checks each scenario with the Designer's rules and starts it as the person
// who asked; the mission's value is what `value` says, counted when it completes.
import { config } from "../config.js";
import { crmPerson } from "../crm-people.js";
import { networkTwin } from "../network-twin.js";
import { CONTACTS } from "../personas.js";
import { accountManagerOf } from "../qnbn-commercial.js";
import { addWorkingDays, CLIENTS, DAY, H, PRODUCTS, round, SLA } from "../qnbn-data.js";
import { qnbn } from "../qnbn.js";
import { clientFacts, clientHealth, dayText, qarShort, qarText, snapshot } from "./client-health.js";
import { CEO_PEOPLE, CEO_PLAYBOOKS, clientIdOf, FINANCE_STEP, GOODWILL_LIMIT_QAR, kamContactOf, surveyFacts, tariffName } from "./executive-workforce.js";
import { revenueAssurance } from "./revenue-assurance.js";

const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const CLIENT = table(CLIENTS.map((c) => [c.id, c]));
const sum = (list, key) => list.reduce((s, x) => s + (Number(typeof key === "function" ? key(x) : x[key]) || 0), 0);
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const pct = (v, digits = 1) => (v == null ? "–" : `${round(v * 100, digits)}%`);
const fail = (status, message) => Object.assign(new Error(message), { status });
const lowerFirst = (text) => (text && /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : (text ?? ""));
const capital = (text) => (text ? text[0].toUpperCase() + text.slice(1) : "");
const OFFSET = 3 * H;
const AREA = "ceo";
const LEAKAGE = new Set(["unbilled", "tariff", "renewals", "late"]);
/** A review period as people say it: "2026-10" → "October 2026"; "Q3 2026" as it is. */
const periodText = (p) => (/^\d{4}-\d{2}$/.test(String(p)) ? new Date(`${p}-15T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) : String(p ?? ""));
const tariffWords = tariffName;

/** The CEO's name as the steps and messages say it. */
const CEO = "Eng. Ahmad";
/** "Sunday 29 November at 10:00" (Doha). */
const slotText = (t) => `${new Date(t).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Qatar" })} at ${new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Qatar" })}`;
/** A working day `days` ahead, at `hour`:00 in Doha. */
const workingSlot = (now, days, hour = 10) => {
  const day = addWorkingDays(now, days);
  const d = new Date(day + OFFSET);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) - OFFSET;
};

// ---------- the people a mission reaches ----------
const keyOf = (ctx, key) => (typeof ctx?.contactKey === "function" ? ctx.contactKey(key) : key);
const reachable = (ctx, key) => Boolean(key && (CONTACTS[keyOf(ctx, key)] ?? crmPerson(key)));
/** Adds the CEO playbooks' QNBN people the app's contacts do not have yet (the CEO's office, finance, account managers). */
export function ensurePeople(keys, ctx = {}) {
  for (const key of keys) {
    const spec = CEO_PEOPLE[key];
    if (!spec || CONTACTS[keyOf(ctx, key)]) continue;
    CONTACTS[key] = { ...spec, phone: "", realEmail: key === "c_ceo_office" ? config.organisation?.ceoOfficeEmail?.trim() || null : null, standIn: { voice: "en-GB-SoniaNeural" } };
  }
}
/** Who at a client the agents write to: its representative in the contacts, else its primary one in the CRM, else null. */
export function clientContactOf(clientId, ctx = {}) {
  const c = CLIENT[clientId];
  if (!c) return null;
  if (c.contact && reachable(ctx, c.contact)) return c.contact;
  const crm = `client:${c.id}`;
  return crmPerson(crm) ? crm : null;
}
const nameOf = (ctx, key) => CONTACTS[keyOf(ctx, key)]?.name ?? crmPerson(key)?.name ?? CEO_PEOPLE[key]?.name ?? null;

// ---------- the facts ----------
function accountOf(clientId, now) {
  const c = CLIENT[clientId];
  const d = snapshot({ now });
  const x = clientFacts(c, d);
  const h = clientHealth({ client: c, now }).client;
  return { c, d, x, h };
}
const driversText = (h) =>
  h.drivers
    .filter((dr) => dr.points > 0)
    .slice(0, 3)
    .map((dr) => `${lowerFirst(dr.label)} (−${dr.points})`)
    .join(", ");
const productsText = (x) => {
  const by = new Map();
  for (const s of x.active) by.set(s.product, (by.get(s.product) ?? 0) + 1);
  return [...by.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([p, n]) => `${n} ${(PRODUCTS[p]?.family ?? p).toLowerCase().replace("point to point", "point-to-point")}`)
    .join(", ");
};
/** The client's circuits in the live network now (down, on their diverse route), in words; null when all is well. */
function liveText(c, twin) {
  try {
    const impact = twin?.summary?.()?.impact;
    const mine = (impact?.clients ?? []).find((x) => x.client === c.name || x.client === c.short);
    if (!mine || (!mine.down && !mine.rerouted)) return null;
    return `${plural(mine.down ?? 0, "circuit")} down and ${mine.rerouted ?? 0} on their diverse route now`;
  } catch {
    return null;
  }
}

/**
 * A save plan for a client: what the agents propose, the goodwill and the service review slot. The goodwill is the
 * first credit band (5%) on a month's charges of the circuits a repeat route keeps hitting, else the credits paid in 90
 * days again; rounded to QAR 500 and at most GOODWILL_CAP_QAR. Above GOODWILL_LIMIT_QAR the CEO decides it.
 */
export const GOODWILL_CAP_QAR = 60_000;
export function savePlanOf({ c, d, x, h }, { now = Date.now(), focus = null, ref = null } = {}) {
  const svc = table(d.services.map((s) => [s.id, s]));
  const points = [];
  const repeat = x.repeat && x.repeat.count >= 2 && x.repeat.unprotected.length ? x.repeat : null;
  const diverse = h.upsell.find((u) => u.kind === "diverse-route");
  if (repeat) points.push(`a diverse route for the ${plural(repeat.unprotected.length, "circuit")} hit ${repeat.count} times on ${repeat.segment} in 90 days${diverse?.valueQar ? ` (${qarText(diverse.valueQar)} a month at the tariff)` : ""}`);
  else if (diverse) points.push(`a diverse route for ${lowerFirst(diverse.text.replace(/^Diverse route:\s*/, ""))}`);
  const complaint = (focus === "complaint" && ref ? x.openComplaints.find((y) => y.id === ref) : null) ?? x.openComplaints.find((y) => y.escalation > 0) ?? x.openComplaints[0];
  if (complaint) points.push(`complaint ${complaint.id} (${lowerFirst(complaint.categoryLabel)}) closed with a named owner and a date`);
  const dispute = (focus === "dispute" && ref ? x.disputes.find((y) => y.id === ref) : null) ?? x.disputes[0];
  if (dispute) points.push(`dispute ${dispute.id} (${qarText(dispute.amount)}) settled before it escalates further`);
  if (x.daysToNotice != null && x.daysToNotice >= 0 && x.daysToNotice <= 183) points.push(`an executive review before the renewal notice date (${dayText(x.msfa.noticeByAt)})`);
  if (x.availability < x.availabilityTarget) points.push(`a monthly availability report against the ${x.availabilityTarget}% objective`);
  points.push(`a quarterly service review with ${c.short}'s leadership`);
  const hit = repeat ? sum(repeat.unprotected.map((id) => svc[id]).filter(Boolean), "mrc") : 0;
  const raw = hit > 0 ? hit * SLA.credits[0][1] : x.credits90 > 0 ? x.credits90 : complaint?.escalation > 0 ? x.mrc * 0.01 : 0;
  const goodwill = Math.round(Math.min(raw, GOODWILL_CAP_QAR) / 500) * 500;
  const why = hit > 0 ? `the first credit band (${Math.round(SLA.credits[0][1] * 100)}%) on a month's charges of the ${plural(repeat.unprotected.length, "circuit")} the repeat outages on ${repeat.segment} hit${hit * SLA.credits[0][1] > GOODWILL_CAP_QAR ? `, capped at ${qarText(GOODWILL_CAP_QAR)}` : ""}` : x.credits90 > 0 ? `the ${qarText(x.credits90)} of credits paid in 90 days, again, as goodwill` : goodwill ? "a gesture for the escalated complaint" : null;
  const review = workingSlot(now, 3, 10);
  return { points: points.slice(0, 4), goodwillQar: goodwill, goodwillWhy: why, needsCeo: goodwill > GOODWILL_LIMIT_QAR, reviewAt: new Date(review).toISOString(), reviewText: slotText(review), complaint: complaint?.id ?? null, dispute: dispute?.id ?? null };
}
const numbered = (list) => list.map((p, i) => `${i + 1}) ${p}`).join("; ");

// ---------- ceo.save-plan ----------
function buildSavePlan(args, ctx = {}) {
  const now = ctx.now ?? Date.now();
  const id = clientIdOf(args?.client);
  if (!id) throw fail(400, `No QNBN client matches “${clip(args?.client, 40)}”`);
  const acc = accountOf(id, now);
  const { c, x, h } = acc;
  const plan = savePlanOf(acc, { now, focus: args?.focus ?? null, ref: args?.complaint ?? args?.dispute ?? null });
  const kam = kamContactOf(c);
  ensurePeople([kam], ctx);
  const am = accountManagerOf(c);
  const to = clientContactOf(id, ctx) ?? kam;
  const rep = nameOf(ctx, to) ?? c.short;
  const csat = x.csatReview ? `CSAT ${x.csatReview.csat} at the ${periodText(x.csatReview.period)} review` : "no review score on file";
  const goodwill = plan.goodwillQar;
  const steps = [
    { id: "s1", type: "task", agent: "lina", title: `Read ${c.short}'s account`, detail: clip(`Health ${h.score} of 100 (${h.tierLabel.toLowerCase()}): ${qarShort(h.revenueAtRiskQar)} a year at risk of ${qarShort(h.arrQar)}. Points lost to ${driversText(h) || "nothing"}. ${x.msfa ? `Renewal notice date ${dayText(x.msfa.noticeByAt)}.` : ""} Pipeline ${qarShort(sum(x.pipeline, "value"))}; ${plural(x.inFlight.length, "order")} in flight.`, 400), next: "s2" },
    { id: "s2", type: "task", agent: "concierge", title: `Review ${c.short}'s service and complaints`, detail: clip(`${plural(x.outages.length, "outage")} and ${plural(x.breaches.length, "repair-time breach", "repair-time breaches")} in 90 days${x.repeat?.count >= 2 ? `, ${x.repeat.count} on ${x.repeat.segment}` : ""}; availability ${round(x.availability, 3)}% against ${x.availabilityTarget}%; ${plural(x.openComplaints.length, "complaint")} open (${x.openComplaints.filter((y) => y.escalation > 0).length} escalated)${x.openComplaints.length ? `: ${x.openComplaints.slice(0, 3).map((y) => y.id).join(", ")}` : ""}; ${csat}.`, 400), next: "s3" },
    { id: "s3", type: "task", agent: "lina", title: "Write the save plan", detail: clip(`For ${c.name}: ${numbered(plan.points)}.`, 400), next: "s4" },
    {
      id: "s4",
      type: "human",
      // Layla hands the task over: the core agents tell people by email or SMS without asking first.
      agent: "concierge",
      to: kam,
      title: `Take the save plan to ${c.short} and agree the service review`,
      message: clip(`${c.name} is ${h.tierLabel.toLowerCase()} (health ${h.score}), with ${qarShort(h.revenueAtRiskQar)} of annual revenue at risk. The agents' plan: ${numbered(plan.points)}. Please call ${rep} today, agree the plan and the service review on ${plan.reviewText}, then mark this done with what they said.`, 800),
      capture: "Account manager's note",
      dueMinutes: 1440,
      next: "s5",
      otherwise: "s9",
    },
    {
      id: "s5",
      type: "email",
      agent: "concierge",
      to,
      subject: `Service review with QNBN on ${plan.reviewText}`,
      message: `Dear {recipient},\n\nThank you for working with QNBN. ${am.name}, your key account manager, would like to hold a service review with you on ${plan.reviewText} to go through the last 90 days and what we are changing for ${c.short}:\n\n${plan.points.map((p) => `- ${p[0].toUpperCase()}${p.slice(1)}`).join("\n")}\n\nPlease reply to confirm, or suggest another time that suits you.\n\n{agent}, QNBN Service Desk, for ${am.name}`,
      next: "s6",
    },
    { id: "s6", type: "task", agent: "finance", title: "Check the credits and the goodwill", detail: clip(`${qarText(x.credits90)} of service credits paid to ${c.short} in 90 days. ${goodwill ? `Goodwill proposed: ${qarText(goodwill)}, ${plan.goodwillWhy}; ${plan.needsCeo ? `above ${qarText(GOODWILL_LIMIT_QAR)}, so ${CEO} decides` : "within Amira's own limit"}.` : "No goodwill credit is needed."}`, 400), next: "s7" },
  ];
  const done = (extra) => `Save plan for ${c.short} in place: ${plural(plan.points.length, "action")}, service review on ${plan.reviewText}${extra}. ${am.name.split(" ")[0]}: {Account manager's note}`;
  if (goodwill && plan.needsCeo) {
    steps.push(
      { id: "s7", type: "approval", agent: "finance", title: `grant ${c.short} a goodwill credit with ${CEO}'s sign-off`, op: "fee.waive", amount: goodwill, signOff: true, detail: clip(`Amira recommends a goodwill credit of ${qarText(goodwill)}: ${plan.goodwillWhy}. Part of the save plan for ${c.name}, ${qarShort(h.revenueAtRiskQar)} a year at risk; above ${qarText(GOODWILL_LIMIT_QAR)}, so ${CEO} decides.`, 400), next: "s8", otherwise: "s11" },
      { id: "s8", type: "task", agent: "finance", title: `Goodwill credit of ${qarText(goodwill)} on ${c.short}'s next invoice`, detail: `Approved by ${CEO}; Amira tells billing and the account manager.`, next: "s10" },
      { id: "s11", type: "task", agent: "finance", title: "No goodwill credit: the plan goes ahead without it", detail: `${CEO} declined the credit; the rest of the plan stands.`, next: "s12" },
      { id: "s10", type: "end", status: "completed", summary: done(`, goodwill of ${qarText(goodwill)} approved by ${CEO}`) },
      { id: "s12", type: "end", status: "completed", summary: done(", without a goodwill credit") },
    );
  } else {
    steps.push(
      { id: "s7", type: "task", agent: "finance", title: goodwill ? `Goodwill credit of ${qarText(goodwill)} within Amira's limit` : "No goodwill credit needed", detail: goodwill ? `On ${c.short}'s next invoice: ${plan.goodwillWhy}.` : `${c.short}'s credits are settled; the plan is about the service.`, next: "s10" },
      { id: "s10", type: "end", status: "completed", summary: done(goodwill ? `, goodwill of ${qarText(goodwill)}` : "") },
    );
  }
  steps.push({ id: "s9", type: "end", status: "needs_attention", summary: `${am.name} could not take the save plan to ${c.short} yet: the CEO's office follows up. {Account manager's note}` });
  return {
    name: clip(`Save plan for ${c.name}`, 80),
    description: clip(`Lina and Layla review ${c.short}'s account, ${am.name} takes the plan to ${rep} and a service review is booked, Amira checks credits and goodwill${plan.needsCeo ? `, and ${CEO} approves the goodwill above ${qarText(GOODWILL_LIMIT_QAR)}` : ""}.`, 400),
    leadAgent: "lina",
    trigger: { type: "manual" },
    subject: { type: "none" },
    steps,
  };
}

// ---------- ceo.pursue ----------
function opportunityOf(id, now) {
  const o = snapshot({ now }).opportunities.find((x) => x.id === String(id ?? "").trim());
  if (!o) throw fail(404, `No open opportunity ${clip(id, 30)} in QNBN's records`);
  return o;
}
function buildPursue(args, ctx = {}) {
  const now = ctx.now ?? Date.now();
  const o = opportunityOf(args?.opportunity, now);
  if (["Won", "Lost"].includes(o.stage)) throw fail(409, `${o.id} is already ${o.stage.toLowerCase()}`);
  const c = CLIENT[o.client];
  const kam = kamContactOf(c);
  ensurePeople([kam], ctx);
  const am = accountManagerOf(c);
  const to = clientContactOf(o.client, ctx) ?? kam;
  const rep = nameOf(ctx, to) ?? c.short;
  const p = PRODUCTS[o.product];
  const conn = o.connections ?? 1;
  const each = conn ? o.mrc / conn : o.mrc;
  const build = ["MBH", "C2C-2", "C2NSE", "GPON"].includes(o.product) ? 30 : ["COLO", "XC"].includes(o.product) ? 5 : 20;
  const survey = capital(surveyFacts(o));
  const follow = workingSlot(now, 3, 11);
  const title = clip(o.title.replace(/^[^:]+:\s*/, ""), 90);
  const education = c.education ? ` The ${Math.round(SLA.educationDiscount * 100)}% education discount applies.` : "";
  return {
    name: clip(`Pursue ${o.id}: ${c.short}, ${title}`, 80),
    description: clip(`Lina prices ${o.id} from the tariff, Reem surveys the build, Amira checks the margin, ${am.name} takes the proposal to ${rep}, Amira sends it in writing and Lina follows up on ${slotText(follow)}.`, 400),
    leadAgent: "lina",
    trigger: { type: "manual" },
    subject: { type: "none" },
    steps: [
      { id: "s1", type: "task", agent: "lina", title: `Price ${o.id} from the tariff`, detail: clip(`${plural(conn, "connection")} of ${lowerFirst(p?.name ?? o.product)} at ${qarText(each)} a month each (${tariffWords(o.product)}) and ${qarText(o.nrc)} set-up: ${qarText(o.mrc)} a month, ${qarText(o.value)} in the first year. Stage ${o.stage}, ${Math.round(o.probability * 100)}% likely.`, 400), next: "s2" },
      { id: "s2", type: "task", agent: "frontoffice", title: "Survey the build", detail: clip(`${survey}. Ready for service in about ${build} working days from the order${o.product === "P2P-2" || o.product === "P2P-1F" ? `; a ready building in ${SLA.supplyWorkingDays} working days (R5)` : ""}.`, 400), next: "s3" },
      { id: "s3", type: "task", agent: "finance", title: "Check the margin and the terms", detail: clip(`At the published tariff, the same price for every ${c.sector === "Telecom operators" ? "operator" : "client"} (non-discrimination); minimum term ${SLA.minimumTermMonths} months; invoices due in 30 days.${education}`, 400), next: "s4" },
      { id: "s4", type: "human", agent: "finance", to: kam, title: `Take the ${o.id} proposal to ${c.short}`, message: clip(`${c.name}: ${title}, ${qarShort(o.value)} in the first year (${o.stage}, closes ${dayText(o.closeAt)}). Lina has priced it from the tariff, Reem has surveyed the build and Amira has checked the margin. Please walk ${rep} through it and mark this done with their answer.`, 800), capture: "Client's answer", dueMinutes: 2880, next: "s5", otherwise: "s8" },
      { id: "s5", type: "email", agent: "finance", to, subject: clip(`QNBN proposal: ${title}`, 120), message: `Dear {recipient},\n\nFurther to your conversation with ${am.name}, here is QNBN's proposal for ${title}:\n\n- ${plural(conn, "connection")} of ${lowerFirst(p?.name ?? o.product)}: ${qarText(o.mrc)} a month and ${qarText(o.nrc)} set-up, priced from ${tariffWords(o.product)}\n- Ready for service in about ${build} working days from your order\n- First year: ${qarText(o.value)}\n\nThe proposal is valid for 30 days. Lina, our wholesale and enterprise sales agent, will call you on ${slotText(follow)} to answer any questions.\n\n{agent}, QNBN Commercial, for ${am.name}`, next: "s6" },
      { id: "s6", type: "task", agent: "lina", title: `Follow up on ${slotText(follow)}`, detail: clip(`Lina calls ${rep} to agree the order; ${am.name} aims to close it by ${dayText(o.closeAt)}.`, 400), next: "s7" },
      { id: "s7", type: "end", status: "completed", summary: `Proposal for ${o.id} with ${c.short}: ${qarShort(o.value)} in the first year; follow-up on ${slotText(follow)}. {Client's answer}` },
      { id: "s8", type: "end", status: "needs_attention", summary: `${am.name} could not take the ${o.id} proposal to ${c.short} yet: Lina rebooks it. {Client's answer}` },
    ],
  };
}

// ---------- ceo.meeting-brief ----------
function buildMeetingBrief(args, ctx = {}) {
  const now = ctx.now ?? Date.now();
  const id = clientIdOf(args?.client);
  if (!id) throw fail(400, `No QNBN client matches “${clip(args?.client, 40)}”`);
  const acc = accountOf(id, now);
  const { c, x, h } = acc;
  ensurePeople(["c_ceo_office"], ctx);
  const renewal = args?.purpose === "renewal";
  const ra = revenueAssurance({ now }).findings.filter((f) => f.client === id && f.status !== "dismissed");
  const raQar = sum(ra, "amountQar");
  const live = liveText(c, ctx.twin ?? networkTwin);
  const top = x.pipeline.slice().sort((a, b) => b.value * b.probability - a.value * a.probability)[0] ?? null;
  const renewalFinding = ra.find((f) => f.type === "renewals");
  const network = `${plural(x.active.length, "service")} live (${productsText(x) || "none"}); availability ${round(x.availability, 3)}% over 30 days against the ${x.availabilityTarget}% objective; ${plural(x.outages.length, "outage")} in 90 days${x.repeat?.count >= 2 ? `, ${x.repeat.count} on ${x.repeat.segment} (${x.repeat.name.split(" (")[0]})` : ""}; ${live ?? "nothing down now"}.`;
  const levels = `${plural(x.breaches.length, "repair-time breach", "repair-time breaches")} and ${qarText(x.credits90)} of credits in 90 days; ${x.overdueQar ? `${qarShort(x.overdueQar)} overdue (oldest ${x.oldestOverdueDays} days)` : "nothing overdue"}; ${x.disputes.length ? `${plural(x.disputes.length, "dispute")} open (${qarText(sum(x.disputes, "amount"))})` : "no dispute open"}; ${ra.length ? `revenue assurance: ${plural(ra.length, "finding")}, ${qarShort(raQar)}` : "no revenue assurance finding"}.`;
  const commercial = `Annual revenue ${qarShort(h.arrQar)} (${x.growthPct >= 0 ? "+" : ""}${x.growthPct}% in 12 months); health ${h.score} of 100 (${h.tierLabel.toLowerCase()}); ${plural(x.inFlight.length, "order")} in flight; pipeline ${qarShort(sum(x.pipeline, "value"))}${top ? `, the largest ${top.id} (${clip(top.title.replace(/^[^:]+:\s*/, ""), 50)}, ${top.stage})` : ""}; ${x.msfa ? `renewal notice date ${dayText(x.msfa.noticeByAt)}` : "no framework renewal due"}.`;
  const points = [];
  if (renewal) {
    if (renewalFinding) points.push(`renew at today's tariff: the agreement is ${qarText(renewalFinding.monthlyQar ?? 0)} a month below it`);
    points.push(x.msfa ? `agree the position before the notice date (${dayText(x.msfa.noticeByAt)}): five years on today's tariff` : "agree the renewal terms in writing");
  }
  if (x.repeat?.count >= 2) points.push(`acknowledge the ${x.repeat.count} outages on ${x.repeat.segment} and offer the diverse route`);
  if (x.openComplaints.some((y) => y.escalation > 0)) points.push(`close the escalated complaint ${x.openComplaints.find((y) => y.escalation > 0).id} with a named owner`);
  if (top) points.push(`move ${top.id} forward: ${qarShort(top.value)} in the first year`);
  if (x.csatReview && x.csatReview.csat < 4) points.push(`ask what would lift their CSAT from ${x.csatReview.csat}`);
  points.push(`thank them for ${c.since ? `${new Date(now).getUTCFullYear() - Number(String(c.since).slice(0, 4))} years` : "the years"} with QNBN and confirm the next service review`);
  const subject = clip(`${renewal ? "Renewal position" : "Meeting brief"}: ${c.name}`, 120);
  return {
    name: clip(`${renewal ? "Renewal position" : "Meeting brief"}: ${c.name}`, 80),
    description: clip(`Aya reads ${c.short}'s network, Amira its service levels, credits and billing, Lina the commercial position and the talking points; Amira emails the brief to the CEO's office.`, 400),
    leadAgent: "lina",
    trigger: { type: "manual" },
    subject: { type: "none" },
    steps: [
      { id: "s1", type: "task", agent: "aya", title: `The network: ${c.short}'s services`, detail: clip(network, 400), next: "s2" },
      { id: "s2", type: "task", agent: "finance", title: "Service levels, credits and billing", detail: clip(levels, 400), next: "s3" },
      { id: "s3", type: "task", agent: "lina", title: "The commercial position", detail: clip(commercial, 400), next: "s4" },
      { id: "s4", type: "task", agent: "lina", title: "The talking points", detail: clip(numbered(points.slice(0, 4)), 400), next: "s5" },
      { id: "s5", type: "email", agent: "finance", to: "c_ceo_office", subject, message: clip(`Dear {recipient},\n\nFor ${CEO}'s ${renewal ? "renewal discussion" : "meeting"} with ${c.name}.\n\nThe network (Aya): ${network}\n\nService levels and billing (Amira): ${levels}\n\nThe commercial position (Lina): ${commercial}\n\nTalking points:\n${points.slice(0, 4).map((p, i) => `${i + 1}. ${p[0].toUpperCase()}${p.slice(1)}`).join("\n")}\n\n{agent}, QNBN Commercial, SLA & Regulatory, with Aya and Lina`, 1500), next: "s6" },
      { id: "s6", type: "end", status: "completed", summary: clip(`${renewal ? "Renewal position" : "Meeting brief"} on ${c.short} emailed to the CEO's office: network, service levels, the commercial position and ${plural(Math.min(4, points.length), "talking point")}`, 200) },
    ],
  };
}

// ---------- ceo.recover-revenue ----------
/** The findings a recovery takes: those named (still open), else the three largest open ones a client's invoice can carry. */
export function recoveryFindings(args, { now = Date.now() } = {}) {
  const all = revenueAssurance({ now }).findings;
  const named = (Array.isArray(args?.findings) ? args.findings : []).map(String);
  const list = named.length ? all.filter((f) => named.includes(f.id) && f.status === "open") : all.filter((f) => f.status === "open" && LEAKAGE.has(f.type) && f.client).sort((a, b) => b.amountQar - a.amountQar).slice(0, Math.max(1, Math.min(5, Number(args?.limit) || 3)));
  return list;
}
const CLIENT_NOTE = {
  unbilled: (f) => ({ subject: `Charges for services handed over to ${f.clientShort}`, text: `Our records show ${lowerFirst(f.title)}. The charges (${qarText(f.amountQar)}) will appear on your next invoice, with the services and dates listed.` }),
  tariff: (f) => ({ subject: `Your monthly charges and the published tariff`, text: `A review of your services found that ${lowerFirst(f.title)}. As the CRA-approved tariff requires the same price for every client, the charge will be aligned from your next invoice. Your account manager will walk you through it.` }),
  renewals: (f) => ({ subject: `Your framework agreement's renewal review`, text: `Ahead of your framework agreement's renewal, we would like to agree the terms at today's published tariff: ${lowerFirst(f.title)}. Your account manager will propose a time to meet.` }),
  late: (f) => ({ subject: `Late-payment charges under your framework agreement`, text: `Under the framework agreement (clause 6.3.3), late-payment charges of ${qarText(f.amountQar)} apply to invoices paid after their due date. They will appear on your next invoice with the invoices they relate to.` }),
};
function buildRecover(args, ctx = {}) {
  const now = ctx.now ?? Date.now();
  const list = recoveryFindings(args, { now });
  if (!list.length) throw fail(409, "Nothing to recover: every open revenue assurance finding is already in recovery");
  ensurePeople(["c_finance"], ctx);
  const total = round(sum(list, "amountQar"));
  const clients = [...new Set(list.map((f) => f.clientShort).filter(Boolean))];
  const emails = list
    .map((f) => ({ f, to: f.client ? clientContactOf(f.client, ctx) : null, note: CLIENT_NOTE[f.type]?.(f) }))
    .filter((e) => e.to && e.note);
  const steps = [
    { id: "s1", type: "task", agent: "finance", title: `Take the ${plural(list.length, "largest finding")}`, detail: clip(`${list.map((f) => `${f.id} (${f.clientShort ?? f.typeLabel}, ${qarText(f.amountQar)}: ${lowerFirst(f.typeLabel)})`).join("; ")}: ${qarText(total)} in all.`, 400), next: FINANCE_STEP },
    {
      id: FINANCE_STEP,
      type: "human",
      agent: "finance",
      to: "c_finance",
      title: `Approve the recovery of ${qarText(total)} (${plural(list.length, "finding")})`,
      message: clip(`Amira found ${plural(list.length, "finding")} worth ${qarText(total)}:\n${list.map((f) => `- ${f.id}, ${f.clientShort ?? "QNBN"}: ${f.title} (${qarText(f.amountQar)}). ${f.basis ?? ""}`).join("\n")}\nMark this done to approve: the findings go in recovery and each client is told what changes on their next invoice.`, 800),
      capture: "Finance decision",
      dueMinutes: 240,
      next: emails.length ? "s3" : "s8",
      otherwise: "s9",
    },
  ];
  emails.forEach((e, i) => {
    steps.push({ id: `s${3 + i}`, type: "email", agent: "finance", to: e.to, subject: clip(e.note.subject, 120), message: clip(`Dear {recipient},\n\n${e.note.text}\n\nReference: ${e.f.id}.\n\n{agent}, QNBN Commercial, SLA & Regulatory`, 1500), next: i + 1 < emails.length ? `s${4 + i}` : "s8" });
  });
  steps.push(
    { id: "s8", type: "end", status: "completed", summary: clip(`${qarText(total)} in recovery from ${plural(list.length, "finding")}${clients.length ? ` (${clients.join(", ")})` : ""}: approved by QNBN Finance${emails.length ? ", the clients told" : ""}`, 200) },
    { id: "s9", type: "end", status: "needs_attention", summary: "QNBN Finance did not approve the recovery yet: {Finance decision}" },
  );
  return {
    name: clip(`Recover ${qarShort(total)} of missing revenue`, 80),
    description: clip(`Amira takes ${list.map((f) => f.id).join(", ")} (${qarText(total)}), QNBN Finance approves the recovery and Amira tells ${clients.length ? clients.join(", ") : "the clients"} what changes on their next invoice.`, 400),
    leadAgent: "finance",
    trigger: { type: "manual" },
    subject: { type: "none" },
    steps,
  };
}

// ---------- ceo.cra-submission ----------
/** The quarter a submission covers: this one to date (default) or the last complete one ("previous"). */
export function quarterOf(which, now = Date.now()) {
  const d = new Date(now + OFFSET);
  let y = d.getUTCFullYear();
  let q = Math.floor(d.getUTCMonth() / 3);
  const previous = String(which ?? "").toLowerCase() === "previous";
  if (previous) {
    q -= 1;
    if (q < 0) (q = 3), (y -= 1);
  }
  const from = Date.UTC(y, q * 3, 1) - OFFSET;
  const end = Date.UTC(y, q * 3 + 3, 1) - OFFSET;
  const to = previous ? end : now;
  return { label: `Q${q + 1} ${y}`, from, to, toDate: previous ? end - DAY : now, complete: previous };
}
function buildCra(args, ctx = {}) {
  const now = ctx.now ?? Date.now();
  const q = quarterOf(args?.quarter, now);
  const qos = (ctx.records ?? qnbn).qos({ from: q.from, to: q.to });
  const period = `${dayText(q.from)} to ${dayText(q.toDate)}${q.complete ? "" : " (the quarter to date)"}`;
  const r5 = qos.r5;
  const r6 = qos.r6;
  const lateOrders = snapshot({ now }).orders.filter((o) => o.status === "completed" && o.rfsBuilding && o.rfsAt >= q.from && o.rfsAt < q.to && !o.onTime).map((o) => o.id);
  const figures = `R5: ${pct(r5.value)} of ${plural(r5.orders, "order")} supplied within ${SLA.supplyWorkingDays} working days (target ${pct(r5.target, 0)}${r5.late ? `; ${r5.late} late` : ""}). R6: ${pct(r6.value)} of ${plural(r6.faults, "fault")} repaired within ${SLA.frtWorkingHours} working hours (target ${pct(r6.target, 0)}), ${pct(r6.value2)} within ${SLA.frtWorkingHours2} (target ${pct(r6.target2, 0)}). Availability ${qos.availability}%. Credits ${qarText(qos.contractual.creditsQar)} (${plural(qos.contractual.breaches, "breach", "breaches")}).`;
  const r5Note = r5.value != null && r5.value < r5.target ? ` R5 is below its target: ${plural(lateOrders.length || r5.late, "order")} late${lateOrders.length ? ` (${lateOrders.slice(0, 4).join(", ")})` : ""}, each with its cause and remedy on file; the recovery plan books the survey, permits and splicing in parallel.` : "";
  return {
    name: clip(`CRA QoS submission, ${q.label}`, 80),
    description: clip(`Amira drafts the ${q.label} R5 and R6 figures from QNBN's records, Hessa Al-Kubaisi (regulatory affairs) reviews them, ${CEO} approves, and Amira files them with the CRA's compliance agent.`, 400),
    leadAgent: "finance",
    trigger: { type: "manual" },
    subject: { type: "none" },
    steps: [
      { id: "s1", type: "task", agent: "finance", title: `Draft the ${q.label} QoS figures`, detail: clip(`${period}. ${figures}`, 400), next: "s2" },
      { id: "s2", type: "human", agent: "finance", to: "c_regulatory", title: `Review the ${q.label} QoS submission`, message: clip(`${period}. ${figures}${r5Note} Please check the figures against the CRA's QoS parameters and mark this done with your comments.`, 800), capture: "Regulatory review", dueMinutes: 1440, next: "s3", otherwise: "s9" },
      { id: "s3", type: "approval", agent: "finance", title: `send the ${q.label} QoS submission to the CRA with ${CEO}'s sign-off`, op: "handoff.start", signOff: true, detail: clip(`R5 ${pct(r5.value)} (target ${pct(r5.target, 0)}), R6 ${pct(r6.value)} (target ${pct(r6.target, 0)}) for ${period}; reviewed by regulatory affairs before it reaches you.`, 400), next: "s4", otherwise: "s8" },
      { id: "s4", type: "partner", agent: "finance", partner: "cra-reporting", title: `File the ${q.label} QoS submission with the CRA`, message: clip(`QNBN's quality of service for ${q.label}, ${period}: ${figures}${r5Note} Reviewed by our regulatory affairs manager and approved by our CEO. Please acknowledge with your reference.`, 1500), capture: "CRA acknowledgement", next: "s5" },
      { id: "s5", type: "end", status: "completed", summary: `${q.label} QoS submission filed with the CRA: {CRA acknowledgement}` },
      { id: "s8", type: "end", status: "needs_attention", summary: `${CEO} did not approve the ${q.label} submission: Amira revises it with regulatory affairs` },
      { id: "s9", type: "end", status: "needs_attention", summary: `Regulatory affairs asked for changes to the ${q.label} submission: {Regulatory review}` },
    ],
  };
}

// ---------- the registry ----------
const meta = (id) => ({ label: CEO_PLAYBOOKS[id].label, describe: CEO_PLAYBOOKS[id].describe, service: null, area: AREA, agents: CEO_PLAYBOOKS[id].agents });

export const playbooks = {
  "ceo.save-plan": {
    ...meta("ceo.save-plan"),
    context: (args) => CEO_PLAYBOOKS["ceo.save-plan"].context(args),
    value: (args, ctx = {}) => {
      const id = clientIdOf(args?.client);
      return id ? { revenueProtectedQar: clientHealth({ client: id, now: ctx.now ?? Date.now() }).client.revenueAtRiskQar, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: 6 } : null;
    },
    build: async (args, ctx) => buildSavePlan(args, ctx),
  },
  "ceo.pursue": {
    ...meta("ceo.pursue"),
    context: (args) => {
      let o = null;
      try {
        o = opportunityOf(args?.opportunity, Date.now());
      } catch {
        o = null;
      }
      return CEO_PLAYBOOKS["ceo.pursue"].context(args, o);
    },
    value: () => ({ revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 5, hoursReturned: 8 }),
    build: async (args, ctx) => buildPursue(args, ctx),
  },
  "ceo.meeting-brief": {
    ...meta("ceo.meeting-brief"),
    context: (args) => CEO_PLAYBOOKS["ceo.meeting-brief"].context(args),
    value: () => ({ revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: 4 }),
    build: async (args, ctx) => buildMeetingBrief(args, ctx),
  },
  "ceo.recover-revenue": {
    ...meta("ceo.recover-revenue"),
    context: (args) => CEO_PLAYBOOKS["ceo.recover-revenue"].context(args),
    value: (args, ctx = {}) => {
      const list = recoveryFindings(args, { now: ctx.now ?? Date.now() });
      return { revenueProtectedQar: 0, revenueRecoveredQar: round(sum(list, "amountQar")), creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: round(list.length * 1.5, 1) };
    },
    build: async (args, ctx) => buildRecover(args, ctx),
  },
  "ceo.cra-submission": {
    ...meta("ceo.cra-submission"),
    context: (args) => CEO_PLAYBOOKS["ceo.cra-submission"].context({ quarter: quarterOf(args?.quarter).label }),
    value: () => ({ revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 3, hoursReturned: 16 }),
    build: async (args, ctx) => buildCra(args, ctx),
  },
};
