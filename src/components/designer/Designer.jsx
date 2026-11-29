import { useCallback, useEffect, useState } from "react";
import { BookUser, Bot, Building2, CloudOff, Database, GitBranch, LoaderCircle, RotateCcw, UsersRound } from "lucide-react";
import { api } from "../../api.js";
import { timeOfDay } from "../../format.js";
import { can, useAccess } from "../access/accessStore.js";
import { eventsHandoff } from "../integrations/eventsApi.js";
import { preloadEventCatalog } from "./catalogs.js";
import ScenarioStudio from "./ScenarioStudio.jsx";
import CustomersPanel from "./CustomersPanel.jsx";
import ClientAccountsPanel from "./ClientAccountsPanel.jsx";
import { useBranding } from "../../branding.jsx";
import ContactsPanel from "./ContactsPanel.jsx";
import AgentStudio from "./AgentStudio.jsx";
import VendorsPanel from "./VendorsPanel.jsx";

function SqlStatus({ status, onReconnect, busy }) {
  const connected = status.source === "sql";
  if (!connected && (status.connecting || busy))
    return (
      <div className="dz-sql" role="status">
        <LoaderCircle size={15} className="spin" aria-hidden="true" />
        <span className="dz-sql-text">
          <strong>Connecting to Azure SQL…</strong>
          <small>{status.source === "cache" ? "Showing the last saved copy meanwhile" : "Signing in with Microsoft Entra ID"}</small>
        </span>
      </div>
    );
  return (
    <div className={`dz-sql ${connected ? "is-ok" : "is-warn"}`} role="status">
      {connected ? <Database size={15} aria-hidden="true" /> : <CloudOff size={15} aria-hidden="true" />}
      <span className="dz-sql-text">
        {connected ? (
          <>
            <strong>Saved in Azure SQL</strong>
            <small>
              {status.database} on {status.server?.split(".")[0]}
              {status.savedAt ? ` · last saved ${timeOfDay(status.savedAt)}` : ` · loaded ${timeOfDay(status.loadedAt)}`}
            </small>
          </>
        ) : (
          <>
            <strong>{status.source === "cache" ? "Azure SQL unreachable · showing the last saved copy" : "Azure SQL not connected · built-in defaults"}</strong>
            <small>{status.error} · changes can't be saved until it reconnects</small>
          </>
        )}
      </span>
      {!connected && (
        <button type="button" className="btn-small" disabled={busy} onClick={onReconnect}>
          {busy ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <RotateCcw size={13} aria-hidden="true" />} Reconnect
        </button>
      )}
    </div>
  );
}

/**
 * Scenario designer: presenters design their own multi-agent scenarios (who calls whom, what each outcome leads to),
 * the customers a demo is about, the contacts the agents phone and the agents' names and voices. Everything is saved
 * in Azure SQL. `focus` ({ tab, key }) opens a tab on an item: a guest's record from the CRM, a process or an agent from
 * Agent 360.
 */
