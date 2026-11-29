// Azure Monitor: an action group's webhook with the common alert schema. Sev0 to Sev4 become critical, major, minor,
// warning and info; "Fired" opens (or repeats) the alert, "Resolved" resolves it. The alert rule and its target resource
// make the fingerprint, so every firing of a rule on a resource is one alert.
import { bad, clip, obj, tagsOf } from "./common.js";

const lastPart = (id) => String(id ?? "").split("/").filter(Boolean).at(-1) ?? "";
// What kind of thing the target is, from its Azure resource type.
function typeOfTarget(id) {
  const t = String(id ?? "").toLowerCase();
  if (/microsoft\.(compute\/virtualmachines|hybridcompute\/machines|containerservice)/.test(t)) return "host";
  if (/microsoft\.(web\/sites|app\/containerapps|insights\/components)/.test(t)) return "app";
  return t ? "service" : null;
}

export default {
  kind: "azure-monitor",
  label: "Azure Monitor",
  vendor: "Microsoft",
  severityMap: { Sev0: "critical", Sev1: "major", Sev2: "minor", Sev3: "warning", Sev4: "info" },
  howTo: [
    "1. In the Azure portal, open Monitor › Alerts › Action groups and create an action group (or edit the one your alert rules use).",
    "2. Under Actions, add a Webhook action. Azure Monitor cannot add a header, so paste this integration's endpoint URL with ?token= and the token at the end.",
    "3. Turn on “Enable the common alert schema” for the webhook, and save.",
    "4. Attach the action group to the alert rules the NOC should see. Optional: add custom properties site, segment, service and tags to a rule; they land on the alert.",
    "5. A fired alert opens a NOC alert (Sev0 to Sev4 become critical, major, minor, warning and info); a resolved one resolves it.",
  ].join("\n"),
  samplePayload: {
    schemaId: "azureMonitorCommonAlertSchema",
    data: {
      essentials: {
        alertId: "/subscriptions/2f6c1d3e-8a41-4b7f-9d2e-6a5b4c3d2e1f/providers/Microsoft.AlertsManagement/alerts/0c1f8a6e-4b7d-4f1e-9c2a-6f3b5d8e7a10",
        alertRule: "OLT uplink packet loss",
        severity: "Sev1",
        signalType: "Metric",
        monitorCondition: "Fired",
        monitoringService: "Platform",
        alertTargetIDs: ["/subscriptions/2f6c1d3e-8a41-4b7f-9d2e-6a5b4c3d2e1f/resourcegroups/rg-noc-lusail/providers/microsoft.compute/virtualmachines/olt-lus-03-mgmt"],
        configurationItems: ["olt-lus-03-mgmt"],
        originAlertId: "2f6c1d3e-8a41-4b7f-9d2e-6a5b4c3d2e1f_rg-noc-lusail_microsoft.insights_metricAlerts_OLT uplink packet loss_-1294003816",
        firedDateTime: "2026-11-27T16:41:12.371Z",
        description: "Packet loss on the OLT's uplink to Lusail CO above 2% for 5 minutes",
        essentialsVersion: "1.0",
        alertContextVersion: "1.0",
      },
      alertContext: {
        properties: null,
        conditionType: "SingleResourceMultipleMetricCriteria",
        condition: { windowSize: "PT5M", allOf: [{ metricName: "Uplink packet loss", metricNamespace: "Custom/OLT", operator: "GreaterThan", threshold: "2", timeAggregation: "Average", metricValue: 3.4 }], windowStartTime: "2026-11-27T16:35:12.371Z", windowEndTime: "2026-11-27T16:40:12.371Z" },
      },
      customProperties: { site: "Lusail CO", segment: "LUS-WB-02", service: "FTTH Lusail", tags: "fibre, lusail" },
    },
  },
  normalize(payload, ctx) {
    const data = obj(payload?.data);
    const e = obj(data.essentials);
    if (!e.alertRule && !e.alertId) throw bad("Not an Azure Monitor alert in the common alert schema: turn on “Enable the common alert schema” for the action group's webhook");
    const target = (Array.isArray(e.alertTargetIDs) ? e.alertTargetIDs : [])[0] ?? "";
    const item = (Array.isArray(e.configurationItems) ? e.configurationItems : [])[0] ?? "";
    const name = clip(item || lastPart(target) || e.alertRule, 120);
    const cp = obj(data.customProperties);
    const metric = (obj(obj(data.alertContext).condition).allOf ?? [])[0];
    const rule = clip(e.alertRule, 160) || "Azure Monitor alert";
    return [
      {
        title: name && name !== rule ? `${rule} on ${name}` : rule,
        description: clip(e.description, 2000) || `${e.signalType ?? "An"} alert from ${e.monitoringService ?? "Azure Monitor"}`,
        severity: ctx.severity(e.severity),
        status: /^resolved$/i.test(String(e.monitorCondition ?? "")) ? "resolved" : "firing",
        check: rule,
        resource: { name, type: cp.type ?? typeOfTarget(target), site: cp.site, segment: cp.segment },
        service: cp.service,
        tags: tagsOf(cp.tags),
        details: {
          signalType: e.signalType,
          monitoringService: e.monitoringService,
          target: target ? clip(target.replace(/^\/subscriptions\/[^/]+\//i, ""), 200) : null,
          metric: metric ? `${metric.metricName} ${metric.metricValue ?? "?"} (${metric.operator ?? ""} ${metric.threshold ?? ""})`.trim() : null,
        },
        externalId: e.alertId,
        url: e.alertId ? `https://portal.azure.com/#view/Microsoft_Azure_Monitoring_Alerts/AlertDetails.ReactView/alertId~/${encodeURIComponent(e.alertId)}` : null,
        firedAt: e.firedDateTime,
        resolvedAt: e.resolvedDateTime,
      },
    ];
  },
};
