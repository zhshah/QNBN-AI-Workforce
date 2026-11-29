import { callConnection, connectionOf, connections, connectionSummary, prepareCall } from "../connections.js";
import { defineAction } from "../platform-actions.js";
import { clip, plural } from "./kit.js";

/**
 * The organisation's other systems' APIs (Admin › Connections, server/connections.js): which are connected, and a call
 * to one of them, held to the connection's own address, methods and paths, with its sign-in. An AI agent may call only
 * the connections an administrator opened to agents, and only under its permission “Call connected systems' APIs”.
 */

const DATA_CHARS = 16_000;

defineAction({
  id: "connection.list",
  module: "Integrations",
  title: "List connected systems",
  description: "The organisation's other systems the platform can call (Admin › Connections): what each one is, the methods and paths it allows, whether AI agents may use it and whether it is ready.",
  inputs: [],
  outputs: [{ key: "connections", label: "The connections", type: "list" }],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  async run(_input, ctx) {
    const list = connections().map(connectionSummary).filter((c) => !ctx.agent || c.agents);
    const ready = list.filter((c) => c.ready).length;
    return { summary: list.length ? `${plural(list.length, "connected system")}${ctx.agent ? " open to AI agents" : ""}: ${list.map((c) => `${c.name}${c.ready ? "" : ` (${c.state === "off" ? "off" : "not ready"})`}`).join(", ")}` : `No connected system${ctx.agent ? " is open to AI agents" : " yet"} (Admin › Connections)`, data: { ready, connections: list } };
  },
});

defineAction({
  id: "connection.call",
  module: "Integrations",
  title: "Call a connected system's API",
  description: "Calls one of the organisation's connected systems (Admin › Connections) with its own sign-in: only under its address, with the methods and paths it allows; redirects are not followed and at most 200 KB of the answer is read.",
  inputs: [
    { key: "connection", label: "Connection", type: "text", required: true, max: 80, help: "Its ID or name, as connection.list gives them" },
    { key: "method", label: "Method", type: "enum", options: ["GET", "POST", "PUT", "PATCH", "DELETE"], default: "GET" },
    { key: "path", label: "Path", type: "text", max: 500, help: "Under the connection's address, such as /tickets/42 (a ?query is allowed)", placeholder: "/tickets/42" },
    { key: "query", label: "Query", type: "json", help: 'Names and values added to the address, for example { "status": "open" }' },
    { key: "body", label: "Body", type: "json", help: "What a POST, PUT, PATCH or DELETE sends, as JSON" },
    { key: "headers", label: "Headers", type: "json", help: "Extra headers (never its sign-in: the connection signs in by itself)" },
  ],
  outputs: [
    { key: "status", label: "The HTTP status", type: "number" },
    { key: "ok", label: "Whether it succeeded (2xx)", type: "boolean" },
    { key: "json", label: "The answer, as JSON", type: "object" },
    { key: "text", label: "The answer, as text" },
  ],
  risk: "send",
  permission: "missions.start",
  agentOp: "connection.call",
  timeoutMs: 75_000,
  async run(input, ctx) {
    const request = { method: input.method ?? "GET", path: input.path ?? "", query: input.query ?? null, headers: input.headers ?? null, body: input.body ?? null };
    if (ctx.practice) {
      const { c, method, url } = prepareCall(input.connection, request, { agent: ctx.agent });
      return { summary: `Would call ${c.name}: ${method} ${url.pathname}${url.search}`, data: { practice: true, connection: c.id, method, path: `${url.pathname}${url.search}` } };
    }
    const out = await callConnection(input.connection, request, { agent: ctx.agent });
    const c = connectionOf(input.connection);
    const name = c?.name ?? out.connection;
    const json = out.json !== undefined ? JSON.stringify(out.json) : null;
    // An answer that is not a success ends the run as failed, with what the system said (a process takes its other path).
    if (!out.ok) {
      const said = clip(json ?? out.text, 300);
      throw Object.assign(new Error(`${name} answered HTTP ${out.status} for ${out.method} ${clip(out.path, 120)}${out.redirected ? `: a redirect${out.redirected === true ? "" : ` to ${clip(out.redirected, 120)}`}, which calls never follow` : said ? `: ${said}` : ""}`), { status: 502 });
    }
    const answer = json !== null && json.length <= DATA_CHARS ? { json: out.json } : { text: String(json ?? out.text ?? "").slice(0, DATA_CHARS), clipped: out.clipped || (json ?? out.text ?? "").length > DATA_CHARS };
    return { summary: `${name} answered HTTP ${out.status} for ${out.method} ${clip(out.path, 120)} in ${out.ms} ms`, data: { connection: out.connection, method: out.method, path: out.path, status: out.status, ok: out.ok, ms: out.ms, headers: out.headers, ...answer, bytes: out.bytes } };
  },
});
