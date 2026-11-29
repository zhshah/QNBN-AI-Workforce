import { addRules } from "../access.js";
import { autonomyOf, baseOf, OVERRIDES, profileOf } from "../agent-profiles.js";
import { VOICES } from "../designer.js";
import { industry } from "../industry.js";
import { AGENTS } from "../personas.js";
import { AUTONOMY, BUILT_IN_SKILLS, LANGUAGES, SKILLS } from "../skills.js";

/**
 * Admin › Agents: each agent of the running edition as the layers below the organisation's profile make it (what an
 * empty field falls back to), with its profile, and the voices, skills and languages to choose from.
 */

addRules({ reads: [[/^\/api\/admin\/agent-profiles$/, "*", "Admin › Agents: each agent as the edition makes it"]] });

export default function register(app) {
  app.get("/api/admin/agent-profiles", (_req, res) => {
    const edition = industry.active();
    const agents = Object.values(AGENTS)
      .filter((a) => a?.key)
      .map((a) => {
        const base = baseOf(a.key);
        return {
          key: a.key,
          custom: Boolean(a.custom),
          tone: a.tone ?? "blue",
          portrait: a.portrait ?? null,
          base: { ...Object.fromEntries(OVERRIDES.map((f) => [f, base[f] ?? ""])), skills: base.skills ?? BUILT_IN_SKILLS[a.key] ?? [], languages: base.languages ?? [], autonomy: autonomyOf(base, a.key), memory: base.memory !== false },
          profile: profileOf(edition.id, a.key),
        };
      });
    res.set("Cache-Control", "no-store").json({
      edition: { id: edition.id, name: edition.name },
      agents,
      voices: VOICES.map((v) => ({ value: v.id, label: v.label })),
      skills: Object.entries(SKILLS).map(([value, s]) => ({ value, label: s.label, detail: s.detail })),
      languages: LANGUAGES,
      autonomyModes: Object.entries(AUTONOMY).map(([value, label]) => ({ value, label })),
    });
  });
}
