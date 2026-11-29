// Prometheus Alertmanager: a receiver's webhook_configs (payload version 4). Each alert in the group is one NOC alert,
// deduplicated by Alertmanager's own fingerprint (its label set); "resolved" resolves it. Labels severity, instance, site,
// segment and service land on the alert; annotations summary and description are its words.
import { bad, clip, detailsOf, isResolved, obj, stripPort, tagsOf } from "./common.js";

const SKIP = ["alertname", "severity", "instance", "site", "segment", "service", "tags", "resource_type"];

/** One Alertmanager-style alert (Grafana's are the same shape) as a normalized alert. */
export function fromLabels(a, payload, ctx, { title = null, url = null } = {}) {
  const labels = obj(a.labels);
  const ann = obj(a.annotations);
  const name = clip(labels.alertname, 120) || "Alert";
  const host = stripPort(labels.instance || labels.host || labels.hostname || labels.node || labels.device || "");
  const resource = host || clip(labels.resource || labels.segment || labels.site || labels.job, 120) || name;
  return {
    title: clip(ann.summary || ann.title, 200) || title || (host ? `${name} on ${host}` : name),
    description: clip(ann.description || ann.message || ann.runbook_url || "", 2000),
    severity: ctx.severity(labels.severity || labels.priority || labels.level),
    status: isResolved(a.status ?? payload?.status) ? "resolved" : "firing",
    check: name,
    fingerprint: clip(a.fingerprint, 80) || null,
    resource: { name: resource, type: labels.resource_type || (host ? null : labels.segment ? "segment" : labels.site ? "site" : null), site: labels.site, segment: labels.segment || labels.cable },
    service: labels.service,
    tags: [labels.job, labels.team, ...tagsOf(labels.tags)].filter(Boolean),
    details: detailsOf(labels, { skip: SKIP }),
    url: url ?? (a.generatorURL || payload?.externalURL),
    firedAt: a.startsAt,
    resolvedAt: isResolved(a.status) ? a.endsAt : null,
  };
}

export default {
  kind: "prometheus",
  label: "Prometheus Alertmanager",
  vendor: "Prometheus (CNCF)",
  severityMap: { critical: "critical", page: "critical", major: "major", error: "major", high: "major", minor: "minor", warning: "warning", info: "info", none: "info" },
  howTo: [
    "1. In alertmanager.yml, add a receiver with a webhook_config whose url is this integration's endpoint URL.",
    "2. Under http_config add authorization: { type: Bearer, credentials: <the token> } (or send the X-Alert-Token header).",
    "3. Keep send_resolved: true, so a resolved alert resolves the NOC alert.",
    "4. Route the alerts the NOC should see to that receiver (for example matchers: severity=~\"critical|major|warning\").",
    "5. Label your rules with severity (critical, major, minor, warning, info) and, where they apply, site, segment and service.",
  ].join("\n"),
  samplePayload: {
    version: "4",
    groupKey: '{}:{alertname="OLTPortDown"}',
    truncatedAlerts: 0,
    status: "firing",
    receiver: "noc-alert-centre",
    groupLabels: { alertname: "OLTPortDown" },
    commonLabels: { alertname: "OLTPortDown", job: "olt-exporter", severity: "critical", site: "Lusail CO" },
    commonAnnotations: {},
    externalURL: "http://alertmanager.noc.example:9093",
    alerts: [
      {
        status: "firing",
        labels: { alertname: "OLTPortDown", severity: "critical", instance: "olt-lus-03:9100", job: "olt-exporter", port: "1/1/4", site: "Lusail CO", segment: "LUS-WB-02", service: "FTTH Lusail" },
        annotations: { summary: "Link down on OLT-LUS-03 port 1/1/4", description: "The PON port 1/1/4 on OLT-LUS-03 has reported link down for 2 minutes: about 120 homes behind it." },
        startsAt: "2026-11-27T16:38:04.112Z",
        endsAt: "0001-01-01T00:00:00Z",
        generatorURL: "http://prometheus.noc.example:9090/graph?g0.expr=olt_pon_port_up%7Bport%3D%221%2F1%2F4%22%7D+%3D%3D+0",
        fingerprint: "6a3f2c9be1d04877",
      },
    ],
  },
  normalize(payload, ctx) {
    const alerts = Array.isArray(payload?.alerts) ? payload.alerts : null;
    if (!alerts) throw bad("Not an Alertmanager webhook: it has no alerts list (webhook_configs, payload version 4)");
    return alerts.map((a) => fromLabels(obj(a), payload, ctx));
  },
};
