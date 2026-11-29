import { addRules } from "../access.js";
import { directory } from "../directory.js";
import { people } from "../entra-people.js";
import { humanLoop } from "../human-loop.js";

/**
 * Human in the loop: find the people an escalation names, by name, account, job title or department in Microsoft Entra ID.
 * The app's copy of the directory first (everyone, as of its last sync), then Microsoft Graph for anyone newer, who joins
 * the copy at once so a rule can name them. The edition's own people (contacts such as a partner's desk) are found too.
 */

addRules({ reads: [[/^\/api\/human-loop\/people\/search$/, "humanloop.manage", "Human in the loop: find people in Microsoft Entra ID"]] });

const LIMIT = 20;

export async function findPeople(text) {
  const query = String(text ?? "").trim().slice(0, 60);
  if (query.length < 2) return { query, people: [], graph: "idle" };
  let graph = "skipped";
  if (directory.search(query, { limit: LIMIT }).length < 5) {
    const found = await people.search(query, 10);
    graph = found === null ? "unavailable" : "ok";
    if (found?.length) await directory.include(found.filter((u) => u.accountEnabled !== false && u.userType !== "Guest"));
  }
  const all = humanLoop.people();
  const byRef = new Map(all.map((p) => [p.ref, p]));
  const users = directory
    .search(query, { limit: LIMIT })
    .map((u) => {
      const p = byRef.get(`user:${u.id}`);
      return p ? { ...p, department: u.department ?? null } : null;
    })
    .filter(Boolean);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const contacts = all.filter((p) => p.kind === "contact" && words.every((w) => [p.name, p.role, p.account].filter(Boolean).join(" ").toLowerCase().includes(w)));
  return { query, people: [...users, ...contacts].slice(0, LIMIT), graph };
}

export default function register(app) {
  app.get("/api/human-loop/people/search", async (req, res) => {
    res.set("Cache-Control", "no-store").json(await findPeople(req.query.q));
  });
}
