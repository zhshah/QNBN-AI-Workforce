import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { PanelLeft, Sparkles, Zap } from "lucide-react";
import { api, apiRequest, useLiveEvents } from "./api.js";
import { brandingStore, fallbackBranding, FOOTER_CREDIT, Markup, useBranding } from "./branding.jsx";
import { checkBuild, reloadInto, staleBuild, watchBuild } from "./buildCheck.js";
import { ConciergeSession } from "./call/conciergeSession.js";
import { WatchedCall } from "./call/watchedCall.js";
import { isActive, liveReducer } from "./call/liveReducer.js";
import { formatPhone } from "./format.js";
import TopBar from "./components/shell/TopBar.jsx";
import Rail, { useRail } from "./components/shell/Rail.jsx";
import CommandPalette from "./components/shell/CommandPalette.jsx";
import Studio from "./components/studio/Studio.jsx";
import Conversations from "./components/conversations/Conversations.jsx";
import Operations from "./components/operations/Operations.jsx";
import Mail from "./components/mail/Mail.jsx";
import Dashboard from "./components/dashboard/Dashboard.jsx";
import Command from "./components/command/Command.jsx";
import Orchestrator from "./components/orchestrator/Orchestrator.jsx";
import AutonomyBanner from "./components/agentic/AutonomyBanner.jsx";
import Designer from "./components/designer/Designer.jsx";
import Scenarios from "./components/scenarios/Scenarios.jsx";
import About from "./components/about/About.jsx";
import Platform from "./components/platform/Platform.jsx";
import Admin from "./components/admin/Admin.jsx";
import AutoCall from "./components/AutoCall.jsx";
import Toasts from "./components/Toasts.jsx";
import { FINAL, agentOf, answerMode, setRoster } from "./components/team.js";
import Crm from "./components/crm/Crm.jsx";
import Fabric from "./components/fabric/Fabric.jsx";
import MsLogo from "./components/MsLogo.jsx";
import OperationDrawer from "./components/activity/OperationDrawer.jsx";
import { INBOUND_STATUS, senderLabel } from "./components/mail/Inbox.jsx";
import { mergeFacility } from "./components/twin/facilityModel.js";
import { ASK_SHORTCUT, AssistantPanel } from "./components/assistant/Assistant.jsx";
import { focusLiveOps } from "./components/network/focus.js";
import { assistant } from "./components/assistant/assistantStore.js";
import { starterGuest } from "./components/assistant/sources.js";
import Access from "./components/access/Access.jsx";
import Workforce from "./components/workforce/Workforce.jsx";
import Deployment from "./components/deploy/Deployment.jsx";
import { accessStore, can, pageShown, useAccess } from "./components/access/accessStore.js";
import { ViewAsBanner } from "./components/access/ViewAs.jsx";
import NoAccess from "./components/access/NoAccess.jsx";
import { demoToolsOn, useConsoleSettings } from "./components/shell/consoleSettings.js";
import { NAV_GROUPS, SECTION_MOVES, TWIN_EDITIONS, VIEW_ALIASES, VIEWS, viewAllowed } from "./components/shell/nav.js";
import IndustrySwitch from "./components/industry/IndustrySwitch.jsx";
import IndustryPicker from "./components/industry/IndustryPicker.jsx";
import { industrySwitch } from "./components/industry/industrySwitch.js";
import { teamsStore } from "./components/teams/teamsStore.js";
import { startVocabulary, VocabularyIcons } from "./vocab.js";

// The 3D view loads its engine (three.js) only when the 3D Digital Twin tab is opened.
const Twin = lazy(() => import("./components/twin/Twin.jsx"));
// Live Operations loads Azure Maps only when it is opened (Telecommunications edition).
const NetworkTwin = lazy(() => import("./components/network/NetworkTwin.jsx"));
const IndustryTwin = lazy(() => import("./components/edition/IndustryTwin.jsx"));
const EditionTwin3D = lazy(() => import("./components/twins/EditionTwin3D.jsx"));
const LeadQr = lazy(() => import("./components/shell/LeadQr.jsx"));
// The Telecommunications edition's 3D Digital Twin: West Bay core exchange and its district (the hotel's twin elsewhere).
const BusinessTwin = lazy(() => import("./components/btwin/BusinessTwin.jsx"));
// The agentic layer's pages (Agentic OS): Foresight (with the goals), the Decision Room, the Integration Hub (with the
// partners' agents) and guardrails. What the agents learned is a page of the AI workforce.
const Foresight = lazy(() => import("./components/foresight/Foresight.jsx"));
const IntegrationHub = lazy(() => import("./components/integrations/IntegrationHub.jsx"));
const DecisionRoom = lazy(() => import("./components/agentic/DecisionRoom.jsx"));
const Guardrails = lazy(() => import("./components/agentic/Guardrails.jsx"));
const HumanLoop = lazy(() => import("./components/humanloop/HumanLoop.jsx"));
// The Telecommunications edition's own home page and CRM (QNBN's records), loaded only in that edition.
const TelecomHome = lazy(() => import("./components/qnbn/TelecomHome.jsx"));
const QnbnClients = lazy(() => import("./components/qnbn/QnbnClients.jsx"));
// The Telecommunications edition's NOC, Network planning and Services pages (src/components/noc, src/components/services).
const NocPage = lazy(() => import("./components/noc/NocPage.jsx"));
const AuditPage = lazy(() => import("./components/audit/AuditPage.jsx"));
const ReportsPage = lazy(() => import("./components/reports/ReportsPage.jsx"));
const CasesPage = lazy(() => import("./components/cases/CasesPage.jsx"));
const PlanningPage = lazy(() => import("./components/noc/PlanningPage.jsx"));
const ServicesPage = lazy(() => import("./components/services/ServicesPage.jsx"));
// An edition built on the edition kit (banking, oil & gas, energy, aviation…): QNBN's design on its own records.
const EditionHome = lazy(() => import("./components/edition/EditionHome.jsx"));
const EditionRecords = lazy(() => import("./components/edition/EditionRecords.jsx"));
// The product manual (and its film player) loads only when the Documentation tab is opened.
const Documentation = lazy(() => import("./components/docs/Documentation.jsx"));
// The Showcase (the demo booth): stories run live in one click, for visitors at a stand.
const Showcase = lazy(() => import("./components/booth/Showcase.jsx"));
// Designer tabs a link may open (?view=designer&section=agents).
const DESIGNER_TABS = new Set(["scenarios", "customers", "contacts", "agents"]);
// Views that keep showing while a call plays (they show the calls themselves, or hold unsaved Admin, Access management or
// job-rule changes, or follow the work they started: the AI Orchestrator, the Showcase and Live Operations); the others
// switch to the studio.
const WATCH_VIEWS = new Set(["foresight", "integrations", "command", "twin", "platform", "admin", "access", "workforce", "orchestrator", "showcase", "network", "decisions", "guardrails"]);

const byStart = (a, b) => b.startedAt.localeCompare(a.startedAt);
const byCreated = (a, b) => b.createdAt.localeCompare(a.createdAt);
const byReceived = (a, b) => b.receivedAt.localeCompare(a.receivedAt);
// The autopilot's guests come from the reservation ledger for one signal: the presenter's lists show the featured guests.
const isFeatured = (g) => g.source !== "autopilot";

