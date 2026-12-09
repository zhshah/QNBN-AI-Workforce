// What the Deployment page says (Deployment.jsx): how the platform is deployed in an organisation's own Azure tenant,
// privately, and then set up in Admin. Every command, parameter and size is the repository's own
// (the kit in Deployment/, scripts/deploy-enterprise.ps1, infra/*.bicep); `code` runs in a text are shown as code.

/** The page's sections, in order (the bar under the hero jumps to each). */
export const SECTIONS = [
  { id: "topology", label: "Topology" },
  { id: "prerequisites", label: "Prerequisites" },
  { id: "steps", label: "Deploy" },
  { id: "resources", label: "Resources" },
  { id: "settings", label: "Settings" },
  { id: "configure", label: "Configure in the app" },
  { id: "security", label: "Security" },
  { id: "operate", label: "Operate" },
  { id: "paths", label: "Other ways" },
  { id: "industry", label: "Any industry" },
];

/** The hero's four facts. */
export const FACTS = [
  { id: "tenant", label: "Where", value: "Your tenant", text: "A subscription in the Microsoft Entra tenant of your Microsoft 365" },
  { id: "private", label: "Network", value: "Private", text: "The console on your network only; data and AI services on private endpoints" },
  { id: "published", label: "Published", value: "Service paths only", text: "What other services and outside parties call, through Azure Front Door Premium with a firewall" },
  { id: "admin", label: "Set up", value: "In Admin", text: "By Global Administrators: no code change, no redeployment" },
];

/** What Azure Front Door publishes, and nothing else (the app's sign-in gate and Container Apps authentication leave these open). */
export const PUBLISHED = [
  { path: "/api/acs/callbacks", who: "Azure Communication Services", what: "Call events, signed by Communication Services", when: "Calls" },
  { path: "/ws/acs-media", who: "Azure Communication Services", what: "The calls' audio over a WebSocket, signed", when: "Calls" },
  { path: "/api/teams/messages", who: "Microsoft Teams", what: "Messages to the bot, with Bot Framework tokens", when: "Teams" },
  { path: "/api/teams/assets/*, /brand-assets/*", who: "Teams clients", what: "The pictures on the cards: the agents' portraits, and the logos and pictures uploaded in Admin", when: "Teams" },
  { path: "/api/public/alerts/*", who: "Monitoring tools outside your network", what: "Alert webhooks, each with its source's token", when: "Tools in the cloud" },
  { path: "/api/public/party/*", who: "Customers, partners and suppliers", what: "Party update links, with random expiring tokens", when: "Cases with outside parties" },
  { path: "/api/whatsapp/infobip, /api/sms/infobip", who: "Infobip", what: "Webhooks with Infobip's token", when: "Only with Infobip" },
  { path: "/mcp, /a2a, /.well-known/*", who: "Microsoft 365 Copilot, Copilot Studio, partners' agents", what: "With their sign-in or a connector key", when: "Only when they call from outside" },
  { path: "/api/signals/*", who: "Connected systems outside your network", what: "Signals, with a connector key", when: "Only when they call from outside" },
  { path: "/tmf-api, /tmf-api/*", who: "An operator's OSS/BSS outside your network", what: "TM Forum Open APIs, with a connector key", when: "Only with TM Forum" },
];

/** The private endpoints in subnet B, and who creates each one. */
export const ENDPOINTS = [
  { name: "Azure AI Services", group: "account", by: "The kit, for the account in Sweden Central" },
  { name: "Azure AI Search", group: "searchService", by: "The kit" },
  { name: "Azure SQL Database", group: "sqlServer", by: "The kit" },
  { name: "Storage: the data share and the queues", group: "file, queue", by: "The kit" },
  { name: "Container Registry (Premium)", group: "registry", by: "The kit" },
  { name: "Key Vault", group: "vault", by: "The kit" },
];

