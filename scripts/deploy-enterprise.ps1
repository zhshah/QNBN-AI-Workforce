<#
.SYNOPSIS
    Enterprise deployment of the AI Workforce on Azure: public, or fully private
    in your own virtual network with your hub's private DNS zones.

.DESCRIPTION
    Deploys the same infrastructure as `azd up` (infra/app.bicep, built from Azure Verified Modules) into a resource
    group you choose, builds the app's image in your Azure Container Registry and rolls it out, with the controls an
    enterprise landing zone asks for:

      - Keyless: one user-assigned managed identity with Azure RBAC to every service. Local (key) authentication is
        off on Azure AI Services and AI Search, Azure SQL accepts Microsoft Entra ID only, the registry has no admin
        user, and Event Grid delivers to the queues with its own identity.
      - Private (-DeploymentMode Private): the Container Apps environment joins YOUR existing VNet subnet. Azure AI
        Services, AI Search, Storage (file and queue) and Azure SQL get private endpoints in your private endpoint
        subnet, registered in privatelink.* DNS zones that can live in a central (hub) DNS subscription. Public
        network access is then turned off (storage keeps only trusted Microsoft services, for Event Grid).
      - Ingress (-IngressMode): External (the default) keeps the app's HTTPS address public, because Azure
        Communication Services, Infobip and Microsoft Teams call it back. Internal gives it a private IP only: publish
        the public routes through your Application Gateway or Front Door (TECHNICAL-REFERENCE.md, "Private enterprise deployment").
      - Your conventions: an existing resource group, explicit resource names, tags, your central Log Analytics
        workspace.
      - Key Vault (-CreateKeyVault): a vault for the keys Global Administrators set in the app, with RBAC authorization,
        purge protection and, in private mode, a private endpoint (privatelink.vaultcore.azure.net) with public network
        access off. The app's identity gets Key Vault Secrets Officer on it and the app is pointed at it (KEY_VAULT_URL).
      - Private registry (-PrivateRegistry, private mode): a Premium registry with a private endpoint
        (privatelink.azurecr.io). With public network access off, the image is built with Docker on this machine, which
        must be inside the network, and pushed to it (-BuildMode).
      - Alerts (-DeployAlerts, on by default): the Azure Monitor alert rules Admin › Monitoring & alerts lists (the app's
        CPU, memory, restarts and server errors, the data share and queues, the database, AI Search, Event Grid, Resource
        Health and Service Health), notifying -AlertEmails through one action group.
      - Size (-Sizing): Production by default (Container Apps on two dedicated D16 nodes across availability zones, the
        app at 8 vCPU and 32 GiB; Azure SQL Business Critical 8 vCores, zone-redundant, with zone-redundant backups; AI
        Search S1 with three replicas; the data share on a 1 TiB Premium SSD with vaulted Azure Backup; a year of logs);
        Development, the small size of `azd up`. -FabricCapacity adds a Microsoft Fabric F16 capacity for the analytics.
      - Models (-ExistingAiResourceId): the agents' chat and embeddings models can come from an existing Azure OpenAI or
        Azure AI Foundry resource, for example one with provisioned throughput (PTU); otherwise they are deployed in the
        deployment's own Azure AI Services account, which always serves Voice Live and Document Intelligence.
      - Previews: -WhatIf shows every change (Azure Resource Manager what-if) without making one; -PlanOnly prints the
        whole plan, every command and the parameters without signing in to Azure.
      - Outputs: -OutputsFile writes the deployment's outputs as JSON for the next steps (the deployment kit).

    After it: Azure Front Door (infra/front-door.bicep), the host name on the app, the directory and mailbox grants and
    the set-up in the app (Admin) follow Deployment/README.md, where the deployment kit (Deployment/scripts) runs this
    script from one parameters file and does those steps too.

    Rights needed: Contributor and Role Based Access Control Administrator (or User Access Administrator) on the
    resource group; in private mode also Network Contributor on the VNet's resource group and Private DNS Zone
    Contributor on the DNS zones' resource group; Reader on the subscription for the Service Health alert
    (-ServiceHealthAlert $false skips it); with -ExistingAiResourceId, Role Based Access Control Administrator (or User
    Access Administrator) on that resource.

.EXAMPLE
    # Public deployment into a resource group you name (the same resources as azd up)
    .\scripts\deploy-enterprise.ps1 -ResourceGroupName "rg-frontier-workforce" -Location "swedencentral"

.EXAMPLE
    # Enterprise: existing VNet, existing private endpoint subnet and centralized (hub) private DNS zones
    .\scripts\deploy-enterprise.ps1 `
        -ResourceGroupName  "rg-frontier-workforce" `
        -Location           "swedencentral" `
        -ContainerRegistryName "frontierwfacr2026" `
        -ContainerAppName   "frontier-workforce" `
        -EntraAppClientId   "<your-entra-app-client-id>" `
        -EntraTenantId      "<your-entra-tenant-id>" `
        -SubscriptionId     "<your-subscription-id>" `
        -DeploymentMode     "Private" `
        -VNetResourceGroupName "rg-networking" `
        -VNetName           "corp-vnet" `
        -SubnetName         "container-apps-subnet" `
        -PrivateEndpointSubnetName       "pe-subnet" `
        -PrivateDnsZoneSubscriptionId    "<hub-subscription-id>" `
        -PrivateDnsZoneResourceGroupName "rg-private-dns-zones"

