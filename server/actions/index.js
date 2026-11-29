import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The platform's action catalog: every other file in this folder defines its module's actions (defineAction in
 * server/platform-actions.js), loaded in name order the way server/index.js loads the feature routes. Importing this
 * file once makes every action available to the Designer, the AI agents, the AI Orchestrator, Ask and Microsoft 365
 * Copilot.
 */

const here = import.meta.dirname;
for (const file of readdirSync(here).filter((f) => f.endsWith(".js") && f !== "index.js").sort()) {
  await import(pathToFileURL(path.join(here, file)).href);
}
