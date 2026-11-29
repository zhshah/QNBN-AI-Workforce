// Zabbix: a media type of the Webhook type whose script posts the event's macros as JSON. Disaster, High, Average,
// Warning, Information and Not classified become critical, major, minor, warning, info and info; PROBLEM opens (or
// repeats) the alert, RESOLVED or OK resolves it. The trigger and the host make the fingerprint.
import { bad, clip, isResolved, pairsOf, pick, tagsOf } from "./common.js";

export default {
  kind: "zabbix",
  label: "Zabbix",
  vendor: "Zabbix",
  severityMap: { disaster: "critical", high: "major", average: "minor", warning: "warning", information: "info", "not classified": "info", "5": "critical", "4": "major", "3": "minor", "2": "warning", "1": "info", "0": "info" },
  howTo: [
    "1. In Zabbix, open Alerts › Media types › Create media type, Type: Webhook.",
    "2. Add the parameters event_id {EVENT.ID}, trigger_id {TRIGGER.ID}, trigger_name {TRIGGER.NAME}, severity {EVENT.SEVERITY}, status {EVENT.STATUS}, host {HOST.NAME}, host_ip {HOST.IP}, event_time {EVENT.DATE} {EVENT.TIME}, item_value {ITEM.LASTVALUE}, tags {EVENT.TAGS}, event_url {$ZABBIX.URL}/tr_events.php?triggerid={TRIGGER.ID}&eventid={EVENT.ID}, endpoint and token.",
    "3. Script: var p = JSON.parse(value); var r = new HttpRequest(); r.addHeader('Content-Type: application/json'); r.addHeader('X-Alert-Token: ' + p.token); var to = p.endpoint; delete p.token; delete p.endpoint; return r.post(to, JSON.stringify(p));",
    "4. Set endpoint to this integration's endpoint URL and token to the token.",
    "5. Add the media type to a user and an action for problems and recoveries: a problem opens a NOC alert, a recovery (RESOLVED or OK) resolves it.",
  ].join("\n"),
  samplePayload: {
    event_id: "4417593",
    trigger_id: "28461",
    trigger_name: "Rectifier on battery at Al Wakrah CO",
    event_name: "Rectifier on battery at Al Wakrah CO",
    severity: "High",
    status: "PROBLEM",
    event_value: "1",
    host: "co-wk-power-01",
    host_ip: "10.40.12.21",
    event_time: "2026.11.27 16:44:09",
    item_value: "48.1 V",
    tags: "site:Al Wakrah CO, service:Central office power, component:rectifier",
    event_url: "https://zabbix.noc.example/tr_events.php?triggerid=28461&eventid=4417593",
  },
  normalize(payload, ctx) {
    const p = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
    const trigger = clip(pick(p, ["trigger_name", "triggerName", "trigger", "event_name", "eventName", "name", "subject"]), 200);
    if (!p || !trigger) throw bad("Not a Zabbix event: send at least trigger_name (or event_name), severity, status and host from the media type's script");
    const host = clip(pick(p, ["host", "host_name", "hostname", "host_host", "hostName"]), 120);
    const status = pick(p, ["status", "event_status", "eventStatus", "state"]);
    const value = pick(p, ["event_value", "eventValue", "value"]);
    const resolved = status != null ? /^(resolved|ok|recovery|recovered)$/i.test(String(status)) : value != null ? isResolved(value) : false;
    const rawTags = pick(p, ["tags", "event_tags", "eventTags"]);
    const pairs = pairsOf(rawTags);
    const tags = tagsOf(rawTags);
    const site = pairs.site ?? pick(p, ["site"]);
    return [
      {
        title: host && !trigger.toLowerCase().includes(host.toLowerCase()) ? `${trigger} on ${host}` : trigger,
        description: clip([pick(p, ["event_name", "eventName"]) !== trigger ? pick(p, ["event_name", "eventName"]) : null, pick(p, ["item_value", "itemValue"]) ? `Last value: ${pick(p, ["item_value", "itemValue"])}` : null, pick(p, ["message", "description", "opdata"])].filter(Boolean).join(" · "), 2000),
        severity: ctx.severity(pick(p, ["severity", "event_severity", "eventSeverity", "nseverity", "priority"])),
        status: resolved ? "resolved" : "firing",
        check: clip(pick(p, ["trigger_id", "triggerId"]) ?? trigger, 120),
        resource: { name: host || trigger, type: pick(p, ["resource_type"]), site, segment: pairs.segment ?? pick(p, ["segment"]) },
        service: pairs.service ?? pick(p, ["service"]),
        tags: tags.filter((t) => !/^(site|segment|service):/.test(t)),
        details: { eventId: pick(p, ["event_id", "eventid", "eventId"]), hostIp: pick(p, ["host_ip", "hostIp", "ip"]), lastValue: pick(p, ["item_value", "itemValue"]), recoveryEventId: pick(p, ["event_recovery_id", "eventRecoveryId"]) },
        externalId: pick(p, ["event_id", "eventid", "eventId"]),
        url: pick(p, ["event_url", "eventUrl", "url", "zabbix_url"]),
        firedAt: null,
      },
    ];
  },
};
