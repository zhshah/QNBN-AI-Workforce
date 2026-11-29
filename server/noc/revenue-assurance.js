// Revenue assurance for QNBN: what the network and the contracts say QNBN should earn, against what it billed, credited
// and claimed. Seven checks run over the live records (server/qnbn.js): services live but not billed (the inventory
// against each invoice's lines), billing after a service ceased, monthly charges off the CRA-approved tariff for the
// distance band, service credits that were avoidable, damage claims not raised for third-party cuts, renewals whose
// notice date passed (or is about to) with legacy prices, and late-payment charges not applied. Each finding carries its
// evidence, the money at stake in QAR and an owner. Recovering one marks it in recovery (kept in
// data/noc-revenue-assurance.json) and Amira, the SLA & commercial agent, emails QNBN Finance the evidence. The checks
// themselves are a pure function of the records (findingsFrom), so the tests run them on fixtures.
import { EventEmitter } from "node:events";
import { qnbn } from "../qnbn.js";
import { NETWORK } from "../network-twin.js";
import { accountManagerOf, agentLabel, BILLING, FAMILIES, FAMILY, rng } from "../qnbn-commercial.js";
import { CLIENTS, DAY, hash, PRODUCTS, quote, round } from "../qnbn-data.js";
import { readJson, writeQueue } from "../store.js";
import { nocFile } from "./files.js";
import { dayText, qarShort, qarText, snapshot } from "./client-health.js";

const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const CLIENT = table(CLIENTS.map((c) => [c.id, c]));
const SEGMENT = table(NETWORK.segments.map((s) => [s.id, s]));
const sum = (list, key) => list.reduce((s, x) => s + (Number(typeof key === "function" ? key(x) : x[key]) || 0), 0);
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const segText = (id) => (SEGMENT[id] ? `${id} (${SEGMENT[id].name})` : id);
const monthText = (period) => {
  const [y, m] = String(period).split("-").map(Number);
  return Number.isFinite(y) && Number.isFinite(m) ? new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) : period;
};

/** The checks, in the order the page shows them, with who owns each and what recovering it means. */
export const FINDING_TYPES = [
  { type: "unbilled", code: "UB", label: "Live but not billed", direction: "leakage", owner: { team: "Billing operations", agent: "finance" }, action: "Back-bill on the next invoice", rule: "Every service handed over before an invoice's cut-off must be on it. The invoices bill the services live on the 15th: a connection handed over after that, or one that ceased before it, is missing from the month's lines." },
  { type: "ceased", code: "CB", label: "Billed after the service ceased", direction: "overbilling", owner: { team: "Billing operations", agent: "finance" }, action: "Credit the client before it disputes", rule: "A service that ceased before the cut-off is billed only to its last day: a full month billed for it is a refund due and a billing dispute waiting to happen (MSFA clause 7)." },
  { type: "tariff", code: "TF", label: "Off the published tariff", direction: "leakage", owner: { team: "Commercial", agent: "finance" }, action: "Re-price to the CRA-approved tariff", rule: "Monthly charges follow the CRA-approved tariff for the product and its radial distance band (R-02, R-03, R-06, the wholesale reference offer). Below it is revenue lost and a non-discrimination risk; above it without a sub-framework agreement is a refund risk. Links over 30 km (project analysis) and those within 150 m of a band edge are left out." },
  { type: "credits", code: "SC", label: "Avoidable service credits", direction: "cost", owner: { team: "SLA & regulatory", agent: "finance" }, action: "Recover or stop the cause", rule: "A service credit is due only for repair time QNBN controls (Service Levels & Service Credits annex): time waiting for an authority's road-closure permit is excluded, a credit raised on the wrong circuit is paid twice, and a repair that missed its target by minutes for a cause QNBN controls was avoidable." },
  { type: "claims", code: "DC", label: "Damage claim not raised", direction: "cost", owner: { team: "Permits & wayleaves", agent: "x_basel" }, action: "Raise the claim with the permit holder's contractor", rule: "A cable cut by third-party excavation under an active dig permit is claimed from the works' contractor: the repair, the service credits paid and the investigation." },
  { type: "renewals", code: "RN", label: "Renewal past or at its notice date", direction: "leakage", owner: { team: "Key account management", agent: "finance" }, action: "Re-price at the renewal review", rule: "A framework agreement renews for five years on its current terms unless notice is served a year before expiry (MSFA clause 2.1). Legacy prices below today's tariff are re-priced at the renewal review, before the notice date; after it they roll over." },
  { type: "late", code: "LP", label: "Late-payment charges not applied", direction: "leakage", owner: { team: "Credit control", agent: "finance" }, action: "Invoice the late-payment charges", rule: `Late-payment charges run from the ${BILLING.lateFromDays}th day after the due date at ${round(BILLING.lateRate * 100, 2)}% a year (MSFA 6.3.3): they go on the next invoice once the late payment arrives, and accrue on what is still unpaid.` },
];
const TYPE = table(FINDING_TYPES.map((t) => [t.type, t]));
const SCAN_PERIODS = 3;
const MIN_QAR = 250;
const TOLERANCE = (tariff) => Math.max(25, tariff * 0.01);

