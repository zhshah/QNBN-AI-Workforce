# Instructions for GitHub Copilot: deploying the AI Workforce

You are deploying the AI Workforce for an organisation, with its engineer, from a jump host inside the organisation's
network. This file is your procedure. The engineer's guide is [README.md](README.md); the values are in
[deployment.parameters.psd1](deployment.parameters.psd1); the tools are the scripts in [scripts/](scripts/).

**Unattended mode.** When the engineer asks for the unattended deployment (`/deploy-ai-workforce-unattended`, or the
prompt of [README.md, Simple deployment](README.md#simple-deployment), which approves every phase in advance), follow
[copilot-unattended-deployment.md](copilot-unattended-deployment.md) together with this file: it changes rules 2, 5, 6
and 8 and says when to stop.

## 1. The rules

1. **Run only the kit.** Use the scripts in `Deployment/scripts/`, from the repository's root, in PowerShell 7 (`pwsh`),
   and the read-only `az` commands this file names. Never deploy anything another way (no `az deployment` of your own, no
   portal steps, no edits to `infra/` or `scripts/`), and never run a command that deletes or changes a resource outside
   what the kit does.
2. **Never invent a value.** Every value comes from the parameter file. When one is missing, a placeholder (in angle
   brackets) or wrong, ask the engineer for it, then show the exact change you will make to the file and wait for a yes.
   Never change a default without the engineer's agreement.
3. **No secrets in the chat or in files.** Never ask for a password, key or token in the chat. A certificate password is
   typed by the engineer in their own terminal (`Read-Host -AsSecureString`). Never print a token, never write a secret
   to any file.
4. **People act for themselves.** Signing in (`az login`, MFA), activating a role in Privileged Identity Management,
   granting consent, the other administrators' commands, DNS records, uploading the Teams app and the Dynamics 365 and
   Fabric requests are done by people. Say exactly who does what, give the command the script printed, and wait.
5. **Gates.** Stop and get an explicit "go" from the engineer: before phase 4.5 (it creates the resources), before phase
   4.6 (Front Door) and before running any phase again after a FAIL. Before 4.5, summarise the plan and the what-if (how
   many resources are created, changed and deleted; anything deleted needs an explanation).
6. **Read every result.** Each script ends with two lines:
   - `RESULT: PASS - <summary>`: go on with the `NEXT:` command.
   - `RESULT: WARN - <summary>`: read each warning to the engineer, with its owner and fix; go on only when they accept it.
   - `RESULT: FAIL - <summary>`: stop. Find the cause in the lines above and in [section 5](#5-when-something-fails); fix
     it with the owner; then run the same command again. Every script is safe to run again.
7. **One thing at a time.** Never run two deployments at once and never cancel a running deployment. Phase 4.5 takes
   30 to 50 minutes and phase 4.6 up to 35: keep waiting on the same terminal and read its output as it comes.
8. **After each phase**, tell the engineer in three lines: what ran, the result, and what comes next.
9. **State.** The scripts keep what they learn in `Deployment/state/<resource group>/` (not committed). Never edit it.
10. **Removing.** Never run `Remove-WorkforceDeployment.ps1` unless the engineer asks for it in so many words; then run it
    with `-WhatIf` first, show what it would remove, and let the engineer run it and type the resource group's name in
    their own terminal. Never add `-Force`.

## 2. What you are deploying

- A **Container Apps environment** (workload profiles, internal: a private IP only, zone-redundant) in subnet A, with
  **one container app**: the console, the AI agents and every API. The sizes are fixed (README, *What is deployed*): two
  dedicated **D16** nodes with the app at 8 vCPU and 32 GiB, **Azure SQL Business Critical 8 vCores** (zone-redundant,
  backups on zone-redundant storage), AI Search **S1 with three replicas**, the data share on a **1 TiB Premium SSD** with
  daily vaulted **Azure Backup** (a Recovery Services vault), 365 days of logs and, with `Services.FabricCapacity`, a
  **Microsoft Fabric F16** capacity. Nothing in the parameter file sets a size: never change one in the templates or
  scripts.
- The agents' models: created in Azure AI Services in Sweden Central (Data Zone Standard), or, with
  `AI.ExistingResourceId`, the deployments of the organisation's own Azure OpenAI or Foundry resource (for example
  provisioned throughput): the kit points the app at them and gives its identity *Cognitive Services OpenAI User* there.
- **Private endpoints in subnet B** for Azure AI Services (in Sweden Central, for Voice Live's realtime models), Azure AI
  Search, Azure SQL, Storage (files and queues), the Container Registry (Premium) and Key Vault; the privatelink DNS
  zones in the hub, linked to the DNS resolver's VNet with the environment's own zone.
- **Communication Services** (calls, SMS, WhatsApp, email), **Event Grid** to the storage queues, **Azure Maps**, a
  **Log Analytics** workspace and **alert rules**, an **Azure Bot** for Teams, a **user-assigned managed identity** with
  a role on each service, and **Microsoft Entra sign-in** in front of the console.
- **Azure Front Door Premium** with a web application firewall, publishing only the callback paths on its own name,
  over Private Link. The app gets that name as its callback address (`CALLBACK_HOSTNAME`); people open the console at its
  private address (`PUBLIC_HOSTNAME`). A custom domain is optional (`Publishing.PublicHostName`).

## 3. Before phase 4.1

Check with the engineer, and say what is missing:

- This is the **jump host** (inside the network): `Resolve-DnsName login.microsoftonline.com` answers, and the
  repository is the organisation's private copy.
- The tools: `pwsh --version` (7.4+), `az version` (2.60+), `docker info` (the daemon answers; needed for the private
  registry), `git --version`, and `node --version` (24, optional). If one is missing, the engineer runs, in their own
  Windows PowerShell (it asks for administrator rights once):
  `powershell -ExecutionPolicy Bypass -File .\Deployment\Setup-DevMachine.ps1` (README A6).
- The engineer is signed in: `az account show --query "{tenant:tenantId, user:user.name, subscription:id}"`. If not, they
  run `az login --tenant <Azure.TenantId>` in their own terminal.
- Part A of [README.md](README.md) is done (A1 to A6; A7 only with a custom domain), and the parameter file is filled in.

## 4. The phases

### 4.1 Check the parameter file

```powershell
./Deployment/scripts/Test-DeploymentParameters.ps1
```

Offline. FAIL lists every problem with what to put instead: ask the engineer for each value (rule 2), then run it again.
Read the summary ("What will be deployed where") to the engineer and confirm it matches their intent.

### 4.2 Preflight against Azure (read-only)

```powershell
./Deployment/scripts/Test-AzurePrerequisites.ps1
```

Checks the tools, the sign-in, the rights (with groups and inherited roles), the providers, the VNet and both subnets,
the DNS zones and the resolver's VNet, the model quota (or the existing AI resource: its deployments, that the jump host
reaches it privately, and the right to give the app's identity access), the size's capacity (availability zones, 8 Azure
SQL vCores, an AI Search S1 service, 16 Fabric capacity units, and that the Fabric administrators are users of the
tenant), name availability and Azure Policy.
Each WARN and FAIL has an
owner (Engineer, Azure team, Network team, DNS team, Entra admin, Governance team) and a fix; the report is in
`Deployment/state/<rg>/preflight-<time>.md`. Send each FAIL to its owner and run it again once fixed. With a custom
domain, the engineer can add `-PfxPassword (Read-Host -AsSecureString 'Certificate password')` in their own terminal to
check the certificate too.

### 4.3 The sign-in app registration

```powershell
./Deployment/scripts/New-SignInAppRegistration.ps1 -WhatIf
./Deployment/scripts/New-SignInAppRegistration.ps1
```

Needs an Application Administrator (or a tenant where users may register applications; the consent then needs an
Application Administrator). A WARN about consent: the administrator grants it (Entra admin center, App registrations,
the app, API permissions, Grant admin consent); the deployment can go on meanwhile. With
`SignIn.CreateAppRegistration = $false` it only checks the given `SignIn.ClientId`.

### 4.4 Plan, then what-if

```powershell
./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Plan
./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode WhatIf
```

Plan reads nothing from Azure: it prints every parameter of `scripts/deploy-enterprise.ps1` and every command. What-if
reads Azure and runs Azure Resource Manager what-if. Summarise both for the engineer (rule 5), then wait for "go".

### 4.5 Deploy

```powershell
./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy
```

30 to 50 minutes: providers, the subnets (subnet A delegated), the private DNS zones and their links, `infra/app.bicep`,
the image (Docker on the jump host, pushed to the private registry), the rollout, the environment's private DNS record
and the sign-in redirect URI. The outputs go to the state. Its last lines list the next steps; the `NEXT:` line is the
next phase. If it stops, read its `ERROR` line and [section 5](#5-when-something-fails), fix, then run the same command
again: it reuses what exists.

### 4.6 Front Door

```powershell
./Deployment/scripts/Deploy-FrontDoor.ps1 -WhatIf
./Deployment/scripts/Deploy-FrontDoor.ps1
```

Registers `Microsoft.Cdn`, deploys `infra/front-door.bicep` (5 to 15 minutes), approves Front Door's private endpoint
connection on the environment (the approval completes in the background in a few minutes; the script waits), then, without a custom domain: sets the app's `CALLBACK_HOSTNAME` to Front Door's
endpoint name (a new revision), points the Teams bot at `https://<that name>/api/teams/messages`, and runs the smoke test
through Front Door (a published path reaches the app; the console doesn't). Front Door's configuration takes up to 20
minutes to reach its edges: the script keeps trying, then reports WARN; run it again 10 minutes later (it doesn't deploy
again when nothing changed). With a custom domain it prints the DNS records for the DNS team instead
(`Deployment/state/<rg>/dns-records.md`).

### 4.7 The custom domain (only with `Publishing.PublicHostName`)

The engineer runs, in their own terminal (the certificate's password):

```powershell
./Deployment/scripts/Set-WorkforceCustomDomain.ps1 -PfxPassword (Read-Host -AsSecureString 'Certificate password')
```

It checks the certificate, uploads it to the environment, binds the name to the app (it needs the public TXT record
`asuid.<name>`) and adds the internal A record when `Publishing.InternalDnsZoneId` is set. Then run phase 4.6 again until
the domain is validated. Without a custom domain, skip this phase.

### 4.8 Grants

```powershell
./Deployment/scripts/Grant-WorkforceAccess.ps1 -WhatIf
./Deployment/scripts/Grant-WorkforceAccess.ps1
```

Microsoft Graph `User.Read.All` and `GroupMember.Read.All` for the app's identity (a Privileged Role Administrator or
Global Administrator, active role), and the agents' mailbox (Exchange RBAC for Applications, scoped to its
administrative unit). What the signed-in account may not do is printed as one command for the right administrator: give
it to them, wait until they ran it, then run this again. With `-RunMailboxGrant`, an engineer who is an Exchange
administrator runs the mail grant here (it needs the ExchangeOnlineManagement module; never install it yourself, ask).

### 4.9 Verify

```powershell
./Deployment/scripts/Test-WorkforceDeployment.ps1
```

Read-only: the app (revision, image, identity, ingress, authentication), its settings, the private endpoints and their
DNS, the environment's zone and links, the console from the jump host, the sign-in redirect URI, Front Door (paths,
private link, firewall, smoke test, the Teams bot's endpoint), the alerts, the grants, and `scripts/preflight.js` inside
the container with the app's own identity (Communication Services, the models, AI Search, Voice Live, Azure SQL and
email must pass; WhatsApp and the avatar are set up later in the app). The report is
`Deployment/state/<rg>/verification-<time>.md`. Right after phase 4.5 the app's roles can take up to 10 minutes to
apply: run it again before treating an in-container FAIL as real.

### 4.10 Hand over

The deployment is done when phase 4.9 has no FAIL. Tell the engineer:

- The console's address (`https://<PUBLIC_HOSTNAME>`, from inside the network) and that the first administrators
  (`SignIn.GlobalAdmins`) sign in there.
- Front Door's name (the callback address), the identity's client and principal IDs, and the report's path.
- What is left for people: every WARN with its owner, and part C of [README.md](README.md) (set it up in the app:
  Access management, AI control center, Communications, Teams, Dynamics 365, Fabric, Data & storage, Monitoring).

## 5. When something fails

Find the line that says why (`[FAIL]`, `ERROR`, or the Azure error code), then:

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Not signed in to the right tenant and subscription` | No sign-in, an expired one, or another tenant | The engineer runs `az login --tenant <Azure.TenantId>` in their own terminal; `az account set --subscription <Azure.SubscriptionId>` |
| `AuthorizationFailed`, `does not have authorization to perform action` | A role is missing, or eligible but not active | Preflight's Rights checks name the role and the scope: the owner assigns it, or the engineer activates it in Privileged Identity Management; wait 5 minutes |
| `MissingSubscriptionRegistration`, provider not registered | The engineer may not register providers | The subscription owner runs `az provider register --namespace <namespace> --wait` |
| `RequestDisallowedByPolicy` | Azure Policy denies a location, SKU, public setting or Front Door | The error names the policy: the governance team exempts the resource group (README A4) |
| `ProvisioningDisabled`: "Provisioning is restricted in this region" (Azure SQL) | The region doesn't let this subscription create Azure SQL (the preflight reports it) | With the engineer: set `Azure.SqlLocation = 'swedencentral'` (its private endpoint stays in the VNet's region), or the Azure team asks Microsoft support (Service and subscription limits); then run phase 4.5 again |
| `ResourcesForSkuUnavailable` (Azure AI Search) | The region lacks AI Search capacity at the moment | With the engineer: set `Azure.SearchLocation = 'swedencentral'`, then run phase 4.5 again |
| `InvalidResourceLocation`: "already exists in location" | A name a region refused stays reserved there for a while | With generated names the kit avoids it; with a name of your own in `Names.SqlServer` or `Names.SearchService`, choose another name (with the engineer), then run phase 4.5 again |
| `InsufficientQuota`, `quota` | Model quota in Sweden Central | The Azure team requests it (README A1), or gives its own resource (`AI.ExistingResourceId`) |
| Preflight `Microsoft Fabric: 16 capacity units` FAIL, or the deployment's Fabric capacity fails with a quota error | The subscription has no (or too little) Fabric quota in that region; it is often 0 until requested | The Azure team requests Fabric capacity quota there (README A1); or, with the engineer, set `Azure.FabricLocation` to a region with quota (the preflight shows it), or `Services.FabricCapacity = $false` when the organisation has its own capacity |
| Preflight `Fabric administrator <name>` FAIL, or `BadRequest` about the capacity's administration | A name in `SignIn.GlobalAdmins` isn't a user of the tenant | The engineer corrects it to the person's sign-in name (user principal name) |
| Preflight `Azure SQL Business Critical: 8 vCores` or `Azure AI Search: one S1 service` FAIL | The subscription's regional quota is used up | The Azure team requests more (Azure portal, Quotas); or `Azure.SqlLocation` / `Azure.SearchLocation` = `'swedencentral'` |
| `Maximum Allowed Cores exceeded for the Managed Environment` | The new environment's General Purpose core quota is below the two D16 nodes' 32 cores | The Azure team requests 32 cores on the environment's *Quota* page (Azure portal), then run phase 4.5 again |
| Preflight `The AI resource`, `Chat deployment` or `Embeddings deployment` FAIL | `AI.ExistingResourceId` or a deployment's name is wrong, or the embeddings model isn't text-embedding-3-small or ada-002 | The engineer corrects the value with the Azure team, or sets `AI.ExistingEmbeddingDeployment = ''` |
| `Could not give the app's identity Cognitive Services OpenAI User`, or the verification's `Cognitive Services OpenAI User on <resource>` FAIL | The engineer may not assign roles on the existing AI resource | Its owner runs the command in the deployment's next steps (also in the verification's fix), then run phase 4.9 again |
| Preflight `From here: <name> resolves privately` FAIL or WARN | The existing AI resource has no private endpoint the network resolves | The network team adds one (its zone: `privatelink.openai.azure.com`, or `privatelink.cognitiveservices.azure.com` for Foundry) |
| `Test-WorkforceDeployment.ps1`: `The data share is backed up daily` FAIL or WARN | FAIL: Azure Backup couldn't protect the share (a policy, or the storage firewall without trusted Microsoft services). WARN: the last backup failed, for example an on-demand backup running at 22:00 UTC, when the daily one starts (the vault takes one copy at a time) | Read the vault's *Backup jobs* in the Azure portal. For a FAIL, the governance team allows Azure Backup as a trusted service on the storage account, then run phase 4.5 again; a WARN clears with the next successful backup |
| `SubnetIsDelegated`, `InUseSubnetCannotBeDeleted`, subnet errors | Subnet A used or delegated elsewhere | The network team gives a dedicated /27 (README A2) |
| A Python traceback ending in `UnicodeEncodeError: 'charmap' codec` during the image build | On Windows, az's build-log stream can't print a character; the build itself runs in Azure | Nothing: the script says `following the build run's status...`, waits for the build and goes on (`Image built`) |
| `docker` not found, daemon not answering | Docker not running on the jump host | Start Docker Desktop (or the service), then run phase 4.5 again |
| `docker build failed` | Docker Hub or npm blocked | The firewall allows the jump host's image-build hosts (README A3) |
| `docker push ... failed` | The registry's name doesn't resolve to its private IP | `Resolve-DnsName <registry>.azurecr.io` must give a private IP: the `privatelink.azurecr.io` zone must reach the jump host's DNS |
| `VaultAlreadyExists`, `name is already in use` for the Key Vault or another name | A soft-deleted or taken name | With the engineer: another name in `Names.*` (a Key Vault with purge protection stays reserved 90 days); or `az keyvault purge` if it is yours and not protected |
| `FlagMustBeSetForRestore` (AI Services) | A soft-deleted account with that name | `az cognitiveservices account purge --name <name> --resource-group <rg> --location swedencentral` (yours only), or another `Names.AIServices` |
| The app's revision isn't ready | It crashed at start | `az containerapp logs show --name <app> --resource-group <rg> --type console --tail 100`; most often a role that isn't applied yet: wait 10 minutes, run phase 4.9 |
| Private endpoint `Pending` | An approval is required on the service | `az network private-endpoint-connection list --id <service-id>`; the owner approves it |
| A private endpoint's name doesn't resolve | Its zone isn't linked to the resolver, or the hub's policy creates the records | Check the zone group, the zone's links and `Network.DnsResolverVNetId` with the network team |
| The console doesn't open from the jump host | The environment's zone isn't linked to the resolver's VNet | Link it: the command is in phase 4.5's next steps; or set `Network.DnsResolverVNetId` and run phase 4.5 again |
| Front Door smoke test: `404 from Front Door` | Its configuration hasn't reached the edges yet, or the path isn't published | Wait 10 minutes and run phase 4.6 again; check the route's paths |
| Front Door smoke test: `502` or `503` | The private link isn't approved, or the origin isn't reachable | Run phase 4.6 again (it approves the connection); check the environment's private endpoint connections |
| Front Door smoke test: `403 from Front Door` | The web application firewall blocked the test | The WAF log in Log Analytics (`FrontDoorWebApplicationFirewallLog`) names the rule; the network team decides on an exclusion |
| Front Door smoke test: `the console is published` | The route publishes `/` or `/*` | Never accept it: fix `Publishing.Publish*` and run phase 4.6 again |
| `Could not set the Teams bot's messaging endpoint` | A missing right on the bot | Run the printed `az bot update` command with the right role, or in the app: Admin › Microsoft Teams › Check the bot |
| Graph grant: `Authorization_RequestDenied` | No active Privileged Role Administrator role | Give the printed `graph-directory-grant.ps1` command to a Privileged Role Administrator |
| Mail grant: `isn't customizable yet` | A new Exchange Online organisation | The Exchange administrator runs the printed command again with `-AllowOrganizationCustomization` |
| `az containerapp exec` doesn't connect | The jump host can't reach `*.azurecontainerapps.dev` | Allow it (README A3), or in the Azure portal: the container app, Console, `node scripts/preflight.js` |
| An in-container check FAILs right after the deployment | The app's roles take time to apply | Wait 10 minutes and run phase 4.9 again; then read the check's message |

If the cause isn't in this table: show the engineer the failing lines, explain what you think happened and why, and
propose the smallest fix within the rules. Never work around a failure by deploying another way.

## 6. After the deployment

- Updates, rollbacks and infrastructure changes use the same scripts: [README.md, part D](README.md#d-operate-and-update).
- The parameter file holds no secret: the organisation can commit it to its private repository so the next run uses the
  same values. `Deployment/state/` stays on the jump host.