/** What to have ready before the deployment day. */
export const PREREQUISITES = [
  {
    id: "licences",
    title: "Licences and subscription",
    items: [
      { text: "A paid Azure subscription (EA, MCA or CSP) in the same Microsoft Entra tenant as your Microsoft 365.", who: "Azure team" },
      { text: "Its billing country: Azure Communication Services sells US phone numbers only to subscriptions billed in eligible countries.", who: "Azure team" },
      { text: "GitHub Copilot Enterprise (or higher) for the engineer who deploys and customises it. It needs GitHub Enterprise Cloud, with a private repository in your GitHub organisation for the source code.", who: "GitHub owner" },
      { text: "AI model quota in Sweden Central, Data Zone Standard: `gpt-5.6-luna` 150K tokens per minute and `text-embedding-3-small` 120K. The list shows them once `Microsoft.CognitiveServices` is registered on the subscription. Not needed for the models your own resource serves (below).", who: "Azure team" },
      { text: "Optional: your own Azure OpenAI resource with provisioned throughput (PTU) for `gpt-5.6-luna` in Sweden Central: its resource ID and deployment names (`AI.ExistingResourceId`), and a private endpoint your network resolves. The engineer needs Role Based Access Control Administrator on it, or its owner gives the app's identity Cognitive Services OpenAI User. Until it exists, the kit creates the models.", who: "Azure team" },
      { text: "Quota for the Production size: 8 Azure SQL vCores (Business Critical) and one Azure AI Search S1 service in West Europe, and 16 Microsoft Fabric capacity units (F16) in the Fabric capacity's region (`Azure.FabricLocation`, West Europe by default). Fabric quota is often 0 until requested (Azure portal: Quotas, Microsoft Fabric). The preflight checks all three. The two D16 nodes use 32 General Purpose cores of the Container Apps environment's quota.", who: "Azure team" },
      { text: "Region capacity in West Europe: some subscriptions may not create Azure SQL there (the preflight checks it) and Azure AI Search can lack capacity at times. Ask Microsoft support to allow them, or run them in Sweden Central (`Azure.SqlLocation`, `Azure.SearchLocation`) with their private endpoints in West Europe.", who: "Azure team" },
    ],
    code: { lang: "Azure CLI", text: "az cognitiveservices usage list --location swedencentral --output table" },
  },
  {
    id: "network",
    title: "Network",
    items: [
      { text: "A VNet in West Europe, peered to your hub, with DNS that resolves the private DNS zones below.", who: "Network team" },
      { text: "96 free addresses for two new subnets (one free /25 covers both).", who: "Network team" },
      { text: "Subnet A, /27: dedicated to Azure Container Apps and delegated to `Microsoft.App/environments`, with outbound traffic through your firewall.", who: "Network team" },
      { text: "Subnet B, /26: shared by every private endpoint.", who: "Network team" },
      { text: "The resource ID of the VNet your DNS resolver uses (`Network.DnsResolverVNetId`): the deployment links the zones to it, including the Container Apps environment's own zone, so people reach the console's private address.", who: "Network team" },
      { text: "A jump host in the VNet (Windows 10 or 11, Pro or Enterprise), reached through Bastion or VPN: VS Code with GitHub Copilot, Git, Azure CLI and PowerShell 7, and **Docker Desktop, installed and running** (it builds the image and pushes it to the private registry; its licence is paid for larger organisations), with internet access to Azure, GitHub and GitHub Copilot, PyPI, npm and Docker Hub (the guide lists the addresses). `Deployment/Setup-DevMachine.ps1` installs the tools and checks them.", who: "Infrastructure team" },
    ],
  },
  {
    id: "access",
    title: "Access for the engineer",
    items: [
      { text: "Owner on the solution's resource group, or Contributor and Role Based Access Control Administrator.", who: "Azure team" },
      { text: "Network Contributor on the VNet, and on the DNS resolver's VNet (the zones' links).", who: "Network team" },
      { text: "Private DNS Zone Contributor on the private DNS zones' resource group.", who: "Network team" },
    ],
  },
  {
    id: "policy",
    title: "Subscription and Azure Policy",
    items: [
      { text: "Resource providers: Microsoft.App, ContainerRegistry, CognitiveServices, Search, Sql, Storage, Communication, EventGrid, ManagedIdentity, OperationalInsights, Insights, BotService, Network, KeyVault, Maps, RecoveryServices, Fabric and Cdn. The deployment registers them when the engineer may (Owner or Contributor on the subscription); otherwise the subscription owner registers them first.", who: "Subscription owner" },
      { text: "Azure Policy allows the West Europe, Sweden Central and global locations; Azure Front Door; the managed resource group Container Apps creates (it holds a Microsoft-managed IP used for platform management only); and the solution's storage accounts accepting Azure Event Grid and Azure Backup as trusted Microsoft services (incoming calls and messages, the data share's backup). Ask for exemptions where a policy denies one of them.", who: "Governance team" },
    ],
    code: { lang: "PowerShell 7", text: 'foreach ($ns in "Microsoft.App", "Microsoft.ContainerRegistry", "Microsoft.CognitiveServices", "Microsoft.Search", "Microsoft.Sql", "Microsoft.Storage", "Microsoft.Communication", "Microsoft.EventGrid", "Microsoft.ManagedIdentity", "Microsoft.OperationalInsights", "Microsoft.Insights", "Microsoft.BotService", "Microsoft.Network", "Microsoft.KeyVault", "Microsoft.Maps", "Microsoft.RecoveryServices", "Microsoft.Fabric", "Microsoft.Cdn") { az provider register --namespace $ns --wait }' },
  },
  {
    id: "people",
    title: "Administrators on the deployment day",
    items: [
      { text: "An Application Administrator: the app registration people sign in with, and the organisation's consent for signing in.", who: "Microsoft Entra" },
      { text: "A Privileged Role Administrator (or Global Administrator): read-only directory access for the app's identity (Access management).", who: "Microsoft Entra" },
      { text: "An Exchange administrator: the agents' shared mailbox, and access to that mailbox only (an administrative unit whose only member is the mailbox).", who: "Exchange Online" },
      { text: "Teams, Dynamics 365 or Fabric administrators for the integrations included at go-live.", who: "Microsoft 365" },
    ],
  },
];

/** The private DNS zones the VNet resolves; `script` marks those deploy-enterprise.ps1 reuses or creates. */
export const DNS_ZONES = [
  { zone: "privatelink.cognitiveservices.azure.com", script: true },
  { zone: "privatelink.openai.azure.com", script: true },
  { zone: "privatelink.services.ai.azure.com", script: true },
  { zone: "privatelink.search.windows.net", script: true },
  { zone: "privatelink.database.windows.net", script: true },
  { zone: "privatelink.file.core.windows.net", script: true },
  { zone: "privatelink.queue.core.windows.net", script: true },
  { zone: "privatelink.azurecr.io", script: true },
  { zone: "privatelink.vaultcore.azure.net", script: true },
];

/** Outbound from subnet A, through your firewall. */
export const OUTBOUND = [
  { group: "Container Apps platform", hosts: ["mcr.microsoft.com", "*.data.mcr.microsoft.com", "packages.aks.azure.com", "acs-mirror.azureedge.net"] },
  { group: "Microsoft Entra ID", hosts: ["login.microsoftonline.com", "*.login.microsoftonline.com", "login.microsoft.com", "*.login.microsoft.com", "*.identity.azure.net"] },
  { group: "Azure Resource Manager", hosts: ["management.azure.com"] },
  { group: "Communication Services", hosts: ["*.communication.azure.com"] },
  { group: "Microsoft Graph", hosts: ["graph.microsoft.com"] },
  { group: "Microsoft Teams", hosts: ["*.botframework.com", "smba.trafficmanager.net"] },
  { group: "Azure Maps and prices", hosts: ["atlas.microsoft.com", "prices.azure.com"] },
  { group: "Dynamics 365 and Fabric", hosts: ["*.dynamics.com", "*.kusto.fabric.microsoft.com"] },
];

/** Hosts the app also calls, for the features named. */
export const OUTBOUND_ALSO = [
  { host: "<registry>.azurecr.io, *.blob.core.windows.net", why: "Image pulls only when Network.PrivateRegistry is $false (a Basic registry without a private endpoint)" },
  { host: "Organisations' websites", why: "Admin › Organisation logos reads each organisation's logo from its website; without them, upload the logos there (initials show meanwhile)" },
  { host: "Your own systems' addresses", why: "Connections, outbound webhooks, web knowledge sources, partners' agents and TM Forum listeners, as you add them" },
];