const findingId = (type, key) => `RA-${TYPE[type].code}-${hash(`${type}:${key}`).toString(36).toUpperCase().padStart(6, "0").slice(-6)}`;
function ownerOf(type, client, override = null) {
  const t = TYPE[type];
  const o = { ...t.owner, ...(override ?? {}) };
  const person = o.person ?? (["tariff", "renewals"].includes(type) && client ? accountManagerOf(client).name : "QNBN Finance");
  return { team: o.team, person, agent: o.agent, agentName: agentLabel(o.agent) };
}
function finding(type, key, fields) {
  const c = CLIENT[fields.client] ?? null;
  return {
    id: findingId(type, key),
    type,
    typeLabel: TYPE[type].label,
    direction: TYPE[type].direction,
    client: fields.client ?? null,
    clientName: c?.name ?? null,
    clientShort: c?.short ?? null,
    recurring: false,
    monthlyQar: null,
    refs: {},
    ...fields,
    amountQar: round(fields.amountQar),
    owner: ownerOf(type, c, fields.owner),
    action: fields.action ?? TYPE[type].action,
    since: fields.since != null ? new Date(fields.since).toISOString() : null,
  };
}

// ---------- the tariff a service should be on ----------
const BANDED = new Set(["P2P-2", "P2P-1F", "CO-CO", "MBH", "C2NSE"]);
/** The monthly charge at the published tariff for a service, or null when it cannot be checked fairly. */
export function tariffCheck(s, client) {
  if (!BANDED.has(s.product)) return null;
  // Rings and small-cell bundles on one named circuit carry many links: their price is the sub-framework agreement's.
  if (s.flagship && ["MBH", "C2NSE"].includes(s.product)) return null;
  const p = PRODUCTS[s.product];
  const km = Number(s.distanceKm) || 0;
  // A radial distance is measured to about 150 m (10 m on the metre bands of R-06): too close to a band's edge to judge.
  const edge = p.unit === "m" ? 0.01 : 0.15;
  if (p.bands.some((b) => Math.abs(km - b) < edge)) return null;
  let q;
  try {
    q = quote({ product: s.product, distanceKm: km, connections: s.connections ?? 1, education: Boolean(client?.education) });
  } catch {
    return null;
  }
  if (q.projectAnalysis || q.beyondLimit) return null;
  const gap = round(q.mrc - (s.mrc ?? 0));
  return { tariff: q.mrc, charged: s.mrc ?? 0, gap, band: q.band, tariffCode: q.tariff, off: Math.abs(gap) > TOLERANCE(q.mrc) };
}

