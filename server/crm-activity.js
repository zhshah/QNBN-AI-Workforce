// Dynamics 365 activities a designed process writes on a record: a task (with a due date) or a note, on the client's or
// vendor's account. Written only where the app keeps Dynamics 365 in sync; a copy without it says what it would write.
// While Dynamics 365 does not answer, the activity waits in the outbox and is written when it answers again.
import { config } from "./config.js";
import { auditLog } from "./audit-log.js";
import { Dataverse, odataString } from "./dataverse.js";
import { offline } from "./d365-health.js";
import { outbox } from "./d365-outbox.js";

let dv = null;
const writer = () => (config.dynamics.service ? (dv ??= new Dataverse(config.dynamics.service)) : null);

/** The account a recipient key belongs to ("client:ACC-…" or "vendor:VND-…"), as an OData reference, or null. */
export function accountOfKey(key) {
  const m = /^(client|vendor):([A-Za-z0-9_-]{2,40})$/.exec(String(key ?? ""));
  if (!m) return null;
  return m[1] === "client" ? `/accounts(qnbn_clientid=${odataString(m[2])})` : `/accounts(qnbn_vendorid=${odataString(m[2])})`;
}

async function write(d, { kind, ref, subject, description, due }) {
  if (kind === "note") {
    await d.post("annotations", { subject: String(subject).slice(0, 500), notetext: String(description).slice(0, 10_000), isdocument: false, "objectid_account@odata.bind": ref });
    return { status: "done", detail: `Note added in Dynamics 365: “${String(subject).slice(0, 80)}”` };
  }
  const row = await d.post("tasks?$select=activityid", { subject: String(subject).slice(0, 200), description: String(description).slice(0, 2000), scheduledend: due, prioritycode: 1, "regardingobjectid_account@odata.bind": ref }, { Prefer: "return=representation" });
  return { status: "done", detail: `Task added in Dynamics 365: “${String(subject).slice(0, 80)}”`, url: `${config.dynamics.service}/main.aspx?pagetype=entityrecord&etn=task&id=${row.activityid}` };
}

outbox.handle("activity", (item) => (writer() ? write(writer(), item.activity) : null));

/**
 * A task or note on the record's account in Dynamics 365. `regarding` is the record's recipient key; `dueDays` sets a
 * task's due date. Returns { status: "done" | "queued" | "preview" | "failed", detail, url? }: "queued" waits to sync.
 */
export async function crmActivity({ kind = "task", regarding, subject, description = "", dueDays = 3 }) {
  const ref = accountOfKey(regarding);
  if (!ref) return { status: "preview", detail: `Not an account in Dynamics 365 (${regarding ?? "no record"}): “${String(subject).slice(0, 80)}”` };
  const d = writer();
  if (!d) return { status: "preview", detail: `Dynamics 365 is not connected: would add the ${kind} “${String(subject).slice(0, 80)}”` };
  const activity = { kind: kind === "note" ? "note" : "task", ref, subject, description, due: new Date(Date.now() + Math.max(0, Number(dueDays) || 0) * 86_400_000).toISOString() };
  // In the audit log: the activity's subject and the account it went on (its text stays in Dynamics 365).
  const audit = (ok, detail) => auditLog.record({ category: "integration", action: ok ? `Added a ${activity.kind} in Dynamics 365` : `Could not add a ${activity.kind} in Dynamics 365`, outcome: ok ? "success" : "failure", target: regarding, detail: `“${String(subject).slice(0, 120)}”${detail ? ` · ${detail}` : ""}`, source: "crm-activity" });
  try {
    const done = await write(d, activity);
    audit(true, null);
    return done;
  } catch (error) {
    if (offline(error)) {
      outbox.hold("activity", `${activity.kind === "note" ? "Note" : "Task"} “${String(subject).slice(0, 80)}” on ${regarding}`, { activity });
      return { status: "queued", detail: `Dynamics 365 is reconnecting: the ${activity.kind} “${String(subject).slice(0, 80)}” waits to sync and is written as soon as it answers` };
    }
    audit(false, String(error.message).slice(0, 200));
    return { status: "failed", detail: `Dynamics 365 refused the ${kind}: ${String(error.message).slice(0, 160)}` };
  }
}