export default function App() {
  const [config, setConfig] = useState(null);
  const [team, setTeam] = useState(null);
  // Admin's branding (names, logos, theme, terms, footer, home page) and the presenter: the store applies it to the page.
  const branding = useBranding();
  const [loadError, setLoadError] = useState(null);
  const [allGuests, setGuests] = useState([]);
  const guests = useMemo(() => allGuests.filter(isFeatured), [allGuests]);
  const [autopilot, setAutopilot] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [workflows, setWorkflows] = useState([]);
  const [emails, setEmails] = useState([]);
  // The hotel mailbox's inbox: the emails that arrived and what the agents did with them, and whether it can be read.
  const [inbox, setInbox] = useState({ status: null, messages: [] });
  const [mailBox, setMailBox] = useState("outbox");
  const [selectedInboundId, setSelectedInboundId] = useState(null);
  const [mailQuota, setMailQuota] = useState(null);
  const [whatsapp, setWhatsapp] = useState(null);
  const [sms, setSms] = useState(null);
  const [facility, setFacility] = useState(null);
  const [dynamics, setDynamics] = useState(null);
  const [messageChannel, setMessageChannel] = useState("email");
  const [toasts, setToasts] = useState([]);
  const seenRef = useRef({ ready: false, whatsapp: new Map(), sms: new Map(), email: new Map(), inbound: new Map() });
  const [hotel, setHotel] = useState(null);
  const [view, setViewState] = useState("dashboard");
  const [platformSection, setPlatformSection] = useState("estate");
  // Hotel today opens on the executive overview; the front office board is its second page.
  const [dashboardSection, setDashboardSection] = useState("overview");
  // The CRM tab (view "guests") remembers its page; opening a guest goes to Customers 360.
  const [crmSection, setCrmSection] = useState("overview");
  // The Fabric tab remembers its page (and the report or table open on it).
  const [fabricSection, setFabricSection] = useState("workspace");
  // The Operations center opens on Agent operations; opening a mission goes to the mission ledger.
  const [operationsSection, setOperationsSection] = useState("agents");
  // Access management remembers its page; `accessRevision` changes with every "access.updated" push.
  const [accessSection, setAccessSection] = useState("overview");
  const [accessRevision, setAccessRevision] = useState(0);
  // The AI workforce remembers its page, the agent Agent 360 shows and that page's tab.
  const [workforceSection, setWorkforceSection] = useState("model");
  const [workforceAgent, setWorkforceAgent] = useState("concierge");
  const [workforceTab, setWorkforceTab] = useState("profile");
  // Admin opens on a section another page asked for (Agent Knowledge opens Knowledge sources).
  const [adminSection, setAdminSection] = useState(null);
  // Foresight and the Integration Hub remember their page ("partners:<id>" opens one partner's agent); the Decision Room
  // opens on a decision when a link names one.
  const [foresightSection, setForesightSection] = useState("predictions");
  // Human in the loop: its page ("queue", "rules", "channels"), or "case:HL-…" (one item open in the queue).
  const [humanLoopSection, setHumanLoopSection] = useState("queue");
  const [hubSection, setHubSection] = useState("overview");
  // The NOC and Network planning pages (Telecommunications) remember their tab.
  const [nocSection, setNocSection] = useState("alerts");
  // Audit & logs (a category, or "overview") and Cases (a tab, or "case:<id>" to open one).
  const [auditSection, setAuditSection] = useState("overview");
  const [reportsSection, setReportsSection] = useState("library");
  const [casesSection, setCasesSection] = useState("board");
  const [planningSection, setPlanningSection] = useState("design");
  const [servicesSection, setServicesSection] = useState(null);
  const [decisionFocus, setDecisionFocus] = useState(null);
  const clearDecisionFocus = useCallback(() => setDecisionFocus(null), []);
  // A guardrail to open (a link from whatever it blocked: "policy:GR-…"), cleared once it has been shown.
  const [guardrailFocus, setGuardrailFocus] = useState(null);
  const clearGuardrailFocus = useCallback(() => setGuardrailFocus(null), []);
  // A section of the Documentation to open (a topic, the film or a moment in it), cleared once it has been shown.
  const [docsSection, setDocsSection] = useState(null);
  const clearDocsSection = useCallback(() => setDocsSection(null), []);
  // Who this console acts as (the presenter, or the person viewed as) and what they may open and change.
  const accessState = useAccess();
  // The demo tools (Admin › Platform): a customer's own deployment turns them off (no booth or Showcase).
  const demoTools = demoToolsOn(useConsoleSettings());
  const demoToolsRef = useRef(demoTools);
  demoToolsRef.current = demoTools;
  const editionKey = branding?.edition?.id ?? null;
  // An edition built on the edition kit has QNBN's home page and records on its own data (server/edition-kit.js).
  const editionKit = Boolean(branding?.edition?.kit);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const allowed = useCallback((id) => (id === "showcase" && !demoTools ? false : viewAllowed(id, can, editionKey) && pageShown(id)), [accessState.me, editionKey, demoTools]);
  // Signed in without a role: the console says so (and opens by itself once someone assigns one).
  const noAccess = Boolean(accessState.me?.noAccess);
  const hadNoAccess = useRef(false);
  // Audit & logs: the pages people open, once each has been open a moment (Admin › Audit & logging can turn this off).
  const meKnown = Boolean(accessState.me);
  useEffect(() => {
    if (!view || noAccess || !meKnown) return undefined;
    const timer = setTimeout(() => apiRequest("/api/audit/view", { method: "POST", body: JSON.stringify({ view, title: VIEWS[view]?.label ?? view }) }).catch(() => {}), 800);
    return () => clearTimeout(timer);
  }, [view, noAccess, meKnown]);
  useEffect(() => {
    if (noAccess) {
      hadNoAccess.current = true;
      window.hideSplash?.();
      const timer = setInterval(() => accessStore.refresh(), 30_000);
      return () => clearInterval(timer);
    }
    // A role arrived: start the console afresh (what it loaded without one was refused).
    if (hadNoAccess.current) window.location.reload();
    return undefined;
  }, [noAccess]);
  // A former view (goals, mesh, learning; "cloud") opens the page it now lives on.
  const setView = useCallback((next) => {
    const [target, section] = VIEW_ALIASES[next] ?? [next, null];
    if (section === null) return setViewState(target);
    if (target === "platform") setPlatformSection(section);
    if (target === "foresight") setForesightSection(section);
    if (target === "humanloop") setHumanLoopSection(section);
    if (target === "integrations") setHubSection(section);
    if (target === "workforce") setWorkforceSection(section);
    setViewState(target);
  }, []);
  // Read by call-following code that runs from effects: the command center keeps showing while a call plays.
  const viewRef = useRef(view);
  viewRef.current = view;
  // A newer UI build deployed while this tab was open is loaded at the next tab change or edition switch.
  useEffect(() => watchBuild(), []);
  const [mode, setMode] = useState("concierge");
  const [selectedGuestId, setSelectedGuestId] = useState(null);
  const [selectedConversationId, setSelectedConversationId] = useState(null);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(null);
  const [selectedEmailId, setSelectedEmailId] = useState(null);
  const [dismissedCalls, setDismissedCalls] = useState(() => new Set());
  // Calls in progress (the app runs them all) and how missions' calls are placed: the same for every console.
  const [calls, setCalls] = useState({ settings: { mode: "ai", auto: true, delaySec: 6 }, live: [] });
  const callMode = calls.settings.mode;
  const autoHandoff = calls.settings.auto;
  const [phoneDefaults, setPhoneDefaults] = useState(null);
  const [designerFocus, setDesignerFocus] = useState(null);
  const [designerRevision, setDesignerRevision] = useState(0);
  // A live scenario whose presenter is about to call the hotel: the incoming call gets its script.
  const [pendingScenario, setPendingScenario] = useState(null);
  const [live, dispatch] = useReducer(liveReducer, null);
  const [connected, setConnected] = useState(true);
  const [connectionLost, setConnectionLost] = useState(false);
  const sessionRef = useRef(null);
  const placingRef = useRef(false);
  const followedRef = useRef(new Set());
  const seenCallsRef = useRef(new Set());
  const videoContainerRef = useRef(null);
  const rail = useRail();
  const [searchOpen, setSearchOpen] = useState(false);
  // The operation details drawer: what is shown is the last entry, earlier ones are its Back history.
  const [details, setDetails] = useState([]);
  const openDetail = useCallback((detail) => setDetails([detail]), []);
  const pushDetail = useCallback((detail) => setDetails((list) => [...list, detail].slice(-12)), []);
  const backDetail = useCallback(() => setDetails((list) => list.slice(0, -1)), []);
  const closeDetail = useCallback(() => setDetails([]), []);

  // Ctrl/Cmd+K opens (or closes) the command palette from anywhere; Ctrl/Cmd+J the assistant.
  useEffect(() => {
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      } else if (key === "j") {
        event.preventDefault();
        setSearchOpen(false);
        assistant.toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Q (outside a text field) shows the QR code booth visitors scan to ask for a demo; Q or Esc hides it.
  const [qrOpen, setQrOpen] = useState(false);
  const closeQr = useCallback(() => setQrOpen(false), []);
  // QNBN's Live Operations can fly through every industry edition's live map (the tour), and is back when it stops.
  const [industryTour, setIndustryTour] = useState(false);
  useEffect(() => {
    if (view !== "network") setIndustryTour(false);
  }, [view]);
  useEffect(() => {
    const onKey = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.key.toLowerCase() !== "q") return;
      const target = event.target;
      if (target?.isContentEditable || target?.closest?.("input, textarea, select, [role='textbox']")) return;
      // The booth's QR code is a demo tool: nothing to show while they are off.
      if (!demoToolsRef.current) return;
      event.preventDefault();
      setQrOpen((open) => !open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A server restart or a sleeping laptop drops the live connection: say so if it takes more than a moment to come back.
  useEffect(() => {
    if (connected) {
      setConnectionLost(false);
      return;
    }
    const timer = setTimeout(() => setConnectionLost(true), 2500);
    return () => clearTimeout(timer);
  }, [connected]);

  useEffect(() => {
    accessStore.refresh();
    Promise.all([api.config(), api.team(), api.branding().catch(() => null)]).then(
      ([configData, teamData, brandingData]) => {
        brandingStore.set(brandingData ?? fallbackBranding(configData));
        setConfig(configData);
        setRoster(teamData);
        setTeam(teamData);
      },
      (error) => setLoadError(error.message),
    );
  }, []);

  // The splash screen (index.html) leaves once the first real screen can be drawn, or there is an error to show.
  useEffect(() => {
    if ((config && team && branding) || loadError) window.hideSplash?.();
  }, [config, team, branding, loadError]);

  // Agent and partner names can change in the designer: reload them with the rest.
  const refreshTeam = useCallback(() => {
    Promise.all([api.config(), api.team()]).then(([configData, teamData]) => {
      setConfig(configData);
      setRoster(teamData);
      setTeam(teamData);
    }, () => {});
  }, []);

  const onDesigner = useCallback(() => {
    refreshTeam();
    setDesignerRevision((n) => n + 1);
  }, [refreshTeam]);

  // A new look saved in Admin (here or in another console), or another industry edition: names in the config, contacts'
  // organisation and the designer follow it. A tab still running an older build loads the new one instead, so another
  // edition is never drawn with yesterday's pages.
  const onBranding = useCallback(
    (next) => {
      if (staleBuild()) return reloadInto(viewRef.current);
      brandingStore.set(next);
      onDesigner();
    },
    [onDesigner],
  );

  const resync = useCallback(() => {
    checkBuild();
    refreshTeam();
    accessStore.refresh();
    teamsStore.refresh();
    api.branding().then(brandingStore.set, () => {});
    api.dynamics().then(setDynamics, () => {});
    api.autopilot().then(setAutopilot, () => {});
    Promise.all([api.guests(), api.conversations(), api.workflows(), api.emails(), api.hotel(), api.whatsapp().catch(() => null), api.mailQuota().catch(() => null), api.calls().catch(() => null), api.sms().catch(() => null), api.inbox().catch(() => null)]).then(
      ([guestList, conversationList, workflowList, emailList, hotelData, whatsappData, quota, callData, smsData, inboxData]) => {
        setGuests(guestList);
        setConversations(conversationList);
        setWorkflows(workflowList);
        setEmails(emailList);
        if (inboxData) setInbox(inboxData);
        setHotel(hotelData);
        setWhatsapp(whatsappData);
        setSms(smsData);
        setMailQuota(quota);
        if (callData) setCalls(callData);
        // What is already there is not news: only later messages and deliveries raise a notification.
        const seen = seenRef.current;
        for (const e of emailList) seen.email.set(e.id, e.status);
        for (const m of inboxData?.messages ?? []) seen.inbound.set(m.id, m.status);
        for (const m of whatsappData?.messages ?? []) seen.whatsapp.set(m.id, m.status);
        for (const m of smsData?.messages ?? []) seen.sms.set(m.id, m.status);
        seen.ready = true;
        setSelectedGuestId((id) => (guestList.some((g) => g.id === id && isFeatured(g)) ? id : (guestList.find(isFeatured)?.id ?? null)));
        setLoadError(null);
      },
      (error) => setLoadError(error.message),
    );
  }, [refreshTeam]);

  const notify = useCallback((toast) => {
    setToasts((list) => [{ ...toast, id: `${toast.channel}-${toast.ref}-${Date.now()}` }, ...list.filter((t) => t.ref !== toast.ref)].slice(0, 4));
  }, []);
  const dismissToast = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  // The page speaks the edition's vocabulary (nothing to do for the hotel's own).
  useEffect(() => startVocabulary(), []);
  // Another console switched the edition: say so here (this console's own switch shows its summary instead).
  const editionId = branding?.edition?.id;
  const editionRef = useRef(null);
  useEffect(() => {
    if (!editionId) return;
    const before = editionRef.current;
    editionRef.current = editionId;
    const b = brandingStore.get();
    if (before && before !== editionId && industrySwitch.get().phase === "idle") notify({ channel: "notice", ref: "edition", title: `Now running as ${b.identity.organizationName}`, text: `The ${b.edition.name} edition: agents, menus, terminology, missions and theme switched.` });
  }, [editionId, notify]);

  const onGuest = useCallback((guest) => {
    setGuests((list) => (list.some((g) => g.id === guest.id) ? list.map((g) => (g.id === guest.id ? guest : g)) : [...list, guest]));
  }, []);

  const onConversation = useCallback((conversation) => {
    setConversations((list) => [conversation, ...list.filter((c) => c.id !== conversation.id)].sort(byStart));
  }, []);

  const onWorkflow = useCallback((workflow) => {
    setWorkflows((list) => [workflow, ...list.filter((w) => w.id !== workflow.id)].sort(byCreated));
  }, []);

  const onEmail = useCallback(
    (email, quota) => {
      if (quota) setMailQuota(quota);
      if (!email) return;
      setEmails((list) => [email, ...list.filter((e) => e.id !== email.id)].sort(byCreated));
      const seen = seenRef.current;
      const before = seen.email.get(email.id);
      seen.email.set(email.id, email.status);
      if (seen.ready && email.status === "sent" && before !== "sent") notify({ channel: "email", ref: email.id, title: `Email delivered to ${email.deliveredTo}`, text: `${email.from.name.split(" · ")[0]}: ${email.subject}` });
    },
    [notify],
  );

  // An email that arrived in the hotel mailbox: a notification once the agents have dealt with it.
  const onInbox = useCallback(
    (message, status) => {
      if (status) setInbox((view) => ({ ...view, status }));
      if (!message) return;
      setInbox((view) => ({ ...view, messages: [message, ...view.messages.filter((m) => m.id !== message.id)].sort(byReceived) }));
      const seen = seenRef.current;
      const before = seen.inbound.get(message.id);
      seen.inbound.set(message.id, message.status);
      if (seen.ready && (before === undefined || before === "processing") && message.status !== "processing") notify({ channel: "inbox", ref: message.id, title: `Email from ${senderLabel(message)} · ${(INBOUND_STATUS[message.status] ?? [message.status])[0]}`, text: message.statusText });
    },
    [notify],
  );

  const onWhatsApp = useCallback(
    (message) => {
      setWhatsapp((view) => (view ? { ...view, messages: [message, ...view.messages.filter((m) => m.id !== message.id)].sort(byCreated) } : view));
      const seen = seenRef.current;
      const before = seen.whatsapp.get(message.id);
      seen.whatsapp.set(message.id, message.status);
      if (!seen.ready) return;
      const text = message.text.replace(/[*_]/g, "").slice(0, 140);
      if (message.direction === "in" && before === undefined) notify({ channel: "whatsapp", ref: message.id, title: `WhatsApp from ${message.name ?? formatPhone(message.phone)}`, text });
      if (message.direction === "out" && message.status === "sent" && before !== "sent") notify({ channel: "whatsapp", ref: message.id, title: `WhatsApp sent to ${message.name ?? formatPhone(message.phone)}`, text });
    },
    [notify],
  );

  // Channel connected, listening state or settings changed: reload the WhatsApp view.
  const onWhatsAppStatus = useCallback(() => {
    api.whatsapp().then(setWhatsapp, () => {});
  }, []);

  // Texts from real phones raise a notification (the demo handset's are typed in this console).
  const onSms = useCallback(
    (message) => {
      setSms((view) => (view ? { ...view, messages: [message, ...view.messages.filter((m) => m.id !== message.id)].sort(byCreated) } : view));
      const seen = seenRef.current;
      const before = seen.sms.get(message.id);
      seen.sms.set(message.id, message.status);
      if (!seen.ready || message.handset) return;
      const text = message.text.slice(0, 140);
      if (message.direction === "in" && before === undefined) notify({ channel: "sms", ref: message.id, title: `Text from ${message.name ?? formatPhone(message.phone)}`, text });
      if (message.direction === "out" && message.status === "sent" && before !== "sent") notify({ channel: "sms", ref: message.id, title: `Text sent to ${message.name ?? formatPhone(message.phone)}`, text });
    },
    [notify],
  );

  const onSmsStatus = useCallback(() => {
    api.sms().then(setSms, () => {});
  }, []);

  // Facility telemetry ticks every 5 seconds: only the 3D Digital Twin uses it, so it is fetched and followed while that view is open.
  const onFacility = useCallback((tick) => {
    if (viewRef.current === "twin") setFacility((prev) => mergeFacility(prev, tick));
  }, []);
  useEffect(() => {
    if (view === "twin") api.facility().then(setFacility, () => {});
  }, [view]);

  // Dynamics 365 changes arrive in bursts (a mission's case, its steps): one fetch for each burst.
  const dynamicsTimerRef = useRef(null);
  const onDynamics = useCallback(() => {
    clearTimeout(dynamicsTimerRef.current);
    dynamicsTimerRef.current = setTimeout(() => api.dynamics().then(setDynamics, () => {}), 800);
  }, []);

  // Roles, assignments, the directory or an agent's permissions changed (here or in another console).
  const onAccess = useCallback(() => {
    accessStore.refresh();
    setAccessRevision((n) => n + 1);
  }, []);

  // Whatever page asked, a refusal by Access management says who lacks which permission.
  useEffect(
    () =>
      accessStore.onDenied((info) =>
        notify({ channel: "access", ref: `denied-${info.permission ?? info.permissionLabel ?? ""}`, title: `Not permitted: ${info.action ?? info.permissionLabel}`, text: info.error }),
      ),
    [notify],
  );

  // A view the identity may not open (after View as, or a role change) gives way to the first one it may.
  useEffect(() => {
    if (!accessState.me || allowed(view)) return;
    setView(NAV_GROUPS.flatMap((g) => g.views).find(allowed) ?? "about");
  }, [accessState.me, allowed, view, setView]);

  // A monitoring alarm started (or joined) its runbook, in this console or another: a click opens the mission.
  const onAlarm = useCallback(
    (alarm) => notify({ channel: "alarm", ref: alarm.id, missionId: alarm.missionId, title: `${alarm.severityLabel} alarm by ${alarm.channelLabel}${alarm.from ? ` · ${alarm.from}` : ""}`, text: alarm.statusText }),
    [notify],
  );

  useLiveEvents({ onGuest, onConversation, onWorkflow, onEmail, onInbox, onWhatsApp, onWhatsAppStatus, onSms, onSmsStatus, onFacility, onHotel: setHotel, onDesigner, onCalls: setCalls, onDynamics, onAutopilot: setAutopilot, onBranding, onAccess, onTeams: teamsStore.refresh, onAlarm, onResync: resync, onConnection: setConnected });

  // A link from a Microsoft Teams card (or anywhere): ?mission=WF-…, ?guest=G…, ?view=…&section=… or ?page=privacy|terms
  // opens that page once the app has loaded; the address then goes back to plain.
  const linkedRef = useRef(false);
  const loaded = Boolean(config && team && branding);
  useEffect(() => {
    if (!loaded || linkedRef.current) return;
    linkedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const [mission, guest, target, page] = ["mission", "guest", "view", "page"].map((k) => params.get(k));
    if (!mission && !guest && !target && !page) return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.hash);
    if (mission && /^WF-[0-9A-F]{6}$/.test(mission)) openWorkflow(mission);
    else if (guest && /^[A-Z]{1,3}\d{2,8}$/.test(guest)) openGuest(guest);
    else if (target && (VIEWS[target] || VIEW_ALIASES[target])) navigate(target, /^[a-z][\w:-]{0,60}$/i.test(params.get("section") ?? "") ? params.get("section") : null);
    else if (page === "privacy" || page === "terms") setView("about");
    // Runs once, when the first screen can be drawn; the openers read the state they need when they run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const updateAutopilot = useCallback((change) => api.autopilotSettings(change).then(setAutopilot), []);

  const updateCallSettings = useCallback(
    (change) =>
      api.callSettings(change).then(
        (settings) => setCalls((current) => ({ ...current, settings })),
        (error) => error.denied || notify({ channel: "notice", ref: "call-settings", title: "Could not change the call settings", text: error.message }),
      ),
    [notify],
  );

  // Calls to the hotel are answered by the app, around the clock: each console says so once.
  useEffect(() => {
    for (const c of calls.live) {
      if (seenCallsRef.current.has(c.id)) continue;
      seenCallsRef.current.add(c.id);
      if (c.inbound && !c.standIn) notify({ channel: "call", ref: `inbound-${c.id}`, title: `Incoming call from ${c.guestName ?? (c.callerPhone ? formatPhone(c.callerPhone) : "a withheld number")}`, text: `${c.agentName} answered it.` });
    }
  }, [calls.live, notify]);

  const active = isActive(live);
  const liveConversation = live?.conversationId ? conversations.find((c) => c.id === live.conversationId) : null;
  const conversationCounts = useMemo(() => {
    const counts = {};
    for (const c of conversations) if (c.guestId) counts[c.guestId] = (counts[c.guestId] ?? 0) + 1;
    return counts;
  }, [conversations]);
  // Calls the agents are ready to place, oldest first. The studio offers the one that continues the conversation that
  // just ended (the guest's hand-off, or the next call in the same mission) automatically, and older ones on request.
  // Background (autopilot) missions place their simulated calls by themselves.
  const queuedCalls = useMemo(
    () =>
      workflows
        .filter((workflow) => !workflow.data?.autopilot)
        .flatMap((workflow) => workflow.calls.filter((call) => call.status === "queued").map((call) => ({ workflow, call })))
        .sort((a, b) => a.call.createdAt.localeCompare(b.call.createdAt)),
    [workflows],
  );
  const relatedTo = (w) => Boolean(live && ((live.conversationId && w.sourceConversationId === live.conversationId) || (live.workflowId && w.id === live.workflowId)));
  const relatedCall = queuedCalls.find((q) => relatedTo(q.workflow)) ?? null;
  const liveWorkflow = live?.workflowId ? workflows.find((w) => w.id === live.workflowId) : null;
  // When the app places a ready call by itself (auto hand-off): the same moment in every console.
  const dueAt = (call) => Date.parse(call.queuedAt ?? call.createdAt) + calls.settings.delaySec * 1000;
  const handoff = {
    next: relatedCall,
    autoCall: autoHandoff && Boolean(relatedCall) && relatedCall.call.access !== "pending",
    dueAt: relatedCall ? dueAt(relatedCall.call) : null,
    autoOpen: autoHandoff,
    mode: callMode,
    workflows: workflows.filter(relatedTo),
  };
  // Any other call an agent has ready (the AI watch, a dashboard or operations mission) is offered by a floating prompt.
  const autoCandidate = !active && !relatedCall ? (queuedCalls.find((q) => !dismissedCalls.has(q.call.id)) ?? null) : null;
  const needsPerson = workflows.filter((w) => ["awaiting_approval", "needs_attention"].includes(w.status)).length;
  // Voice calls in progress (the studio shows them); the autopilot's simulated calls are text and show in AI command.
  const liveCallCount = calls.live.filter((c) => c.status !== "ended" && c.transport !== "simulated").length;
  const runningCount = workflows.filter((w) => !FINAL.has(w.status)).length;
  const autopilotOn = Boolean(autopilot?.settings.enabled);
  // The command palette's actions (views, pages, guests, missions and conversations come from the data itself).
  const askName = branding?.identity.shortName ?? "";
  const paletteActions = useMemo(
    () => [
      { id: "ask", label: `Ask ${askName}`, sub: `The AI assistant: questions answered from every system, with their sources (${ASK_SHORTCUT})`, icon: Sparkles },
      { id: "autopilot", label: autopilotOn ? "Turn the autopilot off" : "Turn the autopilot on", sub: "Agents act on the day's signals by themselves", icon: Zap, hidden: !autopilot, disabled: !can("autopilot.control") },
      { id: "rail", label: rail.expanded ? "Collapse the navigation" : "Expand the navigation", sub: "Icons only, or icons and labels (remembered)", icon: PanelLeft, hidden: !rail.canToggle },
    ].filter((a) => !a.hidden),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [askName, autopilotOn, autopilot, rail.expanded, rail.canToggle, accessState.me],
  );
  // Changes whenever a mission, conversation or email does: Agent operations refreshes on it.
  const opsLiveKey = useMemo(() => `${workflows.length}|${workflows.reduce((latest, w) => (w.updatedAt > latest ? w.updatedAt : latest), "")}|${conversations.length}|${emails.length}|${inbox.messages.reduce((latest, m) => (m.updatedAt > latest ? m.updatedAt : latest), "")}`, [workflows, conversations, emails, inbox.messages]);
  const concierge = agentOf(team, "concierge");
  const conciergeFields = { agentName: concierge?.name, agentKey: "concierge", agentTitle: concierge?.title, agentTone: concierge?.tone };

  function startConcierge(guestId, scenario = null, checkinId = null) {
    if (active) return;
    const guest = guestId ? guests.find((g) => g.id === guestId) : null;
    setMode("concierge");
    setView("studio");
    dispatch({ type: "start", channel: "concierge", guest, scenario, target: "Lobby concierge screen", purposeLabel: config.purposes.concierge, ...conciergeFields });
    // The stage is always mounted; switching from phone mode mounts its video container on the next commit.
    const attach = (attempt = 0) => {
      if (!videoContainerRef.current && attempt < 20) return requestAnimationFrame(() => attach(attempt + 1));
      const session = new ConciergeSession({ guestId, checkinId, container: videoContainerRef.current, onEvent: dispatch });
      sessionRef.current = session;
      session.start();
    };
    attach();
  }

  function startPhone(guest, purpose, scenario = null) {
    return startCall(() => api.startCall({ guestId: guest.id, purpose }), `Could not call ${guest.fullName}`, { scenario });
  }

  /** An AI agent calls a colleague or partner for a mission: their real phone, or an AI stand-in for rehearsals. */
  function startAgentCall({ workflow, call }) {
    return startCall(() => api.startMissionCall(workflow.id, call.id), `${agentOf(team, call.agent)?.name ?? "The agent"} could not place the call`);
  }

  /** Asks the app to start a call, then follows it here. */
  async function startCall(request, failure, extra) {
    // A double click, or a click as the app starts the same call by itself: only one of them goes through.
    if (active || placingRef.current) return;
    placingRef.current = true;
    try {
      follow(await request(), extra);
    } catch (error) {
      if (!error.denied) notify({ channel: "notice", ref: failure, title: failure, text: error.message });
    } finally {
      placingRef.current = false;
    }
  }

  /**
   * Follows one of the app's calls on this console's stage: the transcript, actions and both voices. The call runs in
   * the app either way; this console can be closed at any time.
   */
  function follow(summary, { scenario = null } = {}) {
    followedRef.current.add(summary.id);
    if (sessionRef.current instanceof WatchedCall) sessionRef.current.stop();
    const guest = summary.guestId ? (guests.find((g) => g.id === summary.guestId) ?? { id: summary.guestId, fullName: summary.guestName }) : null;
    // The presenter calling in for a live scenario gets its script on the stage.
    const cue = scenario ?? (summary.inbound && !summary.standIn && pendingScenario && pendingScenario.until > Date.now() ? pendingScenario : null);
    if (cue && cue === pendingScenario) setPendingScenario(null);
    setLoadError(null);
    setMode("phone");
    if (!WATCH_VIEWS.has(viewRef.current)) setView("studio");
    if (summary.workflowId) setSelectedWorkflowId(summary.workflowId);
    const { id, status, startedAt, connectedAt, endReason, guestId, guestName, targetPhone, callerPhone, ...shown } = summary;
    dispatch({
      ...shown,
      type: "start",
      guest,
      scenario: cue,
      target: targetPhone ? formatPhone(targetPhone) : callerPhone ? `Incoming · ${formatPhone(callerPhone)}` : summary.target,
    });
    const session = new WatchedCall({ id, onEvent: dispatch });
    sessionRef.current = session;
    session.start();
  }

  // A free console follows the newest call the app starts: a call to the hotel, a mission's call or a rehearsal (not the
  // background missions' simulated calls).
  useEffect(() => {
    if (active || placingRef.current) return;
    const next = calls.live.filter((c) => !followedRef.current.has(c.id) && c.transport !== "simulated").at(-1);
    if (next) follow(next);
    // follow() reads the latest state when it runs; following again on each render would be wrong.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calls.live, active]);

  function openWorkflow(id) {
    setSelectedWorkflowId(id);
    setOperationsSection("ledger");
    setView("operations");
  }

  /** Follows one live call on the Live studio on request, including a background mission's practice call. */
  function watchCall(id) {
    const summary = calls.live.find((c) => c.id === id && c.status !== "ended");
    if (!summary) return notify({ channel: "notice", ref: `watch-${id}`, title: "That call has ended", text: "Its transcript and summary are in Conversations." });
    if (live?.conversationId === id && live.status !== "ended") return setView("studio");
    const watchingPractice = sessionRef.current instanceof WatchedCall && live?.transport === "simulated";
    if (active && !watchingPractice) return notify({ channel: "notice", ref: "watch-busy", title: "The Live studio is showing another call", text: "Open this one when that call has ended." });
    follow(summary);
    setView("studio");
  }

  /** Opens a tab, and its page where it has pages (Platform sections, CRM pages, message channels, Hotel today, Operations center). */
  function navigate(next, section = null) {
    // A newer build is live: it opens the page asked for.
    if (staleBuild()) return reloadInto(next, section);
    // A former view opens its page on the view it lives on now (a section given with it wins).
    if (VIEW_ALIASES[next]) [next, section] = [VIEW_ALIASES[next][0], section ?? VIEW_ALIASES[next][1]];
    // A page that moved to another view (Platform's MCP & A2A and Connected operations are Integration Hub pages now).
    const moved = SECTION_MOVES[`${next}:${String(section ?? "").split(":")[0]}`];
    if (moved) [next, section] = moved;
    if (section && next === "platform") setPlatformSection(section);
    if (section && next === "guests") setCrmSection(section);
    if (section && next === "fabric") setFabricSection(section);
    if (section && next === "mail") setMessageChannel(section);
    if (section && next === "dashboard") setDashboardSection(section);
    if (section && next === "operations") setOperationsSection(section);
    if (section && next === "access") setAccessSection(section);
    if (next === "admin") setAdminSection(section);
    if (section && next === "docs") setDocsSection(section);
    if (section && next === "foresight") setForesightSection(section);
    if (section && next === "humanloop") setHumanLoopSection(section);
    if (section && next === "integrations") setHubSection(section);
    if (section && next === "noc") setNocSection(section);
    if (section && next === "audit") setAuditSection(section);
    if (section && next === "reports") setReportsSection(section);
    if (section && next === "cases") setCasesSection(section);
    if (section && next === "planning") setPlanningSection(section);
    if (section && next === "services") setServicesSection(section);
    if (section && next === "decisions") setDecisionFocus(section);
    if (section && next === "guardrails") setGuardrailFocus(section);
    if (section && next === "designer") {
      // "scenarios:<id>" opens one process (the order intake's link), a tab name opens that tab.
      const [tab, key] = section.split(":");
      if (DESIGNER_TABS.has(tab)) setDesignerFocus(key ? { tab, key } : { tab });
    }
    // "agent:<key>[:<tab>]" opens an agent's Agent 360 (on a tab).
    if (section && next === "workforce") {
      const [page, key, tab] = section.split(":");
      setWorkforceSection(page);
      if (key) setWorkforceAgent(key);
      if (tab) setWorkforceTab(tab);
    }
    setView(next);
  }

  /** An agent's Agent 360, on a tab. */
  function openAgent360(key, tab = null) {
    navigate("workforce", `agent:${key}${tab ? `:${tab}` : ""}`);
  }

  // The Documentation is memoised: it gets a navigate that keeps its identity from render to render.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const docsNavigate = useCallback((next, section = null) => navigateRef.current(next, section), []);

  /** The Designer on a process ({ tab: "scenarios", key }), an agent ({ tab: "agents", key }) or a customer. */
  function openDesigner(focus) {
    setDesignerFocus(focus);
    setView("designer");
  }

  /** Runs what was picked in the command palette. */
  function choose(entry) {
    if (entry.kind === "view") return setView(entry.id);
    if (entry.kind === "page") return navigate(entry.view, entry.section);
    if (entry.kind === "guest") return openGuest(entry.id);
    if (entry.kind === "mission") return openWorkflow(entry.id);
    if (entry.kind === "conversation") return openConversation(entry.id);
    if (entry.id === "rail") return rail.toggle();
    if (entry.id === "ask") return assistant.open(entry.query);
    if (entry.id === "autopilot") {
      updateAutopilot({ enabled: !autopilotOn }).catch((error) => error.denied || notify({ channel: "notice", ref: "autopilot", title: "Could not switch the autopilot", text: error.message }));
    }
  }

  /**
   * Runs a scenario from the library. A back-office scenario starts its mission at once; a conversation is played by an
   * AI voice as the guest (AI rehearsal) or by the presenter on their phone or at the avatar (live), with a script.
   */
  async function runScenario(s) {
    // QNBN's showcase: an employee's request opens the AI Orchestrator written; a client's message reaches the service
    // desk and the plan it leads to forms in the AI Orchestrator.
    if (s.entry === "orchestrator") {
      sessionStorage.setItem("orc.prefill", JSON.stringify({ text: s.request }));
      sessionStorage.removeItem("orc.thread");
      setView("orchestrator");
      return;
    }
    if (s.entry === "desk") {
      try {
        const r = await api.runLibraryScenario(s.id);
        notify({ channel: "notice", ref: `scenario-${s.id}`, title: `${r.from} (${r.organisation}) wrote to the service desk`, text: `${config.agentName} answers and hands it to the AI Orchestrator: its plan appears here in about a minute.` });
        setView("orchestrator");
      } catch (error) {
        if (!error.denied) notify({ channel: "notice", ref: `scenario-${s.id}`, title: `Could not start "${s.title}"`, text: error.message });
      }
      return;
    }
    if (isActive(live) || placingRef.current) return;
    const guest = s.guestId ? (guests.find((g) => g.id === s.guestId) ?? null) : null;
    if (s.entry === "mission") {
      try {
        const workflow = await api.runLibraryScenario(s.id);
        openWorkflow(workflow.id);
      } catch (error) {
        if (!error.denied) notify({ channel: "notice", ref: `scenario-${s.id}`, title: `Could not start "${s.title}"`, text: error.message });
      }
      return;
    }
    if (!guest) return;
    const cue = {
      id: s.id,
      title: s.title,
      summary: s.summary,
      ask: s.ask,
      details: s.details ?? null,
      mood: s.mood ?? null,
      guestId: guest.id,
      guestName: guest.fullName,
      booking: { confirmation: guest.booking.confirmation, room: guest.booking.status === "CheckedIn" ? guest.booking.roomNumber : null },
      playedBy: callMode === "ai" ? "ai" : "presenter",
    };
    if (callMode === "ai") return startCall(() => api.rehearseScenario(s.id), `Could not start "${s.title}"`, { scenario: cue });
    if (s.entry === "inbound") return setPendingScenario({ ...cue, until: Date.now() + 180_000 });
    if (s.entry === "outbound") {
      setPhoneDefaults({ guestId: guest.id, purpose: s.purpose });
      return startPhone(guest, s.purpose, cue);
    }
    startConcierge(guest.id, cue);
  }

  // A live scenario waiting for the presenter's call is dropped after a few minutes.
  useEffect(() => {
    if (!pendingScenario) return;
    const timer = setTimeout(() => setPendingScenario(null), Math.max(0, pendingScenario.until - Date.now()));
    return () => clearTimeout(timer);
  }, [pendingScenario]);

  function endLive() {
    const session = sessionRef.current;
    if (session instanceof ConciergeSession) session.end();
    else session?.hangUp();
  }

  // Leaves a finished conversation on the stage: stops following it.
  function clearLive() {
    if (sessionRef.current instanceof WatchedCall) sessionRef.current.stop();
    dispatch({ type: "clear" });
  }

  function openConversation(id) {
    setSelectedConversationId(id);
    setView("conversations");
  }

  function openGuest(id) {
    if (!id) return;
    setSelectedGuestId(id);
    setCrmSection("customers");
    setView("guests");
  }

  /** Guests are added and edited in Designer → Customers (saved in Azure SQL). */
  function openCustomer(id) {
    setDesignerFocus({ tab: "customers", key: id ?? "new" });
    setView("designer");
  }
  // The focus only applies to the visit it was made for.
  useEffect(() => {
    if (view !== "designer") setDesignerFocus(null);
  }, [view]);

  if (noAccess) return <NoAccess me={accessState.me} productName={branding?.identity?.productName ?? config?.productName ?? "the console"} organisationName={branding?.identity?.organizationName ?? ""} />;

  if (!config || !team || !branding) {
    return <div className="boot">{loadError ? `Could not load the app: ${loadError}` : `Starting ${config?.productName ?? "the AI workforce"}…`}</div>;
  }

  return (
    <div className="app" data-rail={rail.expanded ? "expanded" : "collapsed"}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Rail
        view={view}
        onView={(next) => (staleBuild() ? reloadInto(next) : setView(next))}
        counts={{ conversations: conversations.length, guests: guests.length, operations: workflows.length, mail: emails.length + inbox.messages.length + (whatsapp?.messages.length ?? 0) + (sms?.messages.length ?? 0) }}
        alerts={{ operations: needsPerson, mail: inbox.messages.filter((m) => m.status === "needs_person" && Date.now() - Date.parse(m.receivedAt) < 86_400_000).length }}
        live={active}
        expanded={rail.expanded}
        canToggle={rail.canToggle}
        onToggle={rail.toggle}
        allowed={allowed}
        onQr={demoTools ? () => setQrOpen(true) : null}
      />
      <TopBar
        view={view}
        hotel={hotel}
        liveCalls={liveCallCount}
        running={runningCount}
        autopilot={autopilot}
        workflows={workflows}
        team={team}
        onView={setView}
        onNavigate={navigate}
        onOpenWorkflow={openWorkflow}
        onSearch={() => setSearchOpen(true)}
        allowed={allowed}
      />
      <ViewAsBanner />
      {connectionLost && (
        <div className="banner-warn" role="status">
          Lost the connection to the app server · reconnecting… Screens update again as soon as it is back.
        </div>
      )}
      {loadError && <div className="banner-error">{loadError}</div>}
      <AutonomyBanner can={can} onOpen={() => setView("guardrails")} />

      <main className="main" id="main">
        <Studio
          hidden={view !== "studio"}
          mode={mode}
          onMode={(next) => {
            if (!active) {
              setMode(next);
              if (live?.status === "ended") clearLive();
            }
          }}
          live={live}
          config={config}
          team={team}
          guests={guests}
          conversation={liveConversation}
          workflow={liveWorkflow}
          clock={hotel?.clock}
          sessionRef={sessionRef}
          videoContainerRef={videoContainerRef}
          phoneDefaults={phoneDefaults}
          onStartConcierge={startConcierge}
          onStartPhone={startPhone}
          onEnd={endLive}
          onOpenConversation={() => openConversation(live?.conversationId)}
          onNew={clearLive}
          handoff={handoff}
          onStartHandoff={startAgentCall}
          onOpenWorkflow={(id) => (WATCH_VIEWS.has(viewRef.current) ? setSelectedWorkflowId(id) : openWorkflow(id))}
          onNavigate={navigate}
        />

        {view === "dashboard" && editionKey === "telecom" && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading Network today…</div>}>
            <TelecomHome
              section={dashboardSection}
              onSection={setDashboardSection}
              onNavigate={navigate}
              team={team}
              config={config}
              workflows={workflows}
              conversations={conversations}
              emails={emails}
              whatsapp={whatsapp}
              sms={sms}
              calls={calls}
              onOpenWorkflow={openWorkflow}
            />
          </Suspense>
        )}

        {view === "dashboard" && editionKey !== "telecom" && editionKit && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading the home page…</div>}>
            <EditionHome
              section={dashboardSection}
              onSection={setDashboardSection}
              onNavigate={navigate}
              team={team}
              config={config}
              workflows={workflows}
              conversations={conversations}
              emails={emails}
              whatsapp={whatsapp}
              sms={sms}
              dynamics={dynamics}
              calls={calls}
              onOpenWorkflow={openWorkflow}
            />
          </Suspense>
        )}

        {view === "dashboard" && editionKey !== "telecom" && !editionKit && (
          <Dashboard
            section={dashboardSection}
            onSection={setDashboardSection}
            onNavigate={navigate}
            hotel={hotel}
            team={team}
            config={config}
            guests={guests}
            workflows={workflows}
            conversations={conversations}
            emails={emails}
            whatsapp={whatsapp}
            sms={sms}
            dynamics={dynamics}
            calls={calls}
            onOpenWorkflow={openWorkflow}
          />
        )}

        {view === "command" && (
          <Command
            team={team}
            config={config}
            hotel={hotel}
            workflows={workflows}
            guests={allGuests}
            conversations={conversations}
            emails={emails}
            inbox={inbox.messages}
            whatsappMessages={whatsapp?.messages ?? []}
            smsMessages={sms?.messages ?? []}
            calls={calls}
            autopilot={autopilot}
            liveKey={opsLiveKey}
            watching={active ? live?.conversationId : null}
            onAutopilot={updateAutopilot}
            onOpenWorkflow={openWorkflow}
            onOpenDetail={openDetail}
            onWatchCall={watchCall}
            onOpenAgent={openAgent360}
            onNavigate={navigate}
          />
        )}

        {view === "orchestrator" && <Orchestrator team={team} workflows={workflows} onOpenWorkflow={openWorkflow} onNavigate={navigate} />}

        {view === "cases" && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading the cases…</div>}>
            <CasesPage section={casesSection} onSection={setCasesSection} team={team} onNavigate={navigate} onOpenWorkflow={openWorkflow} />
          </Suspense>
        )}

        {view === "showcase" && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading the Showcase…</div>}>
            <Showcase team={team} onNavigate={navigate} onOpenWorkflow={openWorkflow} />
          </Suspense>
        )}

        {["foresight", "integrations", "decisions", "guardrails", "humanloop"].includes(view) && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading…</div>}>
            {view === "foresight" && <Foresight team={team} section={foresightSection} onSection={setForesightSection} onNavigate={navigate} onOpenWorkflow={openWorkflow} />}
            {view === "integrations" && <IntegrationHub section={hubSection} onSection={setHubSection} onNavigate={navigate} onOpenWorkflow={openWorkflow} />}
            {view === "decisions" && <DecisionRoom focus={decisionFocus} onFocusDone={clearDecisionFocus} onNavigate={navigate} />}
            {view === "guardrails" && <Guardrails focus={guardrailFocus} onFocusDone={clearGuardrailFocus} onOpenWorkflow={openWorkflow} onNavigate={navigate} />}
            {view === "humanloop" && <HumanLoop section={humanLoopSection} onSection={setHumanLoopSection} onNavigate={navigate} onOpenWorkflow={openWorkflow} onOpenDetail={openDetail} />}
          </Suspense>
        )}

        {view === "network" && (
          <Suspense fallback={<div className="ntw-loading">Loading Live Operations…</div>}>
            {editionKit && editionKey !== "telecom" ? (
              <IndustryTwin key={editionKey} onNavigate={navigate} onAskOrchestrator={() => setView("orchestrator")} />
            ) : industryTour ? (
              <IndustryTwin key="tour" startTour onExit={() => setIndustryTour(false)} onNavigate={navigate} onAskOrchestrator={() => setView("orchestrator")} />
            ) : (
              <NetworkTwin onOpenWorkflow={openWorkflow} onAskOrchestrator={() => setView("orchestrator")} onOpenDecision={(id) => navigate("decisions", id)} onIndustryTour={() => setIndustryTour(true)} />
            )}
          </Suspense>
        )}

        {view === "twin" && editionKey === "telecom" && (
          <Suspense fallback={<div className="bt bt-loading">Loading the 3D digital twin…</div>}>
            <BusinessTwin team={team} workflows={workflows} calls={calls} onOpenWorkflow={openWorkflow} onAskOrchestrator={() => setView("orchestrator")} onOpenView={navigate} />
          </Suspense>
        )}
        {view === "noc" && editionKey === "telecom" && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading the NOC…</div>}>
            <NocPage section={nocSection} onSection={setNocSection} onNavigate={navigate} onOpenWorkflow={openWorkflow} />
          </Suspense>
        )}
        {view === "planning" && editionKey === "telecom" && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading Network planning…</div>}>
            <PlanningPage section={planningSection} onSection={setPlanningSection} onNavigate={navigate} onOpenWorkflow={openWorkflow} />
          </Suspense>
        )}
        {view === "services" && editionKey === "telecom" && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading Services…</div>}>
            <ServicesPage section={servicesSection} onSection={setServicesSection} onNavigate={navigate} onOpenWorkflow={openWorkflow} />
          </Suspense>
        )}
        {view === "twin" && editionKey !== "telecom" && editionKit && TWIN_EDITIONS.includes(editionKey) && (
          <Suspense fallback={<div className="ntw-loading">Loading the 3D digital twin…</div>}>
            <EditionTwin3D key={editionKey} edition={editionKey} onNavigate={navigate} onAskOrchestrator={() => setView("orchestrator")} />
          </Suspense>
        )}
        {view === "twin" && editionKey !== "telecom" && !editionKit && (
          <Suspense fallback={<div className="twin twin-loading">Loading the 3D digital twin…</div>}>
            <Twin team={team} config={config} hotel={hotel} guests={guests} workflows={workflows} conversations={conversations} calls={calls} whatsapp={whatsapp} sms={sms} emails={emails} facility={facility} onOpenWorkflow={openWorkflow} onOpenGuest={openGuest} />
          </Suspense>
        )}

        {view === "scenarios" && (
          <Scenarios
            config={config}
            team={team}
            guests={guests}
            busy={active}
            mode={callMode}
            onMode={(next) => updateCallSettings({ mode: next })}
            autoHandoff={autoHandoff}
            onAutoHandoff={(auto) => updateCallSettings({ auto })}
            waiting={pendingScenario}
            onCancelWaiting={() => setPendingScenario(null)}
            onRun={runScenario}
            revision={designerRevision}
          />
        )}

        {view === "designer" && (
          <Designer team={team} guests={guests} config={config} rules={hotel?.rules} revision={designerRevision} missions={workflows} focus={designerFocus} onOpenWorkflow={openWorkflow} onOpenGuest={openGuest} onOpenAgent={openAgent360} onOpenConversation={openConversation} />
        )}

        {view === "platform" && (
          <Platform section={platformSection} onSection={setPlatformSection} onOpenWorkflow={openWorkflow} onNavigate={navigate} canOpen={allowed} config={config} dynamics={dynamics} quota={mailQuota} emails={emails} conversations={conversations} workflows={workflows} guests={guests} />
        )}

        {view === "admin" && <Admin team={team} busy={active} onSaved={onBranding} onNavigate={navigate} section={adminSection} onSection={setAdminSection} />}

        {view === "about" && (
          <About
            config={config}
            team={team}
            onView={(target) => {
              const [next, channel] = target.split(":");
              if (next === "mail" && channel) setMessageChannel(channel);
              setView(next);
            }}
            onNavigate={docsNavigate}
            canOpen={allowed}
          />
        )}

        {view === "docs" && (
          <Suspense fallback={<div className="docs-loading">Loading the documentation…</div>}>
            <Documentation section={docsSection} onSectionDone={clearDocsSection} onNavigate={docsNavigate} canOpen={allowed} agents={team?.agents?.length} />
          </Suspense>
        )}

        {view === "deploy" && <Deployment config={config} onNavigate={navigate} canOpen={allowed} />}

        {view === "operations" && (
          <Operations
            section={operationsSection}
            onSection={setOperationsSection}
            liveKey={opsLiveKey}
            workflows={workflows}
            emails={emails}
            whatsappMessages={whatsapp?.messages ?? []}
            team={team}
            guests={guests}
            config={config}
            dynamics={dynamics}
            live={live}
            selectedId={selectedWorkflowId}
            onSelect={setSelectedWorkflowId}
            busy={active}
            handoffMode={callMode}
            onHandoffMode={(next) => updateCallSettings({ mode: next })}
            autoHandoff={autoHandoff}
            onAutoHandoff={(auto) => updateCallSettings({ auto })}
            onStartCall={startAgentCall}
            onOpenConversation={openConversation}
            onOpenGuest={openGuest}
            onOpenDetail={openDetail}
            onOpenAgent={openAgent360}
            onNavigate={navigate}
          />
        )}

        {view === "mail" && (
          <Mail
            channel={messageChannel}
            onChannel={setMessageChannel}
            whatsapp={whatsapp}
            sms={sms}
            guests={guests}
            quota={mailQuota}
            emails={emails}
            inbox={inbox}
            onInboxStatus={(status) => setInbox((view) => ({ ...view, status }))}
            box={mailBox}
            onBox={setMailBox}
            selectedInboundId={selectedInboundId}
            onSelectInbound={setSelectedInboundId}
            team={team}
            config={config}
            selectedId={selectedEmailId}
            onSelect={setSelectedEmailId}
            onOpenWorkflow={openWorkflow}
            onWhatsAppUpdated={setWhatsapp}
            onSmsUpdated={setSms}
            onNavigate={navigate}
          />
        )}

        {view === "conversations" && (
          <Conversations conversations={conversations} selectedId={selectedConversationId} onSelect={setSelectedConversationId} config={config} dynamics={dynamics} onOpenGuest={openGuest} onOpenWorkflow={openWorkflow} />
        )}

        {view === "guests" && editionKey === "telecom" && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading the CRM…</div>}>
            <QnbnClients section={crmSection} onSection={setCrmSection} can={can} onNavigate={navigate} />
          </Suspense>
        )}

        {view === "guests" && editionKey !== "telecom" && editionKit && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading the records…</div>}>
            <EditionRecords section={crmSection} onSection={setCrmSection} />
          </Suspense>
        )}

        {view === "guests" && editionKey !== "telecom" && !editionKit && (
          <Crm
            config={config}
            dynamics={dynamics}
            section={crmSection}
            onSection={setCrmSection}
            guests={guests}
            conversations={conversations}
            selectedGuestId={selectedGuestId}
            onSelectGuest={setSelectedGuestId}
            activeGuestId={active ? live.guestId : null}
            conversationCounts={conversationCounts}
            busy={active}
            onAddGuest={() => openCustomer(null)}
            onEditGuest={openCustomer}
            onCall={(guest, purpose) => {
              setPhoneDefaults({ guestId: guest.id, purpose });
              startPhone(guest, purpose);
            }}
            onConcierge={startConcierge}
            onOpenConversation={openConversation}
            onNavigate={navigate}
          />
        )}

        {view === "fabric" && <Fabric config={config} section={fabricSection} onSection={setFabricSection} />}

        {view === "access" && <Access section={accessSection} onSection={setAccessSection} revision={accessRevision} config={config} team={team} onOpenWorkflow={openWorkflow} onOpenAgent={(key) => openAgent360(key, "access")} onNavigate={navigate} />}

        {view === "audit" && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading Audit & logs…</div>}>
            <AuditPage section={auditSection} onSection={setAuditSection} config={config} onNavigate={navigate} onOpenWorkflow={openWorkflow} />
          </Suspense>
        )}

        {view === "reports" && (
          <Suspense fallback={<div className="aur-empty aur-scan">Loading Reports…</div>}>
            <ReportsPage section={reportsSection} onSection={setReportsSection} config={config} onNavigate={navigate} />
          </Suspense>
        )}

        {view === "workforce" && (
          <Workforce
            section={workforceSection}
            onSection={setWorkforceSection}
            agentKey={workforceAgent}
            onAgent={setWorkforceAgent}
            tab={workforceTab}
            onTab={setWorkforceTab}
            team={team}
            config={config}
            hotel={hotel}
            workflows={workflows}
            calls={calls}
            liveKey={opsLiveKey}
            revision={accessRevision}
            onOpenWorkflow={openWorkflow}
            onOpenDesigner={openDesigner}
            onNavigate={navigate}
          />
        )}
      </main>

      <footer className="app-footer">
        <span className="footer-text">
          <Markup text={branding.footer.text} identity={branding.identity} />
        </span>
        <span className="footer-right">
          {FOOTER_CREDIT}
          <MsLogo />
        </span>
      </footer>

      <Toasts
        toasts={toasts}
        onDismiss={dismissToast}
        onOpen={(toast) => {
          dismissToast(toast.id);
          if (toast.channel === "notice" || toast.channel === "access") return;
          if (toast.channel === "alarm") return toast.missionId ? openWorkflow(toast.missionId) : undefined;
          if (toast.channel === "call") return setView("studio");
          if (toast.channel === "inbox") {
            setMessageChannel("email");
            setMailBox("inbox");
            setSelectedInboundId(toast.ref);
            return setView("mail");
          }
          setMessageChannel(toast.channel);
          if (toast.channel === "email") {
            setMailBox("outbox");
            setSelectedEmailId(toast.ref);
          }
          setView("mail");
        }}
      />

      {autoCandidate && (
        <AutoCall
          key={autoCandidate.call.id}
          candidate={autoCandidate}
          team={team}
          auto={autoHandoff && autoCandidate.call.access !== "pending"}
          dueAt={dueAt(autoCandidate.call)}
          mode={answerMode(team, autoCandidate.call, callMode)}
          onStart={startAgentCall}
          onDismiss={(id) => setDismissedCalls((set) => new Set(set).add(id))}
        />
      )}

      <CommandPalette open={searchOpen} onClose={() => setSearchOpen(false)} onSelect={choose} team={team} guests={guests} workflows={workflows} conversations={conversations} actions={paletteActions} allowed={allowed} />

      {qrOpen && (
        <Suspense fallback={null}>
          <LeadQr onClose={closeQr} />
        </Suspense>
      )}

      <AssistantPanel
        guest={starterGuest(guests)}
        onOpenApp={(link) => {
          if (link.kind === "mission") openWorkflow(link.id);
          else if (link.kind === "guest") openGuest(link.id);
          else if (link.kind === "conversation") openConversation(link.id);
          else if (link.kind === "network") focusLiveOps(link.id, setView);
        }}
      />

      <OperationDrawer
        stack={details}
        onPush={pushDetail}
        onBack={backDetail}
        onClose={closeDetail}
        workflows={workflows}
        emails={emails}
        inbox={inbox.messages}
        conversations={conversations}
        whatsapp={whatsapp?.messages ?? []}
        sms={sms?.messages ?? []}
        guests={guests}
        team={team}
        config={config}
        dynamics={dynamics}
        clock={hotel?.clock}
        onOpenMission={openWorkflow}
        onOpenConversation={openConversation}
        onOpenGuest={openGuest}
        onNavigate={(next, section) => {
          closeDetail();
          navigate(next, section);
        }}
        onWatchCall={(id) => {
          closeDetail();
          watchCall(id);
        }}
      />

      <IndustryPicker ready={loaded} liveCalls={liveCallCount} />
      <IndustrySwitch onNavigate={navigate} />
      <VocabularyIcons />
    </div>
  );
}
