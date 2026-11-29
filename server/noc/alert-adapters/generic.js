// Any other tool that can post JSON: the integration's field paths say where the title, severity, resource, fingerprint,
// status and description are ("alert.name", "$.data.severity", "items[0].host"); without them the usual names are tried.
// The integration's severity map turns the tool's words into the NOC's. A JSON array is several alerts.
import { bad, clip, getPath, isResolved, obj, pick, tagsOf } from "./common.js";

export const FIELD_PATHS = ["title", "severity", "resource", "fingerprint", "status", "description"];
const GUESS = {
  title: ["title", "summary", "name", "alertname", "alert_name", "subject", "message"],
  severity: ["severity", "priority", "level", "urgency"],
  resource: ["resource", "host", "hostname", "node", "device", "instance", "target", "entity"],
  fingerprint: ["fingerprint", "dedup_key", "dedupKey", "incident_key", "key", "id"],
  status: ["status", "state"],
  description: ["description", "details", "detail", "text", "body", "message"],
};

const valueOf = (item, field, paths) => {
  const path = paths?.[field];
  if (path) {
    const v = getPath(item, path);
    return v === null || v === undefined || typeof v === "object" ? (v && typeof v === "object" ? JSON.stringify(v) : null) : v;
  }
  return pick(item, GUESS[field]);
};

export default {
  kind: "generic",
  label: "Any tool (JSON)",
  vendor: "Generic webhook",
  severityMap: {},
  howTo: [
    "1. Point the tool's webhook (or a script) at this integration's endpoint URL with POST and a JSON body.",
    "2. Send the token in the header X-Alert-Token, as Authorization: Bearer <the token>, or as ?token= at the end of the URL if the tool can only set a URL.",
    "3. Set the field paths to where the payload carries the title, severity, resource, fingerprint, status and description (for example alert.name or $.data.severity); without them the usual names are tried (title, severity, host, status…).",
    "4. Map the tool's severity words to critical, major, minor, warning and info in the severity map; a status such as resolved, ok or cleared resolves the alert.",
    "5. A JSON array is taken as several alerts. Use Test with a real payload to see the alerts it makes before switching the tool on.",
  ].join("\n"),
  samplePayload: {
    alert: { name: "Generator fuel below 25%", host: "gen-co-ry-01", key: "gen-co-ry-01/fuel" },
    level: "P2",
    state: "open",
    text: "Standby generator at Al Rayyan CO: fuel 23% (about 9 hours at the current load).",
    site: "Al Rayyan CO",
    service: "Central office power",
    tags: ["power", "generator"],
  },
  sampleFieldPaths: { title: "alert.name", severity: "level", resource: "alert.host", fingerprint: "alert.key", status: "state", description: "text" },
  normalize(payload, ctx) {
    const items = Array.isArray(payload) ? payload : payload && typeof payload === "object" ? [payload] : null;
    if (!items?.length) throw bad("Send the alert as a JSON object (or an array of them)");
    const paths = obj(ctx.fieldPaths);
    return items.slice(0, 100).map((raw, i) => {
      const item = obj(raw);
      const title = clip(valueOf(item, "title", paths), 200);
      if (!title) throw bad(`Alert ${i + 1}: no title${paths.title ? ` at ${paths.title}` : " (set the title's field path)"}`);
      const status = valueOf(item, "status", paths);
      const resource = clip(valueOf(item, "resource", paths), 120);
      return {
        title,
        description: clip(valueOf(item, "description", paths), 2000),
        severity: ctx.severity(valueOf(item, "severity", paths)),
        status: status !== null && status !== undefined && isResolved(status) ? "resolved" : "firing",
        check: title,
        fingerprint: clip(valueOf(item, "fingerprint", paths), 160) || null,
        resource: { name: resource || null, type: pick(item, ["resource_type", "type"]), site: pick(item, ["site", "location"]), segment: pick(item, ["segment", "cable"]) },
        service: pick(item, ["service"]),
        tags: tagsOf(pick(item, ["tags", "labels"])),
        details: {},
        url: pick(item, ["url", "link"]),
        firedAt: pick(item, ["timestamp", "time", "started_at", "startsAt"]),
      };
    });
  },
};
