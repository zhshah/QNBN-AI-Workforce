import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Check, LoaderCircle, Lock, RotateCcw, Save, Undo2, Users } from "lucide-react";
import { api, useLive } from "../../api.js";
import { can } from "../access/accessStore.js";
import { consoleSettings } from "../shell/consoleSettings.js";
import { TextField, Toggle } from "./fields.jsx";

const draftOf = (view) => Object.fromEntries((view?.pages ?? []).flatMap((p) => p.tabs).map((t) => [t.id, { label: t.label, sub: t.sub, restricted: t.restricted }]));

/**
 * Admin › Dashboards: the home page's dashboards (Network today's tabs), as the organisation calls them and with who
 * sees each one. A restricted tab, and its data on the server, is for people whose role includes the tab's own permission
 * (its built-in role in Access management, or a custom role); an open tab for everyone who sees the dashboards. The
 * names follow everywhere at once: the tabs, the permissions and the roles in Access management.
 */
export default function DashboardsSettings({ onNavigate }) {
  const [view, setView] = useState(null);
  const [draft, setDraft] = useState({});
  const [errors, setErrors] = useState([]);
  const [working, setWorking] = useState(null);
  const [toast, setToast] = useState(null);
  const editable = can("admin.branding");

  const load = useCallback(
    () =>
      api.dashboards().then(
        (v) => {
          setView(v);
          setDraft(draftOf(v));
        },
        (error) => setErrors([error.message]),
      ),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  useLive("dashboards.updated", useCallback(() => load(), [load]));
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  if (!view) return <div className="aur-muted">{errors[0] ? `Could not load the dashboards: ${errors[0]}` : "Loading the dashboards…"}</div>;
  const tabs = view.pages.flatMap((p) => p.tabs);
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(view));
  const patch = (id, values) => setDraft((d) => ({ ...d, [id]: { ...d[id], ...values } }));

  async function run(kind, request, message) {
    setWorking(kind);
    setErrors([]);
    try {
      const next = await request();
      setView(next);
      setDraft(draftOf(next));
      consoleSettings.set({ dashboards: next });
      setToast(message);
    } catch (error) {
      setErrors(error.errors ?? [error.message]);
    } finally {
      setWorking(null);
    }
  }
  const save = () => run("save", () => api.saveDashboards(draft), "Saved: every console shows the new names, and the restrictions apply at once.");
  const reset = () => {
    if (!window.confirm("Go back to the dashboards' own names and restrictions (CEO, CTO and Planning & growth restricted)?")) return;
    run("reset", () => api.resetDashboards(), "Back to the defaults.");
  };

  return (
    <div className="adm-dash" data-raw>
      <div className="adm-banner" role="note">
        <Lock size={14} aria-hidden="true" /> A restricted tab is shown, and its figures are served, only to people whose role includes its permission. Assign the dashboards' roles to people or groups in Access management.
        <button type="button" className="adm-link" onClick={() => onNavigate?.("access")}>
          Access management <ArrowRight size={12} aria-hidden="true" />
        </button>
      </div>
      {errors.length > 0 && (
        <div className="banner-error adm-errors" role="alert">
          {errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      )}
      {view.pages.map((page) => (
        <section key={page.id} className="adm-dash-page">
          <h3>
            {page.name} <small>· the Telecommunications edition's home page</small>
          </h3>
          <div className="adm-dash-tabs">
            {page.tabs.map((t) => {
              const d = draft[t.id] ?? { label: t.label, sub: t.sub, restricted: t.restricted };
              const name = d.label.trim() || t.defaultLabel;
              return (
                <article key={t.id} className={`adm-dash-tab${d.restricted ? " is-restricted" : ""}`}>
                  <div className="adm-dash-fields">
                    <TextField label="Tab name" value={d.label} fallback={t.defaultLabel} max={40} hint={`Built in as “${t.defaultLabel}”`} onChange={(label) => patch(t.id, { label })} />
                    <TextField label="Line under the name" value={d.sub} fallback={t.defaultSub} max={80} onChange={(sub) => patch(t.id, { sub })} />
                  </div>
                  <div className="adm-dash-who">
                    <Toggle
                      label={d.restricted ? `Only people with the “${name} dashboard” permission` : "Everyone who sees the dashboards"}
                      hint={d.restricted ? `Restricted: the tab and ${t.data} are for roles that include it${t.role ? ` (the built-in role “${name} dashboard”, or a custom role)` : " (a custom role)"}.` : `Open: everyone with “Dashboards and operations” sees it. Switch on to restrict it to its own permission.`}
                      checked={Boolean(d.restricted)}
                      onChange={(restricted) => patch(t.id, { restricted })}
                    />
                    <small className="adm-dash-perm">
                      <Users size={12} aria-hidden="true" /> Permission: <code>{t.own}</code>
                      {t.role ? (
                        <>
                          {" "}
                          · Role: <code>{t.role}</code>
                        </>
                      ) : null}
                    </small>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}
      <footer className="adm-dash-foot">
        <span className="aur-muted">{view.updatedAt ? `Last changed by ${view.updatedBy ?? "an administrator"} · ${new Date(view.updatedAt).toLocaleString()}` : "The built-in names and restrictions"}</span>
        <button type="button" className="btn-secondary" disabled={!dirty || Boolean(working)} onClick={() => setDraft(draftOf(view))}>
          <Undo2 size={14} aria-hidden="true" /> Discard
        </button>
        <button type="button" className="btn-secondary" disabled={Boolean(working) || !editable} onClick={reset} data-perm="admin.branding">
          {working === "reset" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />} Defaults
        </button>
        <button type="button" className="btn-primary" disabled={!dirty || Boolean(working) || !editable} onClick={save} data-perm="admin.branding">
          {working === "save" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save
        </button>
      </footer>
      <p className="aur-muted adm-dash-note">{tabs.filter((t) => t.restricted).length} of {tabs.length} tabs are restricted now.</p>
      {toast && (
        <div className="adm-toast" role="status">
          <Check size={16} aria-hidden="true" /> {toast}
        </div>
      )}
    </div>
  );
}