// ---------- the checks ----------
function billingChecks(d, out) {
  const issued = d.invoices.filter((i) => i.issuedAt != null && i.issuedAt <= d.now && i.periodEndAt != null);
  const periods = [...new Set(issued.map((i) => i.period))].sort().slice(-SCAN_PERIODS);
  const byClient = new Map();
  for (const s of d.services) (byClient.get(s.client) ?? byClient.set(s.client, []).get(s.client)).push(s);
  for (const period of periods) {
    const [y, m] = period.split("-").map(Number);
    // The history's invoices bill what was live on the 15th of the month (server/qnbn-data.js's revenue rows).
    const snap = Date.UTC(y, m - 1, 15);
    for (const inv of issued.filter((i) => i.period === period)) {
      const start = inv.periodStartAt;
      const end = inv.periodEndAt;
      const days = Math.max(1, Math.round((end - start) / DAY));
      const raw = (t) => (t == null ? null : inv.live ? t : t - d.shift);
      const services = (byClient.get(inv.client) ?? []).filter((s) => s.status !== "pending" && s.activatedAt != null);
      const lines = inv.lines ?? d.lines?.(inv) ?? null;
      const unbilled = [];
      const ceased = [];
      for (const fam of [...new Set(services.map((s) => FAMILY[s.product] ?? "P2P"))]) {
        const mine = services.filter((s) => (FAMILY[s.product] ?? "P2P") === fam);
        const line = lines?.find((l) => l.kind === "recurring" && l.family === fam) ?? null;
        const live = (s, t) => raw(s.activatedAt) <= t && (s.ceasedAt == null || raw(s.ceasedAt) > t);
        if (inv.live) {
          // A live billing run bills every service live at any time in the period, for the whole month.
          const inventory = mine.filter((s) => raw(s.activatedAt) <= end && (s.ceasedAt == null || raw(s.ceasedAt) > start));
          const billed = line?.services ?? inventory.length;
          const missing = inventory.length - billed;
          if (missing > 0) for (const s of inventory.sort((a, b) => b.activatedAt - a.activatedAt).slice(0, missing)) unbilled.push({ s, fam, line, days, amount: s.mrc, from: s.activatedAt, why: "handover" });
          for (const s of inventory.filter((x) => x.ceasedAt != null && x.ceasedAt > start && x.ceasedAt < end)) ceased.push({ s, fam, line, over: Math.max(1, Math.round((end - s.ceasedAt) / DAY)), days });
          continue;
        }
        const inventory = mine.filter((s) => live(s, end));
        const atSnap = mine.filter((s) => live(s, snap));
        // Handed over after the snapshot and before the cut-off (as the records show it too): never billed for those days.
        const late = inventory.filter((s) => raw(s.activatedAt) > snap && s.activatedAt <= end).sort((a, b) => b.activatedAt - a.activatedAt);
        // The invoice's line is the truth when it disagrees with the snapshot rule: then only the count it is short by.
        const missing = line && line.services !== atSnap.length ? Math.max(0, inventory.length - line.services) : late.length;
        for (const s of late.slice(0, missing)) unbilled.push({ s, fam, line, days, amount: (s.mrc * Math.max(1, Math.round((end - s.activatedAt) / DAY))) / days, unbilledDays: Math.max(1, Math.round((end - s.activatedAt) / DAY)), from: s.activatedAt, why: "handover" });
        // Ceased before the snapshot: its last days in the period were not billed either.
        for (const s of mine.filter((x) => x.ceasedAt != null && raw(x.ceasedAt) > start && raw(x.ceasedAt) <= snap && raw(x.activatedAt) <= start && x.ceasedAt > start)) {
          const lastDays = Math.max(1, Math.round((s.ceasedAt - start) / DAY));
          unbilled.push({ s, fam, line, days, amount: (s.mrc * lastDays) / days, unbilledDays: lastDays, from: s.ceasedAt, why: "final" });
        }
        // Ceased after the snapshot and before the cut-off: billed for the whole month all the same.
        for (const s of mine.filter((x) => x.ceasedAt != null && raw(x.ceasedAt) > snap && raw(x.ceasedAt) <= end && x.ceasedAt <= end && raw(x.activatedAt) <= snap)) ceased.push({ s, fam, line, over: Math.max(1, Math.round((end - s.ceasedAt) / DAY)), days });
      }
      const range = `${dayText(start)} to ${dayText(end - 1000)}`;
      if (unbilled.length) {
        const amount = sum(unbilled, "amount");
        const handover = unbilled.filter((u) => u.why === "handover");
        const final = unbilled.filter((u) => u.why === "final");
        out.push(
          finding("unbilled", `${inv.client}|${period}`, {
            client: inv.client,
            title: `${plural(unbilled.length, "service")} live in ${monthText(period)} missing from invoice ${inv.id}`,
            amountQar: amount,
            basis: unbilled.map((u) => `${u.s.id}: ${u.unbilledDays ? `${u.unbilledDays} of ${u.days} days` : "the whole month"} of ${qarText(u.s.mrc)} a month`).join("; "),
            since: inv.issuedAt,
            evidence: [
              `Invoice ${inv.id} (${monthText(period)}, ${range}) was issued on ${dayText(inv.issuedAt)}.`,
              ...[...new Set(unbilled.map((u) => u.fam))].map((fam) => {
                const line = unbilled.find((u) => u.fam === fam)?.line;
                return line ? `Its line “${line.label}” bills ${plural(line.services, "service")} for ${qarText(line.amount)}.` : `It has no recurring line for ${FAMILIES[fam]?.label ?? fam}.`;
              }),
              ...handover.slice(0, 6).map((u) => `${u.s.id} (${clip(u.s.name, 70)}) live since ${dayText(u.s.activatedAt)}${u.s.order ? ` (order ${u.s.order} handed over)` : ""}: not on the invoice, first billed on the next one.`),
              ...final.slice(0, 4).map((u) => `${u.s.id} (${clip(u.s.name, 70)}) live until it ceased on ${dayText(u.s.ceasedAt)}: its last ${plural(u.unbilledDays, "day")} were never billed.`),
              handover.length + final.length > 10 ? `And ${handover.length + final.length - 10} more services on the same invoice.` : null,
            ].filter(Boolean),
            refs: { invoice: inv.id, services: unbilled.map((u) => u.s.id), orders: unbilled.map((u) => u.s.order).filter(Boolean) },
            action: `Back-bill ${qarText(amount)} on ${CLIENT[inv.client]?.short ?? inv.client}'s next invoice and send the handover dates to billing the day they happen`,
          }),
        );
      }
      if (ceased.length) {
        const amount = sum(ceased, (c) => (c.s.mrc * c.over) / c.days);
        out.push(
          finding("ceased", `${inv.client}|${period}`, {
            client: inv.client,
            title: `${plural(ceased.length, "ceased service")} billed for the whole of ${monthText(period)} on ${inv.id}`,
            amountQar: amount,
            basis: ceased.map((c) => `${c.s.id}: ${c.over} days after it ceased, of ${qarText(c.s.mrc)} a month`).join("; "),
            since: inv.issuedAt,
            evidence: [
              `Invoice ${inv.id} (${monthText(period)}, ${range}) bills the month in full.`,
              ...ceased.slice(0, 8).map((c) => `${c.s.id} (${clip(c.s.name, 70)}) ceased on ${dayText(c.s.ceasedAt)}: billed ${plural(c.over, "day")} past its last day.`),
              ...d.disputes.filter((x) => x.client === inv.client && x.reason === "ceased" && x.open).map((x) => `The client has already raised dispute ${x.id}: “${x.reasonLabel}” (${qarText(x.amount)}).`),
            ],
            refs: { invoice: inv.id, services: ceased.map((c) => c.s.id) },
            action: `Issue a credit note for ${qarText(amount)} to ${CLIENT[inv.client]?.short ?? inv.client} before it raises a billing dispute`,
          }),
        );
      }
    }
  }
}

