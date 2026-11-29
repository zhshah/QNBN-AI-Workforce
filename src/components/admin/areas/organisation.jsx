import { BellRing, Clock3, Contact, ListChecks } from "lucide-react";
import { DeploymentNote, PanelFrame, RestartBanner, ServiceCard, usePlatformStatus } from "./platform/kit.jsx";

const qar = (n) => `QAR ${Number(n).toLocaleString("en-US")}`;

/** Who the starting records' people are reached at now: the product's own tenant's test contacts, those set here, or nobody. */
function reachCard(r) {
  const any = r.email || r.phone || r.staff > 0;
  return {
    state: any ? "ready" : "off",
    summary: r.demoTenant ? "The product's own tenant: its test contacts, unless they are changed here" : any ? "This organisation's tenant: only the test contacts set here are reached" : "This organisation's tenant: nobody in the starting records is emailed, called or written into Dynamics 365 with an address",
    facts: [
      ["Clients, partners, vendors", [r.email && "a test email", r.phone && "a test phone"].filter(Boolean).join(" and ") || "Not reached"],
      ["The organisation's own people", r.staff ? `${r.staff} of ${r.staffTotal} with a mailbox` : "No mailbox: not reached"],
    ],
  };
}

/** Scrolls to a settings group shown under the cards, and puts the focus on it. */
function jumpTo(id) {
  const element = document.getElementById(id)?.closest("section") ?? null;
  if (!element) return;
  element.scrollIntoView({ behavior: "smooth", block: "start" });
  element.setAttribute("tabindex", "-1");
  element.focus({ preventScroll: true });
}

/**
 * Admin › Organisation: the organisation's clock and approvals as the app runs with them now, where its notifications
 * go and who the starting records' people are reached at (applied when the app restarts), each card's settings edited
 * in place (Edit), and the keys and secrets set in the app (kept in Key Vault, write-only). Time-bound access, which has
 * no card, follows as its own settings.
 */
export default function OrganisationPanel({ groups = [], onNavigate = null }) {
  const { view, error, load } = usePlatformStatus();
  if (!view) return <PanelFrame view={null} error={error} />;
  const group = (id) => groups.find((g) => g.id === id) ?? null;
  const o = view.organisation;
  const reach = reachCard(o.reach);
  const reachGroup = group("organisation.reach");
  // Edited in its card once its definition places it there (tab "card"); until then it is its own settings, under the cards.
  const reachInCard = reachGroup?.tab === "card";
  return (
    <PanelFrame view={view} error={error}>
      <RestartBanner restart={view.restart} onDone={load} />
      <div className="plat-grid">
        <ServiceCard
          icon={Clock3}
          title="Time and approvals"
          state="ready"
          summary={`${o.timeZone}: ${o.localTime}`}
          facts={[
            ["The Finance agent approves", `Purchase orders up to ${qar(o.approvalThreshold)}`],
            ["A guest's urgent request", `${o.approvalMinutes} minutes for the approver to decide`],
          ]}
          groups={[group("platform.policies")]}
        />
        <ServiceCard
          icon={BellRing}
          title="Notifications"
          state={o.humanLoopAlerts || o.inbox.reading ? "ready" : "off"}
          summary={o.humanLoopAlerts ? "People are paged when something waits for them" : "Nobody is paged: the queue lists what waits"}
          facts={[
            ["The mailbox", o.inbox.text],
            ["The CEO's office", o.ceoOffice ? "Its own mailbox" : "The inbox for people without an address"],
          ]}
          groups={[group("platform.notifications")]}
        />
        <ServiceCard
          icon={Contact}
          title="Test contacts in the starting records"
          state={reach.state}
          summary={reach.summary}
          facts={reach.facts}
          groups={reachInCard ? [reachGroup] : null}
          actions={
            reachGroup && !reachInCard ? (
              <button type="button" className="btn-secondary btn-small" onClick={() => jumpTo(`set-${reachGroup.id}`)}>
                <ListChecks size={13} aria-hidden="true" /> Its settings, below
              </button>
            ) : null
          }
        />
      </div>
      <p className="adm-note">
        The app works out its days, schedules and the Fabric reports on UTC+3 (no daylight saving), so the time zones it offers are the ones on UTC+3 all year. Changes apply at once, in every console, except the test contacts: the app takes them as it starts.
      </p>
      <DeploymentNote groups={view.deployment} areas={["secrets"]} onNavigate={onNavigate} />
    </PanelFrame>
  );
}