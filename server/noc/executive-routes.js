// The CEO's view (server/noc/executive.js) over HTTP, and its service: the day's morning brief is kept in
// data/noc-executive.json and every new brief is pushed to the consoles as noc.executive.updated; once started, the
// service follows the CEO's missions (a recovery QNBN Finance approved puts its findings in recovery).
import { cachedBrief, events, executiveSummary, load, morningBrief, reset, start } from "./executive.js";
import { dashboards } from "../dashboards.js";

const langOf = (value) => (String(value ?? "").toLowerCase().startsWith("ar") ? "ar" : "en");
// The CEO's dashboard (Network today): its own permission while Admin › Dashboards restricts it.
const ceo = () => dashboards.permissionFor("executive");

export const routes = [
  {
    method: "GET",
    path: "/api/noc/executive",
    permission: ceo,
    label: "The CEO's view: revenue by segment against the plan, the pipeline and the growth the agents work, service levels, the clients and the agents' save plans, what the AI workforce delivered this month and today, the programmes and today's decisions, each prepared by an agent",
    handler: async (req) => {
      const summary = await executiveSummary();
      return { ...summary, brief: cachedBrief(langOf(req.query?.lang)) };
    },
  },
  {
    method: "POST",
    path: "/api/noc/executive/brief",
    permission: ceo,
    label: "Write or read today's morning brief for the CEO, in English or Arabic",
    handler: async (req) => morningBrief({ lang: langOf(req.body?.lang), refresh: req.body?.refresh === true || req.body?.refresh === "true" }),
  },
];

export const service = { name: "executive", load, start, reset, events };