/** The deployment, step by step: the kit in Deployment/, run by GitHub Copilot from the jump host. */
export const STEPS = [
  {
    id: "jump-host",
    title: "Open the repository on the jump host, with GitHub Copilot",
    who: "Your engineer",
    text: "Clone your organisation's private copy of the repository on the jump host and open it in VS Code. In Copilot Chat, choose the Autopilot mode and Allow all permissions, then run `/deploy-ai-workforce-unattended` (or paste the prompt of the guide's Simple deployment): Copilot follows `Deployment/copilot-unattended-deployment.md` with `Deployment/copilot-deployment-instructions.md`, runs the kit's tested scripts one phase at a time on its own, reads each result and stops only where a person must act. `/deploy-ai-workforce` is the guided way, where Copilot waits for your go at each gate. The guide, `Deployment/README.md`, lists what to arrange first and what to set up in the app afterwards.",
    blocks: [{ lang: "PowerShell 7", code: "git clone https://github.com/<your-organisation>/<repository>.git\ncd <repository>\naz login --tenant <tenant-id>\naz account set --subscription <subscription-id>\ncode ." }],
  },
  {
    id: "parameters",
    title: "Describe the deployment once, then check it",
    who: "Your engineer, with the Azure, network and Entra teams",
    text: "Every value is in `Deployment/deployment.parameters.psd1`: the subscription, the names, the VNet and subnets, the hub's DNS zones and the resolver's VNet, your own model resource if you have one, the first administrators and what Front Door publishes. The sizes are fixed, so nothing asks for one. A value left in angle brackets stops everything, so nothing is guessed. The validator checks the file offline; the preflight checks Azure read-only (tools, rights with groups and inherited roles, providers, the VNet and both subnets, the zones, model quota or your model resource, availability zones and size quota, names and Azure Policy), with an owner and a fix for each problem.",
    blocks: [{ lang: "PowerShell 7", code: "./Deployment/scripts/Test-DeploymentParameters.ps1\n./Deployment/scripts/Test-AzurePrerequisites.ps1" }],
  },
  {
    id: "sign-in-app",
    title: "Register the app people sign in with",
    who: "Application Administrator",
    text: "A single-tenant app registration with ID tokens and the organisation's consent for signing in: Container Apps authentication signs people in with it from the app's own sign-in page. The deployment adds its redirect URI, `https://<the console's address>/.auth/login/aad/callback`.",
    blocks: [{ lang: "PowerShell 7", code: "./Deployment/scripts/New-SignInAppRegistration.ps1 -WhatIf\n./Deployment/scripts/New-SignInAppRegistration.ps1" }],
    notes: ["Without the right to create it, an Application Administrator creates it, and its client ID goes in `SignIn.ClientId` with `SignIn.CreateAppRegistration = $false`."],
  },
  {
    id: "preview",
    title: "Preview, then deploy",
    who: "Your engineer",
    text: "`-Mode Plan` prints the plan and every command without reading Azure; `-Mode WhatIf` runs Azure Resource Manager what-if, changing nothing; `-Mode Deploy` deploys in 30 to 50 minutes: providers, subnets, the private DNS zones and their links, `infra/app.bicep`, the image (built with Docker on the jump host and pushed to the private registry), the rollout, the environment's private DNS record and the sign-in redirect URI. Every run is safe to repeat.",
    blocks: [
      { lang: "PowerShell 7", code: "./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Plan\n./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode WhatIf\n./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy" },
      {
        title: "What the kit runs: scripts/deploy-enterprise.ps1, with the parameter file's values",
        lang: "PowerShell 7",
        collapsed: true,
        code: [
          "$deploy = @{",
          '  SubscriptionId                  = "<subscription-id>"',
          '  ResourceGroupName               = "<rg-ai-workforce>"',
          '  Location                        = "westeurope"',
          '  AiLocation                      = "swedencentral"',
          '  Tags                            = @{ Owner = "<team>"; CostCenter = "<cost-center>" }',
          '  DeploymentMode                  = "Private"',
          '  IngressMode                     = "Internal"',
          '  VNetResourceGroupName           = "<vnet-resource-group>"',
          '  VNetName                        = "<vnet>"',
          '  SubnetName                      = "snet-ai-workforce-app"',
          '  PrivateEndpointSubnetName       = "snet-ai-workforce-pe"',
          '  PrivateDnsZoneSubscriptionId    = "<hub-subscription-id>"',
          '  PrivateDnsZoneResourceGroupName = "<private-dns-resource-group>"',
          "  SkipPrivateDnsZoneLinks         = $true",
          '  DnsLinkVNetId                   = "<dns-resolver-vnet-resource-id>"',
          "  DisablePublicNetworkAccess      = $true",
          "  PrivateRegistry                 = $true",
          "  CreateKeyVault                  = $true",
          '  Sizing                          = "Production"',
          "  FabricCapacity                  = $true",
          '  ModelDeploymentType             = "DataZoneStandard"',
          '  EntraAppClientId                = "<sign-in-app-client-id>"',
          "  RequireSignIn                   = $true",
          '  GlobalAdmins                    = @("<first-admin@your-domain>", "<second-admin@your-domain>")',
          '  AlertEmails                     = @("<noc@your-domain>")',
          '  IndustryEdition                 = "telecom"',
          "  DisableDemoTools                = $true",
          "  EnableTeams                     = $true",
          "}",
          "./scripts/deploy-enterprise.ps1 @deploy -PlanOnly",
          "# After Deploy-FrontDoor.ps1, every infrastructure run also passes CallbackHostName = <Front Door's endpoint name>",
        ].join("\n"),
      },
    ],
    params: [
      ["Azure.Location, Azure.AiLocation", "Every regional resource in West Europe; Azure AI Services and its two model deployments in Sweden Central, where Voice Live's realtime models are, with its private endpoint in subnet B in West Europe."],
      ["Azure.SearchLocation, Azure.SqlLocation", "Empty: West Europe. Sweden Central when West Europe can't provide AI Search or Azure SQL for the subscription at the time; their private endpoints stay in West Europe."],
      ["Network.Ingress", "`Internal`: the app has a private IP only; the deployment creates the environment's private DNS zone and its wildcard record."],
      ["Network.PrivateDnsZoneResourceGroupName, Network.DnsResolverVNetId", "The hub's privatelink zones are reused (or created there) and linked to the resolver's VNet, with the environment's own zone."],
      ["Network.PrivateRegistry", "A Premium registry with a private endpoint; the image is built on the jump host."],
      ["AI.ExistingResourceId, AI.ExistingChatDeployment, AI.ExistingEmbeddingDeployment", "Optional: your own Azure OpenAI or Foundry resource for the models, for example provisioned throughput (PTU) in Sweden Central. The kit points the app at its deployments (`CHAT_ENDPOINT`, `EMBEDDING_ENDPOINT`) and gives the app's identity Cognitive Services OpenAI User there. Empty: the kit creates the models, Data Zone Standard."],
      ["Services.FabricCapacity, Azure.FabricLocation", "A Microsoft Fabric F16 capacity administered by the first administrators, in West Europe or the region where the subscription has Fabric quota."],
      ["SignIn.RequireSignIn, SignIn.GlobalAdmins", "Sign-in in front of everything (`AUTH_SIGN_IN=required`), everyone acting with their own roles (`ACCESS_REQUIRE_SIGN_IN=on`), and the first administrators (`ACCESS_ADMINS`) until someone is given Global Administrator in Access management."],
      ["Publishing.PublicHostName", "Empty by default: the console keeps its private Container Apps address and Front Door its own name. A custom domain needs a certificate from a public CA."],
      ["Customer.IndustryEdition", "The edition a new deployment starts in (`INDUSTRY_EDITION`); industry changes stay locked."],
      ["Services.DisableDemoTools", "No showcase, booth page, network simulator or autopilot (`DEMO_TOOLS=off`)."],
    ],
    callout: {
      tone: "warn",
      title: "Azure AI Services' region",
      text: "Voice Live's realtime models are not offered in West Europe, so Azure AI Services is created in Sweden Central with its chat and embedding deployments (Data Zone Standard keeps processing in the EU data zone) and its private endpoint in subnet B in West Europe. The models need quota in Sweden Central, unless they come from your own resource (provisioned throughput).",
    },
  },
  {
    id: "ai",
    title: "Check Azure AI Services in Sweden Central",
    who: "Your engineer",
    text: "The deployment created the account the agents speak, write and search with: the two models, a private endpoint in subnet B registered in the three AI zones, local keys off and the app's identity as its only user. The app is already pointed at it.",
    blocks: [
      {
        lang: "Azure CLI",
        code: [
          'az cognitiveservices account show --name <ai-name> --resource-group <rg> --query "{region:location, publicAccess:properties.publicNetworkAccess, localAuthOff:properties.disableLocalAuth}"',
          'az cognitiveservices account deployment list --name <ai-name> --resource-group <rg> --query "[].{name:name, model:properties.model.name, sku:sku.name, capacity:sku.capacity}" --output table',
        ].join("\n"),
      },
    ],
    notes: ["Then in the console: Admin › AI control center › Models (test the text model, embeddings and Document Intelligence) and Admin › Communications › Voice calls (test Voice Live with `gpt-realtime-1.5`)."],
  },
  {
    id: "front-door",
    title: "Publish the callbacks through Azure Front Door Premium",
    who: "Your engineer",
    text: "Front Door Premium, with a web application firewall in Prevention mode, publishes only the paths other services call, over Private Link to the environment (sub-resource `managedEnvironments`). By default it uses its own name, `<endpoint>-<hash>.<zone>.azurefd.net`, with Microsoft's certificate: no custom domain, certificate or public DNS record. The script approves the private link, gives the app that name as its callback address (`CALLBACK_HOSTNAME`; people keep the console's private address), points the Teams bot at it, then proves through Front Door that a published path reaches the app and the console does not.",
    list: [
      "Origin: the app's own name over Private Link, sent as the Host header; one HTTPS-only route with the published paths, no caching.",
      "Front Door's configuration takes up to 20 minutes to reach every edge: the script keeps trying the smoke test meanwhile.",
      "With a custom domain instead (`Publishing.PublicHostName`): one name for people and callbacks, with your certificate on the container app, a public CNAME to Front Door, TXT `_dnsauth` and `asuid` records, and an internal A record to the environment's IP.",
    ],
    blocks: [
      { lang: "PowerShell 7", code: "./Deployment/scripts/Deploy-FrontDoor.ps1 -WhatIf\n./Deployment/scripts/Deploy-FrontDoor.ps1" },
      {
        title: "With a custom domain: bind it to the app with your certificate",
        lang: "PowerShell 7",
        collapsed: true,
        code: "./Deployment/scripts/Set-WorkforceCustomDomain.ps1 -PfxPassword (Read-Host -AsSecureString 'Certificate password')",
      },
      {
        title: "What infra/front-door.bicep creates, by hand",
        lang: "Azure CLI",
        collapsed: true,
        code: [
          "az afd profile create --resource-group <rg> --profile-name afd-ai-workforce --sku Premium_AzureFrontDoor",
          "az afd endpoint create --resource-group <rg> --profile-name afd-ai-workforce --endpoint-name ai-workforce --enabled-state Enabled",
          "az afd origin-group create --resource-group <rg> --profile-name afd-ai-workforce --origin-group-name app --probe-request-type GET --probe-protocol Https --probe-path /robots.txt --probe-interval-in-seconds 100 --sample-size 4 --successful-samples-required 3 --additional-latency-in-milliseconds 50",
          "az afd origin create --resource-group <rg> --profile-name afd-ai-workforce --origin-group-name app --origin-name app --host-name <app>.<environment-default-domain> --origin-host-header <app>.<environment-default-domain> --priority 1 --weight 1000 --enabled-state Enabled --http-port 80 --https-port 443 --shared-private-link-resource \"{private-link:{id:<environment-resource-id>},group-id:managedEnvironments,private-link-location:westeurope,request-message:'AI Workforce callbacks'}\"",
          'az afd route create --resource-group <rg> --profile-name afd-ai-workforce --endpoint-name ai-workforce --route-name callbacks --origin-group app --supported-protocols Https --https-redirect Disabled --forwarding-protocol HttpsOnly --link-to-default-domain Enabled --patterns-to-match /api/acs/callbacks /ws/acs-media /api/teams/messages "/api/teams/assets/*" "/brand-assets/*" "/api/public/*"',
          "az network private-endpoint-connection list --id <environment-resource-id> --output table",
          'az network private-endpoint-connection approve --id <connection-id> --description "Azure Front Door"',
          "az containerapp update --resource-group <rg> --name <app> --set-env-vars CALLBACK_HOSTNAME=<endpoint-host-name>",
          "az bot update --resource-group <rg> --name <bot> --endpoint https://<endpoint-host-name>/api/teams/messages",
        ].join("\n"),
      },
    ],
    notes: ["Add Infobip's, Copilot's, signals' or TM Forum's paths only when they are used (`Publishing.Publish*`, then run the script again). Any other path matches no route and is refused: the console itself is never published."],
  },
  {
    id: "grants",
    title: "Grant the directory and the mailbox",
    who: "Privileged Role and Exchange administrators",
    text: "Read-only directory access lets Access management read users, groups and memberships; the mail grant lets the agents send and read in their shared mailbox and no other (Exchange RBAC for Applications, scoped to an administrative unit whose only member is that mailbox). The script checks what is granted, grants what the signed-in account may, and prints the exact command for the administrator who must run the rest.",
    blocks: [
      { lang: "PowerShell 7", code: "./Deployment/scripts/Grant-WorkforceAccess.ps1 -WhatIf\n./Deployment/scripts/Grant-WorkforceAccess.ps1" },
      {
        title: "Or by hand, with the deployment's identity",
        lang: "PowerShell 7",
        collapsed: true,
        code: [
          "pwsh scripts/graph-directory-grant.ps1 -TenantId <tenant-id> -ServicePrincipalObjectId <app-identity-principal-id> -AppUrl https://<console>",
          "pwsh scripts/m365-mail-grant.ps1 -Mailbox <agents@your-domain> -AppId <app-identity-client-id> -ServicePrincipalObjectId <app-identity-principal-id> -AdministrativeUnitId <administrative-unit-id> -DisplayName '<identity> (<product>)'",
        ].join("\n"),
      },
    ],
    notes: ["Both scripts default to the reference tenant: always pass your own IDs. The deployment's outputs give the identity's IDs (`MANAGED_IDENTITY_CLIENT_ID`, `MANAGED_IDENTITY_PRINCIPAL_ID`)."],
  },
  {
    id: "secrets",
    title: "Check the Key Vault for the integrations' keys",
    who: "A first administrator",
    text: "Only systems outside Azure need a key: Infobip, Messaging Connect, a Teams bot that signs in as an app registration, a connected system (ServiceNow, SAP, a billing API), an outbound webhook, the Agent Mesh or Agent 365. Global Administrators set each one in Admin, write-only, and the app keeps it in the Key Vault the deployment created (RBAC, purge protection, a private endpoint in subnet B; the app's identity is Key Vault Secrets Officer on it). Admin › Data & storage › Key Vault › **Check access** confirms it.",
    blocks: [
      {
        title: "Or keep a key in the deployment instead (a container app secret from Key Vault)",
        lang: "Azure CLI",
        collapsed: true,
        code: [
          'az containerapp secret set --resource-group <rg> --name <app> --secrets "connection-servicenow=keyvaultref:https://<vault>.vault.azure.net/secrets/servicenow-api-key,identityref:<app-identity-resource-id>"',
          'az containerapp update --resource-group <rg> --name <app> --set-env-vars "CONNECTION_SERVICENOW_KEY=secretref:connection-servicenow"',
        ].join("\n"),
      },
    ],
    notes: ["Admin shows where each key comes from (set in the app, the deployment's, or missing), never its value, and a key set in the app wins. Keys set in Admin survive every infrastructure run; container app secrets you add by hand must be set again after one."],
  },
  {
    id: "check",
    title: "Verify the deployment",
    who: "Your engineer and a first administrator",
    text: "Read-only, from the jump host: the app's revision, image, identity, ingress and settings; every private endpoint approved and resolved; the environment's DNS zone and its links; the console answering over HTTPS; the sign-in redirect URI; Front Door's paths, private link, firewall, smoke test and the Teams bot's endpoint; the alerts and the grants; then, in the container with the app's own identity, Communication Services, the models, AI Search, Voice Live, Azure SQL and email. It writes a report with an owner and a fix for each problem.",
    blocks: [
      { lang: "PowerShell 7", code: "./Deployment/scripts/Test-WorkforceDeployment.ps1" },
      {
        title: "A test alert from a monitoring tool, from outside your network (through Front Door)",
        lang: "curl",
        collapsed: true,
        code: 'curl -X POST "https://<front-door-endpoint>/api/public/alerts/<source-id>" -H "X-Alert-Token: <token>" -H "Content-Type: application/json" --data "@<alert.json>"',
      },
    ],
    checks: [
      { text: "Sign in at the console's address as a first administrator, from inside your network: the console opens on the app's own sign-in page.", view: null },
      { text: "Admin › Monitoring & alerts: every service working.", view: "admin", section: "area:monitoring-alerts", perm: "*" },
      { text: "Admin › AI control center: each model and service passes its test.", view: "admin", section: "area:ai-control-center", perm: "*" },
      { text: "Admin › Communications: the checklist is complete and each channel's test passes.", view: "admin", section: "area:communications", perm: "*" },
      { text: "Audit & logs: Verify integrity reports an unbroken chain.", view: "audit", section: null },
      { text: "Reports › Compliance summary: the audit log is kept in Azure SQL, every changing route needs a permission and the Global Administrators are the people you expect.", view: "reports", section: "compliance" },
      { text: "NOC › Monitoring integrations: each source's Test, then the tool's own test notification is received (202 Accepted).", view: "noc", section: "sources" },
    ],
  },
];