function tariffChecks(d, out) {
  const renewing = new Map();
  for (const a of d.agreements.filter((x) => x.type === "msfa" && x.termEndAt > d.now)) {
    const days = a.noticeByAt != null ? Math.floor((a.noticeByAt - d.now) / DAY) : null;
    if (days == null) continue;
    if ((days >= 0 && days <= 183) || (days < 0 && /notice date passed/i.test(a.status ?? "") && days >= -365)) renewing.set(a.client, { ...a, days });
  }
  const under = new Map();
  for (const s of d.services.filter((x) => x.status === "active")) {
    const c = CLIENT[s.client];
    const t = tariffCheck(s, c);
    if (!t?.off) continue;
    if (t.gap > 0 && renewing.has(s.client)) {
      (under.get(s.client) ?? under.set(s.client, []).get(s.client)).push({ s, t });
      continue;
    }
    // Above the tariff is the premium a sub-framework agreement sets for an enhanced or critical SLA.
    if (t.gap < 0 && s.flagship && ["Critical", "Enhanced"].includes(s.sla)) continue;
    const below = t.gap > 0;
    out.push(
      finding("tariff", s.id, {
        client: s.client,
        title: below ? `${s.id} charged ${qarText(t.gap)} a month below tariff ${t.tariffCode}` : `${s.id} charged ${qarText(-t.gap)} a month above tariff ${t.tariffCode}`,
        amountQar: Math.abs(t.gap) * 12,
        recurring: true,
        monthlyQar: Math.abs(t.gap),
        direction: below ? "leakage" : "overbilling",
        basis: `12 months of the ${qarText(Math.abs(t.gap))} monthly difference`,
        since: s.activatedAt,
        evidence: [
          `${s.id} (${clip(s.name, 80)}): ${PRODUCTS[s.product].name}, ${s.distanceKm} km radial distance (band ${t.band})${(s.connections ?? 1) > 1 ? `, ${s.connections} connections` : ""}.`,
          `Charged ${qarText(t.charged)} a month; the CRA-approved tariff ${t.tariffCode} gives ${qarText(t.tariff)}${c?.education ? " after the 15% education discount" : ""}.`,
          below ? "No sub-framework agreement price on file below the tariff: the same product costs other clients more (non-discrimination)." : `The service is on the ${s.sla} SLA profile: no sub-framework agreement justifies a price above the tariff.`,
        ],
        refs: { service: s.id },
        action: below ? `Re-price ${s.id} to ${qarText(t.tariff)} a month with 3 months' notice under the framework agreement` : `Bring ${s.id} to ${qarText(t.tariff)} a month and credit the difference since the last price change`,
      }),
    );
  }
  for (const [clientId, list] of under) {
    const a = renewing.get(clientId);
    const gap = sum(list, (x) => x.t.gap);
    const passed = a.days < 0;
    const short = CLIENT[clientId]?.short ?? clientId;
    out.push(
      finding("renewals", a.id, {
        client: clientId,
        title: passed ? `${a.id} renewed by default on legacy prices: ${qarText(gap)} a month below tariff` : `${a.id} notice date in ${plural(a.days, "day")}: ${qarText(gap)} a month below tariff to re-price`,
        amountQar: gap * 12,
        recurring: true,
        monthlyQar: gap,
        basis: `12 months of the ${qarText(gap)} monthly gap to the published tariff`,
        since: a.noticeByAt,
        evidence: [
          `${a.title}: ${a.edition ?? "framework agreement"}, ${a.status.toLowerCase()}. Notice date ${dayText(a.noticeByAt)}; the term ends on ${dayText(a.termEndAt)} and renews for five years on its current terms.`,
          ...list.map(({ s, t }) => `${s.id} (${clip(s.name, 70)}) at ${qarText(t.charged)} a month; tariff ${t.tariffCode} for ${t.band} is ${qarText(t.tariff)}.`),
          passed ? "The notice date passed with no renewal review held: the legacy prices roll over for another five years unless the client agrees new ones." : `A renewal review before ${dayText(a.noticeByAt)} can move ${plural(list.length, "circuit")} to the tariff.`,
        ],
        refs: { agreement: a.id, services: list.map((x) => x.s.id) },
        action: passed ? `Hold the renewal review with ${short} now and agree the published tariff for the next term` : `Serve ${short} the price review before ${dayText(a.noticeByAt)}`,
      }),
    );
  }
}

const AVOIDABLE = [
  [/road-closure permit/i, "exclusion", "the repair waited for a road-closure permit", "The repair waited for the authority's road-closure permit: time the SLA excludes was counted against QNBN", "Claim the exclusion with the authority's permit record, and record it on the ticket so the clock stops next time", { team: "SLA & regulatory", agent: "finance" }],
  [/wrong circuit/i, "duplicate", "the credit was raised on the wrong circuit, then again on the right one", "The credit was raised against the wrong circuit and then again on the right one: paid twice", "Reverse the credit on the wrong circuit on the next invoice", { team: "Billing operations", agent: "finance" }],
  [/far side of the network/i, "dispatch", "the splicing crew came from the far side of the network", "The splicing crew came from the far side of the network: the nearest crew would have met the target", "Dispatch the nearest qualified crew first (Karim checks crew positions before he calls)", { team: "Field operations", agent: "transport", person: "Mariam Al-Sulaiti" }],
  [/spare cable not on the van/i, "spares", "spare cable was not on the van", "Spare cable was not on the van: a second trip to the depot", "Stock the vans' minimum spare cable and closures (procurement)", { team: "Field operations", agent: "transport", person: "Latifa Al-Mohannadi" }],
  [/no RFTS monitoring/i, "monitoring", "the route has no RFTS monitoring", "The route has no RFTS monitoring: the fault was found late", "Put the route on the remote fibre test system", { team: "Network operations", agent: "operations", person: "Mariam Al-Sulaiti" }],
];
const CONTROLLABLE = new Set(["splice", "water", "odf", "power", "rodent", "planned"]);
const RECOVERED_CLAIM = new Set(["Recovered in full", "Settled"]);

