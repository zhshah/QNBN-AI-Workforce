import { KeySquare } from "lucide-react";
import { DeploymentNote, PanelFrame, ServiceCard, usePlatformStatus } from "./platform/kit.jsx";

/**
 * Admin › Copilot & MCP sign-in: who may sign in from Microsoft 365 Copilot, Copilot Studio and other MCP and A2A
 * clients as the app runs now, its settings edited in place (Edit, with a check of the tenants), and the identity and
 * sign-in that stay in the deployment by design. People of other organisations get at most a read-only role without a
 * role of their own, and never Global Administrator (server/access.js).
 */
export default function CopilotSignInPanel({ groups = [], onNavigate = null }) {
  const { view, error } = usePlatformStatus();
  if (!view) return <PanelFrame view={null} error={error} />;
  const s = view.signin;
  const tenants = s.tenants.map((t) => `${t.id}${t.own ? " (this organisation)" : ""}`).join(", ");
  const group = groups.find((g) => g.id === "platform.signin") ?? null;
  return (
    <PanelFrame view={view} error={error}>
      <ServiceCard
        icon={KeySquare}
        title="Sign-in with Microsoft Entra ID"
        state={s.on ? "ready" : "off"}
        summary={s.on ? "People sign in and the agents act as them, within their roles" : "Off: only connector keys are accepted (Integration Hub › Copilot & MCP). Edit sets the Entra app and who may sign in."}
        facts={[
          ["Organisations", tenants || null],
          ["Audiences", s.audiences.join(", ") || null],
          ["Required scope", s.scope],
          ["Client apps", s.clients.join(", ") || "Any"],
          ["Role for other organisations", s.defaultRole ? `${s.defaultRole.name} (read-only)` : "None: only people given a role by name"],
          ["MCP endpoint", s.endpoints?.mcp ?? "/mcp on the app's public address"],
          ["A2A endpoint", s.endpoints?.a2a ?? "/a2a on the app's public address"],
        ]}
        groups={[group]}
        check="platform.signin"
      />
      <DeploymentNote groups={view.deployment} areas={["identity", "sign-in", "address"]} onNavigate={onNavigate} />
    </PanelFrame>
  );
}
