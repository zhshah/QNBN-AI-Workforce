import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { Activity, ArrowRight, Bot, BriefcaseBusiness, Building, Building2, Cable, Check, ChevronDown, ChevronUp, Database, Download, Eye, EyeOff, Factory, FileJson, FileUp, Gauge, HandCoins, ImagePlus, Images, Info, KeyRound, Languages, LayoutDashboard, Library, LoaderCircle, Lock, LockOpen, MessageSquareText, MonitorCog, Palette, PanelBottom, PanelsTopLeft, PhoneCall, PlugZap, RotateCcw, Save, ScanFace, ScrollText, Settings, ShieldCheck, Siren, SlidersHorizontal, Sparkles, TriangleAlert, Undo2, Upload, Users, Workflow } from "lucide-react";
import { api, useLive } from "../../api.js";
import { can, useAccess } from "../access/accessStore.js";
import { demoToolsOn, useConsoleSettings } from "../shell/consoleSettings.js";
import { useSettingsState } from "../shell/settingsStore.js";
import { CHROMES, effectiveChrome, FONTS, FOOTER_CREDIT, headerWordmark, Markup, MODES, PresenterPhoto, RADII, smallEmblem, themeMode, themeVars, useBranding, userTheme, useThemeMode } from "../../branding.jsx";
import Avatar, { portraitLook } from "../Avatar.jsx";
import FaceGallery from "../FaceGallery.jsx";
import { DASHBOARD_TABS } from "../dashboard/Dashboard.jsx";
import { boardLayout, HOME_PAGES, homeSections, overviewRows } from "../dashboard/homeLayout.js";
import { industrySwitch, useIndustrySwitch } from "../industry/industrySwitch.js";
import MsLogo from "../MsLogo.jsx";
import TeamsMark from "../teams/TeamsMark.jsx";
import { TextField } from "./fields.jsx";
import "./admin.css";

const KnowledgeSources = lazy(() => import("../agentic/KnowledgeSources.jsx"));
const OrganisationLogos = lazy(() => import("./OrganisationLogos.jsx"));
const DashboardsSettings = lazy(() => import("./DashboardsSettings.jsx"));
const PlatformSettings = lazy(() => import("./PlatformSettings.jsx"));
const IntegrationsSettings = lazy(() => import("./IntegrationsSettings.jsx"));
const SettingsArea = lazy(() => import("./SettingsForm.jsx"));

