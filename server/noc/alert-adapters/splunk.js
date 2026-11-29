// Splunk: a saved search's Webhook alert action. The search's name and the result's host make the fingerprint; a result's
// severity or urgency (critical, high, medium, low, informational) becomes the alert's, otherwise the integration's
// default. A result with status resolved (or closed) resolves the alert.
import { bad, clip, detailsOf, obj, pick, tagsOf } from "./common.js";

export default {
  kind: "splunk",
  label: "Splunk",
  vendor: "Splunk (Cisco)",
  severityMap: { critical: "critical", high: "major", medium: "minor", low: "warning", informational: "info", info: "info", "5": "critical", "4": "major", "3": "minor", "2": "warning", "1": "info" },
  defaultSeverity: "warning",
  howTo: [
    "1. In Splunk, open the saved search (Settings › Searches, reports, and alerts) and edit its alert actions.",
    "2. Add the Webhook action. Splunk's webhook cannot add a header: use this integration's endpoint URL with ?token= and the token at the end (on Splunk Cloud, allow the URL in the webhook allow list).",
    "3. Trigger it once per result (For each result), so each host is its own NOC alert.",
    "4. Return fields severity (or urgency), host and, where they apply, site, segment, service and message from the search; set status=resolved in a search that finds the problem gone to resolve the alert.",
    "5. The integration's default severity applies when a result has none.",
  ].join("\n"),
  samplePayload: {
    result: {
      host: "olt-lus-03",
      source: "/var/log/olt/olt-lus-03.log",
      sourcetype: "olt:syslog",
      severity: "high",
      site: "Lusail CO",
      service: "FTTH Lusail",
      message: "ONT flapping on PON 1/1/4: 46 ONTs lost and regained ranging 8 times in 10 minutes",
      count: "8",
    },
    sid: "scheduler__nobody__noc__RMD5b2f3e6d1c4a99a0e_at_1764261600_4412",
    results_link: "https://splunk.noc.example:8000/app/noc/@go?sid=scheduler__nobody__noc__RMD5b2f3e6d1c4a99a0e_at_1764261600_4412",
    search_name: "ONT flapping on a PON port",
    owner: "nobody",
    app: "noc",
  },
  normalize(payload, ctx) {
    const p = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
    const search = clip(p?.search_name ?? p?.searchName, 160);
    if (!p || !search) throw bad("Not a Splunk webhook: it has no search_name (Settings › Searches, reports, and alerts › Webhook action)");
    const r = obj(p.result);
    const host = clip(pick(r, ["host", "hostname", "dest", "src", "device", "node"]), 120);
    const status = String(pick(r, ["status", "state"]) ?? "");
    return [
      {
        title: clip(pick(r, ["title", "summary"]), 200) || (host ? `${search} on ${host}` : search),
        description: clip(pick(r, ["message", "description", "_raw"]), 2000),
        severity: ctx.severity(pick(r, ["severity", "urgency", "priority"])),
        status: /^(resolved|closed|cleared|ok)$/i.test(status) ? "resolved" : "firing",
        check: search,
        resource: { name: host || search, type: pick(r, ["resource_type"]), site: pick(r, ["site", "location"]), segment: pick(r, ["segment", "cable"]) },
        service: pick(r, ["service", "business_service"]),
        tags: tagsOf(pick(r, ["tags"])),
        details: { ...detailsOf(r, { skip: ["host", "message", "_raw", "severity", "urgency", "site", "segment", "service", "tags", "title", "summary", "status", "state"] }), app: p.app, sid: clip(p.sid, 120) },
        externalId: p.sid,
        url: p.results_link,
      },
    ];
  },
};
