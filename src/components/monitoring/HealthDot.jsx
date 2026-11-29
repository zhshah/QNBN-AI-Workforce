import { useCallback, useEffect, useState } from "react";
import { useLive } from "../../api.js";
import { useAccess } from "../access/accessStore.js";
import { monitoringApi } from "./monitoringApi.js";
import "./healthDot.css";

const TONE = { ok: "is-ok", degraded: "is-warn", down: "is-bad", unknown: "is-off" };

/**
 * The top bar's health dot: whether every service of the platform works (Monitoring & alerts), with the number of open
 * incidents, for anyone with a role. A Global Administrator opens Admin › Monitoring & alerts from it (`onNavigate`).
 */
export default function HealthDot({ onNavigate = null }) {
  const { me } = useAccess();
  const [summary, setSummary] = useState(null);
  const load = useCallback(() => monitoringApi.summary().then(setSummary, () => {}), []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load]);
  useLive("system-health.updated", useCallback((event) => event?.summary && setSummary(event.summary), []));
  useLive("resync", load);
  if (!summary) return null;
  const lines = summary.services.map((s) => `${s.service}: ${s.severity === "critical" ? "interrupted" : "degraded"}${s.acknowledged ? " (acknowledged)" : ""}`);
  const title = [`System health: ${summary.label}`, ...lines].join("\n");
  const body = (
    <>
      <i className="hd-dot" aria-hidden="true" />
      {summary.open > 0 && <b>{summary.open}</b>}
    </>
  );
  const className = `hd ${TONE[summary.state] ?? "is-off"}`;
  return me?.all && onNavigate ? (
    <button type="button" className={className} title={title} aria-label={`System health: ${summary.label}. Open Monitoring & alerts`} onClick={() => onNavigate("admin", "area:monitoring-alerts")}>
      {body}
    </button>
  ) : (
    <span className={className} title={title} role="status" aria-label={`System health: ${summary.label}`}>
      {body}
    </span>
  );
}
