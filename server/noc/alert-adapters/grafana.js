// Grafana alerting: a contact point of the Webhook type (unified alerting). Its alerts are Alertmanager's shape, with the
// group's title, the panel and dashboard links and the values that fired; each is one NOC alert.
import { bad, clip, obj } from "./common.js";
import { fromLabels } from "./prometheus.js";

export default {
  kind: "grafana",
  label: "Grafana alerting",
  vendor: "Grafana Labs",
  severityMap: { critical: "critical", major: "major", high: "major", error: "major", minor: "minor", medium: "minor", warning: "warning", low: "warning", info: "info" },
  howTo: [
    "1. In Grafana, open Alerting › Contact points and add a contact point of the Webhook type.",
    "2. URL: this integration's endpoint URL; HTTP method POST.",
    "3. Under Optional Webhook settings, set Authorization header scheme Bearer and credentials the token (or add the header X-Alert-Token).",
    "4. Leave “Disable resolved message” off, so a resolved alert resolves the NOC alert.",
    "5. Point a notification policy at the contact point, and label your alert rules with severity and, where they apply, site, segment and service.",
  ].join("\n"),
  samplePayload: {
    receiver: "NOC alert centre",
    status: "firing",
    orgId: 1,
    alerts: [
      {
        status: "firing",
        labels: { alertname: "High optical loss", grafana_folder: "Fibre plant", segment: "LUS-WB-02", site: "Lusail CO", severity: "major", service: "Enterprise P2P" },
        annotations: { summary: "Optical loss on LUS-WB-02 up 2.8 dB in 6 hours", description: "The OTDR trend shows loss rising near 7.2 km from Lusail CO: a stressed splice or a crushed duct." },
        startsAt: "2026-11-27T15:52:00Z",
        endsAt: "0001-01-01T00:00:00Z",
        generatorURL: "https://grafana.noc.example/alerting/grafana/b7f3c1a9/view?orgId=1",
        fingerprint: "c1d9e4f2a7b03e55",
        silenceURL: "https://grafana.noc.example/alerting/silence/new?alertmanager=grafana&matcher=alertname%3DHigh+optical+loss",
        dashboardURL: "https://grafana.noc.example/d/fibre-loss?orgId=1",
        panelURL: "https://grafana.noc.example/d/fibre-loss?orgId=1&viewPanel=4",
        values: { B: 3.1, C: 1 },
        valueString: "[ var='B' labels={segment=LUS-WB-02} value=3.1 ], [ var='C' labels={segment=LUS-WB-02} value=1 ]",
      },
    ],
    groupLabels: { alertname: "High optical loss" },
    commonLabels: { alertname: "High optical loss", segment: "LUS-WB-02", severity: "major" },
    commonAnnotations: {},
    externalURL: "https://grafana.noc.example/",
    version: "1",
    groupKey: '{}:{alertname="High optical loss"}',
    truncatedAlerts: 0,
    title: "[FIRING:1] High optical loss (Fibre plant LUS-WB-02 major)",
    state: "alerting",
    message: "Optical loss on LUS-WB-02 up 2.8 dB in 6 hours",
  },
  normalize(payload, ctx) {
    const alerts = Array.isArray(payload?.alerts) ? payload.alerts : null;
    if (!alerts) throw bad("Not a Grafana alerting webhook: it has no alerts list (Alerting › Contact points › Webhook)");
    const groupTitle = clip(String(payload.title ?? "").replace(/^\[(FIRING|RESOLVED)(:\d+)?\]\s*/i, ""), 200) || null;
    return alerts.map((raw) => {
      const a = obj(raw);
      const n = fromLabels(a, payload, ctx, { title: alerts.length === 1 ? groupTitle : null, url: a.panelURL || a.dashboardURL || a.generatorURL || payload.externalURL });
      const values = obj(a.values);
      if (Object.keys(values).length) n.details = { ...n.details, values: Object.entries(values).map(([k, v]) => `${k}=${v}`).join(", ") };
      if (a.labels?.grafana_folder) n.tags = [...n.tags, `folder:${a.labels.grafana_folder}`];
      return n;
    });
  },
};