// The customization areas the server defines (server/settings.js): how each one shows in the section list, and the group
// it sits in. An area without an entry here still gets its own section (under Organisation & operations).
const AREA_META = {
  "Pages & tabs": { group: "brand", icon: Eye, sub: "What everyone sees", description: "Hide the pages and tabs the organisation doesn't use: the navigation, search and links leave them out for everyone. Each custom role can also list the pages its people see (Access management › Roles)." },
  Displays: { group: "brand", icon: MonitorCog, sub: "Digital Twin and Live Operations", description: "What the 3D Digital Twin and Live Operations show everyone: layers, panels, the simulations offered and where the camera starts." },
  Agents: { group: "ai", icon: Bot, sub: "Names, pictures, behaviour", description: "Each AI agent's name, title, picture, greeting and way of working, in every edition: changed here, shown everywhere at once." },
  Skills: { group: "ai", icon: Sparkles, sub: "What each skill lets an agent do", description: "Skills give AI agents their tools: each one grants platform actions (send messages, find and change records, query data, call connected systems…) with guidance on using them. Add the organisation's own skills and give them to agents in Admin › Agents or the Agent Studio; every action an agent takes is still checked against its permissions and the guardrails." },
  "Live studio": { group: "ai", icon: ScanFace, sub: "The walk-up avatar", description: "What the walk-up avatar offers and says (the front desk for guests, or the internal assistant for staff) and how it looks." },
  "AI control center": { group: "ai", icon: Gauge, sub: "Models, usage, cost, budget, governance", description: "Everything about the platform's use of AI, in one place: the models and services and a test for each, which part of the app uses which model and how, the tokens and money each part spends, the budget and its alerts, the prices, the Voice Live tuning, a playground to compare models, an advisor that finds savings, and the controls to pause AI. Global Administrators only." },
  "AI value & ROI": { group: "ai", icon: HandCoins, sub: "The figures behind every saving", description: "How the value the AI workforce creates, and its return on investment, are worked out: the organisation's own staff costs, times, AI and platform costs and business rules, not the product's. Every value figure and its “How it is calculated” explanation follow at once." },
  Processes: { group: "work", icon: Workflow, sub: "SLAs, calendar, orders, planning", description: "How the organisation's own processes run: service levels and credits, the working week and public holidays, how new orders come in and run, order stages, planning thresholds and targets. The agents, dashboards and reports follow at once." },
  Messages: { group: "work", icon: MessageSquareText, sub: "Wording of emails and messages", description: "Every email, Teams card, SMS and WhatsApp the platform sends, in the organisation's own words. {{Placeholders}} are filled in when a message is sent; Preview shows an example." },
  "Cases & parties": { group: "work", icon: BriefcaseBusiness, sub: "Chasing, escalation, checks", description: "How cases work with customers, partners and suppliers: when the platform reminds and chases a party for what it owes, how often and within which hours, when a commitment is overdue and who it is escalated to, how long a party's update link lasts, response times by party role and the checks each kind of case needs before it closes." },
  Communications: { group: "connect", icon: PhoneCall, sub: "Phone, SMS, WhatsApp, email", description: "Azure Communication Services end to end: the resource, its phone numbers, SMS, WhatsApp, email domains and senders, the events that bring calls and messages in, each edited in place with a check and a test. Add, buy and release phone numbers here; partners' API keys are set here too, write-only, and kept in the app's Key Vault." },
  "Microsoft Teams": { group: "connect", icon: ({ size }) => <TeamsMark size={size} mono />, sub: "Bot, Teams app and approvals", description: "The Azure Bot that brings the app to Microsoft Teams and how it signs in, the Teams app to upload, where approval cards go and which AI agents chat there, each edited in place, with a bot check and a test card. A bot's secret is set here, write-only, and kept in the app's Key Vault." },
  "Copilot & MCP sign-in": { group: "connect", icon: KeyRound, sub: "Microsoft 365 Copilot, MCP, A2A", description: "How people sign in when Microsoft 365 Copilot, Copilot Studio and other AI clients call the platform's MCP and A2A endpoints: the Entra app, audiences, the organisations allowed and the role their people get." },
  Connections: { group: "connect", icon: Cable, sub: "Outside systems' APIs", description: "The organisation's other systems (ServiceNow, SAP, a billing or ticketing API, any HTTPS service): their address, how the app signs in (its own identity, or an API key or client secret set here, write-only, and kept in the app's Key Vault) and what may be called. Designed processes call them with the step Run a platform action, and AI agents with the Integrations skill; each one has a Test." },
  "Data & storage": { group: "connect", icon: Database, sub: "Azure SQL, Azure Maps, Key Vault", description: "Where the Designer's processes, contacts and data sources are kept (Azure SQL), the Azure Maps account the maps use, and the Key Vault that keeps the integrations' keys, each edited in place and checked with the app's identity. Every key the platform uses is listed here: set, replace or remove it, write-only." },
  Organisation: { group: "org", icon: Building, sub: "Time zone, approvals, notices", description: "The organisation's own policies: its time zone, the finance approval threshold, how long an approval waits, where the board packs go, the human-in-the-loop alerts and the mailbox reading." },
  "Monitoring & alerts": { group: "org", icon: Activity, sub: "Service health and who is alerted", description: "The health of every service and module the platform relies on, the incidents when one is interrupted, and who is alerted, how and when (email, Teams, SMS, WhatsApp), with a test for each rule." },
  "NOC & alerts": { group: "org", icon: Siren, sub: "Targets, triage, notifying people", description: "How the NOC's Alert centre handles alerts: the targets to acknowledge and resolve them by severity, whether escalation notifies people (off until the rota names the organisation's real people), the NOC agent's triage, how long resolved alerts are kept, and which of the platform's own sources open alerts. Escalation policies, shifts and monitoring integrations are set in the NOC itself." },
  "Audit & logging": { group: "org", icon: ScrollText, sub: "Retention and what is logged", description: "The audit log keeps everything that happens on the platform in Azure SQL Database: sign-ins, refusals, every change, what people and AI agents did, approvals, AI usage, messages, integrations, NOC alerts and exports, each entry sealed with a hash of the one before. Choose how long entries are kept and what else is logged; auditors read it all in Audit & logs." },
};
// Admin's section list in groups, in this order.
const NAV_GROUPS = [
  ["brand", "Brand & look"],
  ["ai", "AI workforce"],
  ["work", "Processes & messages"],
  ["connect", "Integrations & channels"],
  ["org", "Organisation & operations"],
];
const areaId = (area) => `area:${area.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
function areaSections(list) {
  const areas = [];
  for (const g of list ?? []) if (!areas.includes(g.area)) areas.push(g.area);
  return areas.map((area) => {
    const meta = AREA_META[area] ?? {};
    const groups = list.filter((g) => g.area === area);
    return { id: areaId(area), area, group: meta.group ?? "org", label: area, sub: meta.sub ?? groups.map((g) => g.title).slice(0, 2).join(", "), icon: meta.icon ?? SlidersHorizontal, description: meta.description ?? groups[0]?.description ?? "", perm: ["*"] };
  });
}

const SECTIONS = [
  { id: "identity", group: "brand", label: "Brand identity", sub: "Names and tagline", icon: Building2, description: "What the organization and the product are called: in the navigation, page title, splash screen, footer, emails, documents and the agents' own words.", perm: ["admin.branding"] },
  { id: "logos", group: "brand", label: "Logos & imagery", sub: "Wordmarks, emblem, icon, backdrops", icon: ImagePlus, description: "PNG, JPEG or WebP, up to 3 MB, kept with the app's data.", perm: ["admin.branding"] },
  { id: "theme", group: "brand", label: "Theme & colors", sub: "Presets, colors, corners, type", icon: Palette, description: "Every screen derives its colours from these tokens: a preset re-themes the whole platform, charts and documents included.", perm: ["admin.branding"] },
  { id: "home", group: "brand", label: "Home page", sub: "Sections and their order", icon: LayoutDashboard, description: "The home page's sections and their order, for every edition.", perm: ["admin.branding", "home.configure"] },
  { id: "dashboards", group: "brand", label: "Dashboards", sub: "Tab names and who sees each", icon: PanelsTopLeft, description: "The home page's dashboards (Network today's CEO, CTO and other tabs): rename them, and restrict each one to the people whose role includes its permission.", perm: ["admin.branding"] },
  { id: "terms", group: "brand", label: "Terminology", sub: "The words the screens use", icon: Languages, description: "The industry edition's vocabulary, with your own words on top: guests or patients, bookings or accounts, hotel or branch.", perm: ["admin.branding"] },
  { id: "agents", group: "brand", label: "Agents' pictures", sub: "Every portrait", icon: Users, description: "The picture each AI agent shows everywhere: the command center, missions, calls, the 3D digital twin and the Agent Studio.", perm: ["admin.branding"] },
  { id: "footer", group: "brand", label: "Footer", sub: "Product line and logo", icon: PanelBottom, description: "The line at the bottom of every screen.", perm: ["admin.branding"] },
  { id: "organisations", group: "brand", label: "Organisation logos", sub: "Clients' and partners' marks", icon: Building2, description: "Each organisation's logo, read from its official website or uploaded, and kept with the app's data. Add any client or partner (from the app's records or Dynamics 365) or another organisation; every screen shows its logo from here.", perm: ["admin.branding"] },
  { id: "knowledge", group: "ai", label: "Knowledge sources", sub: "Websites, documents, notes", icon: Library, description: "What the agents read and cite, indexed in Azure AI Search. Internal sources stay with staff; customer-facing ones reach the phone, WhatsApp, SMS and email agents too.", perm: ["admin.branding", "knowledge.manage"] },
  { id: "integrations", group: "connect", label: "Integrations", sub: "Dynamics 365 and Microsoft Fabric", icon: PlugZap, description: "Connect the organisation's own Dynamics 365 environments and Microsoft Fabric Eventhouse in the app: test with the app's identity, save, apply. No code change, no redeployment.", perm: ["integrations.manage"] },
  { id: "industry", group: "org", label: "Industry", sub: "Off for this deployment by default", icon: Factory, description: "Run the same platform as another industry: its agents, knowledge, processes, names, terms and suggested theme in one step. Off for the deployment until a Global Administrator turns it on with a typed confirmation; then each change takes two more steps: allow it for a while, then switch and confirm with the edition's name.", perm: ["*"] },
  { id: "platform", group: "org", label: "Platform", sub: "Demo tools on or off", icon: SlidersHorizontal, description: "Switches for this deployment: a customer's own deployment turns the demo tools off. Global Administrators only.", perm: ["*"] },
  { id: "transfer", group: "brand", label: "Import / export / reset", sub: "Move a look, start again", icon: FileJson, description: "A branding kit is one JSON file with its images: move a look between copies of the app, or go back to the defaults.", perm: ["admin.branding"] },
];
// Sections that save on their own (no branding draft, Save or preview).
const STANDALONE = new Set(["knowledge", "organisations", "dashboards", "integrations", "platform"]);
const COLORS = [
  ["brand", "Brand", "Navigation, dark stages, structure"],
  ["accent", "Accent", "Buttons, links, selection, charts"],
  ["accent2", "Accent 2", "Secondary actions, focus rings"],
  ["highlight", "Highlight", "Underlines, kickers, premium details"],
  ["success", "Success", "Done, live, confirmed"],
  ["warning", "Warning", "Waiting, needs a look"],
  ["danger", "Danger", "Failed, refused, at risk"],
  ["canvas", "Canvas", "Page background"],
];
const TERMS = [
  ["customer", "Customer, one", "Agents' briefs and chats (guest, patient)"],
  ["customers", "Customers, many", "Lists and counts"],
  ["booking", "Booking, one", "Reservation, account, appointment"],
  ["bookings", "Bookings, many", "Lists and counts"],
  ["site", "Site", "AI command headline and clock, agents' phone introductions"],
  ["room", "Room, one", "Where a customer is served"],
  ["rooms", "Rooms, many", "Inventory and occupancy"],
  ["stay", "Stay", "A customer's visit"],
  ["checkIn", "Check-in", "Arrival step"],
  ["today", "Today page", "The first page of the navigation"],
  ["concierge", "Front-door role", "What the front-door agent is called"],
];
const TYPES = ["image/png", "image/jpeg", "image/webp"];
const SAMPLE_TABS = ["today", "AI command", "Operations"];

// The saved document and the draft compare without the server's own fields.
const comparable = ({ edition, updatedAt, ...rest }) => JSON.stringify(rest);
const kb = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);

/** WCAG contrast ratio of two hex colours. */
function contrast(a, b) {
  const lum = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function contrastWarnings(theme) {
  const c = theme.colors;
  const out = [];
  if (theme.chrome === "dark" && contrast("#ffffff", c.brand) < 4.5) out.push("White navigation text is hard to read on this brand colour: choose a darker brand colour or the light navigation.");
  if (contrast("#ffffff", c.accent) < 4.5) out.push("White text on accent buttons is hard to read: choose a darker accent.");
  if (contrast(c.canvas, "#ffffff") > 1.35) out.push("The canvas is dark: cards and text are designed for a light page background.");
  return out;
}

/** The preset a theme is exactly, else "custom". */
function presetOf(theme, presets) {
  const match = presets.find((p) => p.radius === theme.radius && p.font === theme.font && p.chrome === theme.chrome && Object.entries(p.colors).every(([k, v]) => theme.colors[k] === v));
  return match?.id ?? "custom";
}

/** A photo straight from a camera is often over the server's limit: it is scaled down here (WebP keeps transparency). */
async function fitImage(file, maxBytes, maxSide) {
  if (file.size <= maxBytes) return { file, resized: false };
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.9));
  if (!blob || blob.size > maxBytes) throw new Error(`Images can be up to ${kb(maxBytes)}, and this one could not be made small enough.`);
  return { file: new File([blob], file.name.replace(/\.\w+$/, ".webp"), { type: "image/webp" }), resized: true };
}

/** Uploads one image file (checked here first, then by the server). */
function useUpload(maxBytes, onDone, maxSide = 2048) {
  const [state, setState] = useState({ busy: false, error: null, info: null });
  const take = useCallback(
    async (file) => {
      if (!file) return;
      if (!TYPES.includes(file.type)) return setState({ busy: false, error: "Use a PNG, JPEG or WebP image (SVG and other files are not accepted).", info: null });
      setState({ busy: true, error: null, info: null });
      try {
        const fitted = await fitImage(file, maxBytes, maxSide);
        const asset = await api.uploadBrandAsset(fitted.file);
        onDone(asset.url);
        setState({ busy: false, error: null, info: `${fitted.resized ? "resized to fit · " : ""}${asset.width} × ${asset.height} px · ${kb(asset.bytes)}` });
      } catch (error) {
        setState({ busy: false, error: error.message, info: null });
      }
    },
    [maxBytes, maxSide, onDone],
  );
  return [state, take];
}

/** One image: a preview on the surface it is used on, upload (picker or drop), back to the default, or none. */
function ImageField({ label, hint, value, fallback, preview = fallback, surface = "light", wide = false, allowNone = false, noneText = "None", maxBytes, onChange }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const [upload, take] = useUpload(maxBytes, onChange);
  const shown = value || (allowNone ? "" : preview);
  return (
    <div
      className={`adm-image${over ? " is-over" : ""}${wide ? " is-wide" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files?.[0]);
      }}
    >
      <button type="button" className={`adm-image-preview is-${surface}`} onClick={() => input.current?.click()} title="Choose or drop an image" aria-label={`Upload: ${label}`}>
        {upload.busy ? <LoaderCircle size={20} className="spin" aria-hidden="true" /> : shown ? <img src={shown} alt="" /> : <span className="adm-image-none">{noneText}</span>}
      </button>
      <div className="adm-image-body">
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
        <div className="adm-image-actions">
          <button type="button" className="btn-small" disabled={upload.busy} onClick={() => input.current?.click()}>
            <Upload size={13} aria-hidden="true" /> Upload
          </button>
          {fallback && value !== fallback && (
            <button type="button" className="btn-small" onClick={() => onChange(fallback)}>
              <RotateCcw size={13} aria-hidden="true" /> Default
            </button>
          )}
          {allowNone && value && (
            <button type="button" className="btn-small" onClick={() => onChange("")}>
              Remove
            </button>
          )}
        </div>
        {upload.error && <small className="adm-image-error">{upload.error}</small>}
        {upload.info && <small className="adm-image-info">Uploaded · {upload.info}</small>}
        <input
          ref={input}
          type="file"
          accept={TYPES.join(",")}
          hidden
          onChange={(e) => {
            take(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

function Choice({ label, value, options, onChange, render }) {
  return (
    <div className="adm-choice">
      <span className="adm-choice-label">{label}</span>
      <div role="radiogroup" aria-label={label}>
        {Object.entries(options).map(([id, text]) => (
          <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? "is-active" : undefined} onClick={() => onChange(id)}>
            {render(id)}
            <span>{text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function FooterBar({ branding }) {
  return (
    <div className="app-footer adm-footer-bar">
      <span className="footer-text">
        <Markup text={branding.footer.text} identity={branding.identity} />
      </span>
      <span className="footer-right">
        {FOOTER_CREDIT}
        <MsLogo />
      </span>
    </div>
  );
}

/** The draft, live: the navigation rail and top bar, a card with KPIs, chips and buttons, the AI stage and the footer, in the look this person sees. */
function Preview({ draft, team, dirty }) {
  const { identity, presenter, terms, theme } = draft;
  useThemeMode();
  const chrome = effectiveChrome(draft);
  const wordmark = headerWordmark(draft, chrome);
  const emblem = smallEmblem(draft);
  const agents = team.agents.slice(0, 4);
  return (
    <aside className="adm-preview theme-scope" style={themeVars(theme)} data-chrome={chrome} aria-label="Live preview">
      <div className="adm-pv-label">
        <span>
          <i aria-hidden="true" /> Live preview
        </span>
        {dirty ? <em>Not saved yet</em> : <em className="is-saved">Saved</em>}
      </div>
      <div className="adm-pv-window">
        <div className="adm-pv-rail">
          <span className="adm-pv-brand">
            {emblem && <img className="adm-pv-emblem" src={emblem} alt="" />}
            {wordmark ? <img className="adm-pv-wordmark" src={wordmark} alt="" /> : <span className="adm-pv-name">{identity.shortName}</span>}
          </span>
          <span className="adm-pv-nav" aria-hidden="true">
            {SAMPLE_TABS.map((t, i) => (
              <span key={t} className={i === 0 ? "is-active" : undefined}>
                <i />
                {t === "today" ? terms.today : t}
              </span>
            ))}
          </span>
        </div>
        <div className="adm-pv-page">
          <div className="adm-pv-top">
            <strong>{terms.today}</strong>
            <PresenterPhoto presenter={presenter} size={20} />
          </div>
          <div className="adm-pv-canvas">
            <div className="adm-pv-card">
              <span className="adm-pv-eyebrow">Executive overview</span>
              <strong className="adm-pv-title">{identity.organizationName}</strong>
              <div className="adm-pv-kpis">
                <span>
                  <b>94%</b>
                  <small>Occupancy</small>
                  <i className="adm-pv-bar" style={{ "--w": "94%" }} />
                </span>
                <span>
                  <b>32</b>
                  <small>Missions today</small>
                  <i className="adm-pv-bar is-accent" style={{ "--w": "64%" }} />
                </span>
              </div>
              <div className="adm-pv-chips">
                <span className="chip chip-ok">Completed</span>
                <span className="chip chip-warn">Waiting</span>
                <span className="chip chip-bad">Failed</span>
                <span className="chip chip-info">Live</span>
              </div>
              <div className="adm-pv-buttons">
                <button type="button" className="btn-primary" tabIndex={-1}>
                  Start mission
                </button>
                <button type="button" className="btn-secondary" tabIndex={-1}>
                  Details
                </button>
                <span className="adm-pv-link">
                  View all <ArrowRight size={12} aria-hidden="true" />
                </span>
              </div>
            </div>
            <div className="adm-pv-dark">
              <span className="adm-pv-kicker">AI command center · {identity.shortName}</span>
              <strong>
                {team.agents.length} agents, one {terms.site}, every hand-off live
              </strong>
              <span className="adm-pv-faces">
                {agents.map((a) => (
                  <span key={a.key} className="adm-pv-face">
                    <Avatar look={draft.agents[a.key]?.photo ? { src: draft.agents[a.key].photo } : portraitLook(a)} />
                  </span>
                ))}
                <span className="adm-pv-pill">{identity.productName}</span>
              </span>
            </div>
          </div>
          <FooterBar branding={draft} />
        </div>
      </div>
      <p className="adm-pv-note">
        <Info size={13} aria-hidden="true" /> Save to apply it to every screen and every open console.
      </p>
    </aside>
  );
}

function IdentitySection({ draft, defaults, patch }) {
  const field = (key, label, max, extra = {}) => <TextField label={label} value={draft.identity[key]} fallback={defaults.identity[key]} max={max} onChange={(value) => patch("identity", { [key]: value })} {...extra} />;
  return (
    <>
      <div className="adm-grid">
        {field("productName", "Product name", 60, { hint: "Footer, page title, About and the splash screen" })}
        {field("shortName", "Short name", 40, { hint: "Navigation, AI command, SMS signature, the 3D tower" })}
      </div>
      {field("organizationName", "Organization name", 90, { hint: "Agents' prompts, emails, documents, Dynamics 365 notes" })}
      {field("tagline", "Tagline", 100, { hint: "Navigation tooltip, splash screen, emails" })}
      {field("description", "Description", 240, { multiline: true, hint: "How the agents introduce the organization on calls, chats and emails" })}
    </>
  );
}

function LogosSection({ draft, defaults, patch, maxBytes }) {
  const image = (part, key, props) => <ImageField value={draft[part][key]} fallback={defaults[part][key]} maxBytes={maxBytes} onChange={(url) => patch(part, { [key]: url })} {...props} />;
  return (
    <>
      <h3 className="adm-sub">Logos</h3>
      <div className="adm-grid">
        {image("logos", "wordmarkOnDark", { label: "Wordmark · dark backgrounds", hint: "Dark navigation, About", surface: "dark", allowNone: true, noneText: "Name in type" })}
        {image("logos", "wordmark", { label: "Wordmark · light backgrounds", hint: "Light navigation, documents, emails (PNG or JPEG)", surface: "light", allowNone: true, noneText: "Name in type" })}
        {image("logos", "emblem", { label: "Emblem", hint: "Navigation, splash screen, watermark", surface: "split", allowNone: true, noneText: "No emblem" })}
        {image("logos", "favicon", { label: "Browser icon", hint: "Square, 64 px or more", surface: "tab" })}
      </div>
      <h3 className="adm-sub">Imagery</h3>
      <div className="adm-grid">
        {image("imagery", "lobby", { label: "Lobby backdrop", hint: "Behind the walk-up concierge avatar", surface: "photo", wide: true, allowNone: true, noneText: "Brand colour" })}
        {image("imagery", "watermark", { label: "Watermark", hint: "Behind the live stage and the executive overview", surface: "dark", allowNone: true, preview: draft.logos.emblem, noneText: "Uses the emblem" })}
      </div>
    </>
  );
}

function ThemeSection({ draft, presets, suggestion, setTheme, usePreset }) {
  const theme = draft.theme;
  const warnings = contrastWarnings(theme);
  const mode = themeMode(theme);
  useThemeMode();
  const mine = userTheme();
  return (
    <>
      <h3 className="adm-sub">Look</h3>
      <div className="adm-choices">
        <Choice label="Look" value={mode} options={MODES} onChange={(next) => setTheme({ mode: next })} render={(id) => <i className={`adm-mode-sample is-${id}`} aria-hidden="true" />} />
      </div>
      <p className="adm-note">
        Everyone's default; each person can still switch with the sun and moon button
        {mine ? ` (you chose ${mine}, so your screen and the preview show ${mine})` : ""}.
      </p>
      {mode !== "classic" && <p className="adm-note">The preset colours below apply to the Classic look.</p>}
      <h3 className="adm-sub">Presets</h3>
      <div className="adm-presets">
        {presets.map((p) => (
          <button key={p.id} type="button" className={`adm-preset${theme.preset === p.id ? " is-active" : ""}`} aria-pressed={theme.preset === p.id} onClick={() => usePreset(p)}>
            <span className="adm-swatches" aria-hidden="true">
              {["brand", "accent", "accent2", "highlight", "canvas"].map((k) => (
                <i key={k} style={{ background: p.colors[k] }} />
              ))}
            </span>
            <strong>
              {p.name}
              {p.id === suggestion && <em>Suggested</em>}
            </strong>
            <small>{p.description}</small>
            <span className="adm-preset-meta">
              {RADII[p.radius]} · {FONTS[p.font].label.split(" (")[0]} · {CHROMES[p.chrome]}
            </span>
            {theme.preset === p.id && <Check className="adm-preset-check" size={16} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <h3 className="adm-sub">
        Colours {theme.preset === "custom" && <span className="chip chip-muted">Custom</span>}
      </h3>
      <div className="adm-colors">
        {COLORS.map(([key, label, hint]) => (
          <ColorField key={key} label={label} hint={hint} value={theme.colors[key]} onChange={(value) => setTheme({ colors: { [key]: value } })} />
        ))}
      </div>
      {warnings.map((w) => (
        <p key={w} className="adm-warn">
          <TriangleAlert size={14} aria-hidden="true" /> {w}
        </p>
      ))}
      <div className="adm-choices">
        <Choice label="Corners" value={theme.radius} options={RADII} onChange={(radius) => setTheme({ radius })} render={(id) => <i className={`adm-corner is-${id}`} aria-hidden="true" />} />
        <Choice
          label="Typography"
          value={theme.font}
          options={Object.fromEntries(Object.entries(FONTS).map(([id, f]) => [id, f.label]))}
          onChange={(font) => setTheme({ font })}
          render={(id) => (
            <b className="adm-font-sample" style={{ fontFamily: FONTS[id].brand }} aria-hidden="true">
              Aa
            </b>
          )}
        />
        <Choice label="Navigation" value={theme.chrome} options={CHROMES} onChange={(chrome) => setTheme({ chrome })} render={(id) => <i className={`adm-chrome-sample is-${id}`} aria-hidden="true" />} />
      </div>
    </>
  );
}

function ColorField({ label, hint, value, onChange }) {
  const id = useId();
  const [text, setText] = useState(value);
  useEffect(() => {
    setText(value);
  }, [value]);
  const valid = /^#[0-9a-f]{6}$/i.test(text);
  return (
    <div className="adm-color">
      <input type="color" value={value} aria-label={`${label}: colour picker`} onChange={(e) => onChange(e.target.value.toLowerCase())} />
      <span className="adm-color-text">
        <label htmlFor={id}>{label}</label>
        <small>{hint}</small>
      </span>
      <input
        id={id}
        className="adm-hex"
        value={text}
        maxLength={7}
        spellCheck={false}
        aria-invalid={!valid}
        onChange={(e) => {
          const next = e.target.value.trim();
          setText(next);
          if (/^#[0-9a-f]{6}$/i.test(next)) onChange(next.toLowerCase());
        }}
        onBlur={() => setText(value)}
      />
    </div>
  );
}

/** Admin → Home page: the sections each page of the home page shows, in their order (Hotel today closes up the gaps). */
function HomeSection({ draft, defaults, setHome }) {
  const list = useRef(null);
  const pages = Object.keys(HOME_PAGES);
  const sections = Object.fromEntries(pages.map((page) => [page, homeSections(draft.homePage, page)]));
  const shown = pages.reduce((n, page) => n + sections[page].filter((s) => s.visible).length, 0);
  const total = pages.reduce((n, page) => n + sections[page].length, 0);
  const write = (page, rows) => setHome(Object.fromEntries(pages.map((p) => [p, (p === page ? rows : sections[p]).map(({ id, visible }) => ({ id, visible }))])));
  const toggle = (page, id) => write(page, sections[page].map((s) => (s.id === id ? { ...s, visible: !s.visible } : s)));
  const move = (page, index, step) => {
    const rows = [...sections[page]];
    [rows[index], rows[index + step]] = [rows[index + step], rows[index]];
    write(page, rows);
    // The row moves in the list: the focus follows it (to the other arrow once it reaches an end).
    requestAnimationFrame(() => {
      const row = list.current?.querySelector(`[data-home="${page}.${rows[index + step].id}"]`);
      (row?.querySelector(`[data-step="${step}"]:not(:disabled)`) ?? row?.querySelector("button:not(:disabled)"))?.focus();
    });
  };
  const showAll = () => setHome(Object.fromEntries(pages.map((page) => [page, sections[page].map(({ id }) => ({ id, visible: true }))])));
  const isDefault = JSON.stringify(pages.map((page) => sections[page].map(({ id, visible }) => ({ id, visible })))) === JSON.stringify(pages.map((page) => defaults.homePage[page]));
  return (
    <>
      <p className="adm-lead">
        <b>{draft.terms.today}</b> opens on the executive overview; the front office board is its second page.
      </p>
      <div className="adm-home-bar">
        <span className="adm-home-count">
          {shown} of {total} sections shown
        </span>
        <button type="button" className="btn-small" disabled={shown === total} onClick={showAll}>
          <Eye size={13} aria-hidden="true" /> Show all
        </button>
        <button type="button" className="btn-small" disabled={isDefault} onClick={() => setHome(structuredClone(defaults.homePage))} title="Every section, in the original order">
          <RotateCcw size={13} aria-hidden="true" /> Reset
        </button>
      </div>
      {!shown && (
        <p className="adm-warn">
          <TriangleAlert size={14} aria-hidden="true" /> Nothing would show: turn on at least one section.
        </p>
      )}
      <div className="adm-home" ref={list}>
        {DASHBOARD_TABS.map(({ id: page, label, icon: PageIcon }) => (
          <section key={page} className="adm-home-page" aria-label={label}>
            <h3 className="adm-sub">
              <PageIcon size={14} aria-hidden="true" /> {label}
              <span className="chip chip-muted">
                {sections[page].filter((s) => s.visible).length} of {sections[page].length}
              </span>
            </h3>
            <ol className="adm-home-list">
              {sections[page].map((s, i) => (
                <li key={s.id} data-home={`${page}.${s.id}`} className={`adm-home-row${s.visible ? "" : " is-off"}`}>
                  <span className="adm-home-move">
                    <button type="button" data-step="-1" disabled={i === 0} onClick={() => move(page, i, -1)} aria-label={`Move ${s.label} up`} title="Move up">
                      <ChevronUp size={14} aria-hidden="true" />
                    </button>
                    <button type="button" data-step="1" disabled={i === sections[page].length - 1} onClick={() => move(page, i, 1)} aria-label={`Move ${s.label} down`} title="Move down">
                      <ChevronDown size={14} aria-hidden="true" />
                    </button>
                  </span>
                  <label className="adm-toggle adm-home-item">
                    <span className="adm-home-icon">
                      <s.icon size={15} aria-hidden="true" />
                    </span>
                    <span className="adm-home-text" title={s.hint}>
                      <strong>{s.label}</strong>
                      <small>{s.hint}</small>
                    </span>
                    <input type="checkbox" role="switch" checked={s.visible} aria-label={s.label} onChange={() => toggle(page, s.id)} />
                    <i aria-hidden="true" />
                  </label>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </>
  );
}

/** A page of the home page as boxes in the rows it will have (the same layout rules as Hotel today). */
function HomeSketch({ page, sections }) {
  const block = (s, extra = "") => (
    <span key={s.id} className={`adm-hp-block is-${s.kind}${extra}`} title={s.label}>
      <span>{s.short}</span>
    </span>
  );
  if (page === "overview")
    return (
      <ol className="adm-hp-rows">
        {overviewRows(sections).map((row) => (
          <li key={row.items[0].id} className="adm-hp-row">
            {row.items.map((s) => block(s))}
          </li>
        ))}
      </ol>
    );
  const { side, rows } = boardLayout(sections);
  return (
    <div className={`adm-hp-board${side ? " has-side" : ""}`}>
      <ol className="adm-hp-rows">
        {rows.map((row) =>
          row.kind === "band" ? (
            <li key={row.items[0].id} className="adm-hp-row">
              {block(row.items[0])}
            </li>
          ) : (
            <li key={row.columns[0][0].id} className="adm-hp-row is-panels">
              {row.columns.map((column) => (
                <span key={column[0].id} className="adm-hp-col">
                  {column.map((s) => block(s))}
                </span>
              ))}
            </li>
          ),
        )}
      </ol>
      {side && block(side, " is-side")}
    </div>
  );
}

/** The live preview for Home page: each page's sections as Hotel today will lay them out, and what is hidden. */
function HomePreview({ draft, dirty }) {
  useThemeMode();
  const pages = DASHBOARD_TABS.map((tab) => ({ ...tab, sections: homeSections(draft.homePage, tab.id) }));
  const hidden = pages.flatMap((p) => p.sections.filter((s) => !s.visible));
  return (
    <aside className="adm-preview theme-scope" style={themeVars(draft.theme)} data-chrome={effectiveChrome(draft)} aria-label="Home page preview">
      <div className="adm-pv-label">
        <span>
          <i aria-hidden="true" /> Live preview
        </span>
        {dirty ? <em>Not saved yet</em> : <em className="is-saved">Saved</em>}
      </div>
      {pages.map(({ id, label, sections }) => {
        const visible = sections.filter((s) => s.visible);
        return (
          <section key={id} className="adm-hp" aria-label={label}>
            <header className="adm-hp-head">
              <strong>
                {draft.terms.today} · {label}
              </strong>
              <small>{visible.length ? `${visible.length} of ${sections.length}` : "Tab hidden"}</small>
            </header>
            {visible.length ? <HomeSketch page={id} sections={visible} /> : <p className="adm-hp-empty">Nothing to show: this page leaves the tab bar.</p>}
          </section>
        );
      })}
      {hidden.length > 0 && (
        <p className="adm-hp-hidden">
          <EyeOff size={13} aria-hidden="true" /> Hidden: {hidden.map((s) => s.short).join(", ")}
        </p>
      )}
      <p className="adm-pv-note">
        <Info size={13} aria-hidden="true" /> Save to apply it on {draft.terms.today} in every open console.
      </p>
    </aside>
  );
}

function TermsSection({ draft, defaults, patch }) {
  return (
    // The terms are named in the hotel's words (the keys every edition re-words): shown as written.
    <div data-raw>
      <p className="adm-lead">
        The defaults are the <b>{draft.edition.name}</b> edition's words; what you type here wins. Every screen, email, WhatsApp, SMS and agent prompt uses them, on top of the edition's full vocabulary.
      </p>
      <div className="adm-terms">
        {TERMS.map(([key, label, where]) => (
          <TextField key={key} label={label} hint={where} value={draft.terms[key]} fallback={defaults.terms[key]} max={30} onChange={(value) => patch("terms", { [key]: value })} />
        ))}
      </div>
    </div>
  );
}

function AgentPicture({ agent, photo, maxBytes, used, onChange }) {
  const input = useRef(null);
  const [picking, setPicking] = useState(false);
  const [upload, take] = useUpload(maxBytes, onChange, 1024);
  return (
    <div className="adm-agent">
      <button type="button" className="adm-agent-face" onClick={() => input.current?.click()} aria-label={`Upload a picture for ${agent.name}`}>
        <Avatar look={photo ? { src: photo } : portraitLook(agent)} />
        {upload.busy && <LoaderCircle size={18} className="spin" aria-hidden="true" />}
      </button>
      <strong>{agent.name}</strong>
      <small>{agent.title}</small>
      <span className="adm-agent-actions">
        <button type="button" className="btn-small" onClick={() => input.current?.click()}>
          <Upload size={12} aria-hidden="true" /> Upload
        </button>
        <button type="button" className="btn-small" onClick={() => setPicking(true)}>
          <Images size={12} aria-hidden="true" /> Gallery
        </button>
        {photo && (
          <button type="button" className="btn-small" onClick={() => onChange("")}>
            <RotateCcw size={12} aria-hidden="true" /> Portrait
          </button>
        )}
      </span>
      {upload.error && <small className="adm-image-error">{upload.error}</small>}
      {picking && (
        <FaceGallery
          current={photo}
          used={used}
          onClose={() => setPicking(false)}
          onPick={(url) => {
            onChange(url);
            setPicking(false);
          }}
        />
      )}
      <input
        ref={input}
        type="file"
        accept={TYPES.join(",")}
        hidden
        onChange={(e) => {
          take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

function AgentsSection({ draft, team, setAgentPhoto, maxBytes, onNavigate }) {
  return (
    <>
      <div className="adm-agents">
        {team.agents.map((a) => (
          <AgentPicture key={a.key} agent={a} photo={draft.agents[a.key]?.photo ?? ""} maxBytes={maxBytes} used={new Map(team.agents.filter((x) => x.key !== a.key && draft.agents[x.key]?.photo).map((x) => [draft.agents[x.key].photo, x.name]))} onChange={(url) => setAgentPhoto(a.key, url)} />
        ))}
      </div>
      <p className="adm-note">
        <Info size={14} aria-hidden="true" /> Names, titles, voices and skills are edited in the Agent Studio.{" "}
        <button type="button" className="adm-link" onClick={() => onNavigate("designer")}>
          Open the Designer <ArrowRight size={12} aria-hidden="true" />
        </button>
      </p>
    </>
  );
}

function FooterSection({ draft, defaults, patch }) {
  return (
    <>
      <TextField label="Footer text" multiline max={400} value={draft.footer.text} fallback={defaults.footer.text} hint="**bold**, {productName}, {organizationName} and {shortName} are filled in" onChange={(text) => patch("footer", { text })} />
      <p className="adm-note">
        <Lock size={14} aria-hidden="true" /> The credit on the right (“{FOOTER_CREDIT}”) and the Microsoft logo are part of the product: they always show and can't be changed.
      </p>
      <h3 className="adm-sub">Preview</h3>
      <div className="adm-footer-preview theme-scope" style={themeVars(draft.theme)}>
        <FooterBar branding={draft} />
      </div>
    </>
  );
}

/**
 * Before anything else: whether this deployment may change its industry at all. Off by default (a production deployment
 * runs one industry); turning it on takes a typed phrase, turning it off locks everything at once.
 */
const SWITCHING_PHRASE = "enable industry changes";
function IndustrySwitching({ change, onChange }) {
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(null);
  const enabled = Boolean(change?.enabled);
  const matches = typed.trim().replace(/\s+/g, " ").toLowerCase() === SWITCHING_PHRASE;
  async function set(on) {
    if (!on && !window.confirm("Turn industry changes off for this deployment? The Industry studio, the switch and drafting editions stop for everyone, and any window allowed for a change closes now.")) return;
    setWorking(true);
    setError(null);
    try {
      onChange(await api.industrySwitching(on, on ? typed : ""));
      setAsking(false);
      setTyped("");
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  const when = change?.enabledAt ? new Date(change.enabledAt).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <div className={`adm-lock adm-switching${enabled ? " is-open" : ""}`} role="group" aria-label="Industry changes for this deployment">
      {enabled ? <LockOpen size={20} aria-hidden="true" /> : <ShieldCheck size={20} aria-hidden="true" />}
      <div>
        <strong>{enabled ? "Industry changes are on for this deployment" : "Industry changes are turned off for this deployment"}</strong>
        <small>
          {enabled
            ? `Turned on${change?.enabledBy ? ` by ${change.enabledBy}` : ""}${when ? ` on ${when}` : ""}. Each change still takes two steps: allow it for a while (below), then switch and confirm with the edition's name.`
            : "This deployment runs one industry: the Industry studio, the switch and drafting editions are off for everyone. Turning them on is for a demonstration or a planned move to another edition."}
        </small>
        {asking && !enabled && (
          <form
            className="adm-switching-confirm"
            onSubmit={(e) => {
              e.preventDefault();
              if (matches && !working) set(true);
            }}
          >
            <label htmlFor="adm-switching-phrase">
              Switching the industry re-targets the whole platform for everyone: agents, processes, pages and words. To turn industry changes on, type <b>{SWITCHING_PHRASE}</b>.
            </label>
            <input id="adm-switching-phrase" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} autoFocus />
            <span>
              <button type="submit" className="btn-danger" disabled={!matches || working} data-perm="*">
                {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />} Turn industry changes on
              </button>
              <button type="button" className="btn-secondary" onClick={() => (setAsking(false), setTyped(""))}>
                Cancel
              </button>
            </span>
          </form>
        )}
        {error && <small className="adm-image-error">{error}</small>}
      </div>
      {enabled ? (
        <button type="button" className="btn-secondary" disabled={working} onClick={() => set(false)} data-perm="*">
          {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />} Turn off
        </button>
      ) : (
        !asking && (
          <button type="button" className="btn-secondary" onClick={() => setAsking(true)} data-perm="*">
            <LockOpen size={14} aria-hidden="true" /> Turn on…
          </button>
        )
      )}
    </div>
  );
}

/**
 * Step one of changing the industry: allowed for a while by a Global Administrator (5 minutes to 2 hours), or locked.
 * Every switch locks it again, so the next change takes both steps once more.
 */
function IndustryLock({ change, onChange }) {
  const [minutes, setMinutes] = useState(30);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(null);
  const allowed = Boolean(change?.allowed);
  async function set(on) {
    const warning = on
      ? `Allow changing the industry for ${minutes} minutes? Switching re-targets the whole platform for everyone (agents, processes, pages and words); you still confirm each switch with the edition's name.`
      : "Lock industry changes now?";
    if (!window.confirm(warning)) return;
    setWorking(true);
    setError(null);
    try {
      onChange(await api.industryChange(on, minutes));
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  const until = change?.until ? new Date(change.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <div className={`adm-lock${allowed ? " is-open" : ""}`} role="group" aria-label="Changing the industry">
      {allowed ? <LockOpen size={20} aria-hidden="true" /> : <Lock size={20} aria-hidden="true" />}
      <div>
        <strong>{allowed ? `Industry changes are allowed until ${until}` : "Industry changes are locked"}</strong>
        <small>
          {allowed
            ? `Allowed by ${change.by ?? "a Global Administrator"}. Step two: choose an edition below and confirm it with its name. The next switch locks this again.`
            : `Changing the industry takes two steps: allow it here (Global Administrators), then switch and confirm with the edition's name.${change?.last ? ` Last locked: ${change.last.reason}.` : ""}`}
        </small>
        {error && <small className="adm-image-error">{error}</small>}
      </div>
      {allowed ? (
        <button type="button" className="btn-secondary" disabled={working} onClick={() => set(false)} data-perm="*">
          {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Lock size={14} aria-hidden="true" />} Lock now
        </button>
      ) : (
        <span className="adm-lock-allow">
          <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Allow for">
            {[15, 30, 60, 120].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : "2 hours"}
              </option>
            ))}
          </select>
          <button type="button" className="btn-danger" disabled={working} onClick={() => set(true)} data-perm="*">
            {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />} Allow industry changes
          </button>
        </span>
      )}
    </div>
  );
}

function IndustrySection({ draft, presets, suggestions, busy, onApplied, onNavigate, usePreset }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const switching = useIndustrySwitch().phase === "running";
  const load = useCallback(() => api.industry().then(setView, (err) => setError(err.message)), []);
  useEffect(() => {
    load();
  }, [draft.edition.id, load]);
  useLive("industry.lock", useCallback(() => load(), [load]));
  const suggested = presets.find((p) => p.id === suggestions[draft.edition.id]);
  const enabled = Boolean(view?.change?.enabled);
  const locked = !view?.change?.allowed;
  // Step two: the full-screen switch asks for the edition's name, shows each part as it changes and what changed; Admin
  // follows the new edition when it is done.
  function run(pack) {
    setError(null);
    industrySwitch.start({ id: pack.id, name: pack.name, organisation: pack.brand.name, icon: pack.icon }).then((outcome) => {
      if (outcome === "done") onApplied(pack);
      load();
    });
  }
  return (
    <div data-raw>
      <IndustrySwitching change={view?.change} onChange={(change) => setView((v) => (v ? { ...v, change } : v))} />
      {enabled && <IndustryLock change={view?.change} onChange={(change) => setView((v) => (v ? { ...v, change } : v))} />}
      <div className="adm-edition-card">
        <Factory size={20} aria-hidden="true" />
        <div>
          <small>Running as</small>
          <strong>
            {draft.identity.organizationName} · {draft.edition.name} edition
          </strong>
          {suggested && (
            <span>
              Suggested theme: <b>{suggested.name}</b>
              {draft.theme.preset !== suggested.id && (
                <button type="button" className="adm-link" onClick={() => usePreset(suggested)}>
                  Use it
                </button>
              )}
            </span>
          )}
        </div>
        {enabled && (
          <button type="button" className="btn-secondary" onClick={() => onNavigate("platform", "industry")}>
            Industry studio <ArrowRight size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {error && <div className="banner-error">{error}</div>}
      {enabled && (
      <div className="adm-packs">
        {(view?.packs ?? []).map((pack) => {
          const preset = presets.find((p) => p.id === suggestions[pack.id]);
          const live = pack.id === view.active;
          return (
            <div key={pack.id} className={`adm-pack${live ? " is-live" : ""}`}>
              <span className="adm-swatches" aria-hidden="true">
                {preset && ["brand", "accent", "highlight"].map((k) => <i key={k} style={{ background: preset.colors[k] }} />)}
              </span>
              <strong>{pack.name}</strong>
              <small>{pack.brand.name}</small>
              {pack.brand.tagline && <em>{pack.brand.tagline}</em>}
              {live ? (
                <span className="chip chip-ok">
                  <Check size={12} aria-hidden="true" /> Running
                </span>
              ) : (
                <button type="button" className="btn-small" disabled={switching || busy || locked} onClick={() => run(pack)} title={busy ? "A call is in progress" : locked ? "Allow industry changes first (above)" : undefined} data-perm="*">
                  {switching ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : locked ? <Lock size={13} aria-hidden="true" /> : <ArrowRight size={13} aria-hidden="true" />} Run as {pack.name}
                </button>
              )}
            </div>
          );
        })}
        {!view && !error && <p className="adm-lead">Loading the industry editions…</p>}
      </div>
      )}
    </div>
  );
}

function TransferSection({ draft, working, onImport, onReset }) {
  const input = useRef(null);
  const [keepHomePage, setKeepHomePage] = useState(true);
  const [error, setError] = useState(null);
  async function pick(file) {
    if (!file) return;
    setError(null);
    if (file.size > 16 * 1024 * 1024) return setError("A branding kit can be up to 16 MB.");
    let kit;
    try {
      kit = JSON.parse(await file.text());
    } catch {
      return setError("This file is not JSON: choose a branding kit exported from Admin.");
    }
    onImport(kit);
  }
  return (
    <div className="adm-cards">
      <div className="adm-card">
        <Download size={20} aria-hidden="true" />
        <h3>Export</h3>
        <p>The {draft.edition.name} edition's look as one JSON file: names, theme, terms, footer, the home page's sections and every uploaded image.</p>
        <a className="btn-secondary" href="/api/admin/branding/export" download>
          <Download size={14} aria-hidden="true" /> Download branding kit
        </a>
      </div>
      <div className="adm-card">
        <FileUp size={20} aria-hidden="true" />
        <h3>Import</h3>
        <p>Apply a kit exported from another deployment. It is checked like an upload: images by their bytes and hash, every field by the same rules.</p>
        <button type="button" className="btn-secondary" disabled={Boolean(working)} onClick={() => input.current?.click()}>
          {working === "import" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <FileUp size={14} aria-hidden="true" />} Choose a branding kit…
        </button>
        {error && <small className="adm-image-error">{error}</small>}
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <div className="adm-card is-danger">
        <RotateCcw size={20} aria-hidden="true" />
        <h3>Reset to defaults</h3>
        <p>Back to the {draft.edition.name} edition's own names, logos, theme and terms. Guests, missions and conversations are not touched.</p>
        <label className="adm-check">
          <input type="checkbox" checked={keepHomePage} onChange={(e) => setKeepHomePage(e.target.checked)} /> Keep the home page's sections
        </label>
        <button type="button" className="btn-danger" disabled={Boolean(working)} onClick={() => onReset(keepHomePage)}>
          {working === "reset" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />} Reset to defaults
        </button>
      </div>
    </div>
  );
}

/**
 * Admin: the Global Admin's settings for a complete re-brand. One draft of the branding is edited across the sections
 * with a live preview; Save validates it on the server and every console re-themes at once.
 */
export default function Admin({ team, busy, onSaved, onNavigate, section: shownSection = null, onSection = null }) {
  const live = useBranding();
  const [admin, setAdmin] = useState(null);
  const [draft, setDraft] = useState(null);
  // The sections this person may open (each needs one of its permissions; Industry, Platform and the customization
  // areas: Global Administrators).
  useAccess();
  const demo = demoToolsOn(useConsoleSettings());
  const { list: settingsList } = useSettingsState();
  const industryAt = SECTIONS.findIndex((s) => s.id === "industry");
  const allSections = [...SECTIONS.slice(0, industryAt), ...areaSections(settingsList), ...SECTIONS.slice(industryAt)];
  const sections = allSections.filter((s) => s.perm.some((p) => can(p)) && (!s.demo || demo));
  // Another page can open a section (Agent Knowledge opens Knowledge sources); App keeps it while Admin is closed.
  const [ownSection, setOwnSection] = useState("identity");
  const wanted = sections.some((s) => s.id === shownSection) ? shownSection : ownSection;
  const section = sections.some((s) => s.id === wanted) ? wanted : (sections[0]?.id ?? "identity");
  const setSection = onSection ?? setOwnSection;
  const [working, setWorking] = useState(null);
  const [errors, setErrors] = useState([]);
  const [toast, setToast] = useState(null);
  const [stale, setStale] = useState(false);

  const load = useCallback(
    () =>
      api.brandingAdmin().then(
        (data) => {
          setAdmin(data);
          setDraft(structuredClone(data.branding));
          setStale(false);
          setErrors([]);
        },
        (error) => setErrors([error.message]),
      ),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  const dirty = Boolean(admin && draft) && comparable(draft) !== comparable(admin.branding);
  // Saved in another console, or another industry edition: follow it unless this console has unsaved changes.
  const liveKey = `${live.edition.id}|${live.updatedAt}`;
  const seen = useRef(liveKey);
  useEffect(() => {
    if (seen.current === liveKey) return;
    seen.current = liveKey;
    if (dirty) setStale(true);
    else load();
    // Only a new saved version matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  /** Runs a change on the server, applies what it returns in this console and reloads the page's data. */
  const commit = useCallback(
    async (kind, request, message) => {
      setWorking(kind);
      setErrors([]);
      try {
        const saved = await request();
        seen.current = `${saved.edition.id}|${saved.updatedAt}`;
        onSaved(saved);
        await load();
        setToast(message);
      } catch (error) {
        setErrors(error.errors ?? [error.message]);
      } finally {
        setWorking(null);
      }
    },
    [load, onSaved],
  );

  const save = useCallback(() => {
    const { edition, updatedAt, presenter, ...body } = draft;
    return commit("save", () => api.saveBranding(body), "Saved: every screen and every open console shows the new look.");
  }, [commit, draft]);

  // Ctrl+S saves while there are changes.
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && dirty && !working) {
        event.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, working, save]);

  if (!admin || !draft) return <div className="adm adm-loading">{errors[0] ? `Could not load Admin: ${errors[0]}` : "Loading Admin…"}</div>;

  const { defaults, presets, suggestions, limits } = admin;
  const current = allSections.find((s) => s.id === section) ?? SECTIONS[0];
  const patch = (part, values) => setDraft((d) => ({ ...d, [part]: { ...d[part], ...values } }));
  const setTheme = (values) =>
    setDraft((d) => {
      const theme = { ...d.theme, ...values, colors: { ...d.theme.colors, ...values.colors } };
      return { ...d, theme: { ...theme, preset: presetOf(theme, presets) } };
    });
  const usePreset = (p) => setDraft((d) => ({ ...d, theme: { preset: p.id, colors: { ...p.colors }, radius: p.radius, font: p.font, chrome: p.chrome } }));
  const setAgentPhoto = (key, url) =>
    setDraft((d) => {
      const agents = { ...d.agents };
      if (url) agents[key] = { photo: url };
      else delete agents[key];
      return { ...d, agents };
    });
  const setHome = (homePage) => setDraft((d) => ({ ...d, homePage }));
  const reset = (keepHomePage) => {
    if (!window.confirm(`Reset the ${draft.edition.name} edition's branding to its defaults${keepHomePage ? " (the home page's sections stay)" : ", and the home page's sections"}?`)) return;
    commit("reset", () => api.resetBranding(keepHomePage), "Back to the defaults: every console shows them now.");
  };
  const importKit = (kit) => {
    if (!window.confirm("Apply this branding kit? It replaces the current names, logos, theme, terms and footer, and the home page's sections when the kit has them.")) return;
    commit("import", () => api.importBranding(kit), "Branding kit applied: every console shows it now.");
  };

  // Knowledge sources, organisation logos, dashboards, integrations, the platform and the customization areas save as
  // they change: no branding draft, Save or preview there.
  const standalone = STANDALONE.has(section) || Boolean(current.area);
  return (
    <div className={`adm${standalone ? " is-wide" : ""}`}>
      <nav className="adm-nav" aria-label="Admin">
        <div className="adm-nav-head">
          <span className="adm-nav-icon">
            <Settings size={18} aria-hidden="true" />
          </span>
          <span>
            <strong>Admin</strong>
            <small>Global administrator settings</small>
          </span>
        </div>
        <div className="adm-tabs" role="tablist" aria-orientation="vertical" aria-label="Admin sections">
          {NAV_GROUPS.map(([group, title]) => {
            const mine = sections.filter((s) => (s.group ?? "org") === group);
            if (!mine.length) return null;
            return [
              <span key={`group-${group}`} className="adm-tabs-group" role="presentation">
                {title}
              </span>,
              ...mine.map(({ id, label, sub, icon: Icon }) => (
                <button key={id} type="button" role="tab" id={`adm-tab-${id}`} aria-selected={section === id} aria-controls="adm-panel" className={section === id ? "is-active" : undefined} onClick={() => setSection(id)}>
                  <Icon size={16} aria-hidden="true" />
                  <span>
                    <strong>{label}</strong>
                    <small>{sub}</small>
                  </span>
                </button>
              )),
            ];
          })}
        </div>
        <div className="adm-nav-foot">
          <span className="adm-edition">
            <Factory size={13} aria-hidden="true" /> {draft.edition.name} edition
          </span>
          <small>One code base: every name, logo, colour and word here re-brands the whole platform, live.</small>
        </div>
      </nav>

      <section className="adm-main">
        <header className="adm-head">
          <div>
            <h2>{current.label}</h2>
            <p data-raw={["terms", "industry"].includes(section) || undefined}>{current.description}</p>
          </div>
          <div className="adm-actions" hidden={standalone}>
            {dirty && (
              <span className="adm-dirty">
                <i aria-hidden="true" /> Unsaved changes
              </span>
            )}
            <button type="button" className="btn-secondary" disabled={!dirty || Boolean(working)} onClick={() => setDraft(structuredClone(admin.branding))}>
              <Undo2 size={14} aria-hidden="true" /> Discard
            </button>
            <button type="button" className="btn-primary" disabled={!dirty || Boolean(working)} onClick={save} title="Save (Ctrl+S)">
              {working === "save" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save
            </button>
          </div>
        </header>
        {stale && (
          <div className="adm-banner" role="status">
            <Info size={14} aria-hidden="true" /> The branding was just saved in another console.
            <button type="button" className="adm-link" onClick={load}>
              Load it (discards the changes here)
            </button>
          </div>
        )}
        {errors.length > 0 && (
          <div className="banner-error adm-errors" role="alert">
            {errors.map((e) => (
              <div key={e}>{e}</div>
            ))}
          </div>
        )}
        <div className="adm-body" id="adm-panel" role="tabpanel" aria-labelledby={`adm-tab-${section}`}>
          {section === "identity" && <IdentitySection draft={draft} defaults={defaults} patch={patch} />}
          {section === "logos" && <LogosSection draft={draft} defaults={defaults} patch={patch} maxBytes={limits.maxAssetBytes} />}
          {section === "theme" && <ThemeSection draft={draft} presets={presets} suggestion={suggestions[draft.edition.id]} setTheme={setTheme} usePreset={usePreset} />}
          {section === "home" && <HomeSection draft={draft} defaults={defaults} setHome={setHome} />}
          {section === "terms" && <TermsSection draft={draft} defaults={defaults} patch={patch} />}
          {section === "agents" && <AgentsSection draft={draft} team={team} setAgentPhoto={setAgentPhoto} maxBytes={limits.maxAssetBytes} onNavigate={onNavigate} />}
          {section === "footer" && <FooterSection draft={draft} defaults={defaults} patch={patch} />}
          {section === "industry" && <IndustrySection draft={draft} presets={presets} suggestions={suggestions} busy={busy} onApplied={load} onNavigate={onNavigate} usePreset={usePreset} />}
          {section === "transfer" && <TransferSection draft={draft} working={working} onImport={importKit} onReset={reset} />}
          {section === "knowledge" && (
            <Suspense fallback={<div className="aur-muted">Loading the knowledge sources…</div>}>
              <KnowledgeSources variant="full" />
            </Suspense>
          )}
          {section === "organisations" && (
            <Suspense fallback={<div className="aur-muted">Loading the organisations…</div>}>
              <OrganisationLogos />
            </Suspense>
          )}
          {section === "dashboards" && (
            <Suspense fallback={<div className="aur-muted">Loading the dashboards…</div>}>
              <DashboardsSettings onNavigate={onNavigate} />
            </Suspense>
          )}
          {section === "integrations" && (
            <Suspense fallback={<div className="aur-muted">Loading the integrations…</div>}>
              <IntegrationsSettings />
            </Suspense>
          )}
          {section === "platform" && (
            <Suspense fallback={<div className="aur-muted">Loading the platform settings…</div>}>
              <PlatformSettings />
            </Suspense>
          )}
          {current.area && (
            <Suspense fallback={<div className="aur-muted">Loading the settings…</div>}>
              <SettingsArea area={current.area} onNavigate={onNavigate} />
            </Suspense>
          )}
        </div>
      </section>

      {standalone ? null : section === "home" ? <HomePreview draft={draft} dirty={dirty} /> : <Preview draft={draft} team={team} dirty={dirty} />}

      {toast && (
        <div className="adm-toast" role="status">
          <Check size={16} aria-hidden="true" /> {toast}
        </div>
      )}
    </div>
  );
}