/** What runs in Azure, its size, and who creates it. */
export const RESOURCES = [
  { name: "Container Apps environment", what: "Workload profiles in subnet A: two dedicated D16 nodes for the app, always on, in two availability zones (the second takes the app over), and Consumption; internal: private IP, public network access off", size: "2 × D16 · 16 vCPU · 64 GiB a node · zone-redundant", by: "kit" },
  { name: "Container app", what: "The console, the AI agents and every API on port 3000; the data share at `/app/data`", size: "8 vCPU · 32 GiB · 1 replica", by: "kit" },
  { name: "User-assigned managed identity", what: "The app's only identity in Azure, with a role on each service", size: "—", by: "kit" },
  { name: "Azure AI Services", what: "Voice Live, the chat and embedding deployments, Document Intelligence; local keys off. The models can come from your own provisioned-throughput resource instead", size: "S0 · chat 150K and embeddings 120K tokens per minute", by: "kit-ai" },
  { name: "Azure AI Search", what: "The agents' knowledge; the app creates and fills its index", size: "S1 · 3 replicas (99.9% SLA for queries and indexing) · local keys off", by: "kit-pe" },
  { name: "Azure SQL Database", what: "The Designer's processes and versions, and the audit log (`dbo.AuditLog`); Microsoft Entra authentication only; backups on zone-redundant storage: any point of 35 days, weekly 12 weeks, monthly 12 months", size: "Business Critical Gen5 · 8 vCores · 32 GB · zone-redundant", by: "kit-pe" },
  { name: "Data share storage account", what: "The data share `app-data`: the app's state files", size: "FileStorage · Premium SSD ZRS · 1 TiB", by: "kit-pe" },
  { name: "Storage account", what: "Four queues: calls, texts, WhatsApp and email reports", size: "StorageV2 · Standard ZRS", by: "kit-pe" },
  { name: "Recovery Services vault", what: "The data share's daily vaulted backup: seven days of snapshots, copies kept 30 days, 12 weeks and 12 months; deleted copies kept 14 days", size: "Standard · geo-redundant", by: "kit" },
  { name: "Microsoft Fabric capacity", what: "The analytics (Eventhouse, KQL, reports) once your Fabric workspace is assigned to it; administered by the first administrators", size: "F16", by: "kit" },
  { name: "Communication Services and Email", what: "Calls, SMS, WhatsApp and email with an Azure-managed sender domain; phone numbers are bought in Admin › Communications, where Azure sells them to your billing country", size: "Global · data at rest in Europe · pay as you go", by: "kit" },
  { name: "Event Grid system topic", what: "Four subscriptions put Communication Services events on the queues with the topic's own identity", size: "—", by: "kit" },
  { name: "Container Registry", what: "The app's image; no admin user", size: "Premium (a private endpoint)", by: "kit-pe" },
  { name: "Key Vault", what: "The integrations' keys Global Administrators set in Admin (write-only); RBAC and purge protection", size: "Standard", by: "kit-pe" },
  { name: "Azure Maps", what: "The maps, time zones, weather and drive times; read with the app's identity at `atlas.microsoft.com`, through your firewall (the app does not use a Maps private endpoint)", size: "Gen2 · local keys off", by: "kit" },
  { name: "Log Analytics workspace and alerts", what: "Container logs, including one AUDIT line per audit entry; alert rules with an email action group", size: "Yours, or a new one with 365 days", by: "you-or-kit" },
  { name: "Container Apps authentication", what: "Microsoft Entra sign-in in front of the console, with the app registration the kit creates", size: "—", by: "kit" },
  { name: "Azure Bot (optional)", what: "The Microsoft Teams channel, running as the managed identity", size: "S1 (Teams messages are free)", by: "kit" },
  { name: "Azure Front Door and WAF policy", what: "Publishes the callback paths over Private Link, on its own name by default", size: "Premium", by: "kit-fd" },
  { name: "VNet, subnets, firewall, DNS, jump host", what: "Your network; the kit reuses or creates the nine privatelink zones and adds the environment's own zone", size: "—", by: "you-before" },
];

