import { access, addRules } from "../access.js";
import { config } from "../config.js";
import { AGENTS } from "../personas.js";
import { secretSource } from "../secrets.js";
import { teams } from "../teams.js";
import { agentInTeams, deployedBot, teamsApprovals } from "../teams-settings.js";
import { botSignIn, catalogCheck, checkBot, endpointCommand, expectedEndpoint, fixEndpoint, lastCheck } from "../teams-setup.js";

/**
 * Admin › Microsoft Teams, above its settings: how the bot stands (its app ID, how it signs in, whether its secret is set
 * and where from, the app (Key Vault) or the deployment: never the secret itself), the messaging endpoint to set on the Azure Bot, "Check the bot" (a token
 * from the Bot Framework and the Azure Bot resource read with the app's identity) and putting its endpoint right, the
 * Teams app package and whether it is in the organisation's catalog, the teams and channels approval cards can go to,
 * the AI agents, and a test card to the Global Administrator. Every route is the Global Administrator's alone.
 */

addRules({
  changing: [
    ["POST", /^\/api\/teams-setup\/(check|catalog|test-card)$/, "integrations.manage", "Microsoft Teams: check the bot, look for the app in the organisation's catalog, send yourself a test card"],
    ["POST", /^\/api\/teams-setup\/endpoint$/, "*", "Microsoft Teams: point the Azure Bot's messaging endpoint at this app"],
  ],
  reads: [[/^\/api\/teams-setup(\/.*)?$/, "integrations.manage", "Microsoft Teams: the bot's setup, the Teams app, and the teams and channels the app is in"]],
});

// Test cards are few: three to each person in ten minutes.
const TESTS = { max: 3, windowMs: 10 * 60_000 };
const tests = new Map();
const ICONS = new Set(["color.png", "outline.png"]);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

function takeTest(key) {
  const now = Date.now();
  const recent = (tests.get(key) ?? []).filter((at) => now - at < TESTS.windowMs);
  if (recent.length >= TESTS.max) throw bad(`${TESTS.max} test cards in ten minutes: try again in a few minutes`, 429);
  tests.set(key, [...recent, now]);
}

/** Everything Admin › Microsoft Teams shows above its settings, for the Global Administrator `identity`. */
export function setupView(identity) {
  const t = config.teams;
  const how = botSignIn();
  const pkg = teams.appPackage();
  const approvals = teamsApprovals.get();
  const channel = teams.approvalChannel(approvals);
  return {
    enabled: teams.enabled,
    hosted: config.hosted,
    test: t.test,
    bot: {
      appId: t.botId || null,
      name: t.botName,
      tenantId: t.tenantId || null,
      resourceId: t.resourceId || null,
      signIn: { kind: how.kind, label: how.label, detail: how.detail, secret: how.kind === "secret" ? { name: "TEAMS_BOT_SECRET", present: how.secret, source: secretSource("TEAMS_BOT_SECRET") } : null },
      appClientId: process.env.AZURE_CLIENT_ID?.trim() || null,
      endpoint: expectedEndpoint(),
      command: endpointCommand(t.resourceId),
      deployed: deployedBot(),
    },
    check: lastCheck(),
    app: {
      id: teams.appId,
      version: pkg.manifest.version,
      fileName: pkg.fileName,
      name: pkg.manifest.name,
      description: pkg.manifest.description,
      developer: pkg.manifest.developer,
      validDomains: pkg.manifest.validDomains,
      botId: pkg.manifest.bots?.[0]?.botId ?? null,
      manifestVersion: pkg.manifest.manifestVersion,
      download: "/api/teams/app-package",
    },
    approvals: { deliver: approvals.deliver, channel: approvals.deliver === "personal" ? null : channel.ok ? { ok: true, name: channel.name } : { ok: false, reason: channel.reason }, teams: teams.teamsWithApp() },
    agents: Object.values(AGENTS).map((a) => ({ key: a.key, name: a.name, title: a.title, inTeams: agentInTeams(a.key) })),
    me: { name: identity?.name ?? null, hasChat: Boolean(identity && teams.hasApp({ id: identity.id, upn: identity.upn })), chatLink: t.botId ? `https://teams.microsoft.com/l/chat/0/0?users=28:${encodeURIComponent(t.botId)}&message=help` : null },
  };
}

export default function register(app, { adminRoute }) {
  app.get("/api/teams-setup", (req, res) => res.set("Cache-Control", "no-store").json(setupView(req.identity ?? access.identity(req))));
  // The package's icons, to see them before uploading.
  app.get("/api/teams-setup/icons/:file", (req, res) => {
    if (!ICONS.has(req.params.file)) return res.status(404).end();
    const { icons } = teams.appPackage();
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).type("png").send(req.params.file === "color.png" ? icons.color : icons.outline);
  });
  // A team's channels, for the approval cards' channel: the app must be in the team.
  app.get("/api/teams-setup/channels", adminRoute((req) => teams.channelsOf(String(req.query.team ?? "").slice(0, 160))));
  app.post("/api/teams-setup/check", adminRoute(() => checkBot()));
  app.post(
    "/api/teams-setup/endpoint",
    adminRoute(async (_req, identity) => {
      const result = await fixEndpoint();
      if (result.changed) access.audit(identity, { category: "integration", action: "Pointed the Azure Bot's messaging endpoint at this app", target: "Microsoft Teams", detail: `${result.was ?? "none"} → ${result.endpoint}` });
      return result;
    }),
  );
  app.post(
    "/api/teams-setup/catalog",
    adminRoute(() => {
      const pkg = teams.appPackage();
      return catalogCheck({ appId: teams.appId, name: pkg.manifest.name.short, version: pkg.manifest.version });
    }),
  );
  app.post(
    "/api/teams-setup/test-card",
    adminRoute(async (_req, identity) => {
      takeTest(identity.id ?? identity.upn ?? "someone");
      const result = await teams.sendTestCardTo({ id: identity.id ?? null, upn: identity.upn ?? null, name: identity.name });
      if (result.sent) access.audit(identity, { category: "integration", action: "Sent themselves a test card in Microsoft Teams", target: "Microsoft Teams", detail: config.teams.botName });
      return result;
    }),
  );
}
