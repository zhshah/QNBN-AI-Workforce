// ServiceNow Event Management: events (em_event) sent from a business rule, a flow's REST step or an event rule.
// Severity 1 to 5 becomes critical, major, minor, warning and info; severity 0 (clear) or a resolution state of Closing
// resolves the alert. The message key (else source, node, type and resource) is the fingerprint, as in ServiceNow.
// One event, or { records: [events] } as the Event API takes them.
import { bad, clip, obj, pick, tagsOf } from "./common.js";

function additional(value) {
  if (value && typeof value === "object") return value;
  try {
    return obj(JSON.parse(String(value ?? "")));
  } catch {
    return {};
  }
}

export default {
  kind: "servicenow",
  label: "ServiceNow",
  vendor: "ServiceNow",
  severityMap: { "1": "critical", "2": "major", "3": "minor", "4": "warning", "5": "info", critical: "critical", major: "major", minor: "minor", warning: "warning", info: "info" },
  howTo: [
    "1. In ServiceNow, create an outbound REST message (System Web Services › Outbound › REST Message) with a POST method to this integration's endpoint URL.",
    "2. Add the HTTP header X-Alert-Token with the token (or Authorization: Bearer and the token).",
    "3. Send the event's fields as JSON: source, node, type, resource, metric_name, severity (1 critical to 5 info, 0 clear), resolution_state, description, message_key, time_of_event and additional_info.",
    "4. Call it from a business rule on em_event (after insert and update) or from a flow, for the events the NOC should see.",
    "5. A clear (severity 0) or a resolution state of Closing resolves the NOC alert. Several events at once: { \"records\": [ … ] }.",
  ].join("\n"),
  samplePayload: {
    source: "SolarWinds",
    node: "agg-wb-02",
    type: "Interface Down",
    resource: "TenGigE0/0/0/3",
    metric_name: "ifOperStatus",
    severity: "2",
    resolution_state: "New",
    description: "Uplink TenGigE0/0/0/3 to West Bay CO down: the metro ring runs on its other side.",
    message_key: "agg-wb-02/TenGigE0/0/0/3/ifOperStatus",
    time_of_event: "2026-11-27 13:44:02",
    event_class: "Orion Alerts",
    additional_info: '{"site":"West Bay CO","segment":"WB-MS-01","service":"Metro Ethernet core","ci_type":"cmdb_ci_ip_switch"}',
  },
  normalize(payload, ctx) {
    const list = Array.isArray(payload?.records) ? payload.records : payload && typeof payload === "object" && !Array.isArray(payload) ? [payload] : null;
    if (!list?.length) throw bad("Not a ServiceNow event: send the em_event fields (source, node, type, severity…) or { records: [ … ] }");
    return list.slice(0, 100).map((raw) => {
      const e = obj(raw);
      const node = clip(pick(e, ["node", "ci_identifier", "cmdb_ci"]), 120);
      const type = clip(pick(e, ["type", "metric_name", "event_class"]), 120);
      if (!node && !type && !e.description) throw bad("A ServiceNow event needs at least node, type or description");
      const info = additional(e.additional_info);
      const severity = String(pick(e, ["severity"]) ?? "");
      const state = String(pick(e, ["resolution_state", "state"]) ?? "");
      const resource = clip(pick(e, ["resource"]), 80);
      return {
        title: clip(`${type || "Event"}${node ? ` on ${node}` : ""}${resource ? ` (${resource})` : ""}`, 200),
        description: clip(e.description, 2000),
        severity: severity === "0" ? "info" : ctx.severity(severity),
        status: severity === "0" || /^clos/i.test(state) ? "resolved" : "firing",
        check: type || "event",
        fingerprint: clip(pick(e, ["message_key"]) ?? `${pick(e, ["source"]) ?? ""}:${node}:${type}:${resource}`, 160),
        resource: { name: node || resource || type, type: info.resource_type ?? null, site: info.site ?? pick(e, ["site"]), segment: info.segment ?? pick(e, ["segment"]) },
        service: info.service ?? pick(e, ["service", "business_service"]),
        tags: tagsOf(info.tags),
        details: { source: pick(e, ["source"]), eventClass: pick(e, ["event_class"]), metric: pick(e, ["metric_name"]), resource, ciType: info.ci_type },
        externalId: pick(e, ["message_key", "sys_id", "number"]),
        url: pick(e, ["url", "link"]),
        firedAt: pick(e, ["time_of_event"]),
      };
    });
  },
};
