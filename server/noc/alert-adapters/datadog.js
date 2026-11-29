// Datadog: a webhook (Integrations › Webhooks) with a payload template of the monitor's variables. An alert_type of error
// becomes major (critical with priority P1), warning warning, info info; success (a recovery) resolves the alert. The
// aggregation key (else the monitor and the host) is the fingerprint; tags such as site:, segment: and service: land on
// the alert.
import { bad, clip, pick, pairsOf, tagsOf } from "./common.js";

export default {
  kind: "datadog",
  label: "Datadog",
  vendor: "Datadog",
  severityMap: { error: "major", warning: "warning", warn: "warning", info: "info", success: "info" },
  howTo: [
    "1. In Datadog, open Integrations › Webhooks and add a webhook with this integration's endpoint URL.",
    "2. Custom headers: {\"X-Alert-Token\": \"<the token>\"}.",
    "3. Payload: {\"id\":\"$ID\",\"title\":\"$EVENT_TITLE\",\"body\":\"$EVENT_MSG\",\"alert_type\":\"$ALERT_TYPE\",\"alert_transition\":\"$ALERT_TRANSITION\",\"priority\":\"$ALERT_PRIORITY\",\"tags\":\"$TAGS\",\"aggregation_key\":\"$AGGREG_KEY\",\"hostname\":\"$HOSTNAME\",\"alert_id\":\"$ALERT_ID\",\"link\":\"$LINK\",\"date\":\"$DATE\"}.",
    "4. Add @webhook-<its name> to the monitors' messages the NOC should see (for alerts and recoveries).",
    "5. Tag monitors and hosts with site:, segment: and service: where they apply; P1 monitors become critical alerts.",
  ].join("\n"),
  samplePayload: {
    id: "7704122183320994431",
    title: "[Triggered on {host:olt-lus-03}] OLT CPU above 90%",
    body: "CPU on olt-lus-03 has been above 90% for 10 minutes (95.2%). The OLT drops IGMP joins above 95%: IPTV on Lusail at risk.",
    alert_type: "error",
    alert_transition: "Triggered",
    priority: "P2",
    tags: "env:production,site:Lusail CO,segment:LUS-WB-02,service:FTTH Lusail,team:noc",
    aggregation_key: "1f3e8a90c2b4d6e7a9b1c3d5e7f9a0b2",
    hostname: "olt-lus-03",
    alert_id: "18233457",
    link: "https://app.datadoghq.eu/monitors/18233457?group=host%3Aolt-lus-03",
    date: "1764262140000",
  },
  normalize(payload, ctx) {
    const p = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
    const rawTitle = clip(pick(p, ["title", "event_title", "alert_title"]), 240);
    if (!p || !rawTitle) throw bad("Not a Datadog webhook: the payload needs at least title ($EVENT_TITLE) and alert_type ($ALERT_TYPE)");
    const title = rawTitle.replace(/^\[(Triggered|Recovered|Warn|Re-Triggered|Renotify|No Data|P\d)[^\]]*\]\s*/i, "").replace(/^\[(Triggered|Recovered|Warn)[^\]]*\]\s*/i, "") || rawTitle;
    const type = String(pick(p, ["alert_type", "alertType"]) ?? "").toLowerCase();
    const transition = String(pick(p, ["alert_transition", "alertTransition", "alert_status"]) ?? "");
    const priority = String(pick(p, ["priority", "alert_priority"]) ?? "");
    const rawTags = pick(p, ["tags"]);
    const pairs = pairsOf(rawTags);
    const host = clip(pick(p, ["hostname", "host"]) ?? pairs.host, 120);
    const severity = type === "error" && /^p1$/i.test(priority) ? "critical" : ctx.severity(type || priority);
    return [
      {
        title,
        description: clip(pick(p, ["body", "event_msg", "message", "text"]), 2000),
        severity,
        status: type === "success" || /^recovered$/i.test(transition) ? "resolved" : "firing",
        check: clip(pick(p, ["alert_id", "monitor_id"]) ?? title, 120),
        fingerprint: clip(pick(p, ["aggregation_key", "aggreg_key"]) ?? `${pick(p, ["alert_id"]) ?? title}:${host}`, 160),
        resource: { name: host || pairs.resource || title, type: pairs.resource_type ?? null, site: pairs.site, segment: pairs.segment },
        service: pairs.service,
        tags: tagsOf(rawTags).filter((t) => !/^(site|segment|service|host):/.test(t)),
        details: { transition: transition || null, priority: priority || null, monitor: pick(p, ["alert_id"]), eventId: pick(p, ["id"]) },
        externalId: pick(p, ["id", "alert_id"]),
        url: pick(p, ["link", "url"]),
        firedAt: pick(p, ["date", "last_updated"]),
      },
    ];
  },
};
