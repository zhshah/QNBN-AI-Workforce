import { config } from "./config.js";
import { dynamicsHealth } from "./d365-health.js";
import { CHOICES, FIBRE, ORDER } from "./qnbn-d365-schema.js";
import { qnbnDynamics } from "./qnbn-dynamics.js";

/**
 * QNBN in Dynamics 365 for the Telecommunications home page: the live counts the AI's CRM overview reads (active cases and
 * P1s, active fibre services, open and at-risk orders, the Sales pipeline) and what the app has just written there (the
 * sync log). Kept 30 seconds, so every console shares the same reads.
 */

const TTL_MS = 30_000;
const choice = (set, name) => set[name]?.value ?? null;
let cache = null;
let loading = null;

const count = async (path, env = "service") => (await qnbnDynamics.read(`${path}&$count=true&$top=1`, { env }).catch(() => null))?.["@odata.count"] ?? null;

async function load() {
  const started = Date.now();
  const [openCases, p1, services, openOrders, atRisk, pipeline] = await Promise.all([
    count("incidents?$select=incidentid&$filter=qnbn_ticketnumber ne null and statecode eq 0"),
    count(`incidents?$select=incidentid&$filter=qnbn_ticketnumber ne null and statecode eq 0 and qnbn_priority eq ${choice(CHOICES.priority, "P1")}`),
    count(`${FIBRE.set}?$select=qnbn_name&$filter=qnbn_status eq ${choice(CHOICES.serviceStatus, "Active")}`),
    count(`${ORDER.set}?$select=qnbn_name&$filter=qnbn_orderstatus eq ${choice(CHOICES.orderStatus, "Open")}`),
    count(`${ORDER.set}?$select=qnbn_name&$filter=qnbn_orderstatus eq ${choice(CHOICES.orderStatus, "Open")} and qnbn_atrisk eq true`),
    config.dynamics.sales ? count("opportunities?$select=opportunityid&$filter=qnbn_opportunitynumber ne null and statecode eq 0", "sales") : null,
  ]);
  const connected = [openCases, services, openOrders].some((v) => v != null);
  return { readable: true, connected, counts: connected ? { openCases, p1, services, openOrders, atRisk, pipeline } : null, ms: Date.now() - started, at: new Date().toISOString() };
}

/** The counts (cached), the sync log (always current) and where QNBN's app and lists open in Dynamics 365. */
export async function networkCrm() {
  const sync = qnbnDynamics.view();
  // Whether Dynamics 365 answers and how many changes wait for it: while it is reconnecting nothing links into it.
  const health = dynamicsHealth.view();
  if (!qnbnDynamics.readable) return { readable: false, connected: false, counts: null, sync, health, links: qnbnDynamics.links() };
  const away = health.state === "reconnecting";
  const app = away ? null : await qnbnDynamics.app().catch(() => null);
  const links = qnbnDynamics.links(app);
  if (!cache || Date.now() > cache.until) {
    loading ??= load()
      .then((value) => (cache = { until: Date.now() + TTL_MS, value }))
      .finally(() => (loading = null));
    await loading;
  }
  return { ...cache.value, sync, health, links: away ? { ...links, app: null, lists: {} } : links };
}
