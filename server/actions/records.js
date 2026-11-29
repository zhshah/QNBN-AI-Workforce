import { approvalFor, checkRecord, createRecord, describeRecord, previewRecord, RECORD_LABEL, RECORD_TABLES, updateRecord } from "../d365-records.js";
import { designerData, sourcesFor } from "../designer-data.js";
import { defineAction } from "../platform-actions.js";
import { actorName, clip, edition, fail, missionOf, plural } from "./kit.js";

/**
 * Records: the lists the Designer reads (its data sources: the platform's own records, Dynamics 365 views and modules,
 * Microsoft Fabric queries) and the Dynamics 365 records the AI workforce writes (server/d365-records.js): written now,
 * kept in the Dynamics 365 outbox while it reconnects, or kept in the app where none is connected, as a designed
 * process's Dynamics 365 step does. A large opportunity or work order is approved by a person first.
 */

const TABLES = RECORD_TABLES.map((t) => ({ value: t, label: RECORD_LABEL[t] }));
const lower = (value) => String(value ?? "").trim().toLowerCase();

/** A source of this edition by its key, its name or its noun ("orders", "Service orders", "order"). */
function sourceOf(given) {
  const all = sourcesFor(edition());
  const key = lower(given);
  return all.find((s) => s.key === key) ?? all.find((s) => lower(s.label) === key || (s.noun ?? []).some((n) => lower(n) === key)) ?? null;
}

/** The fields a write gives, as an object of plain names and values. */
function fieldsOf(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw fail(400, "Give the fields as names and values, for example { \"title\": \"…\" }");
  return Object.fromEntries(Object.entries(value).slice(0, 40).map(([k, v]) => [clip(k, 60), typeof v === "object" && v !== null ? JSON.stringify(v) : v]));
}

const byOf = (ctx) => {
  const w = missionOf(ctx);
  return `${actorName(ctx)}${w ? ` · ${w.title}` : ""}`;
};

/**
 * The approval rule for a write an AI agent makes outside a designed process's own gate: a large opportunity or work
 * order waits for a person (a process's Dynamics 365 step asks the designated approver; a person can run it themselves).
 */
function needsPerson(ctx, table, op, fields) {
  const needs = approvalFor({ table, op, fields });
  if (needs && ctx.agent) throw Object.assign(fail(403, `Needs a person's approval first: ${needs.reason}. A designed process's Dynamics 365 step asks the designated approver, or a person can run it themselves`), { needsApproval: true });
  return needs;
}

/** A write's result: the record and where it stands (written, waiting to sync, or kept in the app). */
function written(out) {
  if (!out?.ok) throw fail(/^There is no vendor/.test(out?.summary ?? "") ? 400 : 502, out?.summary || out?.error || "Dynamics 365 did not take it");
  const where = out.pending ? " (waiting to sync: Dynamics 365 is reconnecting)" : out.local ? " (kept in the app: no Dynamics 365 is connected)" : "";
  return { summary: `${out.summary}${where}`, data: { id: out.id ?? null, table: out.table, pending: Boolean(out.pending), local: Boolean(out.local), guid: out.guid ?? null }, link: out.link ?? null };
}

/** What a write still needs, in plain words, before anything happens (a missing name, title or record). */
function checked(write) {
  const problem = checkRecord(write);
  if (problem) throw fail(400, problem);
  return write;
}

defineAction({
  id: "crm.find",
  module: "Records",
  title: "Find records in a list",
  description: "Reads one of the Designer's data sources (the platform's own records, Dynamics 365 views and modules, Microsoft Fabric queries) with conditions, as a Find step does: how many match and the first rows with their fields.",
  inputs: [
    { key: "source", label: "List", type: "text", required: true, max: 80, help: "The list's key or name as Designer › Data sources shows it, for example orders, cases, clients, contracts, invoices, vendors, workorders or guests" },
    { key: "filters", label: "Conditions", type: "json", help: 'A list of { "field": …, "op": …, "value": … }; op: equals, not_equals, contains, not_contains, in, greater, less, at_least, at_most, within_next, within_last, passed, before, after, is_empty, not_empty, is_true, is_false' },
    { key: "sort", label: "Sort by", type: "text", max: 60, help: "A field's key or name" },
    { key: "descending", label: "Highest or latest first", type: "boolean" },
    { key: "limit", label: "At most", type: "integer", min: 1, max: 25, default: 10 },
  ],
  outputs: [
    { key: "total", label: "How many match", type: "number" },
    { key: "rows", label: "The rows: ID, name, the person to reach and the fields", type: "list" },
    { key: "fields", label: "The list's fields", type: "list" },
  ],
  risk: "read",
  permission: "view.operations",
  agentOp: "guest.read",
  async run(input) {
    const s = sourceOf(input.source);
    if (!s) throw fail(400, `“${clip(input.source, 60)}” is not a list in this edition: ${sourcesFor(edition()).map((x) => `${x.key} (${x.label})`).join(", ")}`);
    const filters = Array.isArray(input.filters) ? input.filters : input.filters ? [input.filters] : [];
    const r = await designerData.query({ source: s.key, filters, sort: input.sort ? { field: input.sort, dir: input.descending ? "desc" : "asc" } : null, limit: input.limit ?? 10 });
    if (r.unavailable) throw fail(503, r.note ?? `${s.label} could not be read`);
    const noun = s.noun?.[r.total === 1 ? 0 : 1] ?? "records";
    return {
      summary: `${plural(r.total, noun, noun)} in ${r.system}: ${r.text}${r.note ? ` · ${r.note}` : ""}`,
      data: {
        source: s.key,
        label: r.label,
        system: r.system,
        live: Boolean(r.live),
        query: r.text,
        note: r.note ?? null,
        total: r.total,
        rows: r.rows.map(({ id, name, recipient, link, values }) => ({ id, name, recipient: recipient ?? null, link: link ?? null, values })),
        fields: s.fields.map(({ key, label, type }) => ({ key, label, type })),
      },
    };
  },
});

