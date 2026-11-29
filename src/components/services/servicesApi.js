// The Services page's data (server/noc/services-routes.js): every service line with its live figures, today's work, the
// stages with who acts and its "Run it now" story, and one line end to end. "Run it now" itself goes through the AI
// workforce (src/components/noc/workforce/workforceApi.js).
import { nocApi } from "../noc/nocApi.js";

export const servicesApi = {
  /** Every service line: { at, hero, lines }. */
  overview: () => nocApi.get("services"),
  /** One line end to end: { id, name, promise, kpis, stages, cast, flow, today, missions, outcomes, run, playbooks }. */
  line: (id) => nocApi.get(`services/${encodeURIComponent(id)}`),
};

export default servicesApi;
