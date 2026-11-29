import { useId } from "react";
import { TriangleAlert } from "lucide-react";
import { SettingField } from "../SettingsForm.jsx";
import { CheckBar, usePlatformStatus } from "../areas/platform/kit.jsx";

const matchRole = (roles, value) => {
  const key = String(value ?? "").trim().toLowerCase();
  return key ? (roles.find((r) => r.id.toLowerCase() === key || r.name.toLowerCase() === key) ?? null) : null;
};

/**
 * Admin › Copilot & MCP sign-in: the sign-in's fields, and what everyone of another organisation may do without a role of
 * their own: nothing, or see with one of the read-only roles (the only ones offered, and the only ones the server saves).
 * Named people get more in Access management › Users & groups › Other organisations, never Global Administrator.
 */
export default function SignInEditor({ group, draft, set, disabled }) {
  const id = useId();
  const { view } = usePlatformStatus();
  const roles = view?.signin.roles ?? [];
  const home = view?.signin.home ?? null;
  const field = (key) => group.fields.find((f) => f.key === key);
  const role = matchRole(roles, draft.externalDefaultRole);
  const tenants = draft.allowedTenants.map((t) => t.toLowerCase());
  const warnings = [
    !draft.clientId && !draft.audiences.length && "Sign-in is off without the Entra app ID or an audience: only connector keys are accepted.",
    tenants.length > 0 && home && !tenants.includes(home) && `The app's own organisation (${home}) is not in the list: its own people cannot sign in.`,
  ].filter(Boolean);

  return (
    <>
      <div className="set-fields">
        {["clientId", "audiences", "allowedTenants", "scope", "clientApps"].map((key) => (
          <SettingField key={key} field={field(key)} value={draft[key]} disabled={disabled} onChange={(v) => set(key, v)} />
        ))}
        <div className="adm-field set-field plat-role">
          <div className="adm-field-top">
            <label htmlFor={id}>{field("externalDefaultRole").label}</label>
          </div>
          <select id={id} className="set-select" value={role?.id ?? draft.externalDefaultRole} disabled={disabled || !view} onChange={(e) => set("externalDefaultRole", e.target.value)}>
            <option value="">None (recommended)</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} (read-only)
              </option>
            ))}
            {!role && draft.externalDefaultRole && <option value={draft.externalDefaultRole}>{draft.externalDefaultRole} (not applied: choose None or a read-only role)</option>}
          </select>
          <div className="adm-field-foot">
            <small>{field("externalDefaultRole").help}</small>
          </div>
        </div>
      </div>
      {warnings.length > 0 && (
        <ul className="plat-warnings">
          {warnings.map((w) => (
            <li key={w}>
              <TriangleAlert size={14} aria-hidden="true" /> {w}
            </li>
          ))}
        </ul>
      )}
      <CheckBar group={group} draft={draft} label="Check the sign-in" />
    </>
  );
}