.EXAMPLE
    # Preview every change against Azure without making one
    .\scripts\deploy-enterprise.ps1 -ResourceGroupName "rg-frontier-workforce" -DeploymentMode Private `
        -VNetResourceGroupName "rg-networking" -VNetName "corp-vnet" -SubnetName "container-apps-subnet" -WhatIf

.EXAMPLE
    # Print the whole plan without signing in to Azure
    .\scripts\deploy-enterprise.ps1 -DeploymentMode Private -IngressMode Internal -VNetResourceGroupName "rg-networking" `
        -VNetName "corp-vnet" -SubnetName "container-apps-subnet" -PrivateDnsZoneSubscriptionId "<hub-subscription-id>" `
        -PrivateDnsZoneResourceGroupName "rg-private-dns-zones" -PlanOnly

.EXAMPLE
    # The deployment kit's typical call (Deployment/scripts/Invoke-WorkforceDeployment.ps1 builds it from
    # Deployment/deployment.parameters.psd1): private in West Europe, AI Services in Sweden Central, the hub's DNS zones,
    # a Key Vault and a private registry created, alerts to the operations team, published later through Front Door.
    $deploy = @{
        SubscriptionId                  = "<subscription-id>"
        ResourceGroupName               = "<rg-ai-workforce>"
        Location                        = "westeurope"
        AiLocation                      = "swedencentral"
        ContainerAppName                = "ai-workforce"
        ImageName                       = "ai-workforce"
        DeploymentMode                  = "Private"
        IngressMode                     = "Internal"
        VNetResourceGroupName           = "<rg-network>"
        VNetName                        = "<vnet>"
        SubnetName                      = "snet-ai-workforce-app"
        PrivateEndpointSubnetName       = "snet-ai-workforce-pe"
        PrivateDnsZoneSubscriptionId    = "<hub-subscription-id>"
        PrivateDnsZoneResourceGroupName = "<rg-private-dns>"
        SkipPrivateDnsZoneLinks         = $true
        PrivateRegistry                 = $true
        CreateKeyVault                  = $true
        Sizing                          = "Production"
        FabricCapacity                  = $true
        ModelDeploymentType             = "DataZoneStandard"
        ChatModelCapacity               = 150
        EnableTeams                     = $true
        TeamsBotDisplayName             = "Contoso AI Workforce"
        IndustryEdition                 = "telecom"
        EntraAppClientId                = "<sign-in-app-client-id>"
        EntraTenantId                   = "<tenant-id>"
        RequireSignIn                   = $true
        GlobalAdmins                    = @("<first-admin@your-domain>", "<second-admin@your-domain>")
        PublicHostName                  = "<workforce.your-domain>"
        DisableDemoTools                = $true
        AlertEmails                     = @("<noc@your-domain>")
        OutputsFile                     = "Deployment/state/<rg-ai-workforce>/outputs.json"
    }
    .\scripts\deploy-enterprise.ps1 @deploy
#>

[CmdletBinding()]
param(
    [string]$ResourceGroupName = "rg-frontier-workforce",
    [string]$Location = "swedencentral",
    # Region of Azure AI Services and its model deployments when it differs from -Location (for example the app in westeurope,
    # AI Services in swedencentral for Voice Live's realtime models). Its private endpoint stays in the VNet's region.
    [string]$AiLocation = "",
    # Regions of Azure AI Search and of the Azure SQL server when -Location can't provide them at the time (the region's
    # capacity, or a subscription it restricts): for example swedencentral next to a westeurope app. Their private
    # endpoints stay in the VNet's region. Empty: -Location.
    [string]$SearchLocation = "",
    [string]$SqlLocation = "",
    # An existing Key Vault in the resource group for the keys Global Administrators set in the app (Admin): the app's identity
    # gets Key Vault Secrets Officer on it. Empty: keys come from the deployment until a vault is connected in Admin.
    [string]$KeyVaultName = "",
    # Target subscription. Defaults to the active az subscription.
    [string]$SubscriptionId = "",
    # Short name used in generated resource names. Defaults to the resource group name without "rg-".
    [string]$EnvironmentName = "",
    # Tags on every resource, for example @{ CostCenter = "1234"; Owner = "ops@contoso.com" }.
    [hashtable]$Tags = @{},

    # ── Names (your naming convention). Empty: generated, unique per subscription, resource group and region. ──
    [string]$ContainerRegistryName = "",
    [string]$ContainerAppName = "frontier-workforce",
    [string]$ContainerAppEnvName = "",
    [string]$ManagedIdentityName = "",
    [string]$AIServicesName = "",
    [string]$SearchServiceName = "",
    [string]$StorageAccountName = "",
    [string]$SqlServerName = "",
    [string]$CommunicationServiceName = "",
    # The data share's Premium storage account, the backup vault and the Fabric capacity (production sizes).
    [string]$FileStorageAccountName = "",
    [string]$BackupVaultName = "",
    [string]$FabricCapacityName = "",
    [string]$ImageName = "frontier-workforce",
    # Set to roll out an image tag already in the registry and SKIP the build.
    [string]$ImageTag = "",

    # Central logging: resource ID of an existing Log Analytics workspace. Empty: one is created.
    [string]$LogAnalyticsWorkspaceId = "",

    # ── AI models (Azure OpenAI deployments in the AI Services account; Voice Live hosts the voice model) ──
    [string]$ChatModel = "gpt-5.6-luna",
    [string]$ChatModelVersion = "",
    [int]$ChatModelCapacity = 100,
    [string]$EmbeddingModel = "text-embedding-3-small",
    [string]$EmbeddingModelVersion = "1",
    [int]$EmbeddingModelCapacity = 120,
    [ValidateSet("GlobalStandard", "DataZoneStandard", "Standard")]
    [string]$ModelDeploymentType = "GlobalStandard",
    [string]$VoiceModel = "gpt-realtime-1.5",
    # An existing Azure OpenAI or Azure AI Foundry resource in this tenant whose deployments the agents use, for example
    # provisioned throughput (PTU) bought apart: its resource ID. This script gives the app's identity Cognitive Services
    # OpenAI User on it (or, without the right to, names the command for its owner); the app must reach its endpoint.
    # Empty: the models are deployed in the deployment's own AI Services account.
    [string]$ExistingAiResourceId = "",
    # With -ExistingAiResourceId: its chat deployment's name (required) and its embeddings deployment's name
    # (text-embedding-3-small or ada-002; empty: the embeddings model is deployed in the own account).
    [string]$ExistingChatDeployment = "",
    [string]$ExistingEmbeddingDeployment = "",

    # ── Communications ──
    # Where Communication Services keeps data at rest (Europe, United States, UAE, ...).
    [string]$CommunicationDataLocation = "Europe",
    # The phone number bought for the Communication Services resource (E.164). Empty: calls and texts stay off.
    [string]$AcsCallerId = "",

    # ── Features ──
    [bool]$DeploySql = $true,
    [switch]$EnableTeams,
    # Settings of integrations connected later, by the keys of infra/app.bicep's integrations parameter, for example
    # @{ d365ServiceUrl = "https://contoso.crm.dynamics.com"; m365Mailbox = "concierge@contoso.com" }.
    [hashtable]$Integrations = @{},
    [SecureString]$InfobipApiKey,
    [SecureString]$InfobipWebhookToken,

    # ── Microsoft Entra ID sign-in in front of the console (Container Apps authentication) ──
    # App registration people sign in with. Empty: no sign-in in front of the app.
    [string]$EntraAppClientId = "",
    # Tenant of that app registration (checked against the deployment's tenant). Defaults to the signed-in tenant.
    [string]$EntraTenantId = "",
    [SecureString]$EntraAppClientSecret,
    # Access management enforces each signed-in person's own roles (ACCESS_REQUIRE_SIGN_IN=on).
    [switch]$RequireSignIn,
    # The first administrators (account names or object IDs): they act as Global Administrators until one is assigned in
    # Access management (ACCESS_ADMINS). With -RequireSignIn and none given, the account running this script.
    [string[]]$GlobalAdmins = @(),
    # A customer's own deployment: no booth visitor page, network simulator or autopilot (DEMO_TOOLS=off).
    # A Global Administrator can still turn them on in the console (Admin > Platform).
    [switch]$DisableDemoTools,
    # Grant the app's identity read-only directory access for Access management (Microsoft Graph User.Read.All and
    # GroupMember.Read.All). Needs a Global Administrator or Privileged Role Administrator.
    [switch]$GrantDirectoryRead,

    # ── Private / VNet-integrated deployment ──
    # 'Public'  : public endpoints secured by Microsoft Entra ID (default).
    # 'Private' : the environment joins your VNet; AI, search, storage and SQL get private endpoints and private DNS.
    [ValidateSet("Public", "Private")]
    [string]$DeploymentMode = "Public",
    # 'External': the app's HTTPS address stays public (callbacks from ACS, Infobip and Teams reach it directly).
    # 'Internal': private IP only (Private mode); publish the public routes through Application Gateway or Front Door.
    [ValidateSet("External", "Internal")]
    [string]$IngressMode = "External",
    # Host name the app is published on behind your Application Gateway or Front Door (bound to the container app as a
    # custom domain), for example concierge.contoso.com. ACS, Infobip and Teams call the app back there.
    [string]$PublicHostName = "",
    # Host name services outside the network call the app back on, when it differs from the one people use: Azure Front
    # Door's own address (<endpoint>-<hash>.<zone>.azurefd.net) while the console keeps its private Container Apps address.
    # Communication Services, Microsoft Teams, Infobip, monitoring tools, partners and the parties of a case use it; the Teams
    # bot's messaging endpoint too. Empty: the same as the public host name. Deployment/scripts/Deploy-FrontDoor.ps1 sets it.
    [string]$CallbackHostName = "",
    # [PRIVATE] Existing VNet; its resource group defaults to -ResourceGroupName.
    [string]$VNetResourceGroupName = "",
    [string]$VNetName = "",
    # [PRIVATE] Existing, dedicated, empty subnet for the Container Apps environment (/27 or larger, /23 recommended).
    # The script delegates it to Microsoft.App/environments.
    [string]$SubnetName = "",
    # [PRIVATE] Subnet for the private endpoints; created when missing. Must differ from -SubnetName.
    [string]$PrivateEndpointSubnetName = "",
    # [PRIVATE] Address prefix used only when CREATING the private endpoint subnet. Default: the last free /27 of the VNet.
    [string]$PrivateEndpointSubnetPrefix = "",
    # [PRIVATE] Subscription and resource group of the privatelink.* DNS zones: point them at your hub to reuse its
    # zones. Default: the deployment subscription and the VNet's resource group. Missing zones are created there.
    [string]$PrivateDnsZoneSubscriptionId = "",
    [string]$PrivateDnsZoneResourceGroupName = "",
    # [PRIVATE] Don't link the zones to the VNet (your hub resolves privatelink zones for every spoke, for example
    # with Azure DNS Private Resolver or DNS forwarders).
    [switch]$SkipPrivateDnsZoneLinks,
    # [PRIVATE] Resource ID of the VNet your DNS resolver lives in (the hub's, with Azure DNS Private Resolver or forwarders).
    # The privatelink zones this script creates, and the Container Apps environment's own zone, are linked to it so they
    # resolve for every spoke (needs the right to join that VNet: Network Contributor). Empty: none.
    [string]$DnsLinkVNetId = "",
    # [PRIVATE] Turn public network access off on the services that get private endpoints ($false keeps it on).
    [bool]$DisablePublicNetworkAccess = $true,

    # ── Previews ──
    # Read Azure, run Azure Resource Manager what-if and print every change without making it.
    [switch]$WhatIf,
    # Print the plan, every command and the parameters without signing in to Azure.
    [switch]$PlanOnly,

    # ── Key Vault, private registry, alerts and the app's starting settings ──
    # Create the Key Vault (-KeyVaultName, or kv-<generated>): RBAC authorization, purge protection, and in private mode a
    # private endpoint (privatelink.vaultcore.azure.net) with public network access off. The app's identity gets Key Vault
    # Secrets Officer on it. Without it, -KeyVaultName names an existing vault in the resource group.
    [switch]$CreateKeyVault,
    # [PRIVATE] A Premium registry with a private endpoint (privatelink.azurecr.io); its public network access is off with
    # -DisablePublicNetworkAccess, and the image is then built with Docker on this machine, inside the network (-BuildMode).
    [switch]$PrivateRegistry,
    # How the image is built: Acr (az acr build, in Azure), Docker (docker build and push on this machine, which must reach
    # the registry), or Auto: Docker for a private registry with public network access off, Acr otherwise.
    [ValidateSet("Auto", "Acr", "Docker")]
    [string]$BuildMode = "Auto",
    # Azure Monitor alert rules on the app, its data share and queues, the database, AI Search, Event Grid, Resource Health
    # and Service Health (Admin › Monitoring & alerts lists them).
    [bool]$DeployAlerts = $true,
    # Email addresses the alert rules notify, through one action group. Empty: no action group (the rules still fire).
    [string[]]$AlertEmails = @(),
    # Also alert on Azure service incidents in the subscription (Service Health): needs Reader on the subscription.
    [bool]$ServiceHealthAlert = $true,
    # Azure Maps (keyless) for the maps, time zones, weather and drive times.
    [bool]$DeployMaps = $true,
    # Name people see for the Microsoft Teams bot (-EnableTeams), for example "Contoso AI Workforce". Empty: the template's.
    [string]$TeamsBotDisplayName = "",
    # The industry edition a brand-new deployment starts in (INDUSTRY_EDITION): hospitality, telecom, banking, healthcare,
    # retail, oilgas, energy, media, construction, aviation or manufacturing. Empty: the app's default.
    [string]$IndustryEdition = "",
    # Where your organisation keeps the app's source code (https://...): the console's Deployment page links to it.
    [string]$SourceRepositoryUrl = "",
    # ── Size ──
    # Production (the default): Container Apps on two dedicated D16 nodes (16 vCPU, 64 GiB each) in a zone-redundant
    # environment, the app at 8 vCPU and 32 GiB; Azure SQL Business Critical (Gen5) 8 vCores, zone-redundant, backups on
    # zone-redundant storage (35 days, weekly 12 weeks, monthly 12 months); AI Search S1 with three replicas; the data
    # share on a 1 TiB Premium SSD (ZRS) with vaulted Azure Backup; zone-redundant queues; 365 days of logs; an S1 Teams
    # bot. Development: the small size azd uses (Consumption, Search Basic, serverless SQL, a Standard share, no backup).
    [ValidateSet("Production", "Development")]
    [string]$Sizing = "Production",
    # A Microsoft Fabric capacity for the app's analytics: F16 with Production (F2 with Development).
    [switch]$FabricCapacity,
    # Region of the Fabric capacity, where the subscription has Fabric quota. Empty: -Location.
    [string]$FabricLocation = "",
    # The capacity's administrators (sign-in names). Empty: -GlobalAdmins' sign-in names, else the account running this.
    [string[]]$FabricAdmins = @(),
    # After a real deployment, write its outputs (name: value) to this JSON file (UTF-8), with imageTag, image,
    # resourceGroup and subscriptionId. -WhatIf and -PlanOnly write nothing.
    [string]$OutputsFile = ""
)

# PowerShell 7.4+: az writes benign notices to stderr; don't let them stop the script.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
    $PSNativeCommandUseErrorActionPreference = $false
}
# `az acr build` streams the build log through Python; a UTF-8 console keeps non-ASCII output (vite's ✓) from crashing
# it on Windows. Run the script directly rather than piping it, so az inherits the UTF-8 console.
try { chcp 65001 > $null 2>&1 } catch {}
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

# ── Helpers ───────────────────────────────────────────────────────────────────────────────────────────────────────
function Write-Step($m)  { Write-Host "`n=== $m ===" -ForegroundColor Cyan }
$script:StepNo = -1
function Write-NextStep($m) { $script:StepNo++; Write-Step "Step $($script:StepNo): $m" }
function Write-Info($m)  { Write-Host "  $m" -ForegroundColor Gray }
function Write-Ok($m)    { Write-Host "  $m" -ForegroundColor Green }
function Write-Warn2($m) { Write-Host "  $m" -ForegroundColor Yellow }
function Write-Cmd($m)   { Write-Host "    > $m" -ForegroundColor DarkGray }
function Fail($m)        { Write-Host "  ERROR: $m" -ForegroundColor Red; Remove-TempFiles; exit 1 }

$RepoRoot = Split-Path -Parent $PSScriptRoot
$Template = Join-Path (Join-Path $RepoRoot "infra") "app.bicep"
$Offline = [bool]$PlanOnly
$Preview = [bool]$WhatIf -or $Offline
$script:AzExit = 0
$script:AzError = ""
$script:TempFiles = @()
$followUps = @()

function Remove-TempFiles {
    foreach ($f in $script:TempFiles) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
    $script:TempFiles = @()
}

function New-TempJson($value) {
    $path = Join-Path ([IO.Path]::GetTempPath()) ("frontier-" + [guid]::NewGuid().ToString("N") + ".json")
    [IO.File]::WriteAllText($path, ($value | ConvertTo-Json -Depth 30), (New-Object System.Text.UTF8Encoding($false)))
    $script:TempFiles += $path
    return $path
}

function ConvertFrom-SecureValue([SecureString]$value) {
    if (-not $value) { return "" }
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($value)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Format-AzCommand([string[]]$Arguments) {
    $parts = foreach ($a in $Arguments) { if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a } }
    return "az " + ($parts -join " ")
}