function creditChecks(d, out) {
  const since = d.now - 90 * DAY;
  const claimOf = (t) => d.claims.find((c) => (c.ticket && c.ticket === t.id) || (t.incident && c.incident === t.incident)) ?? null;
  for (const t of d.tickets.filter((x) => x.creditQar > 0 && x.restoredAt != null && x.restoredAt >= since)) {
    const claim = claimOf(t);
    // A credit inside a damage claim that came back from the contractor cost QNBN nothing.
    if (claim && RECOVERED_CLAIM.has(claim.outcome)) continue;
    const related = d.complaints.filter((c) => c.rootCause && (c.related === t.id || (c.category === "credit" && c.client === t.client && c.compensationQar === t.creditQar)));
    const hit = related.map((c) => [c, AVOIDABLE.find(([re]) => re.test(c.rootCause))]).find(([, rule]) => rule);
    const job = d.jobs.find((j) => j.ticket === t.id) ?? null;
    const late = Math.round((t.hoursOver ?? 0) * 60);
    if (hit) {
      const [c, [, kind, short, why, action, owner]] = hit;
      const amount = kind === "duplicate" ? c.compensationQar || t.creditQar : t.creditQar;
      out.push(
        finding("credits", `${t.id}|${kind}`, {
          client: t.client,
          title: `${qarText(amount)} credit on ${t.id} was avoidable: ${short}`,
          amountQar: amount,
          basis: `the service credit paid on ${t.id}`,
          since: t.restoredAt,
          evidence: [
            `Ticket ${t.id} (${t.priority}, ${t.causeLabel ?? t.cause}): restored after ${round(t.frtHours ?? 0, 1)} h against a ${t.frtTargetHours} h target (${t.slaProfile}), ${late} minutes late; credit ${qarText(t.creditQar)}.`,
            `Complaint ${c.id} found the root cause: “${c.rootCause}”.`,
            why,
            job ? `Field job ${job.id}: ${job.crew}, ${job.travelMin} min travel, ${job.workMin ?? "–"} min on site.` : null,
            claim ? `Damage claim ${claim.id} (${claim.status}) does not bring it back.` : null,
          ].filter(Boolean),
          refs: { ticket: t.id, complaint: c.id, incident: t.incident, job: job?.id ?? null },
          owner,
          action,
        }),
      );
      continue;
    }
    if (CONTROLLABLE.has(t.cause) && t.hoursOver > 0 && t.hoursOver <= 1 && !claim) {
      out.push(
        finding("credits", `${t.id}|near-miss`, {
          client: t.client,
          title: `${qarText(t.creditQar)} credit on ${t.id}: the repair missed its target by ${late} minutes`,
          amountQar: t.creditQar,
          basis: `the service credit paid on ${t.id}`,
          since: t.restoredAt,
          evidence: [
            `Ticket ${t.id} (${t.priority}, ${t.causeLabel ?? t.cause})${t.incident ? `, part of major incident ${t.incident}` : ""}: restored after ${round(t.frtHours ?? 0, 2)} h against a ${t.frtTargetHours} h target (${t.slaProfile}).`,
            `${late} minutes over the target cost ${qarText(t.creditQar)} (the first credit band: 5% of the monthly charge for up to 2 hours late).`,
            job ? `Field job ${job.id}: ${job.crew} dispatched ${Math.max(0, Math.round((job.dispatchedAt - t.openedAt) / 60_000))} min after the alarm, ${job.travelMin} min travel.` : null,
            `${t.causeLabel ?? t.cause} is a cause QNBN controls: no exclusion applies.`,
          ].filter(Boolean),
          refs: { ticket: t.id, incident: t.incident, job: job?.id ?? null },
          owner: { team: "Field operations", agent: "transport", person: "Mariam Al-Sulaiti" },
          action: "Dispatch on the first RFTS alarm and pre-position a splicing crew on this route during the works season",
        }),
      );
    }
  }
}

function claimChecks(d, out) {
  const from = d.now - 90 * DAY;
  const until = d.now - 5 * DAY;
  const claimed = new Set(d.claims.flatMap((c) => [c.ticket, c.incident].filter(Boolean)));
  const permitFor = (segment, at) => d.permits.find((p) => p.segment === segment && p.startsAt <= at && p.endsAt >= at) ?? null;
  for (const t of d.tickets.filter((x) => x.cause === "excavation" && !x.incident && x.status === "resolved" && x.segment && x.openedAt >= from && x.openedAt <= until)) {
    if (claimed.has(t.id)) continue;
    const p = permitFor(t.segment, t.openedAt);
    if (!p) continue;
    // The claim's figures, as QNBN's claims are built: the repair, the credits paid and the investigation.
    const rand = rng(`claim:${t.id}`);
    rand();
    const repair = Math.round(6000 + 16000 * rand());
    const investigation = Math.round((1500 + 2700 * rand()) / 50) * 50;
    const amount = repair + (t.creditQar ?? 0) + investigation;
    const job = d.jobs.find((j) => j.ticket === t.id) ?? null;
    out.push(
      finding("claims", t.id, {
        client: t.client,
        title: `No damage claim for the cut on ${t.segment} under dig permit ${p.id} (${p.authority})`,
        amountQar: amount,
        basis: `repair ${qarText(repair)} + service credits ${qarText(t.creditQar ?? 0)} + investigation ${qarText(investigation)}`,
        since: t.openedAt,
        evidence: [
          `Ticket ${t.id} (${dayText(t.openedAt)}): ${clip(t.title, 120)}.`,
          `Dig permit ${p.id} (${p.project}, ${p.authority}) was active on ${segText(t.segment)} that day${p.km != null ? `, at ${p.km} km` : ""}${p.distanceM != null ? `, ${p.distanceM} m from the duct` : ""}.`,
          job ? `Field job ${job.id}: ${job.crew} (${job.contractor}) repaired it in ${job.workMin ?? "–"} minutes.` : null,
          t.creditQar ? `Service credits paid: ${qarText(t.creditQar)}.` : "No service credit was due.",
          "No damage claim on file for this ticket.",
        ].filter(Boolean),
        refs: { ticket: t.id, permit: p.id, job: job?.id ?? null },
        action: `Raise the claim on the contractor of ${p.authority}'s ${p.project.toLowerCase()} with the RFTS trace, the DAS record and the site photographs`,
      }),
    );
  }
  for (const i of d.incidents.filter((x) => x.permit && ["excavation", "civil"].includes(x.cause) && x.openedAt >= from && x.openedAt <= until && !claimed.has(x.id))) {
    const p = d.permits.find((x) => x.id === i.permit) ?? null;
    const investigation = 3000;
    const amount = (i.repairQar ?? 0) + (i.creditsQar ?? 0) + investigation;
    out.push(
      finding("claims", i.id, {
        client: null,
        title: `No damage claim for major incident ${i.id} (${p?.holder ?? i.permit})`,
        amountQar: amount,
        basis: `repair ${qarText(i.repairQar ?? 0)} + service credits ${qarText(i.creditsQar ?? 0)} + investigation ${qarText(investigation)}`,
        since: i.openedAt,
        evidence: [`Major incident ${i.id} (${dayText(i.openedAt)}): ${clip(i.title, 120)}; ${plural(i.servicesDown, "service")} down for ${round(i.durationH ?? 0, 1)} h.`, `Dig permit ${i.permit}${p ? ` (${p.holder})` : ""} on ${segText(i.segment)}.`, "No damage claim on file for this incident."],
        refs: { incident: i.id, permit: i.permit },
        action: "Raise the claim on the permit holder's contractor with the incident's evidence pack",
      }),
    );
  }
}

