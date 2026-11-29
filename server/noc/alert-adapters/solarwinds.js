// SolarWinds (Orion / Hybrid Cloud Observability): an alert action “Send a GET or POST request to a web server” posting
// JSON built from the alert's variables. Critical, Serious, Warning, Notice and Informational become critical, major,
// warning, info and info; an AlertStatus of Reset (or Cleared) resolves the alert. The alert definition and the object it
// fired on make the fingerprint.
import { bad, clip, pick, tagsOf } from "./common.js";

export default {
  kind: "solarwinds",
  label: "SolarWinds",
  vendor: "SolarWinds",
  severityMap: { critical: "critical", serious: "major", major: "major", minor: "minor", warning: "warning", notice: "info", informational: "info", "2": "critical", "3": "major", "1": "warning", "0": "info", "4": "info" },
  howTo: [
    "1. In the Orion web console, open Alerts & Activity › Alerts › Manage Alerts and edit the alert definitions the NOC should see.",
    "2. Trigger actions: add “Send a GET or POST Request to a Web Server”, method POST, body type application/json. SolarWinds cannot add a header here: use this integration's endpoint URL with ?token= and the token at the end.",
    "3. Body: {\"AlertName\":\"${N=Alerting;M=AlertName}\",\"AlertID\":\"${N=Alerting;M=AlertID}\",\"AlertObjectID\":\"${N=Alerting;M=AlertObjectID}\",\"Severity\":\"${N=Alerting;M=Severity}\",\"NodeName\":\"${N=SwisEntity;M=Node.Caption}\",\"IP_Address\":\"${N=SwisEntity;M=Node.IP_Address}\",\"AlertMessage\":\"${N=Alerting;M=AlertMessage}\",\"AlertStatus\":\"Active\",\"AlertDetailsUrl\":\"${N=Alerting;M=AlertDetailsUrl}\",\"ObjectType\":\"${N=Alerting;M=ObjectType}\"}.",
    "4. Reset actions: add the same request with \"AlertStatus\":\"Reset\", so the NOC alert is resolved when SolarWinds resets it.",
    "5. Optional: add \"Site\", \"Segment\" and \"Service\" fields from custom properties; they land on the alert.",
  ].join("\n"),
  samplePayload: {
    AlertName: "Interface down: core uplink",
    AlertID: "117",
    AlertObjectID: "8812",
    AlertActiveID: "52244",
    Severity: "Critical",
    NodeName: "agg-wb-02",
    IP_Address: "10.10.4.2",
    ObjectType: "Interface",
    Entity: "TenGigE0/0/0/3 · uplink to West Bay CO",
    AlertMessage: "TenGigE0/0/0/3 on agg-wb-02 went down at 16:42: the uplink to West Bay CO carries 38% of the metro ring's traffic.",
    AlertStatus: "Active",
    AlertDetailsUrl: "https://orion.noc.example/Orion/View.aspx?NetObject=AAT:52244",
    TimeOfAlert: "2026-11-27T16:42:31Z",
    Site: "West Bay CO",
    Segment: "WB-MS-01",
    Service: "Metro Ethernet core",
  },
  normalize(payload, ctx) {
    const p = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
    const name = clip(pick(p, ["AlertName", "Alert_Name", "Name"]), 160);
    if (!p || !name) throw bad("Not a SolarWinds alert: send at least AlertName, Severity, NodeName and AlertStatus in the request's JSON body");
    const node = clip(pick(p, ["NodeName", "Node", "Caption", "NodeCaption", "ObjectName"]), 120);
    const entity = clip(pick(p, ["Entity", "EntityCaption", "ObjectCaption", "Component"]), 120);
    const status = String(pick(p, ["AlertStatus", "Status", "State"]) ?? "Active");
    return [
      {
        title: node ? `${name} on ${node}${entity && !entity.startsWith(node) ? ` (${entity.split(" · ")[0]})` : ""}` : name,
        description: clip(pick(p, ["AlertMessage", "Message", "Description", "AlertDescription"]), 2000),
        severity: ctx.severity(pick(p, ["Severity", "AlertSeverity"])),
        status: /^(reset|cleared?|resolved|inactive|ok|up)$/i.test(status) ? "resolved" : "firing",
        check: clip(pick(p, ["AlertID", "AlertDefinitionID"]) ?? name, 120),
        fingerprint: `${clip(pick(p, ["AlertID", "AlertDefinitionID"]) ?? name, 60)}:${clip(pick(p, ["AlertObjectID", "NetObjectID"]) ?? node ?? entity, 80)}`,
        resource: { name: node || entity || name, type: /interface|node/i.test(String(pick(p, ["ObjectType"]) ?? "")) ? "host" : null, site: pick(p, ["Site", "Location"]), segment: pick(p, ["Segment", "Cable"]) },
        service: pick(p, ["Service", "Application"]),
        tags: tagsOf(pick(p, ["Tags"])),
        details: { objectType: pick(p, ["ObjectType"]), entity, ip: pick(p, ["IP_Address", "IPAddress", "IP"]), alertActiveId: pick(p, ["AlertActiveID"]) },
        externalId: pick(p, ["AlertActiveID", "AlertObjectID"]),
        url: pick(p, ["AlertDetailsUrl", "AlertDetailsURL", "Url", "URL"]),
        firedAt: pick(p, ["TimeOfAlert", "AlertTriggerTime", "TriggeredDateTime"]),
      },
    ];
  },
};