/** Who creates a resource: a tag on the resources table. */
export const BY = {
  kit: { label: "The kit", tone: "accent" },
  "kit-pe": { label: "The kit, private endpoint", tone: "accent" },
  "kit-ai": { label: "The kit, in Sweden Central; private endpoint", tone: "accent" },
  "kit-fd": { label: "The kit, after the deployment", tone: "accent" },
  "you-or-kit": { label: "Yours, or the kit", tone: "neutral" },
  "you-before": { label: "You, before the deployment", tone: "neutral" },
};

/** The roles the template gives. */
export const ROLES =
  "The template gives the app's identity Cognitive Services User and Cognitive Services OpenAI User (AI Services), Search Index Data Contributor and Search Service Contributor (AI Search), Storage Queue Data Message Processor (the queues), AcrPull (the registry), Azure Maps Data Reader, Contributor on the Communication Services resource, Monitoring Reader and Cost Management Reader on the resource group and Key Vault Secrets Officer on the vault, and makes it the Microsoft Entra administrator of the SQL server. Event Grid's topic gets Storage Queue Data Message Sender. Outside Azure, Grant-WorkforceAccess.ps1 adds Microsoft Graph User.Read.All and GroupMember.Read.All (read-only) and the agents' mailbox only.";

/** Settings that stay in the deployment. */
export const DEPLOYMENT_SETTINGS = [
  { name: "AZURE_CLIENT_ID, AZURE_TENANT_ID", what: "Who the app is: its managed identity and tenant", from: "The template" },
  { name: "PUBLIC_HOSTNAME", what: "The console's address: the container app's own private name, or your custom domain", from: "The template, or Publishing.PublicHostName" },
  { name: "CALLBACK_HOSTNAME", what: "Where outside services and people call the app back: Front Door's own name; empty with a custom domain (the one name serves both)", from: "Deploy-FrontDoor.ps1" },
  { name: "AUTH_SIGN_IN", what: "`required`: the app's sign-in page in front of everything", from: "The sign-in app registration" },
  { name: "ACCESS_REQUIRE_SIGN_IN", what: "`on`: everyone acts with their own roles", from: "SignIn.RequireSignIn" },
  { name: "ACCESS_ADMINS", what: "The first administrators, until a Global Administrator is assigned", from: "SignIn.GlobalAdmins" },
  { name: "INDUSTRY_EDITION", what: "The edition a new deployment starts in; later starts keep what is saved", from: "Customer.IndustryEdition" },
  { name: "DEMO_TOOLS", what: "`off`: a Global Administrator can still change it in Admin › Platform", from: "Services.DisableDemoTools" },
  { name: "KEY_VAULT_URL", what: "The vault the app keeps the keys set in Admin in", from: "Services.CreateKeyVault" },
  { name: "Secrets (optional)", what: "`CONNECTION_…`, `INFOBIP_API_KEY`, `INFOBIP_WEBHOOK_TOKEN`, `SMS_MC_API_KEY`, `MESH_KEY`, `AGENT365_SECRETS`, `TEAMS_BOT_SECRET` as container app secrets, only for a key not set in Admin (a key set in Admin wins)", from: "Key Vault references" },
];