function lateChargeChecks(d, out) {
  const grace = BILLING.lateFromDays * DAY;
  const byClient = new Map();
  const add = (client, item) => (byClient.get(client) ?? byClient.set(client, []).get(client)).push(item);
  const lineText = (inv) => (d.lines?.(inv) ?? inv.lines ?? []).filter((l) => l.kind === "late").map((l) => l.label).join(" ");
  for (const inv of d.invoices.filter((i) => i.issuedAt != null && i.issuedAt <= d.now)) {
    if (inv.balance <= 0.5 && inv.latePaymentCharge > 0 && inv.lastPaymentAt != null && inv.lastPaymentAt > inv.dueAt + grace && inv.lastPaymentAt >= d.now - 120 * DAY) {
      const later = d.invoices.filter((x) => x.client === inv.client && x.issuedAt > inv.lastPaymentAt && x.issuedAt <= d.now);
      if (later.some((x) => lineText(x).includes(inv.id))) continue;
      add(inv.client, { inv, amount: inv.latePaymentCharge, kind: "paid", days: Math.round((inv.lastPaymentAt - inv.dueAt - grace) / DAY) });
    } else if (inv.balance > 0.5 && d.now > inv.dueAt + grace) {
      const owed = Math.max(0, inv.balance - (inv.disputed ?? 0));
      const days = (d.now - inv.dueAt - grace) / DAY;
      const amount = round(owed * BILLING.lateRate * (days / 365), 2);
      if (amount >= 1) add(inv.client, { inv, amount, kind: "accruing", days: Math.round(days), owed });
    }
  }
  for (const [client, items] of byClient) {
    const amount = sum(items, "amount");
    if (amount < 50) continue;
    const short = CLIENT[client]?.short ?? client;
    const paid = items.filter((x) => x.kind === "paid");
    const accruing = items.filter((x) => x.kind === "accruing");
    out.push(
      finding("late", client, {
        client,
        title: `${qarText(amount)} of late-payment charges not invoiced to ${short}`,
        amountQar: amount,
        basis: `${round(BILLING.lateRate * 100, 2)}% a year from the ${BILLING.lateFromDays}th day after the due date`,
        since: Math.min(...items.map((x) => x.inv.dueAt + grace)),
        evidence: [
          ...paid.slice(0, 5).map((x) => `${x.inv.id} (${monthText(x.inv.period)}, ${qarText(x.inv.total)}) paid on ${dayText(x.inv.lastPaymentAt)}, ${plural(x.days, "day")} past the grace period: ${qarText(x.amount)} due, on no invoice yet.`),
          ...accruing.slice(0, 5).map((x) => `${x.inv.id} (${monthText(x.inv.period)}): ${qarText(x.owed)} unpaid, ${x.inv.daysOverdue} days overdue: ${qarText(x.amount)} accrued so far.`),
          items.length > 10 ? `And ${items.length - 10} more invoices.` : null,
          `MSFA clause 6.3.3: ${round(BILLING.lateRate * 100, 2)}% a year from the ${BILLING.lateFromDays}th day after the due date, charged on the next invoice; QNBN's billing runs on the ${BILLING.cutoffDay}th.`,
        ].filter(Boolean),
        refs: { invoices: items.map((x) => x.inv.id) },
        action: `Put ${qarText(amount)} of late-payment charges on ${short}'s next invoice${accruing.length ? " and send a statement of the charges still accruing" : ""}`,
      }),
    );
  }
}

const FIELDS = ["services", "invoices", "tickets", "incidents", "claims", "permits", "agreements", "complaints", "disputes", "jobs"];
/**
 * The revenue assurance findings for a read of the records: `d` has now, shift (how far the history moved), services,
 * invoices (with their lines, or `lines(invoice)`), tickets, incidents, claims, permits, agreements, complaints,
 * disputes and jobs, times in epoch milliseconds (client-health.js's snapshot gives exactly that). Pure.
 */
