import { useCallback, useEffect, useState } from "react";
import { Check, FlaskConical, LoaderCircle, ShieldCheck } from "lucide-react";
import { api, useLive } from "../../api.js";
import { useAccess } from "../access/accessStore.js";
import { consoleSettings } from "../shell/consoleSettings.js";
import { Toggle } from "./fields.jsx";

const DEMO_TOOLS = [
  "The booth: Showcase, the QR code (Q) and the public visitor form (/lead)",
  "Simulated network faults and “back to normal” in Live Operations",
  "The autopilot's simulated day of signals (it is switched off with them)",
  "The demo guide on Network today, the NOC and Network planning",
];

/**
 * Admin › Platform: the switches a Global Administrator sets for a deployment. The demo tools are what only a
 * demonstration needs; a customer's own deployment turns them off (the server refuses them too, server/platform-settings.js).
 */
export default function PlatformSettings() {
  const { me } = useAccess();
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [working, setWorking] = useState(false);
  const [toast, setToast] = useState(null);
  const admin = Boolean(me?.all);

  const load = useCallback(() => api.platform().then(setView, (e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);
  useLive("platform.updated", useCallback((e) => (e?.platform ? setView(e.platform) : load()), [load]));
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  async function setDemoTools(on) {
    const warning = on
      ? "Turn the demo tools on? The booth and simulated faults become available to people whose roles allow them."
      : "Turn the demo tools off for this deployment? The booth and its public form, simulated faults and the autopilot's simulated signals stop for everyone (the autopilot is switched off).";
    if (!window.confirm(warning)) return;
    setWorking(true);
    setError(null);
    try {
      const next = await api.savePlatform({ demoTools: on });
      setView(next);
      consoleSettings.set({ platform: next });
      setToast(on ? "The demo tools are on." : "The demo tools are off: this deployment runs without them.");
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }

  if (!view) return <div className="aur-muted">{error ? `Could not load the platform settings: ${error}` : "Loading the platform settings…"}</div>;
  return (
    <div className="adm-cards adm-platform">
      <div className="adm-card">
        {view.demoTools ? <FlaskConical size={20} aria-hidden="true" /> : <ShieldCheck size={20} aria-hidden="true" />}
        <h3>Demo tools</h3>
        <p>{view.demoTools ? "On: the console keeps the showcase tools listed below." : "Off: this deployment runs as a live service, without the showcase tools."}</p>
        <ul className="adm-platform-list">
          {DEMO_TOOLS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <Toggle label={view.demoTools ? "Demo tools on" : "Demo tools off"} hint={admin ? (view.demoToolsSource === "admin" ? `Set here${view.updatedBy ? ` by ${view.updatedBy}` : ""}` : `The deployment's default (DEMO_TOOLS${view.demoToolsDefault ? "" : "=off"})`) : "Only a Global Administrator changes this"} checked={view.demoTools} onChange={(on) => (admin && !working ? setDemoTools(on) : null)} />
        {working && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
        {error && <small className="adm-image-error">{error}</small>}
      </div>
      {toast && (
        <div className="adm-toast" role="status">
          <Check size={16} aria-hidden="true" /> {toast}
        </div>
      )}
    </div>
  );
}
