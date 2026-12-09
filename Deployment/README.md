# AI Workforce: the deployment guide

This folder deploys the AI Workforce into an organisation's own Azure subscription, **privately**: the console has a
private IP only, every data and AI service is reached through a private endpoint, and only the addresses other services
call back are published, through Azure Front Door Premium with a web application firewall. GitHub Copilot runs the
deployment with you from a jump host inside your network, using the tested scripts in [scripts/](scripts/).

| You need | Where |
| --- | --- |
| The short way: fill in one file, paste one prompt | [Simple deployment](#simple-deployment) |
| What to arrange before the deployment day | [A. Before the deployment](#a-before-the-deployment) |
| The one file you fill in | [deployment.parameters.psd1](deployment.parameters.psd1) (filled examples: [examples/](examples/)) |
| The guided way, phase by phase with you | [B. Deploy with GitHub Copilot](#b-deploy-with-github-copilot) (`/deploy-ai-workforce`) |
| What Copilot follows | [copilot-deployment-instructions.md](copilot-deployment-instructions.md) and, unattended, [copilot-unattended-deployment.md](copilot-unattended-deployment.md) |
| What to set up in the app afterwards | [C. After the deployment](#c-after-the-deployment-set-it-up-in-the-app) |
| Upgrades, rollbacks, changes | [D. Operate and update](#d-operate-and-update) |
| Provisioned throughput: 50 PTUs in Sweden Central | [E. Provisioned throughput](#e-provisioned-throughput-50-ptus-in-sweden-central) |

## Simple deployment

Fill in one file, paste one prompt: GitHub Copilot runs the whole deployment without asking, and stops only where a
person must act. Before the day, the owners arrange [part A](#a-before-the-deployment), and the jump host has its tools
([A6](#a6-jump-host)).

1. **Fill in** [deployment.parameters.psd1](deployment.parameters.psd1): replace every value in angle brackets
   ([B1](#b1-fill-in-the-parameter-file)). Nothing else to choose: the sizes are fixed. With provisioned throughput, add
   its three `AI.Existing*` values ([E](#e-provisioned-throughput-50-ptus-in-sweden-central)).
2. **Sign in** on the jump host, in a terminal at the repository's root:

   ```powershell
   az login --tenant <tenant-id>
   az account set --subscription <subscription-id>
   code .
   ```

3. **Let Copilot run on its own.** In VS Code, open Copilot Chat. In the pickers under the chat box, choose the
   **Autopilot** mode and the **Allow all** permissions (some versions of VS Code call it *Bypass approvals*). VS Code
   asks you to confirm the first time.
4. **Paste this prompt** and send it (or type `/deploy-ai-workforce-unattended`):

   > Deploy the AI Workforce from this repository now, unattended. I have filled in
   > `Deployment/deployment.parameters.psd1`, I am signed in to Azure, and I approve every phase in advance.
   >
   > Before you run anything, read these files completely and follow them exactly:
   > 1. `Deployment/copilot-unattended-deployment.md`: the order of the phases, what is approved, the Sweden Central
   >    fallbacks and when to stop.
   > 2. `Deployment/copilot-deployment-instructions.md`: the rules, each phase in detail, and what to do when something
   >    fails (section 5).
   > 3. `Deployment/README.md`: what is deployed and what people do.
   >
   > Run only the kit's scripts in `Deployment/scripts/`, from the repository's root, in PowerShell 7, without asking
   > me to confirm anything. Take every value from the parameter file and never invent one. Stop only where the
   > unattended procedure says a person must act. Never remove anything. Write one line per phase, and give me the
   > hand-over at the end.

5. **Let it run, about 1 to 2 hours.** Copilot writes one line per phase ([B3](#b3-the-phases)). If West Europe can't
   provide Azure SQL, AI Search or the Fabric capacity, it moves that service to Sweden Central by itself and says so.
   It stops, says who must do what, and waits only when a value is missing, a person must act (a role, quota, consent,
   a DNS record, a certificate's password), the what-if would delete something, or a step still fails after its fix.
   Fix it and type **continue**.

At the end, Copilot gives the console's address, the callback address, the reports, and what people do next: the
administrators' grants and [part C](#c-after-the-deployment-set-it-up-in-the-app). It follows
[copilot-unattended-deployment.md](copilot-unattended-deployment.md) with
[copilot-deployment-instructions.md](copilot-deployment-instructions.md); the slash command is the skill
[deploy-ai-workforce-unattended](../.github/skills/deploy-ai-workforce-unattended/SKILL.md). If your organisation's
policy hides **Allow all**, choose **Manual permissions** and answer **Allow**, *In this Session*, the first time each
script asks; without **Autopilot**, select **Continue** when Copilot asks whether to go on. To confirm each phase
yourself instead, use [the guided way](#b-deploy-with-github-copilot).

## How it fits together

```text
 Internet                         |  Your VNet, West Europe                          |  Azure services (public access off)
                                  |                                                  |
 Communication Services ---+      |   Subnet A /27 (Container Apps, internal)        |   Subnet B /26: private endpoints to
 Microsoft Teams ----------+      |   +--------------------------------------+       |   AI Services (Sweden Central), AI Search,
 Monitoring tools, partners+--> Azure Front Door Premium + WAF                |       |   Azure SQL, Storage (files, queues),
                                  |   only the callback paths, over Private Link ---> |   Container Registry, Key Vault
                                  |   +--> the container app (one replica)    |       |
 Your network                     |   +--------------------------------------+       |  Global: Communication Services, Email,
 People (browser) ---- private DNS ----> https://<app>.<environment>.westeurope.azurecontainerapps.io   Event Grid -> the queues
 Jump host (Bastion or VPN): VS Code + GitHub Copilot runs the kit
```

- **Two addresses, no certificate, no public DNS record.** People open the console at its own private address,
  `https://<app>.<environment>.westeurope.azurecontainerapps.io`, which resolves only inside your network (a private DNS zone
  for the environment's domain, linked to your DNS resolver). Services and people outside your network (Communication
  Services, Teams, monitoring tools in the cloud, a case's customers and suppliers) reach the app at Front Door's own name,
  `<endpoint>-<hash>.<zone>.azurefd.net`, with Microsoft's certificate. The app knows both: `PUBLIC_HOSTNAME` and
  `CALLBACK_HOSTNAME`. A custom domain is optional ([A7](#a7-optional-custom-domain)).
- **Only these paths are published**, and each one proves itself (signed callbacks, Bot Framework tokens, connector keys,
  tokens): `/api/acs/callbacks`, `/ws/acs-media`, `/api/teams/messages`, `/api/teams/assets/*`, `/brand-assets/*`,
  `/api/public/*`, plus `/api/whatsapp/infobip` and `/api/sms/infobip` (Infobip), `/mcp`, `/a2a` and `/.well-known/*`
  (Microsoft 365 Copilot, partners' agents), `/api/signals/*` and `/tmf-api/*` only when switched on. Any other path,
  the console included, matches no route and is refused.
- **Regions.** Everything in West Europe; Azure AI Services in Sweden Central, where Azure AI Voice Live's realtime voice
  models are offered, with Data Zone Standard model deployments (processed inside the EU data zone) and its private
  endpoint in subnet B in West Europe. The agents' models can come from your own Azure OpenAI or Foundry resource
  instead, for example provisioned throughput (PTU) bought apart ([A1](#a1-licences-and-subscription)).

### What is deployed

The sizes are fixed: the parameter file asks only where and how, never how big. Every regional resource is
zone-redundant.

| Resource | Size |
| --- | --- |
| Azure Container Apps | Dedicated plan, **2 × D16** nodes (16 vCPU, 64 GiB each), always on, in two availability zones; the app at 8 vCPU and 32 GiB (one replica: the second node takes it over) |
| Azure SQL Database | **Business Critical**, Gen5, **8 vCores**, 32 GB, zone-redundant, licence included; backups on zone-redundant storage, restorable to any point of 35 days, weekly copies kept 12 weeks and monthly 12 months |
| Azure AI Search | **S1 with 3 replicas** (the 99.9% SLA for queries and indexing) |
| Data share (Azure Files) | Premium SSD, ZRS, **1 TiB**; Azure Backup daily (7 days of snapshots, vault copies kept 30 days, 12 weeks and 12 months) |
| Microsoft Fabric | **F16** capacity (`Services.FabricCapacity`) |
| Azure AI Services (Sweden Central) | Voice Live and Document Intelligence; `gpt-5.6-luna` 150K and `text-embedding-3-small` 120K tokens per minute, Data Zone Standard, or your PTU resource (`AI.ExistingResourceId`) |
| Log Analytics | 365 days of retention |
| Also | Container Registry Premium, Key Vault Standard, Storage queues ZRS, Front Door Premium with WAF, Azure Bot S1, Azure Maps Gen2; Communication Services, Email and Event Grid by use |

## A. Before the deployment

Send each part to its owner. Every item is checked again by the preflight
(`./Deployment/scripts/Test-AzurePrerequisites.ps1`), which names the owner and the fix of anything missing.

### A1 Licences and subscription

- **GitHub Copilot Enterprise** (or higher, for example Copilot Max): one licence for the engineer who deploys and
  customises the solution. It needs GitHub Enterprise Cloud. Create a **private repository** in your GitHub organisation
  and push this source code to it; the jump host clones it from there.
- **Docker Desktop** for the jump host ([A6](#a6-jump-host)): free only for small businesses (fewer than 250 employees and
  less than USD 10 million in annual revenue). Larger organisations and government entities need a paid Docker
  subscription (Pro, Team or Business) for the engineer who deploys.
- **Azure subscription**: a paid subscription (EA, MCA or CSP) in the **same Microsoft Entra tenant as your Microsoft 365**.
  Share its ID and its **billing country**: Azure Communication Services sells phone numbers (for example US numbers)
  only to subscriptions billed in eligible countries.
- **Model quota in Sweden Central**, Data Zone Standard: `gpt-5.6-luna` **150K** tokens per minute and
  `text-embedding-3-small` **120K** (not needed for the models your own resource serves, below). The quota list is empty
  until `Microsoft.CognitiveServices` is registered on the subscription:

  ```powershell
  az provider register --namespace Microsoft.CognitiveServices --wait
  az cognitiveservices usage list --location swedencentral --output table
  ```

- **Optional: your own model resource**, for example provisioned throughput (PTU) for `gpt-5.6-luna` in Sweden Central
  (offered there as Data Zone and Global provisioned): give its resource ID and its deployments' names
  (`AI.ExistingResourceId`, `AI.ExistingChatDeployment`, `AI.ExistingEmbeddingDeployment`). The deployment points the app
  at it and gives the app's identity *Cognitive Services OpenAI User* on it: the engineer needs *Role Based Access Control
  Administrator* there, or its owner runs the command the deployment prints. It needs a private endpoint your network
  resolves. Without it, the deployment creates the models above; switching later is one setting and a re-run. How to
  set up 50 PTUs step by step, with the prices: [E](#e-provisioned-throughput-50-ptus-in-sweden-central).

- **Quota for the production size** ([What is deployed](#what-is-deployed)): **8 Azure SQL vCores** and **one Azure AI
  Search S1** service in West Europe, and **16 Microsoft Fabric capacity units** (F16) in the Fabric capacity's region
  (`Azure.FabricLocation`, West Europe by default). Fabric quota is often **0** until the Azure team requests it (Azure
  portal: *Quotas*, *Microsoft Fabric*, or a support request); the preflight checks all three. Container Apps counts its
  quota per environment: the two D16 nodes use **32 General Purpose cores**; if the deployment stops with *Maximum
  Allowed Cores exceeded*, request them on the new environment's *Quota* page and run it again.

- **Region capacity in West Europe**: some subscriptions may not create **Azure SQL Database** there (the region
  answers "Provisioning is restricted in this region"; the preflight checks it), and **Azure AI Search** can lack
  capacity at times (`ResourcesForSkuUnavailable`, which no check can see ahead). The Azure team either asks Microsoft
  support to allow them (a request of type *Service and subscription limits*), or you set `Azure.SqlLocation` and
  `Azure.SearchLocation` to `swedencentral`: the service then runs there, in the EU like West Europe, and its private
  endpoint stays in subnet B in West Europe, as for Azure AI Services. Decide before the first deployment: a later
  change creates a new server or service in the other region (the old one keeps its data).

### A2 Network and DNS

- A **VNet in West Europe**, peered to your hub, with 96 free addresses for two new subnets (one free /25 covers both):
  - **Subnet A, /27**, dedicated to Azure Container Apps. The deployment delegates it to `Microsoft.App/environments`
    if it isn't yet. Its outbound traffic goes through your firewall ([A3](#a3-firewall-outbound)); a route table is fine.
  - **Subnet B, /26**, shared by every private endpoint (seven of them), private endpoint network policies off.
- The **private DNS zones** in your hub (their subscription and resource group). The deployment reuses each one, or creates
  it there when it is missing, and adds the private endpoints' records:

  `privatelink.cognitiveservices.azure.com`, `privatelink.openai.azure.com`, `privatelink.services.ai.azure.com`,
  `privatelink.search.windows.net`, `privatelink.database.windows.net`, `privatelink.file.core.windows.net`,
  `privatelink.queue.core.windows.net`, `privatelink.azurecr.io`, `privatelink.vaultcore.azure.net`.

  Azure Maps has no private endpoint here, so `privatelink.account.maps.azure.com` isn't needed.
- The **resource ID of the VNet your DNS resolver uses** (Azure DNS Private Resolver's VNet, or your DNS servers' VNet):
  `/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.Network/virtualNetworks/<name>`. The deployment links
  every zone to it, including **the Container Apps environment's own zone** (`<environment>.westeurope.azurecontainerapps.io`,
  created during the deployment with a wildcard record to the environment's private IP): that is how people reach the
  console. Without it, your network team links that zone right after the deployment (the deployment prints the command).
- If people resolve names through DNS servers that don't use Azure DNS (Active Directory DNS on premises, for example),
  forward the privatelink zones **and the environment's domain** to your hub's resolver.

### A3 Firewall (outbound)

**From subnet A** (the app):

| For | Hosts (HTTPS 443) |
| --- | --- |
| Container Apps platform | `mcr.microsoft.com`, `*.data.mcr.microsoft.com`, `packages.aks.azure.com`, `acs-mirror.azureedge.net` |
| Microsoft Entra ID | `login.microsoftonline.com`, `*.login.microsoftonline.com`, `login.microsoft.com`, `*.login.microsoft.com`, `*.identity.azure.net` |
| Azure Resource Manager | `management.azure.com` (Admin reads phone numbers, domains, events, service health, AI costs and the Teams bot with the app's identity) |
| Communication Services | `*.communication.azure.com` |
| Microsoft Graph | `graph.microsoft.com` |
| Microsoft Teams | `*.botframework.com`, `smba.trafficmanager.net` |
| Azure Maps, prices | `atlas.microsoft.com` (time zones, weather, drive times), `prices.azure.com` (AI prices in Admin) |
| Dynamics 365, Fabric | `*.dynamics.com`, `*.kusto.fabric.microsoft.com` (when they are connected) |

Only when you use the feature: the websites of the organisations whose logos Admin › Organisation logos reads (or upload
the logos there instead), and your own systems' addresses for Connections, outbound webhooks, web knowledge sources,
partners' agents and TM Forum listeners. Nothing comes in from the internet to the VNet: Front Door reaches the app over
Private Link.

**From the jump host** (the deployment):

| For | Hosts (HTTPS 443) |
| --- | --- |
| Azure | `management.azure.com`, `login.microsoftonline.com`, `*.login.microsoftonline.com`, `graph.microsoft.com`, `aka.ms`, `azcliprod.blob.core.windows.net`, `azcliextensionsync.blob.core.windows.net`, `downloads.bicep.azure.com` |
| The Azure CLI's `containerapp` extension (its Python packages) | `pypi.org`, `files.pythonhosted.org` |
| GitHub and GitHub Copilot | `github.com`, `*.github.com`, `*.githubusercontent.com`, `*.githubassets.com`, `*.githubcopilot.com`, `default.exp-tas.com` ([GitHub's list](https://docs.github.com/en/copilot/reference/copilot-allowlist-reference)) |
| VS Code and its extensions | `update.code.visualstudio.com`, `marketplace.visualstudio.com`, `*.gallerycdn.vsassets.io`, `*.vscode-cdn.net` |
| Installing the tools, once ([A6](#a6-jump-host)) | `desktop.docker.com` (Docker Desktop), `vscode.download.prss.microsoft.com` (VS Code, only if it is missing); PowerShell, Git and WSL come from GitHub and the Azure CLI from `aka.ms` (above) |
| The image build | `registry-1.docker.io`, `auth.docker.io`, `production.cloudflare.docker.com` (the Node.js base image), `registry.npmjs.org` |
| The checks | `*.azurefd.net` (the smoke test through Front Door), `*.azurecontainerapps.dev` (`az containerapp exec`) |
| Exchange (only if the mail grant runs there) | `outlook.office365.com`, `www.powershellgallery.com` |

### A4 People and rights

The engineer's Microsoft Entra account (an **active** role: activate eligible roles in Privileged Identity Management first):

- **Owner** on the solution's resource group, or **Contributor** and **Role Based Access Control Administrator** (the
  deployment gives the app's identity its roles). Before the group exists, the same on the subscription, or create the
  group first.
- **Network Contributor** on the VNet (subnet delegation, private endpoints) and on the DNS resolver's VNet (the zones'
  links).
- **Private DNS Zone Contributor** on the private DNS zones' resource group.
- **Reader** on the subscription when `Monitoring.ServiceHealthAlert` is on.
- The resource providers registered, or the right to register them: `Microsoft.App`, `ContainerRegistry`,
  `CognitiveServices`, `Search`, `Sql`, `Storage`, `Communication`, `EventGrid`, `ManagedIdentity`, `OperationalInsights`,
  `Insights`, `BotService`, `Network`, `KeyVault`, `Maps`, `RecoveryServices`, `Fabric` and `Cdn`.
- **Azure Policy** allows: the West Europe, Sweden Central and global locations; Azure Front Door; the managed resource
  group Container Apps creates (it holds a Microsoft-managed IP used for platform management only); and the solution's
  storage accounts accepting Azure Event Grid and Azure Backup as trusted Microsoft services (incoming calls and messages,
  the data share's backup).

Available on the deployment day (each is asked only for their own step; the scripts print the exact command):

| Who | For |
| --- | --- |
| Application Administrator | The sign-in app registration and the organisation's consent for signing in |
| Privileged Role Administrator (or Global Administrator) | Read-only directory access for the app's identity (Microsoft Graph `User.Read.All`, `GroupMember.Read.All`) |
| Exchange administrator | The agents' mailbox grant ([A5](#a5-the-agents-mailbox-and-its-administrative-unit)) |
| Teams administrator | Uploading the Teams app |
| Dynamics 365, Fabric administrators | The integrations included at go-live ([C](#c-after-the-deployment-set-it-up-in-the-app)) |

And the **first Global Administrators** of the console: their sign-in names go in `SignIn.GlobalAdmins`.

### A5 The agents' mailbox and its administrative unit

Only if the agents send and read email from a Microsoft 365 mailbox (otherwise they email through Azure Communication
Services Email, set up in [C](#c-after-the-deployment-set-it-up-in-the-app)):

1. An Exchange administrator creates a **shared mailbox**, for example `ai-workforce@contoso.com`.
2. An Entra administrator creates an **administrative unit** whose **only member** is that mailbox's user, and shares
   its ID. The grant (Exchange RBAC for Applications) is scoped to it: the app can send from and read that mailbox and
   no other.
3. Put the mailbox in `Grants.AgentsMailbox` and `Integrations.M365Mailbox`, and the unit's ID in
   `Grants.MailboxAdministrativeUnitId`.

```powershell
# Exchange Online PowerShell (Exchange administrator)
New-Mailbox -Shared -Name "AI Workforce" -PrimarySmtpAddress ai-workforce@contoso.com
# Azure CLI (Entra administrator): the administrative unit and its one member
$unit = az rest --method post --url https://graph.microsoft.com/v1.0/directory/administrativeUnits --body '{"displayName":"AI Workforce mailbox"}' --query id -o tsv
$user = az ad user show --id ai-workforce@contoso.com --query id -o tsv
az rest --method post --url "https://graph.microsoft.com/v1.0/directory/administrativeUnits/$unit/members/`$ref" --body "{`"@odata.id`":`"https://graph.microsoft.com/v1.0/directoryObjects/$user`"}"
$unit
```

### A6 Jump host

The deployment runs from one machine inside your network: a virtual machine in the VNet (or a peered one) that resolves
the private DNS zones, reached through Bastion or VPN, with local administrator rights and the outbound access in
[A3](#a3-firewall-outbound). Its operating system: **Windows 10 or 11, Pro or Enterprise**.

> [!IMPORTANT]
> **Docker Desktop must be installed and running on the jump host.** The private registry is closed to the internet, so
> the kit builds the app's image with Docker on the jump host and pushes it through the registry's private endpoint, for
> the first deployment and for every upgrade. The preflight stops if Docker isn't running.

| Tool | Version | Required | What it is for |
| --- | --- | --- | --- |
| **Docker Desktop** | Current, Linux containers (WSL 2) | **Yes, installed and running** | Builds the app's image and pushes it to the private registry |
| VS Code with **GitHub Copilot** (built in from VS Code 1.116) | Current | Yes | Runs the deployment (`/deploy-ai-workforce-unattended` or `/deploy-ai-workforce`), signed in with the Copilot Enterprise licence |
| PowerShell | 7.4 or later | Yes | Runs the kit's scripts |
| Azure CLI | 2.60 or later, with the `containerapp` extension and Bicep | Yes | Deploys and checks the Azure resources |
| Git | Current | Yes | Clones and updates your private copy of this repository |
| Node.js | 24 or later | Optional | Runs the app's scripts and tests on the jump host |

- **Windows Server is not supported by Docker Desktop.** On an Azure virtual machine, choose a size that supports
  nested virtualization (Docker Desktop runs on WSL 2).
- **Docker licence**: Docker Desktop is free only for small businesses; larger organisations and government entities
  need a paid Docker subscription for the engineer ([A1](#a1-licences-and-subscription)).
- A **Linux** jump host works too: Docker Engine (free) takes Docker Desktop's place, with PowerShell 7 and the Azure CLI.

**Set it up with one script.** On the jump host, in Windows PowerShell (a normal window, not *Run as administrator*),
from the repository's root:

```powershell
powershell -ExecutionPolicy Bypass -File .\Deployment\Setup-DevMachine.ps1
```

[Setup-DevMachine.ps1](Setup-DevMachine.ps1) checks every tool and installs only what is missing, from each vendor's
official download after checking the installer's digital signature: PowerShell 7 (LTS), the Azure CLI with Bicep and
the `containerapp` extension, Git, WSL, Docker Desktop, and VS Code if it is missing. Windows asks for administrator
rights once. It doesn't install Node.js (the deployment doesn't need it). After WSL or Docker Desktop is installed,
restart Windows and run it again: it starts Docker Desktop (accept Docker's agreement the first time) and ends with
`RESULT: PASS`. `-CheckOnly` only reports. Without Git yet, download the repository as a ZIP from GitHub (or just this
file) to run it, then clone the repository ([B2](#b2-start-copilot)). The preflight (phase 4.2) checks every tool again.

### A7 Optional custom domain

The default needs no domain, certificate or public DNS record. Only if you want one name for people and callbacks
(for example `workforce.contoso.com`), set `Publishing.PublicHostName` and provide:

- A **certificate from a public CA** for that name (or a wildcard that covers it): a `.pfx` with its private key and full
  chain, valid for more than 30 days, copied to the jump host (`Publishing.CertificatePfxPath`). Its password is typed
  only when a script asks; it is never written anywhere.
- **DNS records**, which `Deploy-FrontDoor.ps1` lists in `Deployment/state/<rg>/dns-records.md`: public CNAME to Front
  Door, TXT `_dnsauth.<name>` (Front Door's validation), TXT `asuid.<name>` (Container Apps' verification), and the
  internal A record to the environment's private IP (the kit adds it when `Publishing.InternalDnsZoneId` names an Azure
  private DNS zone of the domain).

## B. Deploy with GitHub Copilot

The guided way: Copilot runs each phase with you and waits for your "go" at each gate. To let it run on its own, use
[Simple deployment](#simple-deployment) with the same parameter file.

### B1 Fill in the parameter file

Open [deployment.parameters.psd1](deployment.parameters.psd1) and replace every value in angle brackets: a value left in
angle brackets stops the deployment, so nothing is guessed. Each value says who provides it. The usual ones:

| Value | Example | From |
| --- | --- | --- |
| `Customer.Name`, `Customer.ProductName` | `Contoso Telecom`, `Contoso AI Workforce` | You |
| `Azure.TenantId`, `Azure.SubscriptionId`, `Azure.ResourceGroupName` | GUIDs, `rg-ai-workforce` | Azure team |
| `Azure.Tags` (every tag your Azure Policy requires: they go on the resource group and every resource) | `@{ Owner = 'platform'; CostCenter = '1234' }` | Azure team |
| `Network.VNetResourceGroupName`, `Network.VNetName`, subnet names | `rg-network`, `vnet-weu` | Network team |
| `Network.PrivateDnsZoneSubscriptionId`, `Network.PrivateDnsZoneResourceGroupName` | hub subscription, `rg-private-dns` | Network team |
| `Network.DnsResolverVNetId` | the resolver's VNet resource ID | Network team |
| `SignIn.GlobalAdmins` | `@('first.admin@contoso.com')` | You |
| `AI.ExistingResourceId`, `AI.ExistingChatDeployment`, `AI.ExistingEmbeddingDeployment` (only to use your own PTU resource) | the resource ID, `gpt-5.6-luna-ptu`, `text-embedding-3-small` | Azure team |
| `Azure.SqlLocation`, `Azure.SearchLocation`, `Azure.FabricLocation` (only where West Europe can't provide them) | `'swedencentral'` | Azure team |
| `Monitoring.AlertEmails` | `@('noc@contoso.com')` | Operations |
| `Grants.AgentsMailbox`, `Grants.MailboxAdministrativeUnitId` | [A5](#a5-the-agents-mailbox-and-its-administrative-unit) | Exchange and Entra administrators |

Keep the other values unless you have a reason: they are the production defaults (private, West Europe, AI in Sweden
Central, sign-in required, Front Door on its own name, a Key Vault, a private registry and a Fabric capacity, demo tools
off, the telecom edition). The sizes are fixed ([What is deployed](#what-is-deployed)): nothing to choose. Check the file
on any machine, offline:

```powershell
./Deployment/scripts/Test-DeploymentParameters.ps1
```

### B2 Start Copilot

On the jump host:

```powershell
git clone https://github.com/<your-organisation>/<repository>.git
cd <repository>
az login --tenant <tenant-id>          # the engineer signs in, in their own terminal
code .
```

In VS Code, open Copilot Chat in **Agent** mode and type **`/deploy-ai-workforce`**: a skill of this repository
([.github/skills/deploy-ai-workforce/SKILL.md](../.github/skills/deploy-ai-workforce/SKILL.md)). Or paste this:

> Deploy the AI Workforce with the kit in `Deployment/`. Follow `Deployment/copilot-deployment-instructions.md`
> exactly, phase by phase, with the parameter file `Deployment/deployment.parameters.psd1`. Run only the kit's scripts,
> read every `RESULT:` and `NEXT:` line, stop at each gate and whenever a person must act, and never invent a value.

Copilot runs the phases below, explains each result, and stops whenever a person must sign in, type a password, approve
or act in another portal. It never changes the parameter file without telling you, and never stores a secret.

### B3 The phases

| Phase | Script | What happens | Time | Who acts |
| --- | --- | --- | --- | --- |
| 4.1 | `Test-DeploymentParameters.ps1` | The parameter file, offline | 1 min | Engineer |
| 4.2 | `Test-AzurePrerequisites.ps1` | Read-only preflight: tools, rights, providers, network, DNS, quota, names, policy | 3 min | Owners of any FAIL |
| 4.3 | `New-SignInAppRegistration.ps1` | The sign-in app registration and its consent | 2 min | Application Administrator |
| 4.4 | `Invoke-WorkforceDeployment.ps1 -Mode Plan`, then `-Mode WhatIf` | The plan, then Azure what-if; nothing changes | 5 min | Engineer approves |
| 4.5 | `Invoke-WorkforceDeployment.ps1 -Mode Deploy` | Everything in Azure, the image and the rollout | 30-50 min | Engineer |
| 4.6 | `Deploy-FrontDoor.ps1` | Front Door, the private link, the callback address, the Teams bot, the smoke test | 15-35 min | Engineer |
| 4.7 | `Set-WorkforceCustomDomain.ps1` | Only with a custom domain | 5 min | Engineer (certificate password) |
| 4.8 | `Grant-WorkforceAccess.ps1` | Directory read and the agents' mailbox | 5 min | Privileged Role and Exchange administrators |
| 4.9 | `Test-WorkforceDeployment.ps1` | Read-only verification, with a report | 5 min | Engineer |
| 4.10 | (in the app) | Part C below | 1-2 h | First Global Administrators |

Each script prints one line per step, then `RESULT: PASS|WARN|FAIL - <summary>` and `NEXT: <the exact next command>`.
Each one is safe to run again. Without Copilot, run the same scripts yourself in that order.

### B4 Where the results are

`Deployment/state/<resource group>/` (kept out of git):

- `state.json`: what the deployment learned (the outputs, the image, the sign-in client ID, Front Door's name, each
  step's result).
- `preflight-<time>.md` and `verification-<time>.md`: the reports, with an owner and a fix for each problem.
- `outputs.json`, `front-door.parameters.json` and, with a custom domain, `dns-records.md`.

## C. After the deployment: set it up in the app

Sign in at the console's address from inside your network, as one of `SignIn.GlobalAdmins`. Everything below is done in
the app by Global Administrators, with no code change and no redeployment, in this order:

1. **Access management**: give the Global Administrator role to named people or an Entra group (the first
   administrators stop counting once someone holds it), then the other roles to groups with the least privilege,
   time-limited assignments where they fit, and the designated approvers. "Just granted? Read with a new token" reads the
   directory once the grant of phase 4.8 applies.
2. **Admin › AI control center**: test the text model, embeddings, AI Search and Document Intelligence; set the monthly
   budget and its alerts.
3. **Admin › Communications**: the Communication Services resource (already connected), the **email domain** (the
   Azure-managed domain works at once; a custom domain is verified with the DNS records shown there) and the senders,
   **phone numbers** (Add a number buys one where Azure sells to your billing country, and sets it for calls and SMS),
   the incoming-event queues, **WhatsApp** (connect the channel to your Meta Business account in the Azure portal first),
   and Voice Live's endpoint and model, with a test for each channel.
4. **Admin › Microsoft Teams**: **Check the bot** (its messaging endpoint is already on Front Door's name), download the
   Teams app package, and have the Teams administrator upload it in the Teams admin center; choose where approval cards
   go; send yourself a test card.
5. **Integrations › Dynamics 365**: **Copy the request** (or **Email it**) for the Dynamics 365 administrator: a
   **non-production environment** of its own, with the app's managed identity as an **application user** and the tables
   it uses. Then **Connect** (the environment's address, Customer Service first) and **Test connection**; under
   **Modules**, switch on the apps you run and say where each lives (written to: Customer Service, Sales, Contact Center;
   read only: Field Service, Customer Insights, Project Operations, Finance, Supply Chain Management, Commerce, Human
   Resources, Business Central); **Check readiness**, **Prepare** (it refuses a production environment), then **Apply
   now**.
6. **Integrations › Microsoft Fabric**: the request asks the Fabric administrator for a workspace with an **Eventhouse**
   and the database roles for the app's identity; then **Connect** with the Eventhouse's query URI and KQL database,
   **Check readiness**, **Prepare** and **Apply now**.
7. **Admin › Data & storage**: check Azure SQL (the Designer and the audit log), Azure Maps, and the Key Vault
   (**Check access**): every key of an outside system is then set where it is used, write-only.
8. **Admin › Monitoring & alerts** and **NOC › Monitoring integrations**: who is alerted, how and when; add each
   monitoring tool as a source (tools inside your network post to the console's private address; tools in the cloud to
   the Front Door address the page shows).
9. **Admin › Copilot & MCP sign-in** (only if Microsoft 365 Copilot or Copilot Studio call the platform; set
   `Publishing.PublishCopilot = $true` and run phase 4.6 again).
10. **Your rules**: Organisation, Processes, Messages, Agents, Skills, Cases & parties; Pages & tabs; keep the showcase
    tools off and industry changes locked (Admin › Platform, Admin › Industry).
11. **Admin › Audit & logging** (retention, 365 days by default) and **Reports** (schedule the security, access and AI
    cost reports by email).

## D. Operate and update

All from the jump host, with the same parameter file (`Deployment/state/<rg>/state.json` keeps what the scripts learned:
keep the folder, or let the scripts read the outputs again from Azure).

- **Upgrade to a new version**: update the private repository, back up the data share, then deploy. The backup's
  snapshot is taken within a minute and its copy to the vault goes on by itself (avoid 22:00 UTC, the daily backup's
  time: the vault takes one copy at a time). The kit builds the new image and rolls it out with the same settings; a new
  revision ends the calls in progress, so upgrade when no call is live.

  ```powershell
  az backup protection backup-now --resource-group <rg> --vault-name <backup-vault> --container-name <data-share-storage> --item-name app-data --backup-management-type AzureStorage --workload-type AzureFileShare
  ./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode WhatIf
  ./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy
  ./Deployment/scripts/Test-WorkforceDeployment.ps1
  ```

- **Roll back**: roll out the previous image tag (the data share and Azure SQL stay as they are):
  `./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy -ImageTag <previous-tag>`. The share's copies are in
  the Recovery Services vault (*Backup items*, *Restore Share*); Azure SQL restores to a point in time.
- **Move the models to provisioned throughput (PTU)** once it is bought ([E](#e-provisioned-throughput-50-ptus-in-sweden-central)):
  set `AI.ExistingResourceId`, `AI.ExistingChatDeployment` (and `AI.ExistingEmbeddingDeployment`), then `-Mode WhatIf`
  and `-Mode Deploy`. The app calls that resource from then on; the deployments created before stay, and Data Zone
  Standard bills only what is used.
- **Change the infrastructure**: change the parameter file, check it, then `-Mode WhatIf` and `-Mode Deploy`. Every run
  keeps the callback address on Front Door and binds a custom domain again. Changing what Front Door publishes
  (`Publishing.Publish*`): run `Deploy-FrontDoor.ps1` again.
- **Renew a custom domain's certificate**: copy the new `.pfx`, then run `Set-WorkforceCustomDomain.ps1` with its
  password.
- **Watch it**: Admin › Monitoring & alerts, Audit & logs, Reports, and Log Analytics (`ContainerAppConsoleLogs`, one
  `AUDIT {json}` line per audit entry). Run `Test-WorkforceDeployment.ps1` at any time: it changes nothing.
- **Remove it** (after a test, or to take it down), so nothing is left to bill: `Remove-WorkforceDeployment.ps1` lists
  what it removes and asks for the resource group's name, stops the backup, deletes its copies and the vault, deletes
  the resource group (Front Door, the Fabric capacity and the bot are in it), purges the AI Services account, deletes
  Azure SQL's long-term backups (they outlive their server), and removes the environment's private DNS zone and the
  sign-in app registration the kit created. The network and the
  hub's privatelink zones stay. Azure Backup always keeps a deleted vault and its copies 14 days (soft delete), and a Key
  Vault with purge protection stays deleted 90 days, with its name: neither is billed.

  ```powershell
  ./Deployment/scripts/Remove-WorkforceDeployment.ps1 -WhatIf
  ./Deployment/scripts/Remove-WorkforceDeployment.ps1
  ```

When something fails, Copilot follows
[copilot-deployment-instructions.md, section 5](copilot-deployment-instructions.md#5-when-something-fails).

## E. Provisioned throughput: 50 PTUs in Sweden Central

Provisioned throughput gives the agents' chat model its own reserved capacity at a fixed hourly price, instead of the
pay-per-token Data Zone Standard deployment the kit creates. The Azure team sets it up once, in a resource of its own,
before the deployment or later; the deployment then only points the app at it (step 7).

### What a PTU is

| Property | For this solution | What it means |
| --- | --- | --- |
| Provisioned throughput unit (PTU) | **50** | A unit of model processing capacity reserved for you: dedicated throughput and steady latency instead of shared pay-per-token capacity. PTUs aren't tied to a model: quota and reservations count PTUs. |
| Model | `gpt-5.6-luna`, version `2026-07-09` | The agents' chat model. At least 15 PTUs, in steps of 5. |
| Deployment type | **Data Zone Provisioned** | Prompts and answers are processed inside the EU data zone, like the kit's own models. *Global Provisioned* costs less but may process anywhere in Azure; *Regional Provisioned* isn't offered for this model in Sweden Central. |
| Throughput | About **1.5 million input tokens a minute** | 30,000 input tokens a minute per PTU, and each output token counts as 6 input tokens. Latency target: 99% of requests faster than 100 tokens a second. The capacity calculator in the Foundry portal sizes it from your traffic. |
| Quota | 50 PTUs of *Data Zone Provisioned Managed* in Sweden Central | The right to deploy that many PTUs, per subscription, region and deployment type. Quota isn't capacity: the capacity is taken when the deployment is created, and that can fail if the region has none free at that moment. |
| Billing | Hourly, from creation to deletion | Billed per PTU-hour whether it's used or not; it can't be paused. Deleting or scaling down gives the capacity back, with no guarantee of getting it again. |
| Reservation | 1 month or 1 year, **bought after** the deployment | A lower price for a number of PTUs of one deployment type in one region. It doesn't reserve capacity and isn't tied to a deployment or a model; PTUs above it are billed hourly. |
| When it is full | HTTP 429 | At 100% use, the deployment answers 429 with a time to retry. *Spillover* (step 5) sends those requests to a standard deployment instead. Watch *Provisioned-managed utilization V2* in the resource's *Metrics*. |

What 50 PTUs cost (USD list prices in Sweden Central, December 2026; your agreement's prices apply):

| 50 PTUs | Data Zone Provisioned | Global Provisioned |
| --- | --- | --- |
| Hourly, no reservation | $1.20 per PTU-hour: about **$43,800 a month** | $1.00: about $36,500 a month |
| 1-month reservation | $312 per PTU: **$15,600 a month** | $260: $13,000 a month |
| 1-year reservation | $3,180 per PTU: **$159,000 a year** (about $13,250 a month) | $2,652: $132,600 a year (about $11,050 a month) |

### Step by step

Do it from the jump host, inside your network, in this order: the reservation comes last, once the deployment holds the
capacity.

1. **Rights and a resource group.** Whoever creates it needs *Contributor* (or *Cognitive Services Contributor*) on a
   resource group of its own, for example `rg-ai-ptu-swc`: keep it apart from the AI Workforce's resource group, so that
   redeploying or removing the solution never touches the PTU. Buying the reservation needs *Owner* or *Reservation
   Purchaser* on the billing subscription.
2. **The Foundry resource.** Azure portal, search **Foundry**, *Create*: the subscription and that resource group,
   region **Sweden Central**, a name (for example `ai-workforce-ptu-swc`). On *Networking*: public access **Disabled**,
   then **+ Add private endpoint**: region West Europe, your VNet and **subnet B**, target *account*, with its records in
   the hub's privatelink zones (`privatelink.cognitiveservices.azure.com`, `privatelink.openai.azure.com` and
   `privatelink.services.ai.azure.com`). *Review + create*.
3. **Check the quota.** Foundry portal ([ai.azure.com](https://ai.azure.com), *New Foundry* on): *Manage*, *Quota*,
   *Provisioned throughput unit*. Sweden Central must show at least **50 free** for *Data Zone Provisioned Managed*; if
   not, select *Request quota* (or [aka.ms/oai/stuquotarequest](https://aka.ms/oai/stuquotarequest)) and wait for the
   approval.
4. **Deploy 50 PTUs.** Foundry portal, with the resource selected: *Build*, *Catalog*, *Model catalog*, search
   `gpt-5.6-luna`, *Deploy*, *Custom settings*:
   - Deployment name: `gpt-5.6-luna-ptu`
   - Deployment type: **Data Zone Provisioned Throughput**
   - Model version: `2026-07-09`
   - Provisioned throughput units: **50**

   Read the hourly price it shows, confirm it, and select *Deploy*. If the region has no capacity free, try again later:
   the quota stays yours. The same in one command, from the jump host:

   ```powershell
   az cognitiveservices account deployment create `
     --name ai-workforce-ptu-swc --resource-group rg-ai-ptu-swc `
     --deployment-name gpt-5.6-luna-ptu --model-name gpt-5.6-luna `
     --model-version 2026-07-09 --model-format OpenAI `
     --sku-name DataZoneProvisionedManaged --sku-capacity 50
   ```

5. **Optional: spillover.** Deploy `gpt-5.6-luna` (`2026-07-09`) a second time in the same resource, as *Data Zone
   Standard*, then turn on *Traffic spillover* in the PTU deployment's settings. Requests beyond the 50 PTUs then go
   there, billed per token, instead of getting a 429.
6. **Buy the reservation.** Azure portal, *Reservations*, *Add*, **Microsoft Foundry Provisioned Throughput**: the
   billing subscription; the scope (that resource group, the subscription, or shared); region **Sweden Central**; the
   **Data Zone** product, *Add to cart*; quantity **50**; the term (1 month or 1 year), monthly or upfront payment and
   auto-renewal; *Review + buy*, *Buy now*. On an Enterprise Agreement, the *Reserved Instances* policy must be on.
7. **Point the AI Workforce at it**, in [deployment.parameters.psd1](deployment.parameters.psd1), with the Foundry
   resource's ID (`az cognitiveservices account show --name ai-workforce-ptu-swc --resource-group rg-ai-ptu-swc --query id --output tsv`
   prints it):

   ```powershell
   AI = @{
       ExistingResourceId          = '<the Foundry resource ID>'
       ExistingChatDeployment      = 'gpt-5.6-luna-ptu'
       ExistingEmbeddingDeployment = ''   # empty: the kit keeps creating text-embedding-3-small
   }
   ```

   Then deploy ([Simple deployment](#simple-deployment)) or, on an existing deployment, run
   `Invoke-WorkforceDeployment.ps1 -Mode WhatIf` and `-Mode Deploy` again. With `ExistingEmbeddingDeployment` empty,
   the kit still creates `text-embedding-3-small` in its own account, so its quota ([A1](#a1-licences-and-subscription))
   is still needed. The engineer needs *Role Based Access Control Administrator* on the Foundry resource, or its owner
   runs the `az role assignment create` command the deployment prints. The preflight checks the resource, its
   deployment, that the jump host reaches it privately, and that right.