export function findingsFrom(d) {
  const data = { now: d.now ?? Date.now(), shift: d.shift ?? 0, lines: d.lines ?? null };
  for (const k of FIELDS) data[k] = d[k] ?? [];
  const out = [];
  billingChecks(data, out);
  tariffChecks(data, out);
  creditChecks(data, out);
  claimChecks(data, out);
  lateChargeChecks(data, out);
  const seen = new Set();
  // Below QAR 250 a finding costs more to chase than it brings back.
  return out.filter((f) => f.amountQar >= MIN_QAR && !seen.has(f.id) && seen.add(f.id));
}

// ---------- the state: what is in recovery, recovered or dismissed ----------
export const events = new EventEmitter();
let state = { version: 1, findings: {} };
let write = null;
const save = () => (write ??= writeQueue(nocFile("revenue-assurance"), "noc-revenue-assurance"))(JSON.stringify(state, null, 1));
let sendMail = null;
/** The tests give their own mailer (`(spec) => record`); the app uses server/mailer.js. */
export const useMailer = (fn) => void (sendMail = fn);

export async function load() {
  const data = await readJson(nocFile("revenue-assurance"));
  if (data?.version === 1) state = { version: 1, findings: data.findings ?? {} };
}
export function start() {}
export async function reset() {
  state = { version: 1, findings: {} };
  await save();
  events.emit("change");
}

const STATUS_LABEL = { open: "Found", in_recovery: "In recovery", recovered: "Recovered", dismissed: "Dismissed" };
function withState(f) {
  const s = state.findings[f.id];
  const status = s?.status ?? "open";
  return { ...f, status, statusLabel: STATUS_LABEL[status], recovery: s ? { ...s, history: (s.history ?? []).slice(-8) } : null };
}

/** The data findingsFrom reads, from QNBN's live records. */
function liveData(records, now) {
  const d = snapshot({ records, now });
  const out = { now: d.now, shift: d.shift, lines: (inv) => d.invoiceLines(inv.id, inv.live), source: d };
  for (const k of FIELDS) out[k] = d[k];
  return out;
}
// The findings of one read of the records (the read is shared for a few seconds): the page, the CEO's view and the AI ask together.
const computed = new WeakMap();
function findingsOf(d) {
  const key = d.source ?? d;
  if (!computed.has(key)) computed.set(key, findingsFrom(d));
  return computed.get(key);
}
/** Late-payment charges that went on invoices issued since `from` (their "late" lines). */
const lateApplied = (d, from) => round(sum(d.invoices.filter((i) => i.issuedAt != null && i.issuedAt >= from && i.issuedAt <= d.now), (i) => sum((i.lines ?? d.lines?.(i) ?? []).filter((l) => l.kind === "late"), "amount")));

/**
 * Revenue assurance now: every finding (evidence, QAR, owner, status), the totals found, open, in recovery and
 * recovered, the findings by type, and what QNBN recovered this year (damage claims settled, late-payment charges
 * invoiced and the findings recovered here). Plain JSON.
 */
export function revenueAssurance({ records = qnbn, now = Date.now(), data = null } = {}) {
  const d = data ? { shift: 0, now, ...data } : liveData(records, now);
  const rank = { open: 0, in_recovery: 1, recovered: 2, dismissed: 3 };
  const findings = findingsOf(d)
    .map(withState)
    .sort((a, b) => rank[a.status] - rank[b.status] || b.amountQar - a.amountQar);
  const of = (status) => findings.filter((f) => f.status === status);
  const recoveredQar = round(sum(of("recovered"), (f) => f.recovery?.recoveredQar ?? f.amountQar));
  const yearStart = Date.UTC(new Date(now + 3 * 3_600_000).getUTCFullYear(), 0, 1) - 3 * 3_600_000;
  const claimsQar = round(sum((d.claims ?? []).filter((c) => c.closedAt != null && c.closedAt >= yearStart && c.closedAt <= now), "recoveredQar"));
  const lateQar = lateApplied({ invoices: [], ...d, now }, yearStart);
  const totals = {
    findings: findings.length,
    foundQar: round(sum(findings, "amountQar")),
    open: of("open").length,
    openQar: round(sum(of("open"), "amountQar")),
    inRecovery: of("in_recovery").length,
    inRecoveryQar: round(sum(of("in_recovery"), "amountQar")),
    recovered: of("recovered").length,
    recoveredQar,
    dismissed: of("dismissed").length,
    leakageQar: round(sum(findings.filter((f) => f.direction === "leakage"), "amountQar")),
    overbillingQar: round(sum(findings.filter((f) => f.direction === "overbilling"), "amountQar")),
    costQar: round(sum(findings.filter((f) => f.direction === "cost"), "amountQar")),
    recurringMonthlyQar: round(sum(findings.filter((f) => f.recurring), "monthlyQar")),
  };
  return {
    at: new Date(now).toISOString(),
    totals,
    recoveredThisYear: { totalQar: round(claimsQar + lateQar + recoveredQar), claimsQar, lateChargesQar: lateQar, assuranceQar: recoveredQar, note: "Damage claims settled by contractors, late-payment charges on invoices paid this year, and the findings recovered here" },
    byType: FINDING_TYPES.map((t) => {
      const list = findings.filter((f) => f.type === t.type);
      return { type: t.type, code: t.code, label: t.label, direction: t.direction, rule: t.rule, owner: ownerOf(t.type, null).team, count: list.length, amountQar: round(sum(list, "amountQar")), open: list.filter((f) => f.status === "open").length, inRecovery: list.filter((f) => f.status === "in_recovery").length, recovered: list.filter((f) => f.status === "recovered").length };
    }),
    findings,
  };
}

