import { config } from "../config.js";
import { runQuery } from "../fabric-explorer.js";
import { industry } from "../industry.js";
import { searchSources } from "../knowledge.js";
import { knowledgeSources } from "../knowledge-sources.js";
import { defineAction } from "../platform-actions.js";
import { RECORD_GROUPS, recordsIndex } from "../records-index.js";
import { clip, fail, plural, top } from "./kit.js";

/**
 * Knowledge and data: the organisation's documents and knowledge sources and the business's records in Azure AI Search
 * (the searches Ask uses), and Microsoft Fabric's Eventhouse with one read-only KQL query (server/kql-guard.js checks
 * it first, as the Fabric tab's editor does).
 */

// The tests search and query without Azure.
const use = { searchSources, runQuery, records: (query, options) => recordsIndex.search(query, options) };
export const searchForTests = {
  use(stubs) {
    Object.assign(use, stubs);
  },
  reset() {
    Object.assign(use, { searchSources, runQuery, records: (query, options) => recordsIndex.search(query, options) });
  },
};

const searchReady = () => {
  if (!config.search?.endpoint) throw fail(503, "Azure AI Search is not set up for this deployment (Admin › AI control center)");
};

defineAction({
  id: "knowledge.search",
  module: "Knowledge",
  title: "Search the organisation's knowledge",
  description: "Searches the organisation's documents and the knowledge sources an administrator added (Azure AI Search, by words and meaning together): the passages that answer, with where each one comes from.",
  inputs: [
    { key: "query", label: "Question or words", type: "text", required: true, max: 300 },
    { key: "top", label: "At most", type: "integer", min: 1, max: 8, default: 4 },
  ],
  outputs: [{ key: "results", label: "The passages: title, where from and text", type: "list" }],
  risk: "read",
  permission: null,
  agentOp: null,
  async run(input) {
    searchReady();
    const pack = industry.active();
    // The edition's own documents are put back first when a rebuilt index left them out.
    if (pack.id !== "hospitality") await industry.ensureIndexed(pack).catch(() => {});
    const { hits } = await use.searchSources(input.query, { scope: "hotel", industry: pack.id === "hospitality" ? null : pack.id, top: input.top ?? 4 });
    const results = top(hits, 8).map((h) => {
      const from = h.docType === "source" ? knowledgeSources.describe(h.id) : null;
      return { title: clip(h.title, 160), from: from ? `Knowledge source: ${from.name}` : "The organisation's documents", link: from?.url ?? null, category: h.category ?? null, text: clip(h.content, 1_200) };
    });
    return { summary: results.length ? `${plural(results.length, "passage")} about “${clip(input.query, 80)}”: ${results.map((r) => r.title).slice(0, 3).join("; ")}` : `Nothing in the organisation's knowledge matches “${clip(input.query, 80)}”`, data: { query: input.query, results } };
  },
});

defineAction({
  id: "records.search",
  module: "Knowledge",
  title: "Search the platform's records",
  description: "Finds the business's records by what they are about (Azure AI Search over the records index): people in the directory and the clients' representatives, partner organisations' AI agents and, in the Telecommunications edition, the clients and their framework agreements. Each hit has the key a later step uses.",
  inputs: [
    { key: "query", label: "What to find", type: "text", required: true, max: 300 },
    { key: "kind", label: "Kind", type: "enum", options: RECORD_GROUPS.map((g) => ({ value: g, label: { all: "Everything", clients: "Clients", agreements: "Agreements", people: "People", agents: "Partner AI agents" }[g] ?? g })), default: "all" },
    { key: "top", label: "At most", type: "integer", min: 1, max: 10, default: 6 },
  ],
  outputs: [{ key: "results", label: "The records: kind, title, text and key", type: "list" }],
  risk: "read",
  permission: "view.operations",
  agentOp: "guest.read",
  async run(input) {
    searchReady();
    const { hits } = await use.records(input.query, { kind: input.kind ?? "all", top: input.top ?? 6 });
    const results = top(hits, 10).map((h) => ({ kind: h.label ?? h.kind, title: clip(h.title, 160), text: clip(h.content, 600), key: h.key ?? null, recordId: h.recordId ?? null }));
    return { summary: results.length ? `${plural(results.length, "record")} about “${clip(input.query, 80)}”: ${results.map((r) => r.title).slice(0, 3).join("; ")}` : `No record matches “${clip(input.query, 80)}”`, data: { query: input.query, results } };
  },
});

defineAction({
  id: "fabric.query",
  module: "Data",
  title: "Query Microsoft Fabric",
  description: "Runs one read-only KQL query on the organisation's Microsoft Fabric Eventhouse (management commands, plugins and other databases are refused before it reaches Fabric): the columns and the first rows.",
  inputs: [
    { key: "kql", label: "KQL query", type: "longtext", required: true, max: 4_000, placeholder: "Tickets | summarize count() by Priority" },
    { key: "limit", label: "Rows to return", type: "integer", min: 1, max: 25, default: 25 },
  ],
  outputs: [
    { key: "columns", label: "The columns", type: "list" },
    { key: "rows", label: "The first rows", type: "list" },
    { key: "rowCount", label: "Rows the query returned", type: "number" },
  ],
  risk: "read",
  permission: "view.fabric",
  agentOp: null,
  timeoutMs: 45_000,
  async run(input) {
    const r = await use.runQuery(input.kql);
    const limit = input.limit ?? 25;
    return {
      summary: `${plural(r.rows.length, "row")}${r.truncated ? " (more were cut off)" : ""} from ${r.database ?? "Microsoft Fabric"} in ${Number(r.ms ?? 0).toLocaleString("en-US")} ms`,
      data: { database: r.database ?? null, columns: (r.columns ?? []).map((c) => ({ name: c.name, type: c.type })), rowCount: r.rows.length, truncated: Boolean(r.truncated) || r.rows.length > limit, rows: r.rows.slice(0, limit) },
    };
  },
});