/** Starting values the template sets, which Global Administrators change in Admin. */
export const ADMIN_SETTINGS = [
  { names: "ACS_ENDPOINT, ACS_RESOURCE_ID, ACS_IMMUTABLE_ID, ACS_CALLER_ID, INCOMING_CALLS_QUEUE, SMS_EVENTS_QUEUE, WHATSAPP_EVENTS_QUEUE, EMAIL_EVENTS_QUEUE, EMAIL_SENDER, M365_MAILBOX", area: "Communications", section: "area:communications" },
  { names: "VOICELIVE_ENDPOINT, VOICELIVE_MODEL", area: "Communications › Voice calls", section: "area:communications" },
  { names: "CHAT_DEPLOYMENT, EMBEDDING_ENDPOINT, EMBEDDING_DEPLOYMENT, SEARCH_ENDPOINT, SEARCH_INDEX, DOCINTEL_ENDPOINT", area: "AI control center", section: "area:ai-control-center" },
  { names: "SQL_SERVER, SQL_DATABASE, AZURE_MAPS_CLIENT_ID, KEY_VAULT_URL", area: "Data & storage", section: "area:data-storage" },
  { names: "TEAMS_BOT_NAME, TEAMS_BOT_RESOURCE_ID", area: "Microsoft Teams", section: "area:microsoft-teams" },
  { names: "D365_SALES_URL, D365_SERVICE_URL, D365_CONTACT_CENTER_URL, FABRIC_QUERY_URI, FABRIC_DATABASE, FABRIC_WORKSPACE_ID", area: "Integrations", section: "integrations", perm: "integrations.manage" },
  { names: "COPILOT_ENTRA_CLIENT_ID, COPILOT_ENTRA_AUDIENCES, COPILOT_ENTRA_ALLOWED_TENANTS, COPILOT_EXTERNAL_DEFAULT_ROLE", area: "Copilot & MCP sign-in", section: "area:copilot-mcp-sign-in" },
];