const FINANCE = { key: "qnbn_finance", name: "QNBN Finance · Billing & Revenue Assurance", role: "Finance", email: "finance@qnbn.example", realEmail: null };

/** Amira's email to QNBN Finance with a finding's evidence; what would have been sent when email is not set up. */
async function emailFinance(f, by) {
  const subject = `Revenue assurance ${f.id}: ${qarText(f.amountQar)} · ${f.clientShort ?? f.typeLabel}`;
  const spec = {
    agentKey: "finance",
    to: FINANCE,
    kind: "revenue-assurance",
    subject,
    heading: "Revenue assurance: a finding to recover",
    subheading: `${f.typeLabel} · ${f.clientName ?? "QNBN"} · ${qarText(f.amountQar)}`,
    blocks: [
      { type: "paragraph", text: `Finance team, revenue assurance found ${f.typeLabel.toLowerCase()}${f.clientName ? ` on ${f.clientName}` : ""}: ${f.title}. ${by ? `${by} put it in recovery` : "It is in recovery"}; the evidence is below.` },
      { type: "facts", rows: [["Finding", f.id], ["Client", f.clientName ?? "–"], ["Type", f.typeLabel], ["Amount", qarText(f.amountQar)], ["Basis", f.basis], ["Owner", `${f.owner.team} · ${f.owner.person}`], ["Requested by", by ?? "Revenue assurance"]] },
      { type: "list", title: "Evidence", items: f.evidence.slice(0, 12) },
      { type: "callout", tone: "warn", title: "What to do", text: f.action },
      { type: "paragraph", text: "Reply when it is done: the finding shows as recovered on the CEO's revenue assurance page once you confirm the amount." },
    ],
  };
  try {
    let send = sendMail;
    if (!send) {
      const { mailer } = await import("../mailer.js");
      send = (s) => mailer.send(s);
    }
    const r = await send(spec);
    return { id: r?.id ?? null, status: r?.status ?? "preview", deliveredTo: r?.deliveredTo ?? null, reason: r?.reason ?? null, subject, to: FINANCE.name, from: agentLabel("finance") };
  } catch (error) {
    return { id: null, status: "not sent", deliveredTo: null, reason: clip(error.message, 200), subject, to: FINANCE.name, from: agentLabel("finance"), would: { subject, blocks: spec.blocks } };
  }
}

function findOne(findingId, opts) {
  const r = revenueAssurance(opts);
  const f = r.findings.find((x) => x.id === findingId);
  if (!f) throw Object.assign(new Error(`No revenue assurance finding ${String(findingId).slice(0, 40)}: the records may have changed since it was found`), { status: 404 });
  return f;
}

/**
 * Recover a finding: it goes in recovery (in data/noc-revenue-assurance.json) and Amira emails QNBN Finance its
 * evidence. Email that is not set up does not stop it: the answer says what was (or would have been) sent.
 */
export async function recover(findingId, { by = null, records = qnbn, now = Date.now(), data = null } = {}) {
  const f = findOne(findingId, { records, now, data });
  if (f.status !== "open") throw Object.assign(new Error(`${f.id} is already ${f.statusLabel.toLowerCase()}${f.recovery?.by ? ` (${f.recovery.by})` : ""}`), { status: 409 });
  const at = new Date(now).toISOString();
  state.findings[f.id] = { status: "in_recovery", by, at, amountQar: f.amountQar, type: f.type, client: f.client, title: f.title, history: [{ at, by, action: "in recovery" }] };
  await save();
  const email = await emailFinance(f, by);
  state.findings[f.id].email = { id: email.id, status: email.status, deliveredTo: email.deliveredTo, reason: email.reason, subject: email.subject };
  state.findings[f.id].history.push({ at: new Date().toISOString(), by: email.from, action: `emailed ${FINANCE.name} (${email.status})` });
  await save();
  events.emit("change");
  return { finding: withState(f), email };
}

/** Close a finding: `recovered` (with the amount finance confirmed, the finding's own by default) or `dismissed`. */
export async function resolve(findingId, { by = null, outcome = "recovered", amountQar = null, note = null, records = qnbn, now = Date.now(), data = null } = {}) {
  if (!["recovered", "dismissed"].includes(outcome)) throw Object.assign(new Error("outcome must be recovered or dismissed"), { status: 400 });
  const f = findOne(findingId, { records, now, data });
  if (["recovered", "dismissed"].includes(f.status)) throw Object.assign(new Error(`${f.id} is already ${f.statusLabel.toLowerCase()}`), { status: 409 });
  const amount = outcome === "recovered" ? round(Number.isFinite(Number(amountQar)) && Number(amountQar) > 0 ? Math.min(Number(amountQar), f.amountQar * 1.5) : f.amountQar) : 0;
  const at = new Date(now).toISOString();
  const prev = state.findings[f.id] ?? { amountQar: f.amountQar, type: f.type, client: f.client, title: f.title, history: [] };
  state.findings[f.id] = { ...prev, status: outcome, recoveredQar: amount, closedBy: by, closedAt: at, note: note ? clip(note, 300) : null, history: [...(prev.history ?? []), { at, by, action: outcome === "recovered" ? `recovered ${qarText(amount)}` : "dismissed", note: note ? clip(note, 300) : null }] };
  await save();
  events.emit("change");
  return { finding: withState(f) };
}

/** A short line for the CEO's views. */
export const assuranceLine = (r) => `${qarShort(r.totals.foundQar)} found in ${plural(r.totals.findings, "finding")} · ${qarShort(r.totals.inRecoveryQar)} in recovery · ${qarShort(r.recoveredThisYear.totalQar)} recovered this year`;
