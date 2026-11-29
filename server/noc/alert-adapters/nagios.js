// Nagios and Icinga: a notification command that posts the host's or service's state as JSON (curl). CRITICAL and DOWN
// become critical, UNREACHABLE major, WARNING warning and UNKNOWN minor; OK, UP or a RECOVERY notification resolves the
// alert. The host and the service make the fingerprint.
import { bad, clip, pick, tagsOf } from "./common.js";

export default {
  kind: "nagios",
  label: "Nagios / Icinga",
  vendor: "Nagios · Icinga",
  severityMap: { critical: "critical", down: "critical", unreachable: "major", warning: "warning", unknown: "minor", "2": "critical", "1": "warning", "3": "minor" },
  howTo: [
    "1. Define a notification command that posts JSON with curl, for services:",
    "   curl -s -X POST -H 'Content-Type: application/json' -H 'X-Alert-Token: <the token>' -d '{\"host\":\"$HOSTNAME$\",\"address\":\"$HOSTADDRESS$\",\"service\":\"$SERVICEDESC$\",\"state\":\"$SERVICESTATE$\",\"type\":\"$NOTIFICATIONTYPE$\",\"output\":\"$SERVICEOUTPUT$\",\"attempt\":\"$SERVICEATTEMPT$\"}' '<the endpoint URL>'",
    "2. And one for hosts, with \"state\":\"$HOSTSTATE$\" and \"output\":\"$HOSTOUTPUT$\" and no service.",
    "3. Icinga 2: the same command in a NotificationCommand object, with $host.name$, $service.name$, $service.state$, $notification.type$ and $service.output$.",
    "4. Add a contact (or Icinga user) with these commands, notifying on problems and recoveries: a problem opens a NOC alert, a recovery resolves it.",
  ].join("\n"),
  samplePayload: {
    host: "olt-lus-03",
    address: "10.21.3.13",
    service: "PON port 1/1/4 optical power",
    state: "CRITICAL",
    type: "PROBLEM",
    output: "CRITICAL - Rx power -29.8 dBm on 1/1/4 (threshold -28 dBm)",
    long_output: "ONTs behind the port: 118 · last good reading 16:31",
    attempt: "3",
    site: "Lusail CO",
    service_group: "FTTH Lusail",
  },
  normalize(payload, ctx) {
    const p = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
    const host = clip(pick(p, ["host", "host_name", "hostname", "hostName", "HOSTNAME"]), 120);
    if (!p || !host) throw bad("Not a Nagios or Icinga notification: send at least host, state and output (and service for a service check)");
    const service = clip(pick(p, ["service", "service_name", "service_desc", "serviceDesc", "SERVICEDESC"]), 160);
    const state = String(pick(p, ["state", "service_state", "host_state", "serviceState", "hostState", "SERVICESTATE", "HOSTSTATE"]) ?? "UNKNOWN").toUpperCase();
    const type = String(pick(p, ["type", "notification_type", "notificationType", "NOTIFICATIONTYPE"]) ?? "").toUpperCase();
    // An acknowledgement or a downtime notice in Nagios says nothing new about the problem itself.
    if (/^(ACKNOWLEDGEMENT|DOWNTIME|FLAPPINGSTOP|FLAPPINGDISABLED)/.test(type)) return [];
    const resolved = ["OK", "UP"].includes(state) || type === "RECOVERY";
    return [
      {
        title: service ? `${service} ${state} on ${host}` : `Host ${host} ${state}`,
        description: clip([pick(p, ["output", "service_output", "host_output", "plugin_output", "SERVICEOUTPUT", "HOSTOUTPUT"]), pick(p, ["long_output", "longOutput"])].filter(Boolean).join("\n"), 2000),
        severity: ctx.severity(state),
        status: resolved ? "resolved" : "firing",
        check: service || "host",
        resource: { name: host, type: pick(p, ["resource_type"]), site: pick(p, ["site", "location"]), segment: pick(p, ["segment", "cable"]) },
        service: pick(p, ["service_group", "servicegroup", "business_service"]),
        tags: tagsOf(pick(p, ["tags", "hostgroups", "host_groups"])),
        details: { address: pick(p, ["address", "host_address", "HOSTADDRESS"]), notification: type || null, attempt: pick(p, ["attempt", "service_attempt", "SERVICEATTEMPT"]) },
        url: pick(p, ["url", "notes_url", "action_url"]),
      },
    ];
  },
};