/**
 * What a Global Administrator sets up after the deployment, in this order. `area` names a settings area of Admin (it
 * opens as "area:<slug>" when the server defines it), `section` one of Admin's own sections, `view` another page.
 */
export const CONFIGURE = [
  {
    phase: "First, who may do what",
    items: [
      { title: "Access management", text: "Give the Global Administrator role to a named person or an Entra group: the first administrators (`ACCESS_ADMINS`) stop counting once someone holds it. Then roles for groups with the least privilege, assignments for a set time where it fits, and the designated approvers.", view: "access", section: "users" },
    ],
  },
  {
    phase: "The services it runs on",
    items: [
      { title: "AI control center", text: "Point the text model, embeddings, AI Search and Document Intelligence at your services, test each one, then set the monthly budget and its alerts.", area: "AI control center" },
      { title: "Communications", text: "Work down the checklist: the Communication Services resource, the phone numbers (add and buy them there, where Azure sells them to your billing country), email domain and senders, the incoming-event queues and Voice Live's endpoint and model, with a test for each channel.", area: "Communications" },
      { title: "Data & storage", text: "Check Azure SQL (the Designer and the audit log) and Azure Maps with the app's identity, and connect the Key Vault (**Check access**): every integration's key is then set where it is used, write-only.", area: "Data & storage" },
    ],
  },
  {
    phase: "Records and alerts",
    items: [
      { title: "Audit & logging", text: "How long entries are kept (365 days by default, up to 10 years) and what else is logged; keep the copy in the container's log for Log Analytics and Microsoft Sentinel.", area: "Audit & logging" },
      { title: "Monitoring & alerts", text: "Who is alerted, how and when, for every service the platform relies on; send a test alert.", area: "Monitoring & alerts" },
      { title: "Monitoring integrations", text: "Add each monitoring tool as a source (Azure Monitor, Prometheus Alertmanager, Grafana, Zabbix, SolarWinds, Nagios or Icinga, Splunk, ServiceNow, Datadog or generic JSON): its address `https://<host>/api/public/alerts/<source id>` and a token shown once. Tools inside your network post to the private address; tools in the cloud through Front Door.", view: "noc", section: "sources" },
    ],
  },
  {
    phase: "Channels and systems",
    items: [
      { title: "Microsoft Teams", text: "The Azure Bot and how it signs in, the Teams app to upload, where approval cards go; send yourself a test card.", area: "Microsoft Teams" },
      { title: "Integrations", text: "Dynamics 365 and Microsoft Fabric: the request for their administrators, connect, check readiness, prepare, then save and apply.", section: "integrations", perm: "integrations.manage" },
      { title: "Connections", text: "Outside systems' APIs: where each one is, how the app signs in and what may be called; each one's key set on it, write-only, and kept in Key Vault.", area: "Connections" },
      { title: "Copilot & MCP sign-in", text: "Only when Microsoft 365 Copilot or Copilot Studio call the platform: the Entra app, the audiences and the organisations allowed.", area: "Copilot & MCP sign-in" },
    ],
  },
  {
    phase: "Your organisation's own rules",
    items: [
      { title: "Organisation, processes and words", text: "Time zone, approval threshold and notices; service levels, calendars and order stages; every message's wording; each agent's instructions and skills; parties' response times and chasing.", areas: ["Organisation", "Processes", "Messages", "Agents", "Skills", "Cases & parties"] },
      { title: "Pages & tabs", text: "Hide the pages and tabs your organisation doesn't use, for everyone.", area: "Pages & tabs" },
      { title: "Platform and industry", text: "Keep the showcase tools off and industry changes locked: both are switches for Global Administrators.", sections: [["platform", "Platform"], ["industry", "Industry"]] },
    ],
  },
];

/** Security and compliance, as built. */
export const SECURITY = [
  { id: "identity", title: "Identity without keys", text: "One user-assigned managed identity with a role on each service. Local keys are off on Azure AI Services, AI Search and Azure Maps, Azure SQL accepts Microsoft Entra ID only, the registry has no admin user and Event Grid delivers with its own identity. One exception: Container Apps mounts the Azure Files share with the storage account's key (SMB)." },
  { id: "secrets", title: "Secrets only for outside systems", text: "Infobip, Messaging Connect, the Agent Mesh, Agent 365, a Teams bot that signs in as an app registration, and each connection's and outbound webhook's key. Global Administrators set them in Admin, write-only: the app keeps them in your Key Vault (its identity has Key Vault Secrets Officer on it), never in its data or settings, and no page, API, log or audit entry carries a value. A container app secret of the same name still works; a key set in Admin wins." },
  { id: "sign-in", title: "Sign-in in front of everything", text: "The app's own sign-in page with Microsoft Entra ID (`AUTH_SIGN_IN=required`). Container Apps authentication lets every request through (`AllowAnonymous`) and the app's sign-in gate decides: without signing in, only the paths other services call answer (the authentication's `excludedPaths`, the same list), and each proves itself. Communication Services signs its callbacks and audio, the Bot Framework its messages, monitoring tools send their source's token, party links carry a random token stored hashed. With `ACCESS_REQUIRE_SIGN_IN=on` everyone acts with their own roles. The app answers only its own two addresses: the console's, and the callback address Front Door uses." },
  { id: "rbac", title: "Least privilege", text: "Roles for people and Entra groups, with membership read live from Microsoft Graph. Settings are the Global Administrator's alone; the first administrators (`ACCESS_ADMINS`) act as one only until someone is given the role. Assignments can start later and end at a set time; nobody approves their own request, and designated approvers decide by kind of request." },
  { id: "network", title: "A private network", text: "The console has a private IP only. AI Services, AI Search, Azure SQL and Storage sit behind private endpoints with public access off (Storage keeps only trusted Microsoft services, for Event Grid and Azure Backup); the registry and Key Vault join them with their own endpoints, and Azure Maps is reached through your firewall. Front Door's web application firewall publishes only the callback paths, on its own name: no public DNS record or certificate of yours." },
  { id: "audit", title: "An audit log you can verify", text: "Everything that happens is recorded in Azure SQL (`dbo.AuditLog`, created by the app): sign-ins, refusals, every change, what people and AI agents did, approvals, AI usage, messages, integrations, NOC alerts and exports. Each entry is sealed with a hash of the one before; auditors (the Auditor / Viewer role, permission `view.audit`) search it, verify the chain and export it in Audit & logs, and run its reports (security, access, administration, who did what, AI usage and cost, compliance) in Reports, which Global Administrators can email on a schedule. Each entry is also an `AUDIT {json}` line in Log Analytics for Microsoft Sentinel, and an hourly `AUDIT-ANCHOR` line keeps the chain's latest hash outside the database." },
  { id: "residency", title: "Where data stays", text: "The app and its data in West Europe; the AI Services account in Sweden Central, with Data Zone Standard model deployments processed inside the EU data zone; Communication Services' data at rest in Europe." },
];