export default function Designer({ team, guests, config, rules, revision, missions, focus, onOpenWorkflow, onOpenGuest, onOpenAgent, onOpenConversation }) {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState(focus?.tab ?? "scenarios");
  // The Telecommunications edition's customers are organisations (QNBN's client accounts), not hotel guests.
  const telecom = useBranding().edition?.id === "telecom";
  const [contactFocus, setContactFocus] = useState(null);
  const [customerFocus, setCustomerFocus] = useState(focus?.tab === "customers" ? focus.key : null);
  const [scenarioFocus, setScenarioFocus] = useState(focus?.tab === "scenarios" ? focus.key : null);
  const [agentFocus, setAgentFocus] = useState(focus?.tab === "agents" ? focus.key : null);
  const [error, setError] = useState(null);
  const [reconnecting, setReconnecting] = useState(false);
  // How many guests the CRM holds, for the Customers tab (Dynamics 365, else the reservation ledger), for roles that see it.
  useAccess();
  const seesCrm = can("view.crm");
  const [crmGuests, setCrmGuests] = useState(null);

  useEffect(() => {
    if (!seesCrm) {
      setCrmGuests(null);
      return undefined;
    }
    let live = true;
    api.crmGuests({ top: 1 }).then(
      (r) => live && setCrmGuests({ count: r.guests ?? r.total, source: r.source }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [seesCrm]);

  const load = useCallback(
    () =>
      api.designer().then(
        (view) => {
          setData(view);
          setError(null);
        },
        (err) => setError(err.message),
      ),
    [],
  );

  useEffect(() => {
    load();
  }, [load, revision]);

  // "Use it in a process" on Integration Hub › Events: a new process that starts on that event, read once as the Designer
  // opens (the kinds of event are read meanwhile, to name it).
  const [handoff, setHandoff] = useState(null);
  useEffect(() => {
    const handed = eventsHandoff.take("process");
    if (!handed?.trigger) return;
    preloadEventCatalog();
    setHandoff(handed);
    setTab("scenarios");
  }, []);
  const handoffUsed = useCallback(() => setHandoff(null), []);

  useEffect(() => {
    if (!focus?.tab) return;
    setTab(focus.tab);
    if (focus.tab === "customers") setCustomerFocus(focus.key);
    if (focus.tab === "scenarios") setScenarioFocus(focus.key);
    if (focus.tab === "agents") setAgentFocus(focus.key);
  }, [focus]);

  // Missions change bookings (check-ins, no-shows, late check-outs): keep the customers current while that tab is open.
  useEffect(() => {
    if (tab !== "customers") return undefined;
    const timer = setTimeout(load, 400);
    return () => clearTimeout(timer);
  }, [guests, tab, load]);

  async function reconnect() {
    setReconnecting(true);
    try {
      setData(await api.designerReconnect());
    } catch (err) {
      setError(err.message);
    } finally {
      setReconnecting(false);
    }
  }

  if (!data) return <section className="panel empty-state designer-loading">{error ? `Could not load the designer: ${error}` : "Loading the scenario designer…"}</section>;

  const readOnly = data.status.source !== "sql";
  const tabs = [
    { id: "scenarios", label: "Scenarios", icon: GitBranch, sub: `${data.scenarios.length} saved` },
    telecom ? { id: "customers", label: "Client accounts", icon: UsersRound, sub: "QNBN's business clients" } : { id: "customers", label: "Customers", icon: UsersRound, sub: crmGuests?.count != null ? `${crmGuests.count.toLocaleString("en-US")} in ${crmGuests.source === "dynamics" ? "CRM" : "ledger"} · ${data.customers.length} demo` : `${data.customers.length} demo guests` },
    { id: "vendors", label: "Vendors & partners", icon: Building2, sub: `${new Set((data.vendorPeople ?? []).map((p) => p.vendorId)).size} in Dynamics 365` },
    { id: "contacts", label: "Contacts", icon: BookUser, sub: `${data.contacts.length} saved` },
    { id: "agents", label: "Agent Studio", icon: Bot, sub: `${data.agents.length} agents${data.agents.some((a) => a.custom) ? ` · ${data.agents.filter((a) => a.custom).length} yours` : ""}` },
  ];
  const openCustomer = (id) => {
    setCustomerFocus(id ?? "new");
    setTab("customers");
  };
  return (
    <div className="designer">
      <div className="designer-bar">
        <div className="seg seg-light dz-tabs" role="tablist" aria-label="Designer sections">
          {tabs.map(({ id, label, icon: Icon, sub }) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>{label}</strong>
                <small>{sub}</small>
              </span>
            </button>
          ))}
        </div>
        <p className="dz-intro">What your agents do when something happens, who they call, and how those people answer.</p>
        <SqlStatus status={data.status} onReconnect={reconnect} busy={reconnecting} />
      </div>
      {error && <div className="banner-error">{error}</div>}
      {tab === "scenarios" && (
        <ScenarioStudio
          key={scenarioFocus ?? "scenarios"}
          focus={scenarioFocus}
          data={data}
          team={team}
          guests={guests}
          config={config}
          readOnly={readOnly}
          handoff={handoff}
          onHandoffUsed={handoffUsed}
          missionIds={new Set(missions.map((w) => w.id))}
          onReload={load}
          onOpenWorkflow={onOpenWorkflow}
          onEditCustomer={openCustomer}
          onEditContact={(key) => {
            setContactFocus(key);
            setTab("contacts");
          }}
        />
      )}
      {tab === "customers" && telecom && <ClientAccountsPanel />}
      {tab === "customers" && !telecom && <CustomersPanel data={data} config={config} team={team} guests={guests} rules={rules} sqlDown={readOnly} focus={customerFocus} onFocus={setCustomerFocus} onOpenGuest={onOpenGuest} onOpenConversation={onOpenConversation} onReload={load} />}
      {tab === "vendors" && <VendorsPanel />}
      {tab === "contacts" && <ContactsPanel data={data} config={config} readOnly={readOnly} focus={contactFocus} onFocus={setContactFocus} />}
      {tab === "agents" && (
        <AgentStudio
          key={agentFocus ?? "agents"}
          focus={agentFocus}
          data={data}
          config={config}
          readOnly={readOnly}
          onReload={load}
          onOpenAgent={onOpenAgent}
          onOpenScenario={(id) => {
            setScenarioFocus(id);
            setTab("scenarios");
          }}
        />
      )}
    </div>
  );
}