# Runs one az command. -Change marks a command that changes Azure: under -WhatIf and -PlanOnly it is printed, not run.
# Under -PlanOnly nothing runs at all: reads find nothing (as if no resource existed yet).
# The Windows installer's az.cmd runs its python.exe through cmd.exe, which misreads an argument that has ( ) & | < > ^
# and no space, and in isolated mode (-I), which ignores PYTHONIOENCODING: captured output is then cp1252, and a
# non-ASCII character (a name, a curly quote in an error, the build log's tick) crashes az. Run that python.exe directly,
# in UTF-8 mode (-X utf8), as az.cmd would otherwise (AZ_INSTALLER=MSI).
$script:AzExe = "az"
$script:AzPrefix = @()
$azCmd = Get-Command -Name az -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($env:OS -eq "Windows_NT" -and $azCmd -and $azCmd.Source -match '\.(cmd|bat)$') {
    $azPython = Join-Path (Split-Path -Parent (Split-Path -Parent $azCmd.Source)) "python.exe"
    if (Test-Path -LiteralPath $azPython -PathType Leaf) { $script:AzExe = $azPython; $script:AzPrefix = @("-X", "utf8", "-IBm", "azure.cli"); $env:AZ_INSTALLER = "MSI" }
}

function Invoke-Az {
    param([Parameter(Mandatory, Position = 0)][string[]]$Arguments, [switch]$Change, [switch]$Json)
    $script:AzExit = 0
    $script:AzError = ""
    if ($Offline -and -not $Change) { $script:AzExit = 1; return $null }
    if ($Change -and $Preview) { Write-Cmd (Format-AzCommand $Arguments); return $null }
    $errFile = [IO.Path]::GetTempFileName()
    try {
        $output = & $script:AzExe @script:AzPrefix @Arguments 2> $errFile
        $script:AzExit = $LASTEXITCODE
        if ($script:AzExit -ne 0) {
            $script:AzError = ((Get-Content -LiteralPath $errFile -ErrorAction SilentlyContinue) | Where-Object { $_ -match '\S' } | Select-Object -Last 3) -join " "
            return $null
        }
    } finally { Remove-Item -LiteralPath $errFile -Force -ErrorAction SilentlyContinue }
    $text = ($output | Out-String).Trim()
    if ($Json) { if ($text) { return ($text | ConvertFrom-Json) } else { return $null } }
    return $text
}

function Test-AzOk { return ($script:AzExit -eq 0) }

# ── CIDR helpers: pick a free /27 for the private endpoint subnet ──
# Links a private DNS zone to a VNet once; an existing link (a VNet can be linked to a zone only once) is reused. A link
# that can't be made is a next step for the network team, not a failure.
function Add-ZoneLink([string]$ZoneSubscription, [string]$ZoneResourceGroup, [string]$Zone, [string]$VNetId) {
    $vnetName = ($VNetId -split '/')[-1]
    $links = Invoke-Az @("network", "private-dns", "link", "vnet", "list", "--subscription", $ZoneSubscription, "--resource-group", $ZoneResourceGroup,
        "--zone-name", $Zone, "--query", "[].{name:name, vnet:virtualNetwork.id}", "-o", "json") -Json
    $existing = @($links | Where-Object { $_.vnet -and $_.vnet.TrimEnd('/') -ieq $VNetId.TrimEnd('/') }) | Select-Object -First 1
    if ($existing) { Write-Info "  $Zone linked to $vnetName ($($existing.name))"; return }
    Invoke-Az @("network", "private-dns", "link", "vnet", "create", "--subscription", $ZoneSubscription, "--resource-group", $ZoneResourceGroup, "--zone-name", $Zone,
        "--name", "link-$vnetName", "--virtual-network", $VNetId, "--registration-enabled", "false", "-o", "none") -Change | Out-Null
    if ($Preview) { return }
    if (Test-AzOk) { Write-Ok "  $Zone linked to $vnetName" }
    else {
        Write-Warn2 "  could not link $Zone to $vnetName ($script:AzError)"
        $script:followUps += "Link the private DNS zone '$Zone' (subscription $ZoneSubscription, resource group $ZoneResourceGroup) to the VNet $vnetName (your network team): az network private-dns link vnet create --subscription $ZoneSubscription --resource-group $ZoneResourceGroup --zone-name $Zone --name link-$vnetName --virtual-network $VNetId --registration-enabled false"
    }
}

function ConvertTo-UInt32Ip([string]$ip) {
    $b = ([System.Net.IPAddress]::Parse($ip)).GetAddressBytes(); [array]::Reverse($b); return [BitConverter]::ToUInt32($b, 0)
}
function ConvertFrom-UInt32Ip([uint32]$n) {
    $b = [BitConverter]::GetBytes($n); [array]::Reverse($b); return ([System.Net.IPAddress]::new($b)).ToString()
}
function Get-CidrRange([string]$cidr) {
    $ip, $mask = $cidr.Trim() -split "/"
    $start = [uint64](ConvertTo-UInt32Ip $ip)
    $size = [uint64][math]::Pow(2, 32 - [int]$mask)
    return @($start, ($start + $size - 1))
}
function Test-CidrOverlap([string]$a, [string]$b) {
    $x = Get-CidrRange $a; $y = Get-CidrRange $b
    return ($x[0] -le $y[1]) -and ($y[0] -le $x[1])
}
# The last /27 of the VNet's address space that no subnet uses ("" when there is none).
function Get-FreeSubnetCidr([string[]]$VNetPrefixes, [string[]]$UsedPrefixes, [int]$Mask = 27) {
    $block = [uint64][math]::Pow(2, 32 - $Mask)
    foreach ($prefix in $VNetPrefixes) {
        if ([int](($prefix -split "/")[1]) -gt $Mask) { continue }
        $range = Get-CidrRange $prefix
        for ($start = $range[1] + 1 - $block; $start -ge $range[0]; $start -= $block) {
            $candidate = "{0}/{1}" -f (ConvertFrom-UInt32Ip ([uint32]$start)), $Mask
            if (-not ($UsedPrefixes | Where-Object { $_ -and (Test-CidrOverlap $_ $candidate) })) { return $candidate }
            if ($start -lt $block) { break }
        }
    }
    return ""
}

Write-Host "==================================================================" -ForegroundColor Blue
Write-Host "  AI Workforce: enterprise deployment" -ForegroundColor Blue
Write-Host "  Al Thuraya AI Workforce on Azure Container Apps, keyless" -ForegroundColor Blue
if ($PlanOnly) { Write-Host "  PLAN ONLY: nothing is read from or changed in Azure" -ForegroundColor Yellow }
elseif ($WhatIf) { Write-Host "  WHAT-IF: Azure is read, nothing is changed" -ForegroundColor Yellow }
Write-Host "==================================================================" -ForegroundColor Blue

# ── Step 0: Prerequisites ─────────────────────────────────────────────────────────────────────────────────────────
Write-NextStep "Prerequisites"
$psv = $PSVersionTable.PSVersion
if ($psv.Major -lt 7) { Write-Warn2 "PowerShell ${psv}: 7 or later is recommended (https://aka.ms/powershell). Continuing." } else { Write-Ok "PowerShell $psv" }
if (-not (Test-Path $Template)) { Fail "infra/app.bicep not found under $RepoRoot. Run the script from a clone of the repository." }
if (-not (Test-Path (Join-Path $RepoRoot "Dockerfile"))) { Fail "Dockerfile not found at the repository root ($RepoRoot)." }
Write-Ok "Template: infra/app.bicep (Azure Verified Modules)"

$azFound = [bool](Get-Command az -ErrorAction SilentlyContinue)
if (-not $azFound) {
    if ($Offline) { Write-Warn2 "Azure CLI (az) not found: fine for -PlanOnly, required to deploy (https://aka.ms/installazurecli)." }
    else { Fail "Azure CLI (az) is not installed or not on PATH. Install https://aka.ms/installazurecli then run again." }
}
if ($azFound -and -not $Offline) {
    $azVersion = Invoke-Az @("version", "-o", "json") -Json
    if ($azVersion) { Write-Ok "Azure CLI $($azVersion.'azure-cli')" }
    Invoke-Az @("bicep", "version") | Out-Null
    if (-not (Test-AzOk)) {
        Write-Info "Installing Bicep for the Azure CLI..."
        Invoke-Az @("bicep", "install") | Out-Null
    }
    Write-Ok "Bicep ready"
    Invoke-Az @("extension", "show", "--name", "containerapp", "-o", "none") | Out-Null
    if (-not (Test-AzOk)) {
        Write-Info "Adding the az extension 'containerapp'..."
        Invoke-Az @("extension", "add", "--name", "containerapp", "--only-show-errors") | Out-Null
    }
    Write-Ok "az extension 'containerapp' ready"
}

# The image: built in Azure (az acr build), or with Docker here when the registry is private and closed to the internet.
$registryLocked = [bool]$PrivateRegistry -and $DeploymentMode -eq "Private" -and $DisablePublicNetworkAccess
$buildWithDocker = ($BuildMode -eq "Docker") -or ($BuildMode -eq "Auto" -and $registryLocked)
if ($buildWithDocker -and -not $ImageTag) {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        if ($Preview) { Write-Warn2 "Docker not found: fine for a preview, required to build the image for the registry (https://docs.docker.com/get-docker/)." }
        else { Fail "Docker is not installed or not on PATH, and the image is built with Docker on this machine (-BuildMode $BuildMode). Install it (https://docs.docker.com/get-docker/), or pass -ImageTag of an image already in the registry." }
    } elseif ($Offline) {
        Write-Ok "Docker found (its daemon is not checked: -PlanOnly)"
    } else {
        $dockerVersion = (& docker version --format "{{.Server.Version}}" 2> $null | Out-String).Trim()
        if ($LASTEXITCODE -eq 0 -and $dockerVersion) { Write-Ok "Docker $dockerVersion (builds the image on this machine and pushes it to the registry)" }
        elseif ($Preview) { Write-Warn2 "Docker's daemon doesn't answer (docker version): start it before deploying." }
        else { Fail "Docker's daemon doesn't answer (docker version): start Docker Desktop or the docker service, then run again." }
    }
} elseif ($registryLocked -and -not $ImageTag) {
    Write-Warn2 "-BuildMode Acr with a private registry whose public network access is off: az acr build can't reach it. Use -BuildMode Docker (or Auto) on a machine inside the network."
}

# ── Pre-flight: subscription and tenant ──────────────────────────────────────────────────────────────────────────
Write-Step "Pre-flight: subscription, tenant and names"
$tenantId = ""
if ($Offline) {
    if (-not $SubscriptionId) { $SubscriptionId = "<subscription-id>" }
    $tenantId = if ($EntraTenantId) { $EntraTenantId } else { "<tenant-id>" }
    Write-Info "Subscription: $SubscriptionId (not checked: -PlanOnly)"
} else {
    $account = Invoke-Az @("account", "show", "-o", "json") -Json
    if (-not $account) { Fail "Not signed in to Azure. Run 'az login' (and 'az account set --subscription <id>') first." }
    if (-not $SubscriptionId) { $SubscriptionId = $account.id }
    Invoke-Az @("account", "set", "--subscription", $SubscriptionId) | Out-Null
    if (-not (Test-AzOk)) { Fail "Subscription '$SubscriptionId' is not available to $($account.user.name)." }
    $account = Invoke-Az @("account", "show", "-o", "json") -Json
    $tenantId = $account.tenantId
    Write-Ok "Subscription: $($account.name) ($($account.id))"
    Write-Ok "Tenant:       $tenantId"
    Write-Ok "Signed in as: $($account.user.name)"
}
$otherTenant = [bool]($EntraTenantId -and $tenantId -and $EntraTenantId -ne $tenantId -and -not $Offline)
if ($otherTenant) {
    Write-Warn2 "-EntraTenantId ($EntraTenantId) is not the deployment tenant ($tenantId): people sign in through the app registration's tenant; add its redirect URI there (shown at the end)."
}

