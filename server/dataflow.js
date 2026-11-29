import { config } from "./config.js";
import { hotelToday } from "./crm.js";
import { DEPARTMENTS } from "./crm-ops.js";
import { dynamics } from "./dynamics.js";
import { fabric, fabricLinks } from "./fabric.js";
import { dayOf, workflows } from "./workflows.js";

/**
 * How the hotel's data flows (Platform → Data flow): Dynamics 365 is the system of record the agents read and write,
 * the app streams its real-time events to the Fabric Eventhouse with the CRM keys on them, and Link to Microsoft Fabric
 * puts the CRM tables in OneLake. Every figure here is measured; what is not set up is shown as a recommended step.
 */

const CRM_KEYS = ["CaseNumber", "CaseId", "BookingRef", "Queue"];
const LINK_STEPS = (region) => [
  "Sign in to Power Apps (make.powerapps.com) as a System Administrator and select the Customer Service environment.",
  "Open Link data, select + New link, then Link data via Fabric (or Tables → Analyze → Analyze in Fabric).",
  `Pick a Fabric workspace on a Fabric capacity in the environment's region${region ? ` (${region})` : ""}: the data stays in that region.`,
  "Keep the tables with Track changes on (cases, tasks, notes, phone calls, emails, contacts) and add GuestBooking (turn on Track changes for it first).",
  "Dataverse creates a Lakehouse, SQL endpoint and Power BI semantic model with shortcuts to the tables (no copy, no ETL); they update as the CRM changes.",
  "Join them in Fabric with the Eventhouse on the CRM keys the app streams: incident.ticketnumber = Missions.CaseNumber, incident.thur_missionid = MissionId, cr9ef_guestbooking.cr9ef_bookingref = BookingRef.",
];

export async function dataflow() {
  const today = hotelToday();
  const d = dynamics.status();
  const service = d.environments?.service ?? null;
  const missions = workflows.list().filter((w) => dayOf(w.createdAt) === today);
  const withCase = missions.filter((w) => w.crm?.case?.number);
  const link = await dynamics.fabricLink().catch(() => null);
  const stream = fabric.stats;
  const keysLive = fabric.enabled ? CRM_KEYS.every((column) => fabric.hasColumn("Missions", column) && fabric.hasColumn("MissionEvents", column)) : false;
  const columnsKnown = fabric.enabled && fabric.hasColumn("Missions", "MissionId") !== null;
  return {
    at: new Date().toISOString(),
    today,
    crm: {
      connected: Boolean(service?.ok),
      configured: Boolean(service),
      // Not answering just now: no links into it, and the changes wait to sync (server/d365-health.js).
      reconnecting: Boolean(service?.reconnecting),
      waiting: service?.reconnecting ? (d.sync?.waiting ?? 0) : 0,
      environment: service?.url ?? null,
      casesUrl: service?.reconnecting ? null : (service?.view ?? null),
      dashboardUrl: service?.reconnecting ? null : (service?.dashboard ?? null),
      lastSync: service?.at ?? null,
      error: service?.ok === false ? service.error : null,
      written: d.today ?? { date: today, counts: {}, lastAt: null },
      setup: d.setup ?? null,
      departments: Object.values(DEPARTMENTS).map((x) => x.name),
      testMode: d.testMode ?? null,
      missions: { today: missions.length, withCase: withCase.length, resolved: withCase.filter((w) => w.crm.case.state === "resolved").length, pending: missions.filter((w) => w.crm?.mode === "live" && !w.crm.case?.number).length },
      reads: { pollSeconds: 30, what: ["GuestBooking rows people change", "contact details", "the team's notes for the AI concierge", "hand-offs people resolved"] },
    },
    fabricLink: link
      ? { ...link, steps: link.linked ? [] : LINK_STEPS(link.region), docs: "https://learn.microsoft.com/power-apps/maker/data-platform/azure-synapse-link-view-in-fabric" }
      : { checked: false, linked: null, region: null, steps: LINK_STEPS(null), docs: "https://learn.microsoft.com/power-apps/maker/data-platform/azure-synapse-link-view-in-fabric" },
    eventhouse: {
      enabled: fabric.enabled,
      database: fabric.database || null,
      workspace: config.fabric.workspaceName || null,
      links: fabricLinks(),
      today: stream.today,
      lastAt: stream.lastAt,
      errors: stream.errors,
      lastError: stream.lastError,
      queued: stream.queued,
      crmKeys: { columns: CRM_KEYS, live: keysLive, known: columnsKnown, setup: fabric.enabled && columnsKnown && !keysLive ? "node --env-file=.env scripts/fabric-setup.js" : null },
    },
  };
}
