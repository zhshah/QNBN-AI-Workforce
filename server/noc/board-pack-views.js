// Ask's and the AI Orchestrator's view of the monthly board pack (server/noc/board-pack.js).
import { barsOf, kpiTiles } from "../visuals.js";
import { collectFacts, list, progress, ruleNarrative, SLIDES } from "./board-pack.js";

const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : null);
const toneOf = (t) => (["ok", "warn", "bad", "info", "ai"].includes(t) ? t : "info");
const table = (title, rows) => (rows.length ? { type: "table", title, columns: Object.keys(rows[0]).map((name) => ({ name, type: rows.every((r) => typeof r[name] === "number") ? "int" : "string" })), rows } : null);

export const views = {
  board_pack: {
    dashboard: "executive",
    describe:
      "board_pack: QNBN Group's monthly board pack, built by the AI workforce (a 12-slide QNBN-branded PowerPoint and its print version): the latest pack's headline, KPIs, revenue by segment, network performance against the CRA's R5 and R6 targets, major incidents and their RFOs, customers at risk, revenue assurance, international (GBI), strategic programmes, risks and the decisions asked of the board, with its download links; before the first pack, what it would contain from this month's records; id = a pack (BP-2026-11-01)",
    run: async (args = {}, ctx) => {
      const packs = list();
      const wanted = String(args.id ?? "").trim().toUpperCase();
      const pack = (wanted && packs.find((p) => p.id === wanted)) || packs[0] || null;
      const building = progress();
      if (pack) {
        const ref = ctx.cite({ label: `QNBN board pack · ${pack.id}`, title: `${pack.label} board pack: ${pack.headline}`, detail: [`prepared ${when(pack.createdAt)}${pack.by ? ` by ${pack.by}` : ""}`, `${pack.slides.length} slides`, pack.narrative?.source === "ai" ? "AI narrative" : "rules narrative", pack.sent?.[0] ? `emailed to the CEO's office (${pack.sent[0].status})` : "not emailed yet"].join(" · "), link: `/api/noc/boardpack/${pack.id}/html` });
        return {
          output: {
            ref,
            id: pack.id,
            month: pack.label,
            prepared: when(pack.createdAt),
            by: pack.by,
            headline: pack.headline,
            summary: pack.summary,
            highlights: pack.highlights,
            concerns: pack.concerns,
            kpis: pack.kpis,
            revenue: pack.revenue,
            network: pack.network,
            incidents: pack.incidents,
            decisionsForTheBoard: pack.decisions,
            risks: pack.risks,
            slides: pack.slides.map((s) => ({ n: s.n, title: s.title, note: s.note })),
            narrative: pack.narrative,
            emailed: pack.sent?.[0] ?? null,
            downloads: { powerpoint: `/api/noc/boardpack/${pack.id}/pptx`, printVersion: `/api/noc/boardpack/${pack.id}/html` },
            building: building ? { id: building.id, step: building.steps[building.step]?.label } : null,
            otherPacks: packs.filter((p) => p.id !== pack.id).slice(0, 5).map((p) => ({ id: p.id, month: p.label, prepared: when(p.createdAt) })),
          },
          rows: pack.slides.length,
          visuals: [
            kpiTiles(`${pack.label} board pack`, pack.kpis.slice(0, 6).map((k) => ({ label: k.label, value: k.value, format: "text", tone: toneOf(k.tone), hint: k.note }))),
            barsOf("Recurring revenue a month by segment", (pack.revenue?.segments ?? []).map((s) => [s.segment, s.mrcQar]), { label: "Segment", value: "MrcQar", format: "qar" }),
            table("Decisions for the board", pack.decisions.map((d, i) => ({ No: i + 1, Decision: d }))),
          ].filter(Boolean),
          args: pack.id,
        };
      }
      // No pack yet: what this month's would say, from the records (rules narrative, nothing filed).
      const facts = await collectFacts();
      const n = ruleNarrative(facts);
      const ref = ctx.cite({ label: "QNBN board pack · not prepared yet", title: `${facts.period.label}: ${n.headline}`, detail: `What the pack would contain from the records as of ${facts.period.asOf}; prepare it from Network today → Executive (CEO)` });
      return {
        output: { ref, prepared: false, month: facts.period.label, headline: n.headline, summary: n.summary, highlights: n.highlights, concerns: n.concerns, decisionsForTheBoard: facts.decisions.map((d) => d.title), risks: facts.risks.map((r) => r.title), slides: SLIDES.map((s) => ({ n: s.n, title: s.title, note: n.slides[s.key] ?? null })), building: building ? { id: building.id, step: building.steps[building.step]?.label } : null },
        rows: SLIDES.length,
        visuals: [table("What the board pack would contain", SLIDES.map((s) => ({ Slide: s.n, Title: s.title })))].filter(Boolean),
        args: "not prepared",
      };
    },
  },
};
