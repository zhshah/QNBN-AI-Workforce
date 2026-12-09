# QNBN AI Workforce: technical reference

The detail behind the deployment and the platform, for the engineers who deploy, operate and extend it: every
way to deploy it and what each one creates, the settings, keys and sign-in, what to set up after deployment, upgrades
and roll-backs, the integrations, reuse across industries, and security and governance. Start with the
[README](README.md) and the deployment guide ([PDF](docs/deployment-guide/QNBN-AI-Workforce-Deployment-Guide.pdf),
[Word](docs/deployment-guide/QNBN-AI-Workforce-Deployment-Guide.docx)); the deployment kit's own guide is
[Deployment/README.md](Deployment/README.md).

**Contents:** [Deploy it](#deploy-it) · [Microsoft Cloud, end to end](#microsoft-cloud-end-to-end) · [The same agents in Microsoft 365 Copilot, Copilot Studio and Agent 365](#the-same-agents-in-microsoft-365-copilot-copilot-studio-and-agent-365) · [Webhooks & signals: any system, one signal, the right agent](#webhooks--signals-any-system-one-signal-the-right-agent) · [Reuse it in any industry](#reuse-it-in-any-industry) · [Responsible AI, security and governance](#responsible-ai-security-and-governance)

## Deploy it

The platform runs in your own Azure subscription, in the Microsoft Entra tenant of your Microsoft 365. A production
deployment is **private**: the console has a private IP on your network, its data and AI services sit behind private
endpoints with public network access off, and Azure Front Door Premium with a web application firewall publishes only the
paths other services and outside parties call. Global Administrators then set everything else up in the console, with no
code change and no redeployment.

| | Way | For | Network |
| --- | --- | --- | --- |
| 1 | [**Private enterprise deployment**](#private-enterprise-deployment) (`scripts/deploy-enterprise.ps1`) | A customer's production: an existing VNet, private endpoints, the hub's DNS zones, Front Door for the callbacks | Private |
| 2 | [**`azd up`**](#evaluate-with-the-azure-developer-cli) | Evaluating it in a sandbox subscription | Public, Microsoft Entra ID on every call |
| 3 | [**GitHub Actions**](#cicd-with-github-actions) | Validation on every push; azd deployments with OpenID Connect | n/a |
| 4 | [**Run locally**](#run-locally) | Developing against your Azure resources | n/a |

All of them deploy the same infrastructure as code: [`infra/app.bicep`](infra/app.bicep), built from
[Azure Verified Modules](https://aka.ms/avm). [`infra/main.bicep`](infra/main.bicep) wraps it for azd at subscription
scope and has no network parameters, so `azd up` is for evaluation only.

The console's **Deployment** page (under **Reuse & adopt**) walks through the private deployment: the topology, what to
prepare, every step with its commands to copy, what runs in Azure, which settings stay in the deployment, the order to
configure it in Admin, security, upgrades and roll-backs.

### What gets deployed

The kit deploys one fixed production size, **Production** (`-Sizing Production`): nothing in its parameter file sets a
size, and every regional resource is zone-redundant. `azd up` uses the small **Development** size, shown in brackets.

| Resource | Purpose | Size (Production) | Created by |
| --- | --- | --- | --- |
| Container Apps environment + container app | The AI agents runtime, the console and every API on port 3000; the data share at `/app/data` | Dedicated plan · 2 × D16 nodes (16 vCPU · 64 GiB each) always on, zone-redundant · the app 8 vCPU · 32 GiB · 1 replica (Consumption · 1 vCPU · 2 GiB) | The template |
| User-assigned managed identity | The app's only identity in Azure, with a role on each service | n/a | The template |
| Azure AI Services (Microsoft Foundry) | Voice Live, the chat and embedding deployments, Document Intelligence | S0 · local auth off · chat 150K and embeddings 120K tokens per minute, Data Zone Standard (the kit's values); or the models of your own Azure OpenAI or Foundry resource, for example provisioned throughput (`-ExistingAiResourceId`) | The template, in its `location` ([another region](#azure-ai-services-in-another-region)) |
| Azure AI Search | The agents' knowledge; the app creates and fills its index | S1 · 3 replicas · local auth off (Basic) | The template |
| Azure Communication Services + Email | Calls, SMS, WhatsApp and email with an Azure-managed sender domain | Global · data at rest in Europe by default | The template |
| Event Grid system topic + 4 subscriptions | Incoming calls, texts, WhatsApp messages and email reports to the storage queues, delivered with the topic's own identity | n/a | The template |
| Storage accounts | The app's data share `app-data` (Azure Files) on its own account, and the four event queues | Share: Premium SSD · ZRS · 1 TiB; queues: Standard ZRS (one Standard LRS account, share 100 GiB) | The template |
| Recovery Services vault | The data share's daily vaulted backup: seven days of snapshots, copies kept 30 days, 12 weeks and 12 months | Standard · geo-redundant (none) | The template |
| Azure SQL Database | The Designer's processes and versions, and the audit log (`dbo.AuditLog`); the app creates its tables | Business Critical Gen5 · 8 vCores · 32 GB · zone-redundant · licence included · Microsoft Entra only; backups on zone-redundant storage: any point of 35 days, weekly 12 weeks, monthly 12 months (serverless · 0.5 to 1 vCore) | The template (`DEPLOY_SQL=false` / `-DeploySql $false` leaves it out) |
| Microsoft Fabric capacity | The analytics capacity your Fabric workspace (Eventhouse, KQL) is assigned to, administered by the first administrators | F16 | The template (`-FabricCapacity`, the kit's default) |
| Container Registry | The image, built with ACR Tasks | Basic, no admin user | The template |
| Azure Maps | The maps, time zones, weather and drive times (the template's `deployMaps` parameter leaves it out) | Gen2 · local auth off · West Europe | The template |
| Log Analytics workspace | Container logs, including one `AUDIT` line per audit entry | 365 days (30) | The template, or your central one (`-LogAnalyticsWorkspaceId`) |
| Azure Bot *(optional)* | The Microsoft Teams channel, running as the managed identity | S1, Teams messages free (F0) | The template (`-EnableTeams`, `ENABLE_TEAMS`) |
| Sign-in *(optional)* | Microsoft Entra ID in front of the console (Container Apps authentication) | n/a | The template (`-EntraAppClientId`, `AUTH_CLIENT_ID`) |
| Azure Front Door Premium + WAF policy | Publishes the callback paths over Private Link, on its own name by default | Premium | The kit (`Deploy-FrontDoor.ps1`, [publishing](#publish-the-callbacks-through-azure-front-door)) |
| Key Vault | Outside systems' secrets (RBAC, purge protection) | Standard | The template (`-CreateKeyVault`, the kit's default) |
| Private endpoints for the registry (Premium) and Key Vault | Their traffic on your network too (Azure Maps is reached through your firewall) | n/a | The template (`-PrivateRegistry`, `-CreateKeyVault`, the kit's defaults) |

Role assignments are part of the template. The app's identity gets *Cognitive Services User* and *Cognitive Services
OpenAI User*, *Search Index Data Contributor* and *Search Service Contributor*, *Storage Queue Data Message Processor*,
*AcrPull*, *Azure Maps Data Reader* on its Maps account, *Contributor* on the Communication Services resource,
*Monitoring Reader* and *Cost Management Reader* on the resource group, and it is the Microsoft Entra administrator of its
SQL server. Event Grid gets *Storage Queue Data Message Sender*.

<a id="option-2-enterprise-deployment-private-endpoints-and-hub-dns"></a>

### Private enterprise deployment

The reference topology, drawn on the console's Deployment page:

- A VNet in **West Europe**, peered to your hub, whose DNS resolves the private DNS zones. **Subnet A** (/27, dedicated,
  delegated to `Microsoft.App/environments`, outbound through your firewall) holds the Container Apps environment with
  internal ingress; **subnet B** (/26) holds every private endpoint.
- Azure AI Search, Azure SQL, Storage (file and queue), the Container Registry (Premium) and Key Vault behind private
  endpoints in subnet B with public network access off (Azure Maps is reached through your firewall); **Azure AI Services in Sweden Central**, where Voice Live's
  realtime models are offered, reached privately through its own private endpoint in subnet B.
- Communication Services, Email and Event Grid are global, with data at rest in Europe; Event Grid puts their events on
  the storage queues as a trusted Microsoft service.
- **Azure Front Door Premium** with a web application firewall publishes only the paths other services and outside
  parties call, over Private Link, on its own name (`<endpoint>-<hash>.<zone>.azurefd.net`): no custom domain, certificate
  or public DNS record. The console itself is never published: people open it at its private address.
- Your engineer deploys from a **jump host** in the VNet (Windows 10 or 11, Bastion or VPN; VS Code with GitHub Copilot,
  Git, Azure CLI, PowerShell 7, and **Docker Desktop, installed and running**: it builds the image for the private
  registry; [`Deployment/Setup-DevMachine.ps1`](Deployment/Setup-DevMachine.ps1) installs and checks them), from your
  organisation's private copy of this repository ([`Deployment/README.md`](Deployment/README.md#a6-jump-host), A6).

**Deploy it with GitHub Copilot and the kit in [`Deployment/`](Deployment/README.md)**: you fill in one parameter file
([`Deployment/deployment.parameters.psd1`](Deployment/deployment.parameters.psd1)), then paste one prompt in Copilot
Chat (Autopilot mode, Allow all permissions) or type `/deploy-ai-workforce-unattended`: Copilot follows
[`Deployment/copilot-unattended-deployment.md`](Deployment/copilot-unattended-deployment.md) with
[`Deployment/copilot-deployment-instructions.md`](Deployment/copilot-deployment-instructions.md) and runs the kit's
tested scripts on its own, phase by phase: validate the file, preflight against Azure, the sign-in app registration,
plan and what-if, deploy, Front Door, grants, then a read-only verification with a report, stopping only where a person
must act ([Simple deployment](Deployment/README.md#simple-deployment)). `/deploy-ai-workforce` is the guided way, with a
go from the engineer at each gate. The guide, [`Deployment/README.md`](Deployment/README.md), lists what to arrange
first, the prompt, what to set up in the app afterwards and, in part E, how to set up 50 provisioned throughput units
(PTU) in Sweden Central. The same deployment, step by step for the engineers and administrators who carry it out, is in
the printable deployment guide ([Word](docs/deployment-guide/QNBN-AI-Workforce-Deployment-Guide.docx),
[PDF](docs/deployment-guide/QNBN-AI-Workforce-Deployment-Guide.pdf)). The sections below describe what the kit does
underneath.

#### Before you start

| Area | What to have ready |
| --- | --- |
| Licences and subscription | A paid subscription (EA, MCA or CSP) in the tenant of your Microsoft 365, and its billing country (Communication Services sells US phone numbers only to subscriptions billed in eligible countries). GitHub Copilot Enterprise or higher (on GitHub Enterprise Cloud) for the engineer, and a private repository in your GitHub organisation. AI quota in Sweden Central, Data Zone Standard: `gpt-5.6-luna` 150K and `text-embedding-3-small` 120K tokens per minute (`az cognitiveservices usage list --location swedencentral`), unless the models come from your own resource (provisioned throughput, `AI.ExistingResourceId`). Quota for the Production size: 8 Azure SQL vCores, one AI Search S1 service, 16 Microsoft Fabric capacity units in the capacity's region (Fabric quota is often 0 until requested), and 32 General Purpose cores for the Container Apps environment's two D16 nodes; the preflight checks them |
| Network | The VNet with 96 free addresses (one free /25 covers both subnets), subnet A and subnet B, the route to your firewall, the resource ID of the VNet your DNS resolver uses (the zones are linked to it, the environment's own zone included), the jump host |
| Rights for the engineer | Owner on the solution's resource group (or Contributor and Role Based Access Control Administrator), Network Contributor on the VNet and on the DNS resolver's VNet, Private DNS Zone Contributor on the zones |
| Resource providers | `Microsoft.App`, `ContainerRegistry`, `CognitiveServices`, `Search`, `Sql`, `Storage`, `Communication`, `EventGrid`, `ManagedIdentity`, `OperationalInsights`, `Insights`, `BotService`, `Network`, `KeyVault`, `Maps`, `RecoveryServices`, `Fabric` and `Cdn`. The kit registers them when the engineer may (Owner or Contributor on the subscription); otherwise the subscription owner registers them first |
| Azure Policy | Allows the West Europe, Sweden Central and global locations; Azure Front Door; the managed resource group Container Apps creates (a Microsoft-managed IP for platform management only); the storage accounts accepting Event Grid and Azure Backup as trusted Microsoft services |
| Administrators on the day | An Application Administrator (the sign-in app registration), a Privileged Role Administrator (read-only directory access for the app's identity), an Exchange administrator (the agents' shared mailbox), and Teams, Dynamics 365 or Fabric administrators for what is included at go-live |
| Private DNS zones | `privatelink.cognitiveservices.azure.com`, `privatelink.openai.azure.com`, `privatelink.services.ai.azure.com`, `privatelink.search.windows.net`, `privatelink.database.windows.net`, `privatelink.file.core.windows.net` and `privatelink.queue.core.windows.net` `privatelink.azurecr.io` and `privatelink.vaultcore.azure.net` (the script reuses or creates them in your hub); and the Container Apps environment's own domain (the script creates it with internal ingress). Azure Maps has no private endpoint here |
| Outbound from subnet A | `mcr.microsoft.com`, `*.data.mcr.microsoft.com`, `packages.aks.azure.com`, `acs-mirror.azureedge.net` (Container Apps); `login.microsoftonline.com`, `*.login.microsoftonline.com`, `login.microsoft.com`, `*.login.microsoft.com`, `*.identity.azure.net` (Microsoft Entra ID); `*.communication.azure.com`; `graph.microsoft.com`; `*.botframework.com`, `smba.trafficmanager.net` (Teams); `*.dynamics.com`, `*.kusto.fabric.microsoft.com` (Dynamics 365 and Fabric); `management.azure.com` (Admin reads Azure with the app's identity), `atlas.microsoft.com` (Azure Maps from the server) and `prices.azure.com` (AI prices). Only for the features that use them: organisations' websites (their logos) and your own systems. The jump host's list is in [`Deployment/README.md`](Deployment/README.md#a3-firewall-outbound) |

#### Deploy

The kit ([`Deployment/`](Deployment/README.md)) runs [`scripts/deploy-enterprise.ps1`](scripts/deploy-enterprise.ps1),
which deploys `infra/app.bicep` into your landing zone, with the values of the parameter file:

```powershell
./Deployment/scripts/Test-DeploymentParameters.ps1           # the parameter file, offline
./Deployment/scripts/Test-AzurePrerequisites.ps1             # read-only preflight against Azure
./Deployment/scripts/New-SignInAppRegistration.ps1           # the sign-in app registration
./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Plan
./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode WhatIf
./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy
./Deployment/scripts/Deploy-FrontDoor.ps1                    # Front Door, the callback address, the smoke test
./Deployment/scripts/Grant-WorkforceAccess.ps1               # directory read and the agents' mailbox
./Deployment/scripts/Test-WorkforceDeployment.ps1            # read-only verification, with a report
./Deployment/scripts/Remove-WorkforceDeployment.ps1          # after a test: removes everything it created
```

Without the kit, describe the deployment once, preview it, then run the script yourself:

```powershell
$deploy = @{
  SubscriptionId                  = "<subscription-id>"
  ResourceGroupName               = "<rg-ai-workforce>"
  Location                        = "westeurope"
  Tags                            = @{ Owner = "<team>"; CostCenter = "<cost-center>" }
  DeploymentMode                  = "Private"
  IngressMode                     = "Internal"
  VNetResourceGroupName           = "<vnet-resource-group>"
  VNetName                        = "<vnet>"
  SubnetName                      = "snet-workforce-app"
  PrivateEndpointSubnetName       = "snet-workforce-pe"
  PrivateDnsZoneSubscriptionId    = "<hub-subscription-id>"
  PrivateDnsZoneResourceGroupName = "<private-dns-resource-group>"
  LogAnalyticsWorkspaceId         = "<log-analytics-workspace-resource-id>"
  ModelDeploymentType             = "DataZoneStandard"
  Sizing                          = "Production"
  FabricCapacity                  = $true
  EntraAppClientId                = "<sign-in-app-client-id>"
  RequireSignIn                   = $true
  GlobalAdmins                    = @("<first-admin@your-domain>", "<second-admin@your-domain>")
  PublicHostName                  = "<workforce.your-domain>"
  DisableDemoTools                = $true
}
./scripts/deploy-enterprise.ps1 @deploy -PlanOnly   # the plan and every command, without signing in to Azure
./scripts/deploy-enterprise.ps1 @deploy -WhatIf     # reads Azure and runs Azure Resource Manager what-if; changes nothing
./scripts/deploy-enterprise.ps1 @deploy
```

The sign-in app registration comes first (an Application Administrator): `az ad app create --display-name "AI Workforce"
--sign-in-audience AzureADMyOrg --enable-id-token-issuance true`. What the script then does, step by step:

1. **Checks prerequisites**: PowerShell, Azure CLI, Bicep, the `containerapp` extension, the sign-in and the subscription.
2. **Registers resource providers** that aren't registered yet (those of what the template deploys, the Fabric
   capacity's and Azure Backup's included).
3. **Prepares the network** *(Private)*:
   - checks the VNet and the Container Apps subnet (/27 or larger) and delegates it to `Microsoft.App/environments`;
   - uses your private endpoint subnet, or creates one on the **last free /27** of the VNet (or
     `-PrivateEndpointSubnetPrefix`), so create subnet B yourself as a /26;
   - reuses the hub's `privatelink.*` zones (creates any that are missing) and links them to the VNet. Skip the links
     with `-SkipPrivateDnsZoneLinks` when your hub resolves them for every spoke (DNS Private Resolver or forwarders).
4. **Deploys `infra/app.bicep`** into your resource group (about 30 to 60 minutes at the Production size, as the
   zone-redundant Business Critical database and the dedicated Container Apps nodes take the longest; 10 to 20 with
   `-Sizing Development`):
   - private endpoints for Azure AI Services, AI Search, Storage (file and queue) and Azure SQL, registered in the hub
     zones;
   - public network access turned **off** on them. Storage keeps only trusted Microsoft services, so Event Grid can
     still deliver with its own identity and Azure Backup can copy the data share.
5. **Builds the image** in Azure Container Registry (3 to 5 minutes; `-ImageTag` rolls out an existing tag instead) and
   **rolls it out**, then waits for the new revision.
6. **Internal ingress** (`-IngressMode Internal`): the app gets a private IP only; the script creates the environment's
   private DNS zone with a wildcard record to its static IP.
7. **Sign-in and directory** *(optional)*: registers the sign-in redirect URI `https://<host>/.auth/login/aad/callback`
   on your app registration (on `-PublicHostName` when given); `-GrantDirectoryRead` grants read-only Microsoft Graph
   access for Access management when the account running it may.
8. **Prints a summary** and the next steps.

| Need | Parameters |
| --- | --- |
| See every change first, without making it | `-WhatIf` (reads Azure and runs Azure Resource Manager what-if) |
| See the whole plan without signing in | `-PlanOnly` (prints every command and the parameters, secrets masked) |
| Your naming convention | `-ContainerRegistryName`, `-ContainerAppName`, `-ContainerAppEnvName`, `-ManagedIdentityName`, `-AIServicesName`, `-SearchServiceName`, `-StorageAccountName`, `-SqlServerName`, `-CommunicationServiceName` |
| Your tagging policy and central logging | `-Tags @{ CostCenter = "1234" }`, `-LogAnalyticsWorkspaceId <workspace resource ID>` |
| Models and data residency | `-AiLocation swedencentral`, `-ChatModel`, `-ChatModelCapacity`, `-EmbeddingModel`, `-EmbeddingModelCapacity`, `-ModelDeploymentType DataZoneStandard`, `-VoiceModel`, `-CommunicationDataLocation Europe` |
| Your own model resource (for example provisioned throughput) | `-ExistingAiResourceId <Azure OpenAI or Foundry resource ID>`, `-ExistingChatDeployment <name>`, `-ExistingEmbeddingDeployment <name>` (the script gives the app's identity *Cognitive Services OpenAI User* there) |
| Sign-in and the first administrators | `-EntraAppClientId` (`AUTH_SIGN_IN=required`), `-RequireSignIn` (`ACCESS_REQUIRE_SIGN_IN=on`), `-GlobalAdmins admin@contoso.com` (`ACCESS_ADMINS`; without it, the account running the script) |
| The one host name people and callbacks use | `-PublicHostName workforce.contoso.com` (`PUBLIC_HOSTNAME`) |
| Features | `-EnableTeams`, `-DeploySql $false`, `-DisableDemoTools`, `-GrantDirectoryRead`, `-AcsCallerId +1…`, `-KeyVaultName <vault>` (the keys set in Admin), `-Integrations @{ d365ServiceUrl = "…"; m365Mailbox = "…" }` |
| A new version without rebuilding | `-ImageTag <tag already in the registry>` |
| Keep public access on while testing private endpoints | `-DisablePublicNetworkAccess $false` |

Rights needed: *Contributor* and *Role Based Access Control Administrator* on the resource group (or *Owner*); in private
mode, also *Network Contributor* on the VNet's resource group and *Private DNS Zone Contributor* on the zones' resource
group. It runs on Windows, macOS and Linux (PowerShell 7).

#### Azure AI Services in another region

The Container Apps environment must be in the VNet's region, and the template creates every regional resource in
`-Location`, except Azure AI Services when `-AiLocation` names another region (azd: `AZURE_AI_LOCATION`). Voice Live's
realtime models are not offered in West Europe, so a West Europe deployment passes `-AiLocation swedencentral`: the
account and its chat and embedding deployments are created in Sweden Central (they need quota there; Data Zone
Standard keeps processing in the EU data zone), and its private endpoint in subnet B in West Europe, registered in the
`cognitiveservices`, `openai` and `services.ai` zones, with local auth and public network access off. The app is pointed
at it by the deployment; **Admin › AI control center › Models** and **Admin › Communications › Voice calls** test it. The
Deployment page also lists the commands to create the account yourself, for a deployment made without `-AiLocation`.

#### Publish the callbacks through Azure Front Door

`Deployment/scripts/Deploy-FrontDoor.ps1` deploys [`infra/front-door.bicep`](infra/front-door.bicep): Front Door's origin is
the app over Private Link (sub-resource `managedEnvironments`, approved on the environment), one HTTPS-only route with
the published paths, no caching, and a WAF policy in Prevention mode. The app answers only its own two addresses:

- **The console's** (`PUBLIC_HOSTNAME`): the container app's own name, `<app>.<environment>.westeurope.azurecontainerapps.io`,
  resolved inside your network through the environment's private DNS zone. People use the console and sign in there.
- **The callback address** (`CALLBACK_HOSTNAME`): Front Door's own name, `<endpoint>-<hash>.<zone>.azurefd.net`, with
  Microsoft's certificate. Communication Services, Teams, monitoring tools in the cloud and a case's outside parties use
  it; Front Door sends the app's own name as the Host header. The script sets it on the app, points the Teams bot at it
  and proves through Front Door that a published path reaches the app and the console doesn't.

With a custom domain instead (`Publishing.PublicHostName`, for example `workforce.contoso.com`), one name serves both:
your DNS inside resolves it to the environment's static IP, public DNS points it at Front Door (CNAME, TXT `_dnsauth`),
and the container app carries it with your certificate (`Deployment/scripts/Set-WorkforceCustomDomain.ps1`; TXT
`asuid.<name>` proves the domain).

| Path | Called by | When |
| --- | --- | --- |
| `/api/acs/callbacks`, `/ws/acs-media` (WebSocket) | Azure Communication Services: call events and audio, signed for the resource | Calls |
| `/api/teams/messages`, `/api/teams/assets/*`, `/brand-assets/*` | Microsoft Teams: messages to the bot (Bot Framework tokens), the cards' pictures (the agents' portraits, and the logos and pictures uploaded in Admin) | Teams |
| `/api/public/alerts/*` | Monitoring tools outside your network, each with its source's token | Tools in the cloud; tools inside post to the private address |
| `/api/public/party/*` | Customers, partners and suppliers: party update links (random, hashed, expiring tokens) | Cases with outside parties |
| `/api/whatsapp/infobip`, `/api/sms/infobip` | Infobip, with its webhook token | Only with Infobip |
| `/mcp`, `/a2a`, `/.well-known/*` | Microsoft 365 Copilot, Copilot Studio, partners' agents, with their sign-in or a connector key | Only when they call from outside |
| `/api/signals/*` | Connected systems outside your network, with a connector key | Only when they call from outside |
| `/tmf-api`, `/tmf-api/*` | An operator's OSS/BSS outside your network (TM Forum Open APIs), with a connector key | Only with TM Forum |

Any other path matches no route and is refused. Container Apps authentication leaves these paths open
(`infra/modules/app-auth.bicep`, the same list as `server/sign-in-gate.js`), because each proves itself to the app.

#### Keys for outside systems

Azure services need no keys: the app reaches them with its managed identity (the one exception is the Azure Files mount,
which Container Apps makes with the storage account's key). Only systems outside Azure need a key: Infobip, Messaging
Connect, the Agent Mesh, Agent 365, a Teams bot that signs in as an app registration (`TEAMS_BOT_SECRET`), each
connection's key (`CONNECTION_…`) and each outbound webhook's (`WEBHOOK_…`). Global Administrators set them in the app,
write-only, where each one is used (or any of them in **Admin › Data & storage › Key Vault**), and the app keeps them in
your Key Vault, named like the variable with `-` for `_` (`INFOBIP-API-KEY`). Nobody can read a key back, and every change
is in the audit log without its value. The kit creates the vault (`-CreateKeyVault`: RBAC, purge protection, a private
endpoint in subnet B) and gives the app's identity *Key Vault Secrets Officer* on it; **Admin › Data & storage › Key
Vault › Check access** confirms it. To use a vault of your own instead, give the identity that role and connect it
there, or, with the vault in the solution's resource group, pass `-KeyVaultName` (azd: `AZURE_KEY_VAULT_NAME`):

```powershell
az keyvault create -g <rg> -n <vault> -l westeurope --enable-rbac-authorization true --enable-purge-protection true --public-network-access Disabled
az role assignment create --assignee-object-id <app-identity-principal-id> --assignee-principal-type ServicePrincipal --role "Key Vault Secrets Officer" --scope <key-vault-resource-id>
```

A key can also come from the deployment, as a container app secret that references Key Vault; a key set in the app wins:

```powershell
az containerapp secret set -g <rg> -n <app> --secrets "connection-servicenow=keyvaultref:https://<vault>.vault.azure.net/secrets/servicenow-api-key,identityref:<app-identity-resource-id>"
az containerapp update -g <rg> -n <app> --set-env-vars "CONNECTION_SERVICENOW_KEY=secretref:connection-servicenow"
```

Admin shows where each key comes from (set in the app, the deployment's, or missing), never its value. Keys set in the
app survive every run of the script; container app secrets added by hand must be set again after an infrastructure run.

```mermaid
flowchart LR
  subgraph Internet["On the internet"]
    ACS["Communication Services<br/>call events · audio"]
    TMS["Microsoft Teams"]
    MON["Monitoring tools · outside parties"]
  end
  AFD["Azure Front Door Premium + WAF<br/>only the published paths"]
  subgraph Spoke["Your VNet · West Europe"]
    ENV["Subnet A /27<br/>Container Apps environment (internal)"]
    PE["Subnet B /26<br/>private endpoints"]
  end
  subgraph Hub["Hub"]
    DNS["Private DNS zones"]
  end
  PPL["People on your network"]
  ACS --> AFD
  TMS --> AFD
  MON --> AFD
  AFD -->|Private Link| ENV
  PPL -->|private DNS| ENV
  ENV --> PE
  PE --> AI["Azure AI Services<br/>Sweden Central"]
  PE --> WE["AI Search · Azure SQL · Storage<br/>Container Registry · Key Vault"]
  DNS -. resolves .- Spoke
  EVG["Event Grid (own identity)"] -->|trusted service| WE
```

<a id="option-1-one-command-with-the-azure-developer-cli"></a>

### Evaluate with the Azure Developer CLI

For a sandbox subscription: public endpoints secured by Microsoft Entra ID, every resource in one region that offers
Voice Live, no VNet. Not for production data.

```bash
git clone https://github.com/zhshah/QNBN-AI-Workforce.git
cd QNBN-AI-Workforce
azd auth login
azd up            # choose a subscription and a region with Voice Live, for example swedencentral or eastus2
```

`azd up` provisions everything in the table above that the template creates, builds the image in your registry, deploys
it and prints the console's URL. The post-provision hook ([`infra/hooks`](infra/hooks)) lists the next steps. To change
something, run `azd env set NAME value`, then `azd up` again:

| Setting | Default | What it changes |
| --- | --- | --- |
| `AZURE_RESOURCE_GROUP` | `rg-<environment>` | The resource group's name, for your naming convention |
| `CHAT_MODEL`, `CHAT_MODEL_VERSION`, `CHAT_MODEL_CAPACITY` | `gpt-5.6-luna`, default version, 100K TPM | The model the agents reason with |
| `EMBEDDING_MODEL`, `EMBEDDING_MODEL_CAPACITY` | `text-embedding-3-small`, 120K TPM | The knowledge base's embeddings |
| `MODEL_DEPLOYMENT_TYPE` | `GlobalStandard` | `DataZoneStandard` or `Standard` to keep processing in a data zone or region |
| `VOICELIVE_MODEL` | `gpt-realtime-1.5` | The Voice Live model for calls and the avatar |
| `ACS_DATA_LOCATION` | `Europe` | Where Communication Services keeps data at rest (for example `UAE`, `United States`) |
| `ACS_CALLER_ID` | *(none)* | The phone number, once bought (below). It can also be bought and picked later in **Admin › Communications** |
| `AZURE_KEY_VAULT_NAME` | *(none)* | An existing Key Vault in the resource group for the keys Global Administrators set in the app: the app's identity gets *Key Vault Secrets Officer* on it and the app is pointed at it (`KEY_VAULT_URL`). It can also be connected later in **Admin › Data & storage** |
| `DEPLOY_SQL` | `true` | `false` runs the Designer and the audit log from the data share |
| `ENABLE_TEAMS` | `false` | Adds the Azure Bot and its Teams channel (the app gets `TEAMS_BOT_RESOURCE_ID`, so **Admin › Microsoft Teams** checks it). A bot that signs in as an app registration instead of the managed identity needs its secret, `TEAMS_BOT_SECRET`: set it in **Admin › Microsoft Teams** (kept in the app's Key Vault) or with the deployment |
| `AUTH_CLIENT_ID`, `AUTH_CLIENT_SECRET`, `AUTH_TENANT_ID`, `ACCESS_REQUIRE_SIGN_IN` | *(none)* | Microsoft Entra sign-in in front of the console (the app registration may live in another tenant); `on` enforces each person's roles |
| `ACCESS_ADMINS` | *(none)* | A new deployment's first administrators: account names or Entra object IDs, comma-separated. They act as Global Administrators (signed in) only while nobody holds that role in **Access management**, so the organisation can give out its own roles; afterwards the setting does nothing. `deploy-enterprise.ps1 -RequireSignIn` names the account running it unless `-GlobalAdmins` says otherwise |
| `AUTH_OPEN_ACCESS` | `false` | `true` keeps the sign-in available but lets anyone with the link use the console without it (a demo shared with colleagues; keep `ACCESS_REQUIRE_SIGN_IN` off). Everyone runs the whole demo as the presenter, Access management, Guardrails, the Integration Hub and Admin included. The booth leads (visitors' personal details) need a signed-in account, connector keys made without signing in work for 7 days, and search engines are told not to list the site |
| `DEMO_TOOLS` | on | `off` for a customer's own deployment: no showcase, booth QR page, network simulator or autopilot. A Global Administrator can turn them back on in **Admin › Platform**. (There is no Reset demo: the app never wipes its records.) |
| `SYSTEM_HEALTH_ALERTS` | the hosted app only | `on` or `off` overrides whether **Monitoring & alerts** sends its alerts from this server (test alerts always go) |
| `COPILOT_ENTRA_CLIENT_ID`, `COPILOT_ENTRA_AUDIENCES` | *(none)* | People sign in to the agents from Microsoft 365 Copilot (Entra SSO) and Copilot Studio (OAuth 2.0): the Entra app that secures the MCP server, and the Application ID URI of the Teams developer portal's Entra SSO registration |
| `COPILOT_ENTRA_ALLOWED_TENANTS` | the app's own tenant | Microsoft 365 Copilot licensed in another tenant: the organisations (tenant IDs, comma-separated, the app's own included) whose people may sign in. Tokens are checked against each one's own issuer and Microsoft Entra's common signing keys; the app's own access to Azure, Dynamics 365, Fabric and Microsoft 365 stays `AZURE_TENANT_ID`'s. People of another organisation are not in the directory: add them by account name in **Access management › Users & groups › Other organisations** (their first sign-in links it to their account) |
| `COPILOT_EXTERNAL_DEFAULT_ROLE` | *(none)* | What people of those other organisations get while Access management gives them no role: none (they can sign in but use nothing), or a read-only role by ID or name, e.g. `auditor` (Auditor / Viewer). A role that changes anything is never given to a whole organisation (it is ignored, and said at start): give it to named people in **Access management › Users & groups › Other organisations**, where every role but Global Administrator can be given. Global Administrator stays with the organisation's own people |
| `D365_SALES_URL`, `D365_SERVICE_URL`, `D365_CONTACT_CENTER_URL` | *(none)* | Dynamics 365 environments |
| `FABRIC_QUERY_URI`, `FABRIC_DATABASE`, `FABRIC_WORKSPACE_ID` | *(none)* | The Fabric Eventhouse |
| `M365_MAILBOX` | *(none)* | The agents' Exchange Online mailbox. Once set it is the **only** sender: while Exchange doesn't accept the app's email, emails wait in the outbox (never ACS Email's Azure-managed address) |
| `GRAPH_CLIENT_ID`, `GRAPH_CERTIFICATE_PATH` | *(none)*, `~/.ai-workforce/graph-mail.pem` | A local (not hosted) copy has no managed identity: it sends as the mailbox with its own app registration (Exchange `Application Mail.Send` on that mailbox only, no reading). The certificate's private key stays outside the repository |
| `INFOBIP_*`, `WHATSAPP_*` | *(none)* | WhatsApp and SMS through Infobip |

<a id="option-3-cicd-with-github-actions"></a>

### CI/CD with GitHub Actions

- [`validate.yml`](.github/workflows/validate.yml) runs on every push and pull request. It compiles the Bicep, plans a
  public and a private deployment with the enterprise script, builds the app, runs the tests and builds the container
  image. Nothing is deployed.
- [`azure-dev.yml`](.github/workflows/azure-dev.yml) deploys the azd template, signed in with **OpenID Connect** (no
  Azure secret in GitHub). Set it up once with `azd pipeline config`, then start it from the Actions tab.
  `azd pipeline config` also copies the environment's settings (the `pipeline` list in [`azure.yaml`](azure.yaml)) to
  repository variables and secrets, so a deployment from GitHub keeps every setting.
- A private deployment's registry and app are reachable only from your network: its updates run from the jump host, or
  from a self-hosted runner inside your network ([Upgrade and roll back](#upgrade-and-roll-back)).

<a id="option-4-run-locally"></a>

### Run locally

```bash
npm ci
azd env get-values > .env      # or copy .env.example to .env and fill in the endpoints
npm run preflight              # checks every configured dependency with your Azure CLI sign-in
npm start                      # builds the console and serves it on http://localhost:3000
```

A local copy uses your `az login` identity. It doesn't answer the phone line or read the live event queues; only the
hosted app does.

### Sign-in and the first administrators

- **The app's own sign-in page in front of everything.** `-EntraAppClientId` (azd: `AUTH_CLIENT_ID`) turns on Container
  Apps authentication with `unauthenticatedClientAction: AllowAnonymous` ([`infra/modules/app-auth.bicep`](infra/modules/app-auth.bicep))
  and sets `AUTH_SIGN_IN=required`: the app itself ([`server/sign-in-gate.js`](server/sign-in-gate.js)) lets anyone not
  signed in reach only its sign-in page and the paths other services call (the authentication's `excludedPaths`, the
  same list); a page asked for leads to the sign-in page, an API call is refused with 401.
- **Everyone acts with their own roles.** `-RequireSignIn` (azd: `ACCESS_REQUIRE_SIGN_IN=on`) makes Access management
  enforce each signed-in person's roles; someone with no role sees *no access yet*.
- **The first administrators.** `-GlobalAdmins` (azd: `ACCESS_ADMINS`) names them: they act as Global Administrators only
  until someone is given that role in **Access management**, then the setting stops counting. A customer's tenant starts
  with no roles and no people.
- **Least privilege.** Every setting is the Global Administrator's alone; roles go to people or Entra groups (membership
  read live from Microsoft Graph), assignments can start later and end at a set time, and designated approvers decide by
  kind of request (nobody approves their own).

### Settings: in the deployment or in Admin

Only who the app is, who reaches it and where it is reached stay in the deployment; changing them means
deploying again:

| Setting | What it is |
| --- | --- |
| `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` | The app's managed identity and tenant (the template) |
| `PUBLIC_HOSTNAME` | The one host name people and callbacks use (`-PublicHostName`); the app answers no other |
| `AUTH_SIGN_IN`, `ACCESS_REQUIRE_SIGN_IN`, `ACCESS_ADMINS` | Sign-in, roles enforced, the first administrators (above) |
| `DEMO_TOOLS` | `off` with `-DisableDemoTools` (a Global Administrator can still change it in **Admin › Platform**) |
| Secrets (optional) | `CONNECTION_…`, `INFOBIP_API_KEY`, `INFOBIP_WEBHOOK_TOKEN`, `SMS_MC_API_KEY`, `MESH_KEY`, `AGENT365_SECRETS`, `TEAMS_BOT_SECRET` as the container app's secrets, only for a key not set in Admin (a key set in Admin, kept in the app's Key Vault, wins) |

Everything else the template sets is a starting value that Global Administrators replace in Admin; what they save wins
and is kept on the data share (`data/settings.json`, only what differs from the product's defaults):

| Settings | Where in Admin |
| --- | --- |
| `ACS_ENDPOINT`, `ACS_RESOURCE_ID`, `ACS_IMMUTABLE_ID`, `ACS_CALLER_ID`, the event queues, `EMAIL_SENDER`, `M365_MAILBOX` | **Communications** |
| `VOICELIVE_ENDPOINT`, `VOICELIVE_MODEL` | **Communications › Voice calls** |
| `CHAT_DEPLOYMENT`, `EMBEDDING_ENDPOINT`, `EMBEDDING_DEPLOYMENT`, `SEARCH_ENDPOINT`, `SEARCH_INDEX`, `DOCINTEL_ENDPOINT` | **AI control center** |
| `SQL_SERVER`, `SQL_DATABASE`, `AZURE_MAPS_CLIENT_ID`, `KEY_VAULT_URL` | **Data & storage** |
| `TEAMS_BOT_NAME`, `TEAMS_BOT_RESOURCE_ID` | **Microsoft Teams** |
| `D365_*`, `FABRIC_*` | **Integrations** (**Use the deployment's settings** goes back) |
| `COPILOT_ENTRA_*`, `COPILOT_EXTERNAL_DEFAULT_ROLE` | **Copilot & MCP sign-in** |

### After deployment: configure it in the app

Sign in as one of the first administrators and work through it in this order; each area has a check or a test.

| | Where | What |
| --- | --- | --- |
| 1 | **Access management** | The Global Administrator role for a named person or an Entra group (the first administrators then stop counting); roles for groups, assignments for a set time, the approvers |
| 2 | **Admin › AI control center** | The text model, embeddings, AI Search and Document Intelligence (Sweden Central for the models), a test each; the monthly budget and its alerts |
| 3 | **Admin › Communications** | The checklist: the resource, phone numbers (added and bought there, where Azure sells them to the subscription's billing country), email domain and senders, incoming-event queues, Voice Live, partners' keys, a test per channel |
| 4 | **Admin › Data & storage** | Azure SQL (the Designer and the audit log) and Azure Maps, checked with the app's identity; the Key Vault the integrations' keys are kept in (**Check access**) |
| 5 | **Admin › Audit & logging** | Retention (365 days by default, up to 10 years), what else is logged, the copy in the container's log for Microsoft Sentinel |
| 6 | **Admin › Monitoring & alerts** | Who is alerted, how and when; a test alert |
| 7 | **NOC › Monitoring integrations** | Each monitoring tool as a source: its address `https://<host>/api/public/alerts/<source id>` and a token shown once |
| 8 | **Admin › Microsoft Teams**, **Admin › Integrations**, **Admin › Connections**, **Admin › Copilot & MCP sign-in** | The bot and the Teams app; Dynamics 365 and Fabric; outside systems' APIs; Microsoft 365 Copilot's sign-in |
| 9 | **Admin › Organisation**, **Processes**, **Messages**, **Agents**, **Skills**, **Cases & parties**, **Pages & tabs** | The organisation's own rules, words, agents and pages |
| 10 | **Admin › Platform**, **Admin › Industry** | Showcase tools off, industry changes locked |

Then check it: `az containerapp exec -g <rg> -n <app> --command "node scripts/preflight.js"` checks every Azure
dependency from inside the container with the app's identity; **Admin › Monitoring & alerts** shows every service
working; **Audit & logs › Verify integrity** reports an unbroken chain; a monitoring tool's test notification reaches the
NOC's alert centre.

Each step below is optional, and each one turns on part of the console.

| Step | How |
| --- | --- |
| A phone number for calls and SMS | **Admin › Communications › Phone numbers › Add a number** (search, then buy, where Azure sells numbers to the subscription's billing country) or the Azure portal (Communication Services → Phone numbers → Get), then pick it in **Admin › Communications** (or `azd env set ACS_CALLER_ID +1…` and `azd up`) |
| Dynamics 365 | In the app: **Admin › Integrations › Dynamics 365** drafts the request to the organisation's Dynamics 365 administrator (a dedicated non-production environment, the app's identity as an application user, the tables the app uses), checks what the environment has, and prepares what is missing: tables, columns, keys and queues. Production environments are refused. Or with the scripts: `scripts/d365-setup.js` installs the hotel solution: guest columns and key, mission and reservation columns, forms, views, queues, QAR currency, the GuestBooking table, and a role for the app's identity. `scripts/d365-history.js` loads 90 days of history and `scripts/d365-dashboard.js` publishes the dashboard. Either way, the environments are entered in **Admin › Integrations** (no redeploy). |
| Microsoft Fabric | In the app: **Admin › Integrations › Microsoft Fabric** drafts the request (a workspace with an Eventhouse, the database roles for the app's identity), checks the KQL database's tables, functions and streaming, and creates what is missing. Or with the scripts: `scripts/fabric-setup.js` creates the Eventhouse tables and functions and grants the app's identity. `scripts/fabric-backfill.js` loads 90 days and `scripts/fabric-dashboard.js` publishes the Real-Time Dashboard. Then enter the Eventhouse in **Admin › Integrations**. |
| Exchange Online mailbox | `scripts/m365-mail-grant.ps1 -Mailbox <mailbox> -AppId <identity client ID> -ServicePrincipalObjectId <identity principal ID> -AdministrativeUnitId <unit>` (an Exchange administrator) grants Mail.Send and mail reading on **one** mailbox only (RBAC for Applications, scoped to an administrative unit whose only member is that mailbox). For a local copy, run it with that copy's app registration and `-Roles "Application Mail.Send"` (it sends, only the hosted app reads) |
| Entra ID directory (Access management) | `scripts/graph-directory-grant.ps1 -TenantId <tenant> -ServicePrincipalObjectId <identity principal ID> -AppUrl https://<host>`, run once by a Global Administrator or Privileged Role Administrator: read-only `User.Read.All` and `GroupMember.Read.All`. Also gives the account menu each person's photo and job title, and group roles their live membership |
| Microsoft Teams | `-EnableTeams` (azd: `ENABLE_TEAMS=true`), then **Admin › Microsoft Teams**: download the Teams app and upload it in Teams |
| Microsoft 365 Copilot and Agent 365 | `azd env set COPILOT_ENTRA_CLIENT_ID …` and `COPILOT_ENTRA_AUDIENCES …` for people's sign-in (with Copilot licensed in another tenant, also `COPILOT_ENTRA_ALLOWED_TENANTS …` and `COPILOT_EXTERNAL_DEFAULT_ROLE …`), then **Platform → Microsoft 365 Copilot → Download the Copilot agent**; **Platform → Microsoft Agent 365** gives the `a365` commands, and the command it shows (`pwsh scripts/agent365-register.ps1` with the tenant, the console's address and the MCP scope) registers each agent and the MCP server in the Agent 365 tenant; `pwsh scripts/agent365-connect.ps1 -TenantId <tenant> -AppUrl https://<host> -ResourceGroup <rg> -AppName <app> -Apply -AzdEnv` then sets `AGENT365_TENANT_ID`, `AGENT365_AGENTS` and the secret `AGENT365_SECRETS` (or set it in **Admin › Data & storage › Key Vault**) so IT switches agents off in Microsoft Entra; or add `/mcp` as a tool in Copilot Studio |
| Business systems | **Integration Hub → Webhooks & signals**: point a Power Automate HTTP action or any webhook at `/api/signals/<connector>` with a connector key |
| The Documentation film | Upload the walkthrough film (`walkthrough-qnbn-1080p.mp4` and `-720p`, provided separately: too large for the repository) to `media/` on the data share; the console streams it |

| More scripts | Purpose |
| --- | --- |
| `npm run seed` | Sets up a new copy's starting records: guests and bookings, workflows, the outbox and the clock, then rebuilds the search index (a test copy; never a customer's deployment) |
| `npm run simulate -- G1001 pre_arrival` | Rehearses a call with a synthetic guest voice, no phone needed |
| `scripts/fabric-query.js`, `scripts/fabric-check.js` | Run a KQL query; round-trip test of streaming ingestion |

### Upgrade and roll back

The app's state lives on the Azure Files share at `/app/data` and in Azure SQL, never in the image, so a new version is a
new revision of the same container app with the same settings and data. One replica runs at a time and a new revision
ends the calls in progress: upgrade when no call is live.

```powershell
az storage share-rm snapshot -g <rg> --storage-account <storage> --name app-data          # before: the data share
az containerapp show -g <rg> -n <app> --query "properties.template.containers[0].image" -o tsv   # the version running now
az acr build --registry <registry> --image ai-workforce:<tag> .                      # or docker build and push on the jump host (a private registry)
az containerapp update -g <rg> -n <app> --image <registry>.azurecr.io/ai-workforce:<tag>
```

- **Roll back**: `az containerapp update` to the previous tag (`az containerapp revision list` shows them). The data stays;
  restore it only when the newer version changed data you need back: the share from its snapshot, Azure SQL to a point
  in time from its automatic backups (`az sql db restore … --time`, then **Admin › Data & storage** names the restored
  database).
- **Infrastructure changes**: run the script again with the same parameters, after `-WhatIf`; `-ImageTag <current tag>`
  keeps the version running and skips the build. The template sets the container app back to its own definition, so
  after such a run bind the host name again and set again the secrets and variables added by hand (`CONNECTION_…`).
- **Watch it**: **Admin › Monitoring & alerts** for the services, **Audit & logs** for what happened, and Log Analytics
  for the container's log: `ContainerAppConsoleLogs | where Log startswith "AUDIT "` gives the audit entries, and the
  hourly `AUDIT-ANCHOR` lines the chain's latest hash.

### A customer's own deployment: set up in the app, not in code

| | How |
| --- | --- |
| Sign-in | `-EntraAppClientId … -RequireSignIn` (azd: `AUTH_CLIENT_ID`, `ACCESS_REQUIRE_SIGN_IN=on`). The console's address opens its own sign-in page (the organisation's logo and colours over the fibre-light background, the core features, **Sign in with Microsoft**); Container Apps authentication lets requests through (`AllowAnonymous`) and the app lets anyone not signed in reach only that page and the routes other services call (`server/sign-in-gate.js`, the same list as the authentication's excluded paths). The top bar shows who signed in: name, job title and Entra photo. **Sign out** comes back to the sign-in page, which never signs anyone in by itself; a session that ended mid-work does too, and signing in returns to the page they were on |
| Roles | **Access management** gives roles to people or to Entra security groups; membership is read live from Microsoft Graph (nested groups included). Assignments can start later and end at a set time. Every read and change is checked: someone with no role sees *no access yet* and gets no data |
| First administrator | `-GlobalAdmins` (azd: `ACCESS_ADMINS`): they administer the new console until a Global Administrator is assigned in Access management. A customer's tenant starts with no roles and no people: the demo's role assignments and directory copy load only in the demo tenant, and the directory is read from the organisation's own Microsoft Entra ID |
| Approvers | **Access management › Approvers**: who decides each kind of request the AI agents bring to a person, in order; nobody approves their own request |
| Audit & logs | Everything that happens is recorded in Azure SQL (`dbo.AuditLog`, created by the app), each entry sealed with a hash of the one before. Auditors (the **Auditor / Viewer** role, permission `view.audit`) search, read, export and verify it in **Audit & logs**, with quick searches, advanced filters, saved searches and a summary by person, action or day; **Admin › Audit & logging** sets the retention and what else is logged |
| Reports | **Reports**: security, access and privileges, administration changes, who did what, the AI agents, AI usage and cost against the budget, approvals, communications, integrations, system health, NOC alerts, data access and the compliance summary, for any period, from the audit log in Azure SQL and the AI meter. Auditors run and export them; Global Administrators email them or schedule them daily, weekly or monthly |
| Monitoring tools | **NOC › Monitoring integrations**: Azure Monitor, Prometheus Alertmanager, Grafana, Zabbix, SolarWinds, Nagios/Icinga, Splunk, ServiceNow, Datadog or generic JSON post to `https://<host>/api/public/alerts/<source id>` with the source's own token; tools outside your network need that path on Front Door |
| Leaders' dashboards | **Admin › Dashboards** renames Network today's tabs (CEO, CTO, …) and restricts each to its own permission, its data and the AI's answers included. The built-in *CEO dashboard*, *CTO dashboard* and *Planning & growth dashboard* roles each add one, on top of a person's other roles |
| Demo tools | `-DisableDemoTools` (`DEMO_TOOLS=off`); **Admin › Platform** for Global Administrators. There is no Reset demo: the app never wipes the organisation's records |
| Industry | Not in the top bar or the account menu. **Admin › Industry**: industry changes are off for the deployment until a Global Administrator turns them on by typing *enable industry changes* (off again in one click; the Industry studio and its shortcuts are hidden while off). Then each change takes two more steps: allow it for 15 minutes to 2 hours, then confirm the edition by typing its name; each switch locks it again |
| Footer and credit | The footer's text is the organisation's (**Admin › Footer**); the credit *Solution developed by Zahir Hussain Shah* and the Microsoft logo are part of the product and can't be changed |
| Dynamics 365 and Fabric | **Admin › Integrations**, step by step for each: **Ask your administrator** (the request text, ready to copy or email), **Connect** (the environment and Eventhouse addresses, **Test connection** with the app's identity), **Modules** (Dynamics 365: Customer Service, Sales and Contact Center, which the app writes to; Field Service, Customer Insights, Project Operations, the finance and operations apps (Finance, Supply Chain Management, Commerce, Human Resources) and Business Central, read only; each with a switch, a connection test, a readiness check and its own request), **Check readiness** (what the environment has and what is missing), **Prepare** (creates what is missing, after confirming the environment is not production), then **Save** and **Apply now** (the app restarts within about a minute and keeps them; **Use the deployment's settings** goes back). **Data sources**: paste a Dynamics 365 view's link, pick a table, a finance and operations data entity or a Business Central entity and its columns, or write a Fabric KQL query, preview the rows and save it: the Designer's Find steps and the agents read it like the built-in records, and it is kept in Azure SQL with the processes |
| Least privilege | Every setting is the **Global Administrator**'s alone: Admin, Access management, integrations, Human in the loop, knowledge sources, guardrails, the autonomy policy, the home page and the AI agents themselves. No other role, built-in or custom, can hold those permissions (a custom role saved earlier keeps none of them); everyone else sees, operates and designs processes within their roles |
| Pages and tabs | **Admin › Pages & tabs** hides the pages and tabs the organisation doesn't use, for everyone: the navigation, search and links leave them out (Access management, Admin and About always stay). Each custom role can also list the pages its people see (**Access management › Roles**); what they may read or change stays with their permissions |
| AI agents | **Admin › Agents**, or **Save** in the Agent Studio, in any edition at any time: each agent's name, title, department, its instructions (expertise, manner and rules, added to every prompt, call and message it handles), voice, skills and languages, with its picture. Kept per edition; an empty field keeps the edition's own |
| Walk-up avatar | **Admin › Live studio**: the hotel's lobby concierge (key-card recognition and passport self check-in, each can be switched off), QNBN's assistant for staff (it greets whoever is signed in, reads the live records and Dynamics 365, and turns requests into plans in the AI Orchestrator for them to confirm; or the service desk for clients' representatives), and the other editions' front desk; their welcome lines and suggested questions |
| Escalations | **Human in the loop › Escalation rules**: each rule opens with one plain sentence of what happens, then **Who takes part** (a card per person: photo, title, the steps they are in, how they can be reached, **Choose someone else**, **Add a mobile number**, or the same people as another rule) and **How and when** (the steps as a timeline). People are found in Microsoft Entra ID by name, account, job title or department (the app's directory, then Microsoft Graph for anyone who joined since its last sync) |
| Acting as | The AI Orchestrator's **Acting as** card shows the signed-in person (their Entra photo, name, title and account), their roles in plain words (through which group, until when) and what plans may do on their behalf, yes or no, up to their approval limit |
| Organisation logos | **Admin › Organisation logos** › **Add an organisation**: pick a client or partner without a logo (the app's records, or Dynamics 365 accounts with their website) or type any name, read the logo from its website or upload it, and add the other names it goes by. **In the app without a logo** suggests the missing ones |
| Microsoft Teams | **Admin › Microsoft Teams**: the Azure Bot (app ID, tenant, how it signs in: the app's managed identity, another one, or an app registration whose secret, `TEAMS_BOT_SECRET`, is set there, write-only, and kept in the app's Key Vault), **Check the bot** (endpoint, app ID and Teams channel through Azure; fixes the endpoint or gives the command), the Teams app package and its texts, where approval cards go (each approver's chat, a team channel or both) and what happens when nobody can be reached in Teams, reminders, which AI agents people chat with, and **Send me a test card** |
| Monitoring & alerts | **Admin › Monitoring & alerts**: a tile per service (calls, SMS, WhatsApp, email, the AI models, AI Search, Azure SQL, Fabric, Dynamics 365, Microsoft Graph, Teams, the background jobs and the platform itself) with its state and since when, the incidents (acknowledge stops the reminders) and every alert sent, and the alert rules: which services, from which severity, to whom (people and groups from Entra ID, addresses, numbers or the Global Administrators), on which channels, with repeats, recovery notices, quiet hours and a daily summary, each with **Send a test alert**. The top bar's dot shows everyone whether all is well. The app finds its own Azure resources with Monitoring Reader on its resource group |
| Live Operations and 3D twin | **Admin › Displays**: per edition, which layers people see and which start on; map styles, lenses and views offered and where the camera starts; key figures, panels and buttons; the faults and what-ifs offered (simulated faults and real alarms remain demo tools); rendering, names, animation, slow turn for a big screen, the tour and refresh. Hidden means not drawn; people's own choices are remembered until the start changes |
| Messages | **Admin › Messages**: the wording of every email, SMS, WhatsApp message, Teams card and call script the platform sends (escalations, shift handovers, board packs, planned-work notices, the agents' chat replies), with `{{placeholders}}` filled in when it is sent and a preview. Lists, figures and layout stay in the product |
| Value created | **Admin › AI value & ROI**: the organisation's own rates, times and costs behind every "value created" figure: staff cost per hour, the minutes each piece of work takes people, AI and call costs, platform costs, the business assumptions, and (Telecommunications) the CEO's value rules. Each figure's **How calculated** shows the inputs it used and whose numbers they are ("Finance, FY2026 budget"); until someone enters them, the screens say they are the product's reference figures |
| AI usage and governance | **Admin › AI control center**: the models and AI services (default text model, embeddings, AI Search, Document Intelligence, more deployments) with a test each and what Azure has deployed; each part of the app's AI (on or off, model and fallback, output limit, reasoning effort or temperature, daily cap, essential); usage and cost by part, model, agent, person and channel with the latest calls and what Azure billed; a monthly budget with alerts and what happens when it is spent; prices; the Voice Live tuning; a playground; an advisor; and the switch that pauses AI everywhere but the essential parts |
| Communications | **Admin › Communications**, with a checklist at the top (each item live-checked, with **Fix** taking you to its section, and the app identity's IDs with the `az role assignment create` commands it needs). **Azure Communication Services**: pick a resource the app's identity can see or paste its resource ID; its endpoint and immutable ID are read from Azure, **Test** checks it, and the change applies at once (the app also starts without `ACS_ENDPOINT`: calls, texts, WhatsApp and ACS email then say where to set it up). **Phone numbers**: the resource's numbers with their type, country, capabilities and monthly cost; pick the calls, SMS and WhatsApp numbers (checked against what each can do); **Add a number** searches what Azure sells (country, type, capabilities, area code, how many), holds the numbers found for about 15 minutes and buys them once *buy* is typed; **Release** gives one back (a number in use asks for another first). **Email**: the linked domains (Azure-managed or custom), their verification state and the DNS records to add, the senders; add a sender, a domain, verify it, link it or create an email service. **Incoming events**: the queues for calls, texts, WhatsApp and email delivery reports, checked end to end (topic, subscriptions, event types, queue access), and **Create them** builds what is missing. **WhatsApp**: the channel ID (verified), the approved templates to pick from, a test send; **SMS**: sender, countries, opt-out note and a test send; Voice Live and the call limits and voices; Infobip. When the app's identity may not change Azure, each action shows the exact `az` command to copy instead. Creating the resource itself (the template does) and registering the WhatsApp channel stay in the Azure portal. Partners' keys (Infobip, Messaging Connect) are set on their cards, write-only, and kept in the app's Key Vault: the panel says where each comes from, never its value |
| QNBN's processes | **Admin › Processes** (Telecommunications): service levels and credits, the working week and public holidays, the order journey's stage and gate names, owners and typical days, capacity thresholds, repair reserve, growth window and horizon, build costs, rollout targets by year and the resilience audit's failure rates. The history keeps the published rules; everything worked out from then on follows the saved ones |
| Guardrails | **Guardrails**: before a policy is added (and on every policy) it says what it will impact: which agents, operations, Designer process steps and running missions, and how often it would have stepped in over the last 7 days. Whatever a guardrail blocks, screens or sends to a person names it, with a link: the API's answer, the mission step and its status, the plan, the approval card and the enforcement log |
| Every setting | Saved in the app's data share (`data/settings.json`); only what differs from the product's defaults is kept, every change is in the audit log, and every open console follows at once |

## Microsoft Cloud, end to end

| Service | How the agents use it |
| --- | --- |
| **Azure Container Apps** | The agents' runtime: one Node.js 24 container with its own managed identity |
| **Microsoft Foundry: Azure AI Voice Live** | Speech-to-speech phone calls and the lobby avatar (`gpt-realtime`), with English and Arabic voices |
| **Azure OpenAI** | Planning, triage, summaries, Copilot insights, drafting, report building, KQL for "Ask Fabric", embeddings |
| **Azure AI Search** | Hotel knowledge and the current guest's profile, retrieved before every answer (RAG); and the business's records (clients, agreements, the people directory, partner AI agents) embedded for search by meaning, kept in step with their systems (`search_records`, a fallback before any "not found") |
| **Azure AI Document Intelligence** | Passport reading for self check-in at the lobby avatar (images are never stored) |
| **Azure Communication Services** | Call Automation (inbound, outbound, three-way calls, recording), SMS, WhatsApp (Advanced Messaging) and email |
| **Azure Event Grid + Storage queues** | Incoming calls, texts and WhatsApp messages reach the app, delivered with Event Grid's own identity |
| **Azure SQL Database** | The Designer: business processes, agents, contacts and customers (Microsoft Entra authentication only) |
| **Dynamics 365** Sales, Customer Service, Contact Center | System of record: Customer 360, bookings, cases from missions, AI conversations on the timeline, upsells as opportunities, hand-offs to people |
| **Microsoft Fabric** Real-Time Intelligence | Every event streamed to an Eventhouse: 90-day history, live dashboards, AI-built reports and "Ask Fabric" |
| **Microsoft 365**: Exchange Online, Teams, Entra ID | The agents' own mailbox (mailbox-scoped RBAC for Applications), Teams chat and approvals (Azure Bot, keyless), directory sync for Access management |

**Keyless end to end:** every call to Azure, Dataverse, Fabric and Microsoft Graph uses the app's managed identity and a
role. The code and configuration contain no keys or passwords.

## The same agents in Microsoft 365 Copilot, Copilot Studio and Agent 365

The workforce is not locked inside one console. **Platform → Microsoft 365 Copilot** and **Platform → Microsoft Agent 365**
show each integration as three steps (with the agent package and the Agent 365 CLI commands for this app), and the
**Integration Hub** publishes the workforce through open standards, under the same rules. Its overview shows each door,
who is connected through it, everything that came through today and what it produced; each door has its own page
(**Copilot & MCP**, **Partner agents (A2A)**, **TM Forum Open APIs** in the QNBN edition, **Webhooks & signals**):

| Way in | What it is | Endpoint |
| --- | --- | --- |
| **Microsoft 365 Copilot** | A declarative agent (Teams manifest 1.22, declarative agent v1.6, plugin v2.4 with an MCP runtime), downloaded from the page and checked against Microsoft's schemas. People sign in with **Microsoft Entra ID single sign-on**, so the agents act as each person with their own role. The agent ("AI Workforce") is the same in every industry edition: it declares every edition's tools and asks `workforce_status` which edition the console runs, so it keeps answering for the live edition after the console switches (and reads any other edition's figures on request). Optionally, the Teams bot also appears in Copilot Chat as a custom engine agent. | `/api/copilot/agent-package` |
| **Copilot Studio, Agent 365, GitHub Copilot** | A Model Context Protocol server (Streamable HTTP, JSON-RPC 2.0, MCP sessions) whose tools follow the edition. Every edition lists `workforce_status` first (the edition running now, its organisation, AI agents and live headline figures; with `industry`, another edition's, read from its own systems) and has `ask` (any question, answered from the systems with sources), `request_work` and `confirm_plan` (the AI Orchestrator plans the work; nothing runs until it is confirmed), `list_processes` and `run_process` (the Designer's processes). The hotel adds rooms, rates, bookings, `ask_agent`, `start_mission` and `change_room_rate`; QNBN adds `network_status`, `check_feasibility` and `twin_what_if`. Every edition's server also answers the others' tools (an agent package from another edition keeps working): their reads come from their own edition's systems and say so, and their changes wait until that edition runs. People sign in with Microsoft Entra ID (OAuth 2.0, with RFC 9728 protected-resource metadata); systems use a connector key. | `/mcp` |
| **Other AI agents** | An Agent2Agent endpoint and agent card, with each AI agent as a skill. In the QNBN edition a partner's agent (an operator's NOC, a contractor) writes to the service desk in plain words: it identifies the organisation, reads its records and hands the work over. **A partner's agent writes to the workforce** on the Hub tries it. | `/a2a`, `/.well-known/agent-card.json` |

- **Governed by design**: every call runs as a real person. Someone signed in with Microsoft Entra ID acts as
  themselves, with their own role in Access management. A connector key, meant for systems and automation, acts as the
  person who created it, with their role as it is now. Keys are kept only as hashes and can be read-only. Each caller
  is limited to 60 requests a minute, every call is audited, and each MCP session is its own conversation with the
  agents. Work beyond an agent's limit goes to the designated approver in Teams, and the mission records where it was
  asked (*Rate change asked in Microsoft 365 Copilot*).
- **Agent 365 readiness**: each agent's permissions, autonomy, tools and checks, with the `a365` commands to register them.
- **Each agent in Microsoft Agent 365**: `pwsh scripts/agent365-register.ps1` (with the tenant, the console's address and the MCP scope: **Platform → Microsoft Agent 365** shows the command) registers every AI agent of the running
  edition on its own in the Agent 365 tenant (`QNBN-Layla Blueprint`, `QNBN-Layla Identity`, `QNBN-Layla Agent`, and so
  on), then the MCP server with Microsoft Entra sign-in (EntraOAuth, the app's `access_as_user` scope), declaring the
  tools exactly as the server lists them (`scripts/agent365-mcp.mjs`). It shows the plan and asks first (`-DryRun` only
  shows it); a tenant administrator then approves the server in the Microsoft 365 admin center (Agents › Tools ›
  Requests). During preview a registered MCP server can't be republished with other tools (an administrator can delete it
  in Agents › Tools), so run it while the edition you want is live. Calls through Agent 365 run as the signed-in person
  and show as Agent 365's in Integration Hub. Approved, it is a tool in Copilot Studio (Tools › MCP Server), Visual Studio
  Code, Claude Code and GitHub Copilot CLI, not in Microsoft 365 declarative agents; Microsoft Defender advanced hunting
  shows its calls (`CloudAppEvents | where ActionType == "ExecuteToolByGateway"`).
- **IT's on/off switch for each agent (Microsoft Entra Agent ID)**: after `pwsh scripts/agent365-connect.ps1 -TenantId <tenant> -AppUrl https://<host> -ResourceGroup <rg> -AppName <app> -Apply -AzdEnv`,
  each registered agent acts only while the organisation's Microsoft Entra issues its agent identity a token: every
  minute the app asks for one (the blueprint's credential, then the exchange for the agent identity). When IT disables
  the identity (Entra admin center › Entra ID › Agents › Agent identities › *QNBN-Karim Identity* › Disable), blocks it
  with a Conditional Access policy or deletes it, the agent is blocked here within a minute, wherever it is asked:
  everything it would do is denied, the AI Orchestrator plans around it (and says so in Microsoft 365 Copilot), and it
  tells anyone who talks to it. Enable the identity and it is back. Each change is in Access management's audit log, and
  **Platform → Microsoft Agent 365** shows every agent's identity live (Active, Blocked by IT) with **Check now**. A check
  that fails for another reason (the network, an expired secret) never stops an agent. A registration is its agent's
  while the agent carries its registry name (`QNBN-Karim` while QNBN's edition runs).
- **Try it as Copilot calls it**: a console that sends the same `tools/call` request and shows the answer.

## Webhooks & signals: any system, one signal, the right agent

**Integration Hub → Webhooks & signals** wires the systems a business already runs to the agents. A system posts its own JSON
to `/api/signals/<connector>` with a connector key. The connector maps it (or the AI triages anything in words), and the
right agent starts the work in seconds, through the same playbooks, approvals and audit trail.

| Connector | Signal | Who acts |
| --- | --- | --- |
| Dynamics 365 Field Service · Azure IoT Hub | An in-room equipment fault | Yousef: work order, duty engineer phoned, guest informed |
| ServiceNow | A priority incident affecting a guest | Sam: diagnosis and on-call escalation |
| Microsoft Forms · Power Automate | A guest scores the stay 3 or less | Layla: service recovery |
| Flight status · Amadeus, FlightAware | An arriving guest's flight is delayed | Karim: the pickup is rebooked |
| Microsoft Shifts · Workday | A sick call on today's roster | Hana: standby staff called |
| Oracle OPERA Cloud | A late check-out request | Reem and Yousef: priced and planned |
| Reviews · TripAdvisor, Google | A negative review by a guest in house | AI triage: cause fixed, guest recovered |
| Any system, in words | Anything written | AI triage: the right agent and playbook |

In the QNBN edition the connectors are QNBN's own: an NMS alarm (Nokia NSP, Ciena) starts its runbook, a ServiceNow
incident on a client's circuit opens a trouble ticket on that circuit (a Dynamics 365 case, a Fabric row and a TMF621
event), and anything in words starts an alarm's runbook or becomes the AI Orchestrator's plan for a person to confirm.
Every other industry edition has its own three:
- its monitoring and business systems, whose alarm starts its runbook;
- a client's ServiceNow, whose incident the AI Orchestrator plans for a person to confirm;
- anything in words.

Each connector's sample is the edition's own.

**Approval simulator** (**Platform → Microsoft Teams**): for demos, the whole human-in-the-loop on one screen. An agent
asks for approval and the approver's Teams card appears on a phone. **Approve** or **Reject** is pressed as that person
(recorded as a Teams decision, marked simulated, with whoever pressed it in the audit trail), and the mission's steps
show the agent finishing the job. It works in demo mode only: with sign-in enforced, approvers decide for themselves.

## Reuse it in any industry

The pattern is industry-neutral; the hotel is just one configuration.

- **Industry packs** (`server/industry-packs.js`): hospitality, banking, retail, healthcare and telecommunications in
  one click, and Azure OpenAI drafts a pack for any other industry. A pack recasts the agents, indexes its knowledge,
  and installs its processes, contacts, terms and theme. The data stays as it is.
- **Telecommunications edition** (`server/industry-telecom.js`): built around a national passive fibre network (QNBN),
  with 45 runbooks, including one for every client QNBN lists. Examples: the Lusail fibre cut, central office
  power, predictive fibre repair and a subsea fault. A **monitoring alarm** sent by SMS, WhatsApp or email starts the
  matching runbook at once. Its business records (`server/qnbn-data.js`, `server/qnbn-commercial.js`) are the same in
  the app, Dynamics 365 (`scripts/qnbn-d365.js --setup --seed`) and Fabric (`scripts/qnbn-fabric.js --backfill`).
  In Dynamics 365 each client is a full record (`server/qnbn-profiles.js` for the company facts, from public sources;
  `server/qnbn-d365-crm.js` for the account, contacts, entitlements, catalogue and timeline; `server/qnbn-d365-forms.js`
  for the forms). The app refreshes each account's figures every six hours and after its orders, tickets, complaints
  or invoices change.
  An environment without the Dynamics 365 apps (a Developer or plain Dataverse environment has no case, opportunity,
  product, price list or entitlement table) works too: the same script sees there is no case table and builds QNBN's
  own tables in their place (QNBN Case for trouble tickets, major incidents, complaints and billing disputes; QNBN
  Opportunity, Product, Price List and Support Entitlement), with the same views, forms, a dashboard and the QNBN
  Network Operations app, then loads the same records. The app finds this once per environment and writes and reads
  those tables instead (`server/dataverse-only.js`, `scripts/qnbn-dataverse.js`); `--dataverse --dry` prints every
  request without sending any. Set `D365_SALES_URL` to the same environment so the pipeline is read there too.
  It brings QNBN's own logo (`public/brand/qnbn-*.png`): on the navigation and the splash, behind the home page's
  masthead, on documents and emails, and "qn" as the browser icon. Admin › Logos & imagery can still replace each one.
  For a while (6 to 23 November 2026, while the open demo link went round) the organisation had the Al Thuraya name;
  `server/rebrand.js` renames either way (`BRAND` is the name the code uses). The app's own data and the designer's
  Azure SQL tables take the code's name at startup, Dynamics 365 with `node --env-file=.env scripts/rebrand-d365.js
  --apply` and Fabric with `node --env-file=.env scripts/rebrand-fabric.js --apply` (`--to` names the other way; each
  counts what it would change without `--apply`).
- **Agent Studio** (`server/studio.js`, `server/skills.js`): a new agent from one sentence; every skill is a live
  integration.
- **Designer** (`server/designer.js`, `server/playbooks/`): business processes as calls, messages, Dynamics 365 tasks
  and hand-offs, drawn on a canvas or described in plain words. Processes work on business data without code:
  - **Find in Dynamics 365** (`server/designer-data.js`): a list (clients, agreements, cases, orders, invoices, vendors,
    work orders or guests), a few conditions, an order and a limit, with a live preview of what matches today. The
    organisation's own data sources join the list: a Dynamics 365 view by its link, a table with chosen columns, or a
    Microsoft Fabric KQL query, added in **Admin › Integrations › Data sources** (`server/integration-sources.js`).
  - **For each record**: one email, SMS, WhatsApp, Dynamics 365 task or note per record found, filled with the
    record's own fields (`{record.Notice by}`).
  - **Choose a vendor** (`server/vendors.js`, `server/vendor-directory.js`): the vendors and partners managed in
    Dynamics 365 (accounts with their status, agreement, rates and compliance dates, and a Vendor Work Order table),
    ranked by rating, punctuality, response and cost; the step raises the work order (with the case's ticket or the
    order's number when the run is about one), a decline cancels it and tries the next vendor, and a work order
    Dynamics 365 refuses shows on the step.
  - **AI decision**: the agent chooses a route from what the work knows, and says why.
  - **Record triggers** (`server/designer-watch.js`): a process starts by itself for each new record that matches
    (an insurance certificate expiring, an invoice 30 days overdue).
  - **AI studio** (`server/designer-ai.js`): change a process by saying what to change, review it with scores and
    fixes, and rehearse it on today's data without contacting anyone. Ready-made processes are in
    `server/designer-templates.js`; **Vendors & partners** is its own tab.
- **Adapters, one module each**:
  - `acs-leg.js`: calls
  - `whatsapp.js`, `sms.js`, `mailer.js`: messaging and email
  - `voice-agent.js`: Voice Live
  - `knowledge.js`: AI Search; `records-index.js`: the records indexed for search by meaning
  - `dataverse.js`, `dynamics.js`: Dynamics 365
  - `fabric.js`, `insights.js`: Fabric
  - `teams.js`: Microsoft Teams
  - `copilot.js`: the MCP server, A2A and the Microsoft 365 Copilot agent
  - `signal-hub.js`: connected systems' signals
  - `checkin.js`: Document Intelligence
- **Branding without code**: in **Admin**, change the name, logo, palette, terms and home page.

To adopt it: deploy (above), connect Dynamics 365 and Fabric with the setup scripts, apply or draft your industry pack,
then shape the agents and processes in the Agent Studio and the Designer.

## Responsible AI, security and governance

**Identity and access**

- **No secrets**: one managed identity with Azure RBAC to every service. Local authentication is off on Azure AI
  Services and AI Search, Azure SQL accepts Microsoft Entra ID only, the registry has no admin user, and Event Grid
  delivers with its own identity.
- **Least privilege beyond Azure**:
  - Exchange RBAC for Applications scopes mail to one mailbox;
  - Dataverse application users have least-privilege roles;
  - Microsoft Graph access is read-only;
  - Teams messages from other organisations are ignored.
- **Signed inbound traffic**: ACS callbacks and media streams (JWT), Teams activities (Bot Framework tokens) and Infobip
  webhooks (a token) are verified before they are read. Other cross-origin writes are refused.

**Responsible AI**

- **AI disclosure**: every agent says it is an AI, and that the call is recorded, in its first sentence.
- **Human in the loop**:
  - spending above policy limits needs a person's approval, in the console or in Teams;
  - hand-offs become Dynamics 365 cases;
  - the autonomy policy starts in **shadow mode**.
- **Grounded answers**: knowledge comes from Azure AI Search with sources, and facts come from tools.
- **Content filtering**: Microsoft Foundry's default content filters apply to every model deployment.
- **Voice replies stay under control**: a reply caught repeating itself (the same word or few words over and over) is
  cancelled as its words arrive, usually before any of it is heard. It is then removed from the model's memory and
  asked for again, and every reply has a length cap (`server/runaway.js`).
- **Privacy by design**:
  - phone numbers are masked in Dynamics 365;
  - passport images are never stored;
  - "Ask Fabric" runs read-only KQL only, with capped results;
  - the AI never gives medical advice.

**Accountability**

- **One audit trail** for every mission, decision, approval, Dynamics 365 record and message, exportable from
  **Platform → Trust center**.
- **Access management**: Microsoft Entra users and groups, roles, and AI agent permissions, all audited.