defineAction({
  id: "crm.create",
  module: "Records",
  title: "Create a Dynamics 365 record",
  description: "Creates an opportunity, a case, a task, a note, an account or a vendor work order in Dynamics 365, as a designed process's Dynamics 365 step does: written now, kept in the outbox while Dynamics 365 reconnects, or kept in the app where none is connected. Opportunities over QAR 500,000 and work orders over QAR 150,000 are approved by a person first.",
  inputs: [
    { key: "table", label: "Kind of record", type: "enum", options: TABLES, required: true },
    { key: "fields", label: "Fields", type: "json", required: true, help: 'Its fields by their plain names, for example { "name": "Diverse route for HMC", "client": "HMC", "value": "QAR 186,000" }: an opportunity needs a name, a case a title, a task a subject, a note its text, an account a name, a work order a title' },
    { key: "regarding", label: "About (a task or a note)", type: "text", max: 120, help: "The record it goes on: case:TT-26-1234, a number (OP-…, VWO-…, TT-…), or a client's ID or name" },
  ],
  outputs: [
    { key: "id", label: "The record's number" },
    { key: "pending", label: "Waiting to sync", type: "boolean" },
    { key: "local", label: "Kept in the app", type: "boolean" },
  ],
  risk: "write",
  permission: "missions.start",
  agentOp: "crm.write",
  async run(input, ctx) {
    const fields = fieldsOf(input.fields);
    if (ctx.practice) {
      const needs = approvalFor({ table: input.table, op: "create", fields });
      const p = await previewRecord({ op: "create", table: input.table, fields, regarding: input.regarding ?? null, by: byOf(ctx) });
      // A practice run refuses what the real one would refuse, so a process's test run shows the step needs fixing.
      if (!p.ok) throw fail(400, p.summary);
      return { summary: `Would create ${describeRecord({ op: "create", table: input.table, fields, regarding: input.regarding ?? null })}${needs ? `, after a person's approval (${needs.reason})` : ""}`, data: { practice: true, ok: true, table: p.table, summary: p.summary, approval: needs?.reason ?? null } };
    }
    checked({ op: "create", table: input.table, fields, regarding: input.regarding ?? null });
    needsPerson(ctx, input.table, "create", fields);
    return written(await createRecord({ table: input.table, fields, regarding: input.regarding ?? null, by: byOf(ctx) }));
  },
});

defineAction({
  id: "crm.update",
  module: "Records",
  title: "Update a Dynamics 365 record",
  description: "Changes an opportunity, a case, a task, a note, an account or a vendor work order in Dynamics 365, found by its number or by a field's value, as a designed process's Dynamics 365 step does (the outbox and the approval rules apply alike).",
  inputs: [
    { key: "table", label: "Kind of record", type: "enum", options: TABLES, required: true },
    { key: "id", label: "Record", type: "text", max: 120, help: "Its number (OP-…, VWO-…, TT-…), a client's ID, or its ID in Dynamics 365" },
    { key: "matchField", label: "Or find it by the field", type: "text", max: 40, help: "name, title or subject" },
    { key: "matchValue", label: "… with the value", type: "text", max: 200 },
    { key: "fields", label: "Changes", type: "json", required: true, help: 'The fields that change, by their plain names, for example { "status": "Resolved" }' },
  ],
  outputs: [
    { key: "id", label: "The record's number" },
    { key: "pending", label: "Waiting to sync", type: "boolean" },
  ],
  risk: "write",
  permission: "missions.start",
  agentOp: "crm.write",
  async run(input, ctx) {
    const fields = fieldsOf(input.fields);
    if (!input.id && !input.matchValue) throw fail(400, "Say which record: its number, or a field and its value");
    const match = !input.id && input.matchValue ? { field: input.matchField || "name", value: input.matchValue } : null;
    if (ctx.practice) {
      const needs = approvalFor({ table: input.table, op: "update", fields });
      const p = await previewRecord({ op: "update", table: input.table, id: input.id ?? null, match, fields, by: byOf(ctx) });
      if (!p.ok) throw fail(400, p.summary);
      return { summary: `Would update ${describeRecord({ op: "update", table: input.table, id: input.id ?? null, match, fields })}${needs ? `, after a person's approval (${needs.reason})` : ""}`, data: { practice: true, ok: true, table: p.table, summary: p.summary, approval: needs?.reason ?? null } };
    }
    checked({ op: "update", table: input.table, id: input.id ?? null, match, fields });
    needsPerson(ctx, input.table, "update", fields);
    return written(await updateRecord({ table: input.table, ...(input.id ? { id: input.id } : { match }), fields, by: byOf(ctx) }));
  },
});
