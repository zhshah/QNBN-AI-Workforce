// Shared by Integration Hub › Copilot & MCP and the Microsoft 365 Copilot and Microsoft Agent 365 step pages.

/** A registration ID from the Teams Developer Portal (Microsoft Entra SSO or API key registration). */
export const REFERENCE = /^[A-Za-z0-9+/=_-]{8,200}$/;

/** An external MCP server's name in Agent 365: "ext_" and at most 20 characters, e.g. "ext_AlThurayaAI". */
export function mcpServerName(product) {
  let name = "";
  for (const word of String(product ?? "").split(/[^A-Za-z0-9]+/).filter(Boolean)) {
    const next = name + word[0].toUpperCase() + word.slice(1);
    if (next.length > 16) break;
    name = next;
  }
  return `ext_${name || "Workforce"}`.slice(0, 20);
}

// Agent 365 refuses an external MCP server's description over 80 characters.
export const MCP_DESCRIPTION_MAX = 80;

/** `text` in at most `max` characters: whole sentences when they fit, else whole words. */
export function clipText(text, max) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  // One character more: a space there means the last word fits whole.
  const head = s.slice(0, max + 1);
  const sentence = head.lastIndexOf(". ");
  if (sentence > max / 2) return head.slice(0, sentence + 1);
  const word = head.lastIndexOf(" ");
  return (word > max / 2 ? head.slice(0, word) : s.slice(0, max)).replace(/[\s,;:(–-]+$/, "");
}

/** The MCP server's description in Agent 365. */
export const mcpDescription = (product) => clipText(`${product}: live operations, missions and approvals`, MCP_DESCRIPTION_MAX);

/**
 * The Agent 365 CLI commands for this app. scripts/agent365-register.ps1 registers every AI agent of the running edition
 * on its own (`setup` is one of them: its blueprint, Microsoft Entra agent identity and registration, config-free), then
 * the MCP server for their tools. With people's Microsoft Entra sign-in on, Agent 365 signs each person in for the app's
 * scope (EntraOAuth) and they act with their own role; else a connector key goes in the X-API-Key header.
 */
export function agent365Commands(view) {
  // The Application ID URI people's tokens are for: one configured (COPILOT_ENTRA_AUDIENCES) before api://<client ID>.
  const derived = view.entra?.clientId ? `api://${view.entra.clientId}`.toLowerCase() : null;
  const uris = (view.entra?.audiences ?? []).filter((a) => /^api:\/\//i.test(a));
  const uri = uris.find((a) => a.toLowerCase() !== derived) ?? uris[0];
  const scope = view.entra?.on && uri ? `${uri}/${view.entra.scope || "access_as_user"}` : null;
  const server = `--server-name ${mcpServerName(view.product)} --publisher "${view.organisation}" --description "${mcpDescription(view.product)}" --tools ${view.tools.map((t) => t.name).join(",")}`;
  // The script's values for this deployment: the Agent 365 tenant (once connected; else people's sign-in tenant), the
  // console, and the MCP server's scope (without Entra sign-in, step 2 registers the server with a connector key instead).
  const tenant = view.agent365?.tenant || view.entra?.tenant || "<tenant-id>";
  let origin = "https://<console>";
  try {
    origin = new URL(view.endpoints.mcp).origin;
  } catch {}
  return {
    install: "dotnet tool install --global Microsoft.Agents.A365.DevTools.Cli",
    script: `pwsh scripts/agent365-register.ps1 -TenantId ${tenant} -AppUrl ${origin} ${scope ? `-McpScope ${scope}` : "-SkipMcp"}`,
    setup: `a365 setup all --agent-name ${view.agents[0]?.identity ?? "Workforce-Agent"}`,
    entra: Boolean(scope),
    register: scope
      ? `a365 develop-mcp register-external-mcp-server ${server} --server-url ${view.endpoints.mcp}?client=agent365 --auth-type EntraOAuth --remote-scopes ${scope}`
      : `a365 develop-mcp register-external-mcp-server ${server} --server-url ${view.endpoints.mcp} --auth-type APIKey --api-key-location Header --api-key-name X-API-Key`,
  };
}