/** Operating it: upgrade, roll back, change the infrastructure, watch it. */
export const OPERATE = [
  {
    id: "upgrade",
    title: "Upgrade to a new version",
    text: "A new image tag gives a new revision with the same settings and data. One replica runs at a time and a new revision ends the calls in progress: upgrade when no call is live, after a backup of the data share (its snapshot takes a minute and the copy to the vault goes on by itself; avoid 22:00 UTC, the daily backup's time, as the vault takes one copy at a time).",
    blocks: [
      {
        lang: "Azure CLI",
        code: [
          "az backup protection backup-now --resource-group <rg> --vault-name <backup-vault> --container-name <data-share-storage> --item-name app-data --backup-management-type AzureStorage --workload-type AzureFileShare",
          'az containerapp show --resource-group <rg> --name <app> --query "properties.template.containers[0].image" --output tsv',
          "# From the jump host: the kit builds the new image (Docker, pushed to the private registry) and rolls it out with the same settings",
          "./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode WhatIf",
          "./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy",
          "./Deployment/scripts/Test-WorkforceDeployment.ps1",
        ].join("\n"),
      },
    ],
  },
  {
    id: "rollback",
    title: "Roll back",
    text: "Point the app at the previous image: a new revision of the version that worked. The data share and Azure SQL stay as they are; restore them only if the newer version changed data you need back: the share from its backup (Azure portal: the Recovery Services vault, Backup items, Restore Share), Azure SQL to a point in time from its automatic backups (then Admin › Data & storage names the restored database).",
    blocks: [
      {
        lang: "Azure CLI",
        code: [
          "az containerapp revision list --resource-group <rg> --name <app> --output table",
          "./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy -ImageTag <previous-tag>",
          'az sql db restore --resource-group <rg> --server <sql-server> --name designer --dest-name designer-restored --time "<utc-time-before-the-upgrade>"',
        ].join("\n"),
      },
    ],
  },
  {
    id: "infrastructure",
    title: "Change the infrastructure",
    text: "Change the parameter file, then run the kit again, after `-Mode WhatIf`. `-ImageTag` keeps the version running and skips the build. Every run keeps the callback address on Front Door and binds a custom domain again; set again any container app secret you added by hand (keys set in Admin stay in Key Vault).",
    blocks: [
      {
        lang: "PowerShell 7",
        code: "./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode WhatIf\n./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy -ImageTag <current-tag>",
      },
    ],
  },
  {
    id: "watch",
    title: "Watch it",
    text: "Admin › Monitoring & alerts for the services and the incidents, Audit & logs for what happened, Reports for the regular security, access and AI cost reviews (scheduled by email if you like), and Log Analytics for the container's log and the audit entries.",
    blocks: [
      {
        lang: "KQL",
        code: [
          "ContainerAppConsoleLogs",
          '| where Log startswith "AUDIT "',
          "| extend entry = parse_json(substring(Log, 6))",
          "| project TimeGenerated, category = tostring(entry.category), action = tostring(entry.action), actor = tostring(entry.actor), outcome = tostring(entry.outcome)",
        ].join("\n"),
      },
    ],
  },
  {
    id: "remove",
    title: "Remove a deployment",
    text: "After a test, or to take one down, so nothing is left to bill: the script lists what it removes and asks for the resource group's name, stops the backup and deletes its copies and the vault, deletes the resource group (Front Door and the Fabric capacity with it), purges the AI Services account, deletes Azure SQL's long-term backups (they outlive their server), and removes the environment's private DNS zone and the sign-in app registration the kit created. The network and the hub's privatelink zones stay. Azure Backup keeps a deleted vault and its copies 14 days (soft delete) and a Key Vault stays deleted until its purge date: neither is billed.",
    blocks: [{ lang: "PowerShell 7", code: "./Deployment/scripts/Remove-WorkforceDeployment.ps1 -WhatIf\n./Deployment/scripts/Remove-WorkforceDeployment.ps1" }],
  },
];

/** The other ways to run it. */
export const PATHS = [
  {
    id: "azd",
    title: "Evaluate with the Azure Developer CLI",
    badge: "Public · sandbox",
    text: "`azd up` provisions `infra/main.bicep` in one region with Voice Live (for example Sweden Central), builds the image in Azure and deploys it, with public endpoints secured by Microsoft Entra ID. It has no network parameters: use it to evaluate in a sandbox subscription, never for production data.",
    code: "azd auth login\nazd env new <name>\nazd env set AZURE_LOCATION swedencentral\nazd env set AUTH_CLIENT_ID <sign-in-app-client-id>\nazd env set ACCESS_REQUIRE_SIGN_IN on\nazd env set ACCESS_ADMINS <you@your-domain>\nazd up",
  },
  {
    id: "cicd",
    title: "Validate and deliver with GitHub Actions",
    badge: "OpenID Connect",
    text: "Validate runs on every push: the Bicep compiles, the script plans a public and a private deployment, the app builds and its tests and image pass. Deploy to Azure (`azd pipeline config`, no Azure secret in GitHub) deploys the azd template. For the private deployment, updates run from the jump host or a self-hosted runner inside your network, because the registry and the app are private.",
    code: "azd pipeline config",
  },
  {
    id: "local",
    title: "Develop on a workstation",
    badge: "Node.js 24",
    text: "A copy on a workstation runs against your Azure services with your own sign-in. It never places or answers calls and never reads the live queues: only the hosted app does.",
    code: "npm ci\nnpm run preflight\nnpm start",
  },
];
