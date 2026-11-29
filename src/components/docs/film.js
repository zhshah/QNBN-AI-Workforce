// The complete walkthrough film at the top of the Documentation, recorded live on the production system: its renditions
// (streamed from the app's file share by /media/…, see server/index.js), poster, chapter thumbnails and transcript
// (public/docs), and its chapters in the order of the navigation rail, each with what it shows and the documentation
// section that covers the same ground (`doc`, and `also` for the other sections it covers).
export const FILM = {
  id: "walkthrough-qnbn",
  title: "The complete walkthrough, live on the production system",
  subtitle: "Every page in the order of the rail, every feature really used",
  duration: 4570.7,
  poster: "/docs/walkthrough-poster.webp",
  transcript: "/docs/walkthrough-transcript.json",
  // HD first: the player starts with it unless the browser asks to save data or the viewer chose the lighter one.
  renditions: [
    { id: "hd", label: "HD 1080p", file: "walkthrough-qnbn-1080p.mp4" },
    { id: "sd", label: "Data saver 720p", file: "walkthrough-qnbn-720p.mp4" },
  ],
  chapters: [
    { n: "00", title: "Welcome", doc: "shell", also: ["overview", "quick-start", "concepts"], learn: ["The idea in one breath: agents do the work, people decide", "The navigation rail and the top bar", "Ask, search and the presenter's menu"] },
    { n: "01", title: "Network today", doc: "page-hotel-today", also: [], learn: ["The executive home page, live", "Major incidents and the Microsoft Cloud services", "Every figure traced to its source"] },
    { n: "02", title: "AI Orchestrator", doc: "orchestrator", also: ["tut-orchestrator", "v2-overview"], learn: ["Ask anything, then get it done", "A plan with agents, people and partners", "Within your own permissions"] },
    { n: "03", title: "AI command", doc: "page-ai-command", also: ["v4-command", "missions"], learn: ["Mission control for the agents", "What waits for a person", "Every operation as it happens"] },
    { n: "04", title: "AI workforce", doc: "page-workforce", also: ["agents", "v3-learning", "v3-mesh", "agent-studio"], learn: ["Agents and people together", "Each agent's complete file", "What the agents have learned"] },
    { n: "05", title: "Foresight", doc: "v4-foresight", also: [], learn: ["What is likely to happen, and why", "What it would cost", "The next best action"] },
    { n: "06", title: "Decision Room", doc: "v3-decisions", also: [], learn: ["Evidence and costed options from the agents", "The agents argue their options", "A person decides"] },
    { n: "07", title: "Human in the loop", doc: "page-humanloop", also: ["controls"], learn: ["Every task reaches a named person", "The escalation ladder", "Nothing waits unseen"] },
    { n: "08", title: "Integration Hub", doc: "page-integrations", also: ["v4-integrations", "copilot", "copilot-steps", "signals", "teams"], learn: ["Copilot and partners' AI agents", "Business systems on open standards", "MCP, A2A and TM Forum APIs"] },
    { n: "09", title: "Guardrails", doc: "v3-guardrails", also: ["responsible-ai"], learn: ["The rules every agent obeys, in plain words", "Ask a person, deny or redact", "One switch pauses every agent"] },
    { n: "10", title: "3D Digital Twin", doc: "v4-twin", also: ["network-twin", "tut-twin"], learn: ["The core exchange and its district, live", "72 hours ahead", "A sandbox to rehearse a response"] },
    { n: "11", title: "Live Operations", doc: "v4-maps", also: ["page-live-hotel"], learn: ["The national network in 3D on Azure Maps", "Simulate a fault", "Agents act on it"] },
    { n: "12", title: "Operations center", doc: "page-operations", also: ["v3-goals"], learn: ["What each agent did", "The value it created", "Every mission from trigger to completion"] },
    { n: "13", title: "Scenarios", doc: "page-scenarios", also: ["tut-frontier"], learn: ["The story library", "Rehearsed by AI or live", "Showcase stories on any channel"] },
    { n: "14", title: "Live studio", doc: "page-studio", also: ["channels", "trace", "tut-ac"], learn: ["Live conversations on stage", "The walk-up avatar and AI phone calls", "Every word and action as it happens"] },
    { n: "15", title: "Messages", doc: "page-messages", also: ["exchange"], learn: ["Email from the organisation's mailbox", "Two-way WhatsApp and SMS", "Every message the agents send and answer"] },
    { n: "16", title: "Conversations", doc: "page-conversations", also: [], learn: ["Every call and chat, recorded", "Transcribed and summarised by AI", "The organisation's memory"] },
    { n: "17", title: "CRM", doc: "page-crm", also: ["dynamics", "v3-qnbn-b2b"], learn: ["Dynamics 365 inside the console", "Clients, services and orders", "Every fault on the clock, live from Dataverse"] },
    { n: "18", title: "Fabric", doc: "page-fabric", also: ["fabric", "tut-report", "v3-visual-answers"], learn: ["The Eventhouse: history and live stream", "KQL and the Real-Time hub", "Reports, and reports built with AI"] },
    { n: "19", title: "Designer", doc: "page-designer", also: ["designer-ref", "tut-designer", "v3-designer-data"], learn: ["Processes without code", "On the business's own data in Dynamics 365", "An AI studio to design, review and rehearse"] },
    { n: "20", title: "Platform", doc: "page-platform", also: ["editions", "tut-edition", "agent365-steps", "agent365-path", "ai-services", "stack"], learn: ["The business case and the live architecture", "Autonomy, industries and trust", "Microsoft's cloud, Teams, Copilot and Agent 365"] },
    { n: "21", title: "Documentation", doc: "tut-ac", also: ["glossary"], learn: ["The product manual, inside the product", "Tutorials, step by step", "The full reference, searchable"] },
    { n: "22", title: "Deployment", doc: "page-deploy", also: ["deploy", "configure", "setup-scripts", "preflight", "test-copy", "troubleshooting"], learn: ["Deployed privately in your own tenant", "Ten steps, then set up in Admin", "Any industry"] },
    { n: "23", title: "Access management", doc: "page-access", also: ["identity", "who-may-act", "rbac-steps", "tut-access", "ciso"], learn: ["People from Microsoft Entra ID", "Roles and limits", "Every AI agent's own permissions"] },
    { n: "24", title: "Admin", doc: "page-admin", also: ["branding"], learn: ["The whole look and language, without code", "The agents' pictures and the logos", "The knowledge sources"] },
    { n: "25", title: "About", doc: "page-about", also: ["demo-day"], learn: ["The presenter's guide", "The storyline and every workflow", "The architecture"] },
    { n: "26", title: "The whole story", doc: "wrap-up", also: ["faq"], learn: ["Agents do the work", "People decide", "Every step on record"] },
  ].map((c, i) => ({ ...c, t: [0, 155.5, 395.7, 703.3, 854.3, 1081.7, 1288.1, 1452.2, 1609.6, 1843, 2002.8, 2229.5, 2419.6, 2572.9, 2701.3, 2982.7, 3113.3, 3195.9, 3327.8, 3469.2, 3818.2, 3977.2, 4065.7, 4152.7, 4298.4, 4457.6, 4490.1][i], thumb: `/docs/walkthrough-${c.n}.webp` })),
};

/** "m:ss" (or "h:mm:ss") for a time in seconds. */
export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** The chapter playing at a time. */
export const chapterAt = (t) => FILM.chapters.findLast((c) => t >= c.t) ?? FILM.chapters[0];

/** Where the film covers a documentation section (the start of its chapter), or null when no chapter does. */
export function sectionAt(id) {
  const chapter = FILM.chapters.find((c) => c.doc === id) ?? FILM.chapters.find((c) => c.also.includes(id));
  return chapter ? chapter.t : null;
}
