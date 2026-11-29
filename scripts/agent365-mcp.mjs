// This app's MCP server as Microsoft Agent 365 registers it: the input file of `a365 develop-mcp
// register-external-mcp-server`. Its tools are the server's own (tools/list, from the same code: exact names, which Agent
// 365 needs, and the same descriptions), and Agent 365's tooling gateway signs people in with Microsoft Entra ID
// (EntraOAuth) for the app's access_as_user scope, so each person acts with their own role here.
// scripts/agent365-register.ps1 writes it with:
//   node scripts/agent365-mcp.mjs --product "QNBN AI Workforce" --organisation QNBN --url "https://<app>/mcp?client=agent365" \
//     --scope "api://<the app's Application ID URI>/access_as_user" [--telecom] --out <file>
// Nothing here reaches Azure: the server's modules load with placeholder endpoints and temporary stores, as in the tests.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { clipText, MCP_DESCRIPTION_MAX, mcpDescription, mcpServerName } from "../src/components/copilot/copilot-shared.js";

// The rules the Agent 365 page shows the same commands with. Tool descriptions are kept well under Agent 365's limits.
export { clipText, MCP_DESCRIPTION_MAX as DESCRIPTION_MAX };
export const TOOL_DESCRIPTION_MAX = 1000;

/**
 * The MCP server's tools in the Telecommunications edition or in the others, as tools/list gives them to someone who may
 * act. ask_agent's list of agents is left out: it is the running edition's roster, which the agents' own registrations show.
 * The caller loads the server's modules safely first (placeholder endpoints and temporary stores).
 */
export async function editionTools(telecom) {
  const { industry } = await import("../server/industry.js");
  const { copilot } = await import("../server/copilot.js");
  industry.active = () => industry.pack(telecom ? "telecom" : "hospitality");
  try {
    const caller = { kind: "person", id: "agent365-registration", client: "agent365", scope: "act", identity: { kind: "person", id: "agent365-registration", name: "Agent 365 registration" } };
    const { body } = await copilot.mcp({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, caller);
    if (!body?.result?.tools?.length) throw new Error(`tools/list gave no tools${body?.error ? `: ${body.error.message}` : ""}`);
    return body.result.tools.map((t) => ({ name: t.name, description: clipText(String(t.description ?? t.title ?? t.name).replace(/\s*Agents: .*$/s, ""), TOOL_DESCRIPTION_MAX) }));
  } finally {
    delete industry.active;
  }
}

/** The input file for `a365 develop-mcp register-external-mcp-server --input-file`. */
export function registration({ product, organisation, url, scope, tools }) {
  return {
    serverName: mcpServerName(product),
    serverUrl: url,
    authType: "EntraOAuth",
    description: mcpDescription(product),
    publisherName: clipText(organisation, 100),
    tools,
    remoteScopes: scope,
  };
}

async function main() {
  const { values } = parseArgs({
    options: { product: { type: "string" }, organisation: { type: "string" }, url: { type: "string" }, scope: { type: "string" }, telecom: { type: "boolean", default: false }, out: { type: "string" } },
  });
  const missing = ["product", "organisation", "url", "scope", "out"].filter((k) => !values[k]);
  if (missing.length) throw new Error(`Missing ${missing.map((k) => `--${k}`).join(", ")}`);

  // As the tests load the server: no Azure endpoint is reached, and anything recorded goes to temporary files.
  for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] = value;
  delete process.env.D365_READ_URL;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "agent365-mcp-"));
  for (const key of ["COPILOT_FILE", "TMF_FILE", "SIGNAL_HUB_FILE", "QNBN_FILE", "ACCESS_FILE"]) process.env[key] = path.join(temp, `${key.toLowerCase()}.json`);
  try {
    const tools = await editionTools(values.telecom);
    fs.writeFileSync(values.out, `${JSON.stringify(registration({ ...values, tools }), null, 2)}\n`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Exits once written: the server's modules may leave timers running.
  main().then(
    () => process.exit(0),
    (error) => {
      console.error(`agent365-mcp: ${error.message}`);
      process.exit(1);
    },
  );
}
