// Microsoft Fabric (an Eventhouse's KQL database) in Admin › Integrations: what the database has of what the app needs
// (.show tables, .show functions, its schema, the streaming ingestion policy and the app's own roles), and the commands
// that add what it lacks (scripts/fabric-setup.js and scripts/qnbn-fabric.js). Tables are created or merged and functions
// created or altered: nothing is ever dropped, so running them again is safe.
import { tableCommand } from "./integration-requirements.js";

const clip = (value, max) => String(value ?? "").slice(0, max);
const quoted = (name) => `['${String(name).replace(/'/g, "")}']`;
const attempt = (work) => work().then((value) => ({ value }), (error) => ({ error: clip(error.message ?? error, 200) }));

/** What a database has: { who, tables (name → its columns), functions, streaming (true, false or null), roles (or null) }. */
export async function readFabric(client) {
  // The first query throws when the Eventhouse does not answer or does not know the app.
  const [me] = await client.query("print who = current_principal_details()", { timeoutMs: 20_000 });
  const errors = [];
  const tables = new Map((await client.mgmt(".show tables | project TableName", { timeoutMs: 30_000 })).map((r) => [r.TableName, null]));
  const schema = await attempt(() => client.mgmt(`.show database ${quoted(client.database)} schema as json`, { timeoutMs: 30_000 }));
  if (schema.value) {
    try {
      const json = JSON.parse(Object.values(schema.value[0] ?? {})[0] ?? "{}");
      for (const [name, t] of Object.entries(Object.values(json.Databases ?? {})[0]?.Tables ?? {})) tables.set(name, new Set((t.OrderedColumns ?? []).map((c) => c.Name)));
    } catch (error) {
      errors.push(`Table columns: ${clip(error.message, 120)}`);
    }
  } else errors.push(`Table columns: ${schema.error}`);
  const functions = await attempt(() => client.mgmt(".show functions | project Name", { timeoutMs: 30_000 }));
  if (functions.error) errors.push(`Functions: ${functions.error}`);
  const policy = await attempt(() => client.mgmt(`.show database ${quoted(client.database)} policy streamingingestion`, { timeoutMs: 20_000 }));
  let streaming = null;
  try {
    if (policy.value) streaming = Boolean(JSON.parse(policy.value[0]?.Policy ?? "null")?.IsEnabled);
  } catch {
    // an unreadable policy is said as unknown
  }
  const roles = await attempt(() => client.mgmt(`.show database ${quoted(client.database)} principal roles`, { timeoutMs: 20_000 }));
  const who = me?.who && typeof me.who === "object" ? me.who : null;
  return {
    who: who ? { name: who.DisplayName ?? who.FQN ?? null, fqn: who.FQN ?? null, type: who.Type ?? null } : null,
    tables,
    functions: functions.value ? new Set(functions.value.map((r) => r.Name)) : null,
    streaming,
    roles: roles.value ? [...new Set(roles.value.map((r) => String(r.Role ?? r.role ?? "")).filter(Boolean))] : null,
    errors,
  };
}

const ROLE_NEEDS = [
  ["viewer", /admin|user|viewer/i, "Viewer: the reports and Ask Fabric query the data"],
  ["ingestor", /admin|ingestor/i, "Ingestor: the app streams its rows into the tables"],
];

/** Compares a plan with what a database has: items as for Dynamics 365 (status, what is missing, who fixes it). */
export function checkFabric(plan, snap) {
  const items = [];
  const add = (item) => items.push({ missing: [], fix: null, detail: null, ...item });
  add({ id: "connection", group: "Connection", label: `The app signs in as ${snap.who?.name ?? "its identity"}`, status: "ok", detail: snap.who?.fqn ?? null });
  if (snap.roles) {
    const lacking = ROLE_NEEDS.filter(([, test]) => !snap.roles.some((r) => test.test(r)));
    const admin = snap.roles.some((r) => /admin/i.test(r));
    add({ id: "roles", group: "Connection", label: `The app's roles: ${snap.roles.join(", ") || "none"}`, status: lacking.length ? "warning" : "ok", detail: lacking.length ? `Missing: ${lacking.map(([, , text]) => text).join(" · ")}` : admin ? "It can prepare the database itself" : "To let the app prepare the database itself, give it the admin role (or run the commands below)", missing: lacking.map(([name]) => name), fix: lacking.length ? "admin" : null });
  } else add({ id: "roles", group: "Connection", label: "The app's roles", status: "unknown", detail: "Could not be read: the app needs viewer and ingestor (admin to prepare the database itself)" });
  add({ id: "streaming", group: "Database", label: "Streaming ingestion", status: snap.streaming === null ? "unknown" : snap.streaming ? "ok" : "missing", detail: snap.streaming ? "On: the app's rows arrive within seconds" : "The app turns it on (it streams its rows)", fix: "prepare" });
  for (const t of plan.tables) {
    const have = snap.tables.get(t.name);
    const exists = snap.tables.has(t.name);
    const missing = !exists ? t.columns.map(([c]) => c) : have ? t.columns.map(([c]) => c).filter((c) => !have.has(c)) : null;
    const status = !exists ? "missing" : missing === null ? "unknown" : missing.length ? "partial" : "ok";
    add({ id: `table:${t.name}`, group: "Tables", label: `${t.name} (${t.columns.length} columns)`, status, detail: { missing: "The app creates it", partial: `${missing?.length} newer columns missing: the app adds them`, ok: "There", unknown: "Its columns could not be read" }[status], missing: status === "partial" ? missing : [], fix: "prepare" });
  }
  for (const f of plan.functions) {
    const status = !snap.functions ? "unknown" : snap.functions.has(f.name) ? "ok" : "missing";
    add({ id: `function:${f.name}`, group: "Functions", label: `${f.name}()`, status, detail: status === "ok" ? "There" : status === "unknown" ? "Could not be read" : f.table ? `The ${f.table} timeline: the history up to yesterday, then today's live rows` : "The app creates it", fix: "prepare" });
  }
  const count = (test) => items.filter(test).length;
  const toPrepare = count((i) => i.fix === "prepare" && ["missing", "partial", "unknown"].includes(i.status));
  const blocked = count((i) => i.fix === "admin" && i.status !== "ok");
  return { items, summary: { total: items.length, ok: count((i) => i.status === "ok"), toPrepare, blocked, building: 0, ready: !toPrepare && !blocked }, errors: snap.errors ?? [] };
}

/** The commands that add what a database lacks, in order (tables before the functions that read them): [{ id, label, csl }]. */
export function fabricSteps(plan, items, database) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const due = (id) => ["missing", "partial", "unknown"].includes(byId.get(id)?.status);
  const steps = [];
  if (due("streaming")) steps.push({ id: "streaming", label: "Turn streaming ingestion on", csl: `.alter database ${quoted(database)} policy streamingingestion enable` });
  for (const t of plan.tables) if (due(`table:${t.name}`)) steps.push({ id: `table:${t.name}`, label: `${byId.get(`table:${t.name}`).status === "partial" ? "Add the newer columns to" : "Create"} ${t.name}`, csl: tableCommand(t), needs: [] });
  for (const f of plan.functions) if (due(`function:${f.name}`)) steps.push({ id: `function:${f.name}`, label: `Create ${f.name}()`, csl: f.command, needs: [...(f.table ? [`table:${f.table}`] : []), ...(f.uses ?? []).map((name) => `function:${name}`)] });
  return steps.map((s) => ({ needs: [], ...s }));
}