if (-not $EnvironmentName) {
    $EnvironmentName = (($ResourceGroupName -replace '^rg-', '') -replace '[^A-Za-z0-9-]', '').ToLower()
    if ($EnvironmentName.Length -gt 40) { $EnvironmentName = $EnvironmentName.Substring(0, 40) }
    if (-not $EnvironmentName) { $EnvironmentName = "frontier" }
}
$resourceNames = [ordered]@{}
if ($ContainerRegistryName)    { $resourceNames.registry = $ContainerRegistryName.ToLower() }
if ($ContainerAppName)         { $resourceNames.app = $ContainerAppName.ToLower() }
if ($ContainerAppEnvName)      { $resourceNames.containerEnv = $ContainerAppEnvName }
if ($ManagedIdentityName)      { $resourceNames.identity = $ManagedIdentityName }
if ($AIServicesName)           { $resourceNames.ai = $AIServicesName.ToLower() }
if ($SearchServiceName)        { $resourceNames.search = $SearchServiceName.ToLower() }
if ($StorageAccountName)       { $resourceNames.storage = $StorageAccountName.ToLower() }
if ($SqlServerName)            { $resourceNames.sql = $SqlServerName.ToLower() }
if ($CommunicationServiceName) { $resourceNames.communication = $CommunicationServiceName }
if ($FileStorageAccountName)   { $resourceNames.files = $FileStorageAccountName.ToLower() }
if ($BackupVaultName)          { $resourceNames.backupVault = $BackupVaultName }
if ($FabricCapacityName)       { $resourceNames.fabric = $FabricCapacityName.ToLower() }
if ($ContainerRegistryName -and $ContainerRegistryName -notmatch '^[a-zA-Z0-9]{5,50}$') { Fail "-ContainerRegistryName must be 5-50 letters and digits." }
if ($StorageAccountName -and $StorageAccountName -notmatch '^[a-z0-9]{3,24}$') { Fail "-StorageAccountName must be 3-24 lowercase letters and digits." }
if ($FileStorageAccountName -and $FileStorageAccountName -notmatch '^[a-z0-9]{3,24}$') { Fail "-FileStorageAccountName must be 3-24 lowercase letters and digits." }
if ($BackupVaultName -and $BackupVaultName -notmatch '^[a-zA-Z][a-zA-Z0-9-]{1,49}$') { Fail "-BackupVaultName must be 2-50 letters, digits or hyphens, starting with a letter." }
if ($FabricCapacityName -and $FabricCapacityName -cnotmatch '^[a-z][a-z0-9]{2,62}$') { Fail "-FabricCapacityName must be 3-63 lowercase letters and digits, starting with a letter." }
$isPrivate = ($DeploymentMode -eq "Private")
if ($IngressMode -eq "Internal" -and -not $isPrivate) { Fail "-IngressMode Internal needs -DeploymentMode Private (the environment must be in your VNet)." }
if ($RequireSignIn -and -not $EntraAppClientId) { Fail "-RequireSignIn needs -EntraAppClientId: without Microsoft Entra sign-in in front of the app nobody can sign in, and the console refuses everyone." }
if ($PrivateRegistry -and -not $isPrivate) { Fail "-PrivateRegistry needs -DeploymentMode Private: the registry's private endpoint goes in your private endpoint subnet." }
if ($KeyVaultName -and $KeyVaultName -notmatch '^[a-zA-Z](?!.*--)[a-zA-Z0-9-]{1,22}[a-zA-Z0-9]$') { Fail "-KeyVaultName must be 3-24 letters, digits and single hyphens, starting with a letter and ending with a letter or a digit." }
foreach ($region in @(@("SearchLocation", $SearchLocation), @("SqlLocation", $SqlLocation), @("FabricLocation", $FabricLocation))) {
    if ($region[1] -and $region[1] -cnotmatch '^[a-z][a-z0-9]{2,39}$') { Fail "-$($region[0]) '$($region[1])' is not an Azure region name: lowercase without spaces, for example swedencentral." }
}
if ($ExistingAiResourceId) {
    $ExistingAiResourceId = $ExistingAiResourceId.Trim()
    if ($ExistingAiResourceId -notmatch '^/subscriptions/[0-9a-fA-F-]{36}/resourceGroups/[^/]+/providers/Microsoft\.CognitiveServices/accounts/[^/]+$') { Fail "-ExistingAiResourceId must be an Azure OpenAI or Azure AI Foundry resource's ID (/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.CognitiveServices/accounts/<name>)." }
    if (-not $ExistingChatDeployment) { Fail "-ExistingAiResourceId needs -ExistingChatDeployment: the name of its chat model deployment." }
} elseif ($ExistingChatDeployment -or $ExistingEmbeddingDeployment) {
    Fail "-ExistingChatDeployment and -ExistingEmbeddingDeployment need -ExistingAiResourceId (the resource they are on)."
}
foreach ($existing in @(@("ExistingChatDeployment", $ExistingChatDeployment), @("ExistingEmbeddingDeployment", $ExistingEmbeddingDeployment))) {
    if ($existing[1] -and $existing[1] -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') { Fail "-$($existing[0]) '$($existing[1])' is not a deployment name (letters, digits, '.', '_' or '-')." }
}
$editions = @("hospitality", "telecom", "banking", "healthcare", "retail", "oilgas", "energy", "media", "construction", "aviation", "manufacturing")
if ($IndustryEdition) {
    $IndustryEdition = $IndustryEdition.Trim().ToLower()
    if ($editions -notcontains $IndustryEdition) { Fail "-IndustryEdition '$IndustryEdition' is not an edition: $($editions -join ', ')." }
}
if ($CallbackHostName) {
    $CallbackHostName = $CallbackHostName.Trim().ToLower()
    if ($CallbackHostName -notmatch '^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$') { Fail "-CallbackHostName '$CallbackHostName' is not a host name (for example ai-workforce-abc123.z01.azurefd.net, without https://)." }
}
if ($DnsLinkVNetId -and $DnsLinkVNetId -notmatch '^/subscriptions/[0-9a-fA-F-]{36}/resourceGroups/[^/]+/providers/Microsoft\.Network/virtualNetworks/[^/]+$') { Fail "-DnsLinkVNetId must be a VNet's resource ID (/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.Network/virtualNetworks/<name>)." }
if ($DnsLinkVNetId -and -not $isPrivate) { Write-Warn2 "-DnsLinkVNetId is used only with -DeploymentMode Private." }
if ($SourceRepositoryUrl -and $SourceRepositoryUrl -notmatch '^https://[^\s/]+\S*$') { Fail "-SourceRepositoryUrl must be an https:// address, for example https://github.com/contoso/ai-workforce." }
# One or more addresses ("a@contoso.com,b@contoso.com" too, for a call from another shell).
$AlertEmails = @($AlertEmails | ForEach-Object { "$_" -split '[,;]' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$badEmails = @($AlertEmails | Where-Object { $_ -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$' })
if ($badEmails.Count) { Fail "-AlertEmails: not an email address: $($badEmails -join ', ')." }

Write-Info "Deployment name:   $EnvironmentName"
Write-Info "Region:            $Location"
if ($AiLocation -and $AiLocation -ne $Location) { Write-Info "AI Services:       $AiLocation (its private endpoint in $Location)" }
if ($ExistingAiResourceId) {
    $embeddingsOn = if ($ExistingEmbeddingDeployment) { "'$ExistingEmbeddingDeployment'" } else { "$EmbeddingModel in the new AI Services account" }
    Write-Info "AI models:         existing $(($ExistingAiResourceId -split '/')[-1]): chat '$ExistingChatDeployment', embeddings $embeddingsOn"
}
if ($SearchLocation -and $SearchLocation -ne $Location) { Write-Info "AI Search:         $SearchLocation (its private endpoint in $Location)" }
if ($SqlLocation -and $SqlLocation -ne $Location) { Write-Info "Azure SQL:         $SqlLocation (its private endpoint in $Location)" }
Write-Info "Resource group:    $ResourceGroupName"
Write-Info "Mode:              $DeploymentMode, ingress $IngressMode"
$sizeText = @{
    Production  = "Production: Container Apps 2 x D16 across zones (the app 8 vCPU, 32 GiB), Azure SQL Business Critical 8 vCores zone-redundant, AI Search S1 x3, Premium SSD share 1 TiB with Azure Backup, logs 365 days"
    Development = "Development: Consumption (1 vCPU, 2 GiB), AI Search Basic, serverless Azure SQL, Standard share 100 GiB, no backup"
}[$Sizing]
Write-Info "Size:              $sizeText"
$fabricSku = @{ Production = "F16"; Development = "F2" }[$Sizing]
if ($FabricCapacity) { Write-Info "Fabric capacity:   $fabricSku in $(if ($FabricLocation) { $FabricLocation } else { $Location })" }
elseif ($FabricLocation -or $FabricAdmins.Count) { Write-Warn2 "-FabricLocation and -FabricAdmins are used only with -FabricCapacity." }
foreach ($k in $resourceNames.Keys) { Write-Info ("Name ({0}):{1}{2}" -f $k, (" " * [Math]::Max(1, 13 - $k.Length)), $resourceNames[$k]) }
if ($CreateKeyVault) { Write-Info "Key Vault:         $(if ($KeyVaultName) { $KeyVaultName } else { 'kv-<generated>' }), created$(if ($isPrivate) { ' with a private endpoint' })" }
elseif ($KeyVaultName) { Write-Info "Key Vault:         $KeyVaultName (existing)" }
if ($PrivateRegistry) { Write-Info "Registry:          Premium with a private endpoint$(if ($DisablePublicNetworkAccess) { ', public network access off' })" }
Write-Info "Image build:       $(if ($ImageTag) { "none, reuses $ImageTag" } elseif ($buildWithDocker) { 'Docker on this machine, pushed to the registry' } else { 'in Azure Container Registry (az acr build)' })"
if ($DeployAlerts) {
    Write-Info "Alerts:            metric and Resource Health rules$(if ($ServiceHealthAlert) { ', Service Health (needs Reader on the subscription)' }); $(if ($AlertEmails.Count) { 'email ' + ($AlertEmails -join ', ') } else { 'no email (-AlertEmails)' })"
} else { Write-Info "Alerts:            none" }
if ($AlertEmails.Count -and -not $DeployAlerts) { Write-Warn2 "-AlertEmails is not used with -DeployAlerts `$false." }
if ($IndustryEdition) { Write-Info "Industry edition:  $IndustryEdition (a new deployment starts in it)" }
if ($CallbackHostName) { Write-Info "Callbacks:         https://$CallbackHostName (services outside the network call the app back there)" }
if ($DnsLinkVNetId) { Write-Info "DNS resolver VNet: $(($DnsLinkVNetId -split '/')[-1]) (each zone it uses, and the environment's own, is linked to it if not already)" }
if ($TeamsBotDisplayName -and -not $EnableTeams) { Write-Warn2 "-TeamsBotDisplayName is used only with -EnableTeams." }

# The existing resource for the models: read before anything is created, so a wrong ID or deployment name stops here.
$existingAiEndpoint = ""
if ($ExistingAiResourceId -and $Offline) { $existingAiEndpoint = "<the endpoint of $(($ExistingAiResourceId -split '/')[-1])>" }
if ($ExistingAiResourceId -and -not $Offline) {
    $existingAccount = Invoke-Az @("resource", "show", "--ids", $ExistingAiResourceId, "-o", "json") -Json
    if (-not $existingAccount) { Fail "The AI resource $ExistingAiResourceId can't be read ($script:AzError): check the ID, and that this account has Reader on it." }
    if ($existingAccount.kind -notin @("OpenAI", "AIServices")) { Fail "$($existingAccount.name) is a '$($existingAccount.kind)' resource: give an Azure OpenAI (OpenAI) or Azure AI Foundry (AIServices) resource." }
    $existingAiEndpoint = [string]$existingAccount.properties.endpoint
    if (-not $existingAiEndpoint) { Fail "$($existingAccount.name) has no endpoint (properties.endpoint)." }
    Write-Ok "AI models on:      $($existingAccount.name) ($($existingAccount.kind), $($existingAccount.location)): $existingAiEndpoint"
    foreach ($deploymentName in @($ExistingChatDeployment, $ExistingEmbeddingDeployment) | Where-Object { $_ }) {
        $existingDeployment = Invoke-Az @("rest", "--method", "get", "--url", "$ExistingAiResourceId/deployments/$($deploymentName)?api-version=2024-10-01", "-o", "json") -Json
        if (-not $existingDeployment) { Fail "$($existingAccount.name) has no deployment '$deploymentName' ($script:AzError)." }
        Write-Ok "  $deploymentName`: $($existingDeployment.properties.model.name) $($existingDeployment.properties.model.version), $($existingDeployment.sku.name) $($existingDeployment.sku.capacity)"
    }
}

# ── Resource providers ───────────────────────────────────────────────────────────────────────────────────────────
Write-NextStep "Resource providers"
$providers = @("Microsoft.App", "Microsoft.ContainerRegistry", "Microsoft.CognitiveServices", "Microsoft.Search", "Microsoft.Storage",
    "Microsoft.Sql", "Microsoft.Communication", "Microsoft.EventGrid", "Microsoft.ManagedIdentity", "Microsoft.OperationalInsights",
    "Microsoft.Insights", "Microsoft.BotService", "Microsoft.Network", "Microsoft.KeyVault", "Microsoft.Maps")
if ($Sizing -ne "Development") { $providers += "Microsoft.RecoveryServices" }
if ($FabricCapacity) { $providers += "Microsoft.Fabric" }
if ($Offline) { Write-Info "Registers the providers not registered yet: $($providers -join ', ')" }
foreach ($ns in $(if ($Offline) { @() } else { $providers })) {
    $state = Invoke-Az @("provider", "show", "--namespace", $ns, "--query", "registrationState", "-o", "tsv")
    if ($state -eq "Registered") { Write-Ok "$ns registered"; continue }
    Invoke-Az @("provider", "register", "--namespace", $ns, "--wait") -Change | Out-Null
    if ($Preview) { continue }
    if (Test-AzOk) { Write-Ok "$ns registered" } else { Write-Warn2 "Could not register $ns ($script:AzError)." }
}

# ── Private (VNet-integrated) networking ─────────────────────────────────────────────────────────────────────────
# Resolved before anything is created, so a missing VNet or subnet stops the script early.
$network = $null
$VNetId = ""
$zoneIds = [ordered]@{}
$zoneSub = ""
$zoneRg = ""
if ($isPrivate) {
    Write-NextStep "Private networking (VNet, subnets, private DNS zones)"
    if (-not $VNetResourceGroupName) { $VNetResourceGroupName = $ResourceGroupName }
    if (-not $VNetName) { Fail "-VNetName is required with -DeploymentMode Private." }
    if (-not $SubnetName) { Fail "-SubnetName (a dedicated subnet for the Container Apps environment) is required with -DeploymentMode Private." }
    if (-not $PrivateEndpointSubnetName) { $PrivateEndpointSubnetName = "pe-subnet" }
    if ($PrivateEndpointSubnetName -eq $SubnetName) { Fail "-PrivateEndpointSubnetName must differ from -SubnetName (a delegated subnet can't hold private endpoints)." }
    $zoneSub = if ($PrivateDnsZoneSubscriptionId) { $PrivateDnsZoneSubscriptionId } else { $SubscriptionId }
    $zoneRg = if ($PrivateDnsZoneResourceGroupName) { $PrivateDnsZoneResourceGroupName } else { $VNetResourceGroupName }
    $VNetId = "/subscriptions/$SubscriptionId/resourceGroups/$VNetResourceGroupName/providers/Microsoft.Network/virtualNetworks/$VNetName"
    $InfraSubnetId = "$VNetId/subnets/$SubnetName"
    $PeSubnetId = "$VNetId/subnets/$PrivateEndpointSubnetName"

    # 1) The VNet.
    $vnet = Invoke-Az @("network", "vnet", "show", "--resource-group", $VNetResourceGroupName, "--name", $VNetName, "-o", "json") -Json
    if (-not $vnet -and -not $Offline) { Fail "VNet '$VNetName' not found in resource group '$VNetResourceGroupName'." }
    if ($vnet) { $VNetId = $vnet.id; Write-Ok "VNet: $VNetName ($(@($vnet.addressSpace.addressPrefixes) -join ', '))" }

    # 2) The Container Apps subnet: dedicated, /27 or larger, delegated to Microsoft.App/environments.
    $subnet = Invoke-Az @("network", "vnet", "subnet", "show", "--resource-group", $VNetResourceGroupName, "--vnet-name", $VNetName, "--name", $SubnetName, "-o", "json") -Json
    if (-not $subnet -and -not $Offline) { Fail "Subnet '$SubnetName' not found in VNet '$VNetName'. Create a dedicated, empty subnet (/27 or larger, /23 recommended) first." }
    if ($subnet) {
        $InfraSubnetId = $subnet.id
        $prefix = if ($subnet.addressPrefix) { $subnet.addressPrefix } else { @($subnet.addressPrefixes)[0] }
        if ($prefix -match '/(\d+)\s*$' -and [int]$Matches[1] -gt 27) { Fail "Subnet '$SubnetName' is /$($Matches[1]): Container Apps needs /27 or larger (/23 recommended)." }
        Write-Ok "Container Apps subnet: $SubnetName ($prefix)"
        $delegated = @($subnet.delegations | ForEach-Object { $_.serviceName }) -contains "Microsoft.App/environments"
        if ($delegated) { Write-Ok "Subnet already delegated to Microsoft.App/environments" }
    }
    if (-not $subnet -or -not $delegated) {
        Write-Info "Delegating subnet '$SubnetName' to Microsoft.App/environments..."
        Invoke-Az @("network", "vnet", "subnet", "update", "--resource-group", $VNetResourceGroupName, "--vnet-name", $VNetName, "--name", $SubnetName,
            "--delegations", "Microsoft.App/environments", "-o", "none") -Change | Out-Null
        if (-not $Preview) { if (Test-AzOk) { Write-Ok "Subnet delegated" } else { Fail "Could not delegate '$SubnetName' to Microsoft.App/environments: $script:AzError" } }
    }

    # 3) The private endpoint subnet: the one given, else created on the last free /27 of the VNet.
    $peSubnet = Invoke-Az @("network", "vnet", "subnet", "show", "--resource-group", $VNetResourceGroupName, "--vnet-name", $VNetName, "--name", $PrivateEndpointSubnetName, "-o", "json") -Json
    if ($peSubnet) {
        $PeSubnetId = $peSubnet.id
        Write-Ok "Private endpoint subnet: $PrivateEndpointSubnetName ($(if ($peSubnet.addressPrefix) { $peSubnet.addressPrefix } else { @($peSubnet.addressPrefixes)[0] }))"
    } else {
        if (-not $PrivateEndpointSubnetPrefix -and $vnet) {
            $used = @($vnet.subnets | ForEach-Object { if ($_.addressPrefix) { $_.addressPrefix } else { $_.addressPrefixes } })
            $PrivateEndpointSubnetPrefix = Get-FreeSubnetCidr -VNetPrefixes @($vnet.addressSpace.addressPrefixes) -UsedPrefixes $used
            if ($PrivateEndpointSubnetPrefix) { Write-Info "Free /27 for the new subnet: $PrivateEndpointSubnetPrefix" }
        }
        if (-not $PrivateEndpointSubnetPrefix) {
            if ($Offline) { $PrivateEndpointSubnetPrefix = "<free /27 of the VNet>" }
            else { Fail "No free /27 left in VNet '$VNetName' for '$PrivateEndpointSubnetName'. Pass -PrivateEndpointSubnetName of an existing subnet or -PrivateEndpointSubnetPrefix." }
        }
        Invoke-Az @("network", "vnet", "subnet", "create", "--resource-group", $VNetResourceGroupName, "--vnet-name", $VNetName, "--name", $PrivateEndpointSubnetName,
            "--address-prefixes", $PrivateEndpointSubnetPrefix, "--private-endpoint-network-policies", "Disabled", "-o", "none") -Change | Out-Null
        if (-not $Preview) { if (Test-AzOk) { Write-Ok "Private endpoint subnet created: $PrivateEndpointSubnetName ($PrivateEndpointSubnetPrefix)" } else { Fail "Could not create '$PrivateEndpointSubnetName' ($PrivateEndpointSubnetPrefix): $script:AzError" } }
    }

    # 4) The privatelink.* DNS zones: reused from the hub when they exist there, else created; linked to the VNet.
    $zones = @("privatelink.cognitiveservices.azure.com", "privatelink.openai.azure.com", "privatelink.services.ai.azure.com",
        "privatelink.search.windows.net", "privatelink.file.core.windows.net", "privatelink.queue.core.windows.net")
    if ($DeploySql) { $zones += "privatelink.database.windows.net" }
    if ($CreateKeyVault) { $zones += "privatelink.vaultcore.azure.net" }
    if ($PrivateRegistry) { $zones += "privatelink.azurecr.io" }
    Write-Info "DNS zones in subscription $zoneSub, resource group $zoneRg"
    $zoneRgExists = Invoke-Az @("group", "show", "--subscription", $zoneSub, "--name", $zoneRg, "-o", "none"); $zoneRgExists = Test-AzOk
    if (-not $zoneRgExists -and -not $Offline) { Fail "Resource group '$zoneRg' (private DNS zones) not found in subscription $zoneSub." }
    foreach ($zone in $zones) {
        $zoneId = "/subscriptions/$zoneSub/resourceGroups/$zoneRg/providers/Microsoft.Network/privateDnsZones/$zone"
        $existing = Invoke-Az @("network", "private-dns", "zone", "show", "--subscription", $zoneSub, "--resource-group", $zoneRg, "--name", $zone, "--query", "id", "-o", "tsv")
        if ($existing) { $zoneId = $existing; Write-Ok "Zone reused: $zone" }
        else {
            Invoke-Az @("network", "private-dns", "zone", "create", "--subscription", $zoneSub, "--resource-group", $zoneRg, "--name", $zone, "-o", "none") -Change | Out-Null
            if (-not $Preview) { if (Test-AzOk) { Write-Ok "Zone created: $zone" } else { Fail "Could not create DNS zone '$zone': $script:AzError" } }
        }
        $zoneIds[$zone] = $zoneId
        # The hub's DNS resolver answers for the zones linked to its own VNet.
        if ($DnsLinkVNetId) { Add-ZoneLink -ZoneSubscription $zoneSub -ZoneResourceGroup $zoneRg -Zone $zone -VNetId $DnsLinkVNetId }
        if ($SkipPrivateDnsZoneLinks) { continue }
        # A VNet can be linked to a zone once: reuse a link the hub already has.
        $linked = Invoke-Az @("network", "private-dns", "link", "vnet", "list", "--subscription", $zoneSub, "--resource-group", $zoneRg, "--zone-name", $zone,
            "--query", "[?virtualNetwork.id=='$VNetId'].name | [0]", "-o", "tsv")
        if ($linked) { Write-Info "  linked to $VNetName ($linked)"; continue }
        Invoke-Az @("network", "private-dns", "link", "vnet", "create", "--subscription", $zoneSub, "--resource-group", $zoneRg, "--zone-name", $zone,
            "--name", "link-$VNetName", "--virtual-network", $VNetId, "--registration-enabled", "false", "-o", "none") -Change | Out-Null
        if (-not $Preview) { if (Test-AzOk) { Write-Ok "  linked to $VNetName" } else { Write-Warn2 "  could not link to $VNetName ($script:AzError)" } }
    }

    $network = [ordered]@{
        infrastructureSubnetId     = $InfraSubnetId
        internalIngress            = ($IngressMode -eq "Internal")
        privateEndpointSubnetId    = $PeSubnetId
        privateDnsZoneIds          = $zoneIds
        disablePublicNetworkAccess = $DisablePublicNetworkAccess
        privateRegistry            = [bool]$PrivateRegistry
    }
    Write-Ok "Private mode ready: environment in '$SubnetName', private endpoints in '$PrivateEndpointSubnetName', ingress $IngressMode"
}

# ── Resource group ───────────────────────────────────────────────────────────────────────────────────────────────
Write-NextStep "Resource group"
# The group gets the same tags as its resources: Azure Policy often requires tags on resource groups too.
$allTags = @{ solution = "qnbn-ai-workforce"; "deployed-by" = "scripts/deploy-enterprise.ps1" }
foreach ($k in $Tags.Keys) { $allTags[$k] = [string]$Tags[$k] }
$rgExists = $false
if (-not $Offline) { Invoke-Az @("group", "show", "--name", $ResourceGroupName, "-o", "none") | Out-Null; $rgExists = Test-AzOk }
if ($rgExists) { Write-Ok "Resource group exists: $ResourceGroupName" }
else {
    Invoke-Az (@("group", "create", "--name", $ResourceGroupName, "--location", $Location, "--tags") + @($allTags.Keys | Sort-Object | ForEach-Object { "$_=$($allTags[$_])" }) + @("-o", "none")) -Change | Out-Null
    if (-not $Preview) { if (Test-AzOk) { Write-Ok "Resource group created: $ResourceGroupName" } else { Fail "Could not create resource group '$ResourceGroupName': $script:AzError" } }
}

# ── Infrastructure: infra/app.bicep ──────────────────────────────────────────────────────────────────────────────
Write-NextStep "Infrastructure (Bicep, Azure Verified Modules)"
# A second run keeps the image already running until the new one is built.
$appExists = $false
if ($rgExists -and $ContainerAppName) {
    Invoke-Az @("containerapp", "show", "--name", $ContainerAppName.ToLower(), "--resource-group", $ResourceGroupName, "--query", "name", "-o", "tsv") | Out-Null
    $appExists = Test-AzOk
}
$integrationValues = [ordered]@{}
foreach ($k in $Integrations.Keys) { $integrationValues[$k] = [string]$Integrations[$k] }
if ($RequireSignIn) { $integrationValues.accessRequireSignIn = "on" }
if ($RequireSignIn -and -not $GlobalAdmins.Count -and -not $integrationValues.Contains("accessAdmins")) {
    # Nobody named: the account running the deployment administers the new console until it assigns the roles.
    $me = Invoke-Az @("ad", "signed-in-user", "show", "--query", "userPrincipalName", "-o", "tsv")
    if ((Test-AzOk) -and $me) { $GlobalAdmins = @(([string]$me).Trim()) }
}
if ($GlobalAdmins.Count) { $integrationValues.accessAdmins = ($GlobalAdmins | ForEach-Object { $_.Trim() } | Where-Object { $_ }) -join "," }
if ($DisableDemoTools) { $integrationValues.demoTools = "off" }
if ($SourceRepositoryUrl) { $integrationValues.sourceRepositoryUrl = $SourceRepositoryUrl }

# The Fabric capacity's administrators: the ones given, else the first administrators' sign-in names, else this account.
$fabricMembers = @($FabricAdmins | ForEach-Object { "$_".Trim() } | Where-Object { $_ })
if ($FabricCapacity -and -not $fabricMembers.Count) { $fabricMembers = @($GlobalAdmins | ForEach-Object { "$_".Trim() } | Where-Object { $_ -match '^[^@\s]+@[^@\s]+\.[^@\s]+$' }) }
if ($FabricCapacity -and -not $fabricMembers.Count) {
    $me = Invoke-Az @("ad", "signed-in-user", "show", "--query", "userPrincipalName", "-o", "tsv")
    if ((Test-AzOk) -and $me) { $fabricMembers = @(([string]$me).Trim()) }
    elseif ($Offline) { $fabricMembers = @("<admin@your-domain>") }
    else { Fail "-FabricCapacity needs an administrator: pass -FabricAdmins name@domain (a person's sign-in name), or -GlobalAdmins." }
}
if ($FabricCapacity) { Write-Info "Fabric admins:     $($fabricMembers -join ', ')" }

$parameters = [ordered]@{
    environmentName          = @{ value = $EnvironmentName }
    location                 = @{ value = $Location }
    aiLocation               = @{ value = $(if ($AiLocation -and $AiLocation -ne $Location) { $AiLocation } else { "" }) }
    searchLocation           = @{ value = $(if ($SearchLocation -and $SearchLocation -ne $Location) { $SearchLocation } else { "" }) }
    sqlLocation              = @{ value = $(if ($SqlLocation -and $SqlLocation -ne $Location) { $SqlLocation } else { "" }) }
    keyVaultName             = @{ value = $KeyVaultName }
    tags                     = @{ value = $allTags }
    resourceNames            = @{ value = $resourceNames }
    webExists                = @{ value = $appExists }
    chatModelName            = @{ value = $ChatModel }
    chatModelVersion         = @{ value = $ChatModelVersion }
    chatModelCapacity        = @{ value = $ChatModelCapacity }
    embeddingModelName       = @{ value = $EmbeddingModel }
    embeddingModelVersion    = @{ value = $EmbeddingModelVersion }
    embeddingModelCapacity   = @{ value = $EmbeddingModelCapacity }
    modelDeploymentType      = @{ value = $ModelDeploymentType }
    voiceModel               = @{ value = $VoiceModel }
    existingAiEndpoint       = @{ value = $existingAiEndpoint }
    existingChatDeployment   = @{ value = $ExistingChatDeployment }
    existingEmbeddingDeployment = @{ value = $ExistingEmbeddingDeployment }
    communicationDataLocation = @{ value = $CommunicationDataLocation }
    acsCallerId              = @{ value = $AcsCallerId }
    deploySql                = @{ value = $DeploySql }
    enableTeams              = @{ value = [bool]$EnableTeams }
    authClientId             = @{ value = $EntraAppClientId }
    authTenantId             = @{ value = $EntraTenantId }
    integrations             = @{ value = $integrationValues }
    logAnalyticsWorkspaceId  = @{ value = $LogAnalyticsWorkspaceId }
    publicHostName           = @{ value = $PublicHostName }
    callbackHostName         = @{ value = $CallbackHostName }
    createKeyVault           = @{ value = [bool]$CreateKeyVault }
    deployMaps               = @{ value = $DeployMaps }
    botDisplayName           = @{ value = $TeamsBotDisplayName }
    industryEdition          = @{ value = $IndustryEdition }
    deployAlerts             = @{ value = $DeployAlerts }
    alertEmails              = @{ value = @($AlertEmails) }
    serviceHealthAlert       = @{ value = $ServiceHealthAlert }
    sizing                   = @{ value = $Sizing }
    fabricCapacity           = @{ value = [bool]$FabricCapacity }
    fabricLocation           = @{ value = $(if ($FabricLocation -and $FabricLocation -ne $Location) { $FabricLocation } else { "" }) }
    fabricAdmins             = @{ value = @($fabricMembers) }
}
if ($network) { $parameters.network = @{ value = $network } }
$secretParameters = [ordered]@{
    authClientSecret    = (ConvertFrom-SecureValue $EntraAppClientSecret)
    infobipApiKey       = (ConvertFrom-SecureValue $InfobipApiKey)
    infobipWebhookToken = (ConvertFrom-SecureValue $InfobipWebhookToken)
}
$shown = [ordered]@{}
foreach ($k in $parameters.Keys) { $shown[$k] = $parameters[$k] }
foreach ($k in $secretParameters.Keys) { if ($secretParameters[$k]) { $parameters[$k] = @{ value = $secretParameters[$k] }; $shown[$k] = @{ value = "<secure>" } } }

$deploymentName = ($EnvironmentName + "-" + (Get-Date -Format "yyyyMMddHHmm"))
if ($deploymentName.Length -gt 64) { $deploymentName = $deploymentName.Substring(0, 64) }
if ($Offline) {
    Write-Info "Parameters (secrets masked):"
    ([ordered]@{ '$schema' = "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#"; contentVersion = "1.0.0.0"; parameters = $shown } |
        ConvertTo-Json -Depth 30) -split "\r?\n" | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
}
$paramFile = New-TempJson ([ordered]@{ '$schema' = "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#"; contentVersion = "1.0.0.0"; parameters = $parameters })
$deployArgs = @("--resource-group", $ResourceGroupName, "--name", $deploymentName, "--template-file", $Template, "--parameters", "@$paramFile")

$outputs = $null
if ($Offline) {
    Write-Cmd (Format-AzCommand (@("deployment", "group", "create") + $deployArgs[0..5] + @("--parameters", "@<the parameters above>")))
} elseif ($WhatIf) {
    if ($rgExists) {
        Write-Info "Azure Resource Manager what-if (nothing is changed):"
        & $script:AzExe @script:AzPrefix deployment group what-if @deployArgs --only-show-errors
    } else {
        Write-Warn2 "The resource group doesn't exist yet, so what-if can't run: every resource in infra/app.bicep would be created."
    }
} else {
    Write-Info "Deploying (about $(if ($Sizing -eq 'Development') { '10-20' } else { '20-30' }) minutes: AI Services, AI Search, Azure SQL, Communication Services, Container Apps)..."
    $outputs = Invoke-Az (@("deployment", "group", "create") + $deployArgs + @("--query", "properties.outputs", "-o", "json", "--only-show-errors")) -Json
    if (-not (Test-AzOk) -or -not $outputs) {
        # The region can't provide a service at the moment: name the fix, the Sweden Central fallback.
        $hint = ""
        if ($script:AzError -match 'ResourcesForSkuUnavailable' -and $script:AzError -match '(?i)search') {
            $hint = "`n  Azure AI Search has no capacity in $(if ($SearchLocation) { $SearchLocation } else { $Location }) at the moment: put it in swedencentral (the kit: Azure.SearchLocation = 'swedencentral'; this script: -SearchLocation swedencentral) and run it again. Its private endpoint stays in $Location."
        } elseif ($script:AzError -match '(?i)provisioning is restricted' -and $script:AzError -match '(?i)sql') {
            $hint = "`n  Azure SQL is restricted in $(if ($SqlLocation) { $SqlLocation } else { $Location }) for this subscription: put it in swedencentral (the kit: Azure.SqlLocation = 'swedencentral'; this script: -SqlLocation swedencentral) and run it again, or ask Microsoft support to allow the region."
        }
        Fail "The deployment failed: $script:AzError$hint`n  Details: az deployment group show -g $ResourceGroupName -n $deploymentName --query properties.error"
    }
    Write-Ok "Infrastructure deployed ($deploymentName)"
}
Remove-TempFiles

function Get-Output([string]$name, [string]$placeholder) {
    if ($outputs -and $outputs.$name) { return [string]$outputs.$name.value }
    return $placeholder
}
$acrName = Get-Output "AZURE_CONTAINER_REGISTRY_NAME" $(if ($ContainerRegistryName) { $ContainerRegistryName.ToLower() } else { "<registry>" })
$acrLoginServer = Get-Output "AZURE_CONTAINER_REGISTRY_ENDPOINT" "$acrName.azurecr.io"
$appName = Get-Output "SERVICE_WEB_NAME" $(if ($ContainerAppName) { $ContainerAppName.ToLower() } else { "<app>" })
$appUrl = Get-Output "SERVICE_WEB_URI" "https://$appName.<environment-domain>"
if ($PublicHostName) { $appUrl = "https://" + $PublicHostName.ToLower() }
$envName = Get-Output "AZURE_CONTAINER_ENVIRONMENT_NAME" "<environment>"
$envDomain = Get-Output "CONTAINER_ENVIRONMENT_DEFAULT_DOMAIN" "<environment-domain>"
$envStaticIp = Get-Output "CONTAINER_ENVIRONMENT_STATIC_IP" "<environment-static-ip>"
$identityPrincipalId = Get-Output "MANAGED_IDENTITY_PRINCIPAL_ID" "<identity-principal-id>"
$acsName = Get-Output "ACS_RESOURCE_NAME" "<communication-services>"
$keyVaultOut = Get-Output "KEY_VAULT_NAME" $(if ($KeyVaultName) { $KeyVaultName } elseif ($CreateKeyVault) { "kv-<generated>" } else { "" })
$alertRules = @(if ($outputs -and $outputs.ALERT_RULE_NAMES) { $outputs.ALERT_RULE_NAMES.value })
$actionGroupOut = Get-Output "ALERT_ACTION_GROUP_NAME" ""
if ($outputs) {
    Write-Ok "App:              $appUrl"
    Write-Ok "AI Services:      $(Get-Output 'VOICELIVE_ENDPOINT' '')"
    if ($ExistingAiResourceId) { Write-Ok "AI models:        $(Get-Output 'CHAT_ENDPOINT' '') ($(Get-Output 'CHAT_DEPLOYMENT' ''); embeddings $(Get-Output 'EMBEDDING_DEPLOYMENT' '') on $(Get-Output 'EMBEDDING_ENDPOINT' ''))" }
    Write-Ok "AI Search:        $(Get-Output 'SEARCH_ENDPOINT' '')"
    Write-Ok "Communication:    $(Get-Output 'ACS_ENDPOINT' '')"
    if ($DeploySql) { Write-Ok "Azure SQL:        $(Get-Output 'SQL_SERVER' '')" }
    if ($keyVaultOut) { Write-Ok "Key Vault:        $keyVaultOut ($(Get-Output 'KEY_VAULT_URI' ''))" }
    if ($alertRules.Count) { Write-Ok "Alert rules:      $($alertRules.Count)$(if ($actionGroupOut) { ", notifying through action group $actionGroupOut" })" }
    $backupVaultOut = Get-Output "BACKUP_VAULT_NAME" ""
    if ($backupVaultOut) { Write-Ok "Backup:           the data share, daily, in vault $backupVaultOut" }
    $fabricOut = Get-Output "FABRIC_CAPACITY_NAME" ""
    if ($fabricOut) { Write-Ok "Fabric capacity:  $fabricOut ($fabricSku)" }
}

# ── The existing resource for the models: the app's identity may call its deployments ─────────────────────────────
# Assigned here rather than in the template: it needs only the right to assign roles on that one resource (no deployment
# into its resource group). Without that right, its owner runs the command (the next steps give it).
if ($ExistingAiResourceId) {
    Write-NextStep "Models on the existing AI resource $(($ExistingAiResourceId -split '/')[-1])"
    $assignArgs = @("role", "assignment", "create", "--assignee-object-id", $identityPrincipalId, "--assignee-principal-type", "ServicePrincipal",
        "--role", "5e0bd9bd-7b93-4f28-af87-19fc36ad61bd", "--scope", $ExistingAiResourceId, "-o", "none")
    Invoke-Az $assignArgs -Change | Out-Null
    if (-not $Preview) {
        if ((Test-AzOk) -or $script:AzError -match 'already exists|RoleAssignmentExists') { Write-Ok "Cognitive Services OpenAI User for the app's identity on it" }
        else {
            Write-Warn2 "Could not give the app's identity Cognitive Services OpenAI User on the AI resource ($script:AzError)."
            $followUps += "The AI resource's owner gives the app's identity Cognitive Services OpenAI User on it, or the agents can't call its models: $(Format-AzCommand $assignArgs)"
        }
    }
}

# ── Image: built in Azure Container Registry, or with Docker here for a private registry ───────────────────────────
Write-NextStep $(if ($buildWithDocker) { "Image (built with Docker on this machine, pushed to the registry)" } else { "Image (built in Azure Container Registry, nothing runs on this machine)" })
$reuseImage = [bool]$ImageTag
$tag = if ($reuseImage) { $ImageTag } else { "v" + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }
$fullImage = "$acrLoginServer/${ImageName}:$tag"
if ($reuseImage) { Write-Ok "Reusing image $fullImage (no build)" }
elseif ($buildWithDocker) {
    # A registry closed to the internet is reached only through its private endpoint: build here, inside the network, and push.
    Invoke-Az @("acr", "login", "--name", $acrName) -Change | Out-Null
    if ($Preview) {
        Write-Cmd "docker build --tag $fullImage --file Dockerfile ."
        Write-Cmd "docker push $fullImage"
    } else {
        if (-not (Test-AzOk)) { Fail "Docker could not sign in to $acrLoginServer (az acr login): $script:AzError. This machine must resolve $acrLoginServer to the registry's private endpoint and reach it." }
        Write-Info "Building $fullImage with Docker (React console + Node.js server, about 3-5 minutes)..."
        $pushExit = 0
        Push-Location $RepoRoot
        try {
            & docker build --tag $fullImage --file Dockerfile .
            $buildExit = $LASTEXITCODE
            if ($buildExit -eq 0) {
                Write-Info "Pushing $fullImage..."
                & docker push $fullImage
                $pushExit = $LASTEXITCODE
            }
        } finally { Pop-Location }
        if ($buildExit -ne 0) { Fail "docker build failed ($buildExit). It needs the base image (Docker Hub) and the npm packages from the internet." }
        if ($pushExit -ne 0) { Fail "docker push to $acrLoginServer failed ($pushExit): this machine must resolve $acrLoginServer to the registry's private endpoint and reach it." }
        Write-Ok "Image built and pushed: $fullImage"
    }
}
elseif ($Preview) { Write-Cmd (Format-AzCommand @("acr", "build", "--registry", $acrName, "--image", "${ImageName}:$tag", "--file", "Dockerfile", ".")) }
else {
    Write-Info "Building $fullImage (React console + Node.js server, about 3-5 minutes)..."
    Push-Location $RepoRoot
    try { & $script:AzExe @script:AzPrefix acr build --registry $acrName --image "${ImageName}:$tag" --file Dockerfile . --only-show-errors; $buildExit = $LASTEXITCODE } finally { Pop-Location }
    if ($buildExit -ne 0) {
        # The log stream can fail after the build was queued: follow the run's own status instead.
        Write-Warn2 "az acr build returned $buildExit; following the build run's status..."
        $ok = $false
        for ($i = 0; $i -lt 80; $i++) {
            $run = Invoke-Az @("acr", "task", "list-runs", "--registry", $acrName, "--top", "1", "-o", "json") -Json
            $status = if ($run) { @($run)[0].status } else { $null }
            if ($status -eq "Succeeded") { $ok = $true; break }
            if ($status -in @("Failed", "Canceled", "Error", "Timeout")) { Fail "Build run $(@($run)[0].runId) $status. Logs: az acr task logs --registry $acrName --run-id $(@($run)[0].runId)" }
            Start-Sleep -Seconds 15
        }
        if (-not $ok) { Fail "The image build did not finish in time." }
    }
    Write-Ok "Image built: $fullImage"
}

# ── Roll out ─────────────────────────────────────────────────────────────────────────────────────────────────────
Write-NextStep "Roll out"
Invoke-Az @("containerapp", "update", "--name", $appName, "--resource-group", $ResourceGroupName, "--image", $fullImage, "-o", "none") -Change | Out-Null
if (-not $Preview) {
    if (-not (Test-AzOk)) { Fail "Could not roll out $fullImage to '$appName': $script:AzError" }
    Write-Info "Waiting for the new revision to be ready..."
    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
        $app = Invoke-Az @("containerapp", "show", "--name", $appName, "--resource-group", $ResourceGroupName, "-o", "json") -Json
        if ($app -and $app.properties.latestReadyRevisionName -and $app.properties.latestReadyRevisionName -eq $app.properties.latestRevisionName) { $ready = $true; break }
        Start-Sleep -Seconds 15
    }
    if ($ready) { Write-Ok "Revision $($app.properties.latestRevisionName) is running" }
    else { Write-Warn2 "The new revision is not ready yet: az containerapp revision list -n $appName -g $ResourceGroupName -o table" }
}

# ── Internal ingress: private DNS for the environment ────────────────────────────────────────────────────────────
if ($isPrivate -and $IngressMode -eq "Internal") {
    Write-NextStep "Private DNS for the internal environment"
    # The app's address resolves to the environment's private IP inside the VNet (and peered networks).
    $zoneExists = Invoke-Az @("network", "private-dns", "zone", "show", "--subscription", $zoneSub, "--resource-group", $zoneRg, "--name", $envDomain, "--query", "id", "-o", "tsv")
    if ($zoneExists) { Write-Ok "Zone exists: $envDomain" }
    else {
        Invoke-Az @("network", "private-dns", "zone", "create", "--subscription", $zoneSub, "--resource-group", $zoneRg, "--name", $envDomain, "-o", "none") -Change | Out-Null
        if (-not $Preview) { if (Test-AzOk) { Write-Ok "Zone created: $envDomain" } else { Write-Warn2 "Could not create zone '$envDomain' ($script:AzError)." } }
    }
    # A VNet's ID can come back in another casing: Add-ZoneLink compares them as such, and reuses an existing link.
    if (-not $SkipPrivateDnsZoneLinks) { Add-ZoneLink -ZoneSubscription $zoneSub -ZoneResourceGroup $zoneRg -Zone $envDomain -VNetId $VNetId }
    if ($DnsLinkVNetId) { Add-ZoneLink -ZoneSubscription $zoneSub -ZoneResourceGroup $zoneRg -Zone $envDomain -VNetId $DnsLinkVNetId }
    # Run again, the record is already there: Azure refuses the same address twice in a record set.
    $recorded = Invoke-Az @("network", "private-dns", "record-set", "a", "show", "--subscription", $zoneSub, "--resource-group", $zoneRg, "--zone-name", $envDomain,
        "--name", "*", "--query", "aRecords[].ipv4Address", "-o", "json") -Json
    if (@($recorded) -contains $envStaticIp) { Write-Ok "*.$envDomain -> $envStaticIp" }
    else {
        Invoke-Az @("network", "private-dns", "record-set", "a", "add-record", "--subscription", $zoneSub, "--resource-group", $zoneRg, "--zone-name", $envDomain,
            "--record-set-name", "*", "--ipv4-address", $envStaticIp, "-o", "none") -Change | Out-Null
        if (-not $Preview) { if (Test-AzOk) { Write-Ok "*.$envDomain -> $envStaticIp" } else { Write-Warn2 "Add the record '*.$envDomain -> $envStaticIp' yourself ($script:AzError)." } }
    }
    # Front Door publishes only the paths other services call (infra/front-door.bicep; the kit deploys it and approves its Private Link).
    $publishedHost = if ($PublicHostName) { $PublicHostName.ToLower() } else { "your host name (for example workforce.contoso.com)" }
    $publishedOn = if ($PublicHostName) { "$publishedHost (bind that name to '$appName' with your certificate)" } else { "Front Door's own address (no certificate or public DNS record needed), which the app then uses for its callbacks (-CallbackHostName)" }
    if (-not $CallbackHostName -or $PublicHostName) { $followUps += "Publish the callback paths through Azure Front Door Premium (web application firewall, Private Link to the environment) on $publishedOn`: Deployment/README.md (Deployment/scripts/Deploy-FrontDoor.ps1 does it). Only /api/acs/callbacks, /ws/acs-media, /api/teams/messages, /api/teams/assets/*, /brand-assets/* and /api/public/* are published, plus the Infobip, Copilot, signals and TM Forum paths when they are used." }
    if (-not $DnsLinkVNetId -and $SkipPrivateDnsZoneLinks) { $followUps += "Link the private DNS zone '$envDomain' (in $zoneRg) to the VNet your DNS resolver lives in, so people reach the console at $appUrl from your network (or run this again with -DnsLinkVNetId)." }
}

# ── Sign-in: redirect URI on the app registration ────────────────────────────────────────────────────────────────
if ($EntraAppClientId) {
    Write-NextStep "Microsoft Entra sign-in"
    $callback = "$appUrl/.auth/login/aad/callback"
    $manual = "Add the web redirect URI $callback to app registration $EntraAppClientId$(if ($otherTenant) { " in tenant $EntraTenantId" }) (Authentication > Web, ID tokens on)."
    $found = $true
    $uris = @()
    if ($otherTenant) { $found = $false }
    elseif (-not $Offline) {
        $current = Invoke-Az @("ad", "app", "show", "--id", $EntraAppClientId, "--query", "web.redirectUris", "-o", "json") -Json
        $found = Test-AzOk
        $uris = @($current | Where-Object { $_ })
    }
    if (-not $found) { Write-Warn2 "App registration $EntraAppClientId isn't in this tenant: add the redirect URI yourself (next steps)."; $followUps += $manual }
    elseif ($uris -contains $callback) { Write-Ok "Redirect URI registered: $callback" }
    else {
        Invoke-Az (@("ad", "app", "update", "--id", $EntraAppClientId, "--enable-id-token-issuance", "true", "--web-redirect-uris") + $uris + $callback) -Change | Out-Null
        if (-not $Preview) { if (Test-AzOk) { Write-Ok "Redirect URI registered: $callback" } else { $followUps += $manual } }
    }
}

# ── Directory access for Access management (optional) ────────────────────────────────────────────────────────────
if ($GrantDirectoryRead) {
    Write-NextStep "Microsoft Graph directory read (Access management)"
    $graph = Invoke-Az @("ad", "sp", "show", "--id", "00000003-0000-0000-c000-000000000000", "--query", "id", "-o", "tsv")
    if (-not $graph) { $graph = "<microsoft-graph-service-principal-id>" }
    foreach ($perm in @(@{ Name = "User.Read.All"; Id = "df021288-bdef-4463-88db-98f22de89214" }, @{ Name = "GroupMember.Read.All"; Id = "98830695-27a2-44f7-8c18-0c3ebc9698f6" })) {
        $body = New-TempJson ([ordered]@{ principalId = $identityPrincipalId; resourceId = $graph; appRoleId = $perm.Id })
        Invoke-Az @("rest", "--method", "POST", "--uri", "https://graph.microsoft.com/v1.0/servicePrincipals/$identityPrincipalId/appRoleAssignments",
            "--headers", "Content-Type=application/json", "--body", "@$body", "-o", "none") -Change | Out-Null
        if ($Preview) { continue }
        if ((Test-AzOk) -or $script:AzError -match "already exists") { Write-Ok "$($perm.Name) granted" }
        else { Write-Warn2 "$($perm.Name) needs a Global Administrator"; $followUps += "Run scripts/graph-directory-grant.ps1 as a Global Administrator or Privileged Role Administrator (grants $($perm.Name) to the app's identity): Deployment/README.md." }
    }
    Remove-TempFiles
}

# ── Summary ──────────────────────────────────────────────────────────────────────────────────────────────────────
if (-not $AcsCallerId) {
    $followUps += "Give the agents a phone number: in the console, Admin > Communications > Phone numbers > Add a number (it buys one for $acsName and sets it for calls and SMS; no redeployment). Or buy it in the Azure portal and run this script again with -AcsCallerId +<number>."
}
if (-not $GrantDirectoryRead) {
    $followUps += "Grant the app's identity read-only directory access for Access management (a Privileged Role Administrator) and the agents' shared mailbox (an Exchange administrator): Deployment/README.md."
}
if ($CreateKeyVault) { $followUps += "Key Vault ${keyVaultOut}: the app already keeps the keys set in Admin there (KEY_VAULT_URL); Admin > Data & storage > Key Vault > Check access confirms it." }
if ($DeployAlerts -and -not $AlertEmails.Count) { $followUps += "The alert rules notify nobody yet: run this script again with -AlertEmails <address>, and set who the app alerts in Admin > Monitoring & alerts." }
$followUps += "Set the platform up in the console (Admin: access, AI, communications, monitoring, integrations): Deployment/README.md. Dynamics 365, Fabric and the mailbox: scripts/d365-setup.js, scripts/fabric-setup.js and scripts/m365-mail-grant.ps1 prepare them; then enter their addresses in Admin > Integrations (test, save, apply; no redeploy), or run this script again with -Integrations @{ ... }."
if ($EnableTeams) { $followUps += "Microsoft Teams: in the console, Admin > Microsoft Teams > Check the bot, then download the app package and upload it in the Teams admin center." }

# The outputs, for the steps after this script (the deployment kit reads them).
$outputsPath = if ($OutputsFile) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputsFile) } else { "" }
if ($outputsPath -and $outputs) {
    $values = [ordered]@{}
    foreach ($p in $outputs.PSObject.Properties) { $values[$p.Name] = $p.Value.value }
    $values.imageTag = $tag
    $values.image = $fullImage
    $values.resourceGroup = $ResourceGroupName
    $values.subscriptionId = $SubscriptionId
    $outputsDir = Split-Path -Parent $outputsPath
    if ($outputsDir -and -not (Test-Path -LiteralPath $outputsDir)) { New-Item -ItemType Directory -Path $outputsDir -Force | Out-Null }
    [IO.File]::WriteAllText($outputsPath, ($values | ConvertTo-Json -Depth 30), (New-Object System.Text.UTF8Encoding($false)))
}

Write-Step $(if ($PlanOnly) { "Plan complete (nothing was changed)" } elseif ($WhatIf) { "What-if complete (nothing was changed)" } else { "Deployment complete" })
Write-Host "  App URL:          $appUrl" -ForegroundColor Green
Write-Host "  Resource group:   $ResourceGroupName ($Location)" -ForegroundColor Gray
Write-Host "  Image:            $fullImage" -ForegroundColor Gray
Write-Host "  Identity:         user-assigned managed identity, Azure RBAC to every service (no keys)" -ForegroundColor Gray
if ($isPrivate) {
    Write-Host "  Network:          VNet $VNetName; environment in $SubnetName; private endpoints in $PrivateEndpointSubnetName; ingress $IngressMode" -ForegroundColor Gray
    $linkedTo = @(@($(if (-not $SkipPrivateDnsZoneLinks) { $VNetName }), $(if ($DnsLinkVNetId) { "the DNS resolver VNet $(($DnsLinkVNetId -split '/')[-1])" })) | Where-Object { $_ })
    Write-Host "  Private DNS:      $($zoneIds.Count) zones in $zoneSub / $zoneRg $(if ($linkedTo) { "(linked to $($linkedTo -join ' and '))" } else { '(not linked here: the hub resolves them)' })" -ForegroundColor Gray
    $locked = @("AI Services", "AI Search") + $(if ($DeploySql) { @("Azure SQL") } else { @() }) + $(if ($CreateKeyVault) { @("Key Vault") } else { @() }) + $(if ($PrivateRegistry) { @("Container Registry") } else { @() })
    Write-Host "  Public access:    $(if ($DisablePublicNetworkAccess) { "off on $($locked -join ', '); storage: private endpoints + trusted Microsoft services only" } else { 'left on (private endpoints wired)' })" -ForegroundColor Gray
} else {
    Write-Host "  Network:          public endpoints, Microsoft Entra ID on every call" -ForegroundColor Gray
}
Write-Host "  Registry:         $acrName ($(if ($PrivateRegistry) { 'Premium, private endpoint' } else { 'Basic' }))" -ForegroundColor Gray
Write-Host "  Size:             $sizeText" -ForegroundColor Gray
if ($FabricCapacity) { Write-Host "  Fabric capacity:  $fabricSku in $(if ($FabricLocation) { $FabricLocation } else { $Location }) (administrators: $($fabricMembers -join ', '))" -ForegroundColor Gray }
if ($keyVaultOut) { Write-Host "  Key Vault:        $keyVaultOut ($(if ($CreateKeyVault) { "created$(if ($isPrivate) { ', private endpoint' })" } else { 'existing' })); the app's identity is Key Vault Secrets Officer" -ForegroundColor Gray }
if ($DeployAlerts) {
    $alertPrefix = "alr-" + ($EnvironmentName.ToLower() -replace '[ _.]', '-')
    $alertCount = if ($alertRules.Count) { "$($alertRules.Count) rules" } else { "metric, Resource Health$(if ($ServiceHealthAlert) { ' and Service Health' }) rules" }
    Write-Host "  Alerts:           $alertCount ($alertPrefix-*); $(if ($AlertEmails.Count) { "email $($AlertEmails -join ', ')$(if ($actionGroupOut) { " (action group $actionGroupOut)" })" } else { 'no email' })" -ForegroundColor Gray
}
if ($outputsPath) { Write-Host "  Outputs:          $outputsPath$(if (-not $outputs) { ' (written after a real deployment)' })" -ForegroundColor Gray }
if ($followUps.Count -gt 0) {
    Write-Host "`n  Next steps:" -ForegroundColor Yellow
    $n = 1
    foreach ($f in $followUps) { Write-Host "   $n. $f" -ForegroundColor Yellow; $n++ }
}
Remove-TempFiles
