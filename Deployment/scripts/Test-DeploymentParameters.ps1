<#
.SYNOPSIS
    Checks the deployment's parameter file offline and summarises what will be deployed where.

.DESCRIPTION
    Reads Deployment/deployment.parameters.psd1 (or -Path) without running anything in it and checks every value:
    required keys, unknown keys (typos), placeholders left in angle brackets, GUIDs, region names, resource name rules,
    email and https addresses, host names, the certificate file (a warning when it isn't on this machine) and the rules
    between values. It then builds the parameters of scripts/deploy-enterprise.ps1 and checks, offline, that the script
    accepts every one of them (-PlanOnly binding). Last, it prints a summary: what is deployed where, the names, the
    network, the AI models, sign-in, publishing, monitoring, grants and the image.

    Nothing is read from or changed in Azure. One line per check, then "RESULT: PASS|WARN|FAIL" and the next command.
    Exit code 0 when the file is valid (warnings included), 1 otherwise.

.PARAMETER Path
    The parameter file. Default: Deployment/deployment.parameters.psd1.

.EXAMPLE
    ./Deployment/scripts/Test-DeploymentParameters.ps1

.EXAMPLE
    ./Deployment/scripts/Test-DeploymentParameters.ps1 -Path ./Deployment/examples/test-private.parameters.psd1
#>
#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $Path = (Join-Path (Split-Path -Parent $PSScriptRoot) 'deployment.parameters.psd1')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DeploymentKit.psm1') -Force

function Write-SummaryLine {
    param([string] $Label, [string] $Text)
    Write-Host ('  {0,-13}{1}' -f $Label, $Text)
}

function Join-Words {
    param([string[]] $Items)
    $list = @($Items | Where-Object { $_ })
    if ($list.Count -eq 0) { return 'none' }
    return ($list -join ', ')
}

Start-KitRun -Title 'Validate the parameter file (offline)' -Detail (Format-KitPathArgument $Path)
$rerun = Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters @{ Meta = @{ Path = $Path } }

Write-KitStep 'Read and check every value'
try {
    $parameters = Import-WorkforceParameters -Path $Path
} catch {
    $problems = @(Get-KitParameterProblems $_)
    foreach ($problem in $problems) { Write-KitFail $problem }
    $count = $problems.Count
    exit (Complete-KitRun -Failed -Summary "$count problem$(if ($count -ne 1) { 's' }) in $(Format-KitPathArgument $Path): fix each one as it says, then run this again" -Next $rerun)
}
$warnings = @($parameters.Meta.Warnings)
Write-KitOk "Every value is valid ($($warnings.Count) warning$(if ($warnings.Count -ne 1) { 's' }) to read)"
foreach ($warning in $warnings) { Write-KitWarn $warning }

Write-KitStep 'Check scripts/deploy-enterprise.ps1 accepts these values (-PlanOnly binding, no Azure)'
$state = Read-KitState -Parameters $parameters
$client = Resolve-WorkforceClientId -Parameters $parameters -State $state
$clientId = if ($client.Missing) { '<sign-in-app-client-id>' } else { $client.ClientId }
$arguments = Get-EnterpriseScriptArguments -Parameters $parameters -Mode Plan -ClientId $clientId
$bindingProblems = @(Test-EnterpriseScriptBinding -Arguments $arguments)
if ($bindingProblems.Count -gt 0) {
    foreach ($problem in $bindingProblems) { Write-KitFail $problem }
} else {
    Write-KitOk "scripts/deploy-enterprise.ps1 accepts all $($arguments.Count) parameters"
}

Write-KitStep 'What will be deployed where'
$p = $parameters
$customer = "$($p.Customer.Name): '$($p.Customer.ProductName)', starting in the $($p.Customer.IndustryEdition) edition"
if ($p.Customer.RepositoryUrl) { $customer += "; repository $($p.Customer.RepositoryUrl)" }
Write-SummaryLine 'Customer' $customer
$aiRegion = if ($p.Azure.AiLocation -ne $p.Azure.Location) { "; Azure AI Services in $($p.Azure.AiLocation)" } else { '' }
if ($p.Azure.SearchLocation -and $p.Azure.SearchLocation -ne $p.Azure.Location) { $aiRegion += "; AI Search in $($p.Azure.SearchLocation)" }
if ($p.Azure.SqlLocation -and $p.Azure.SqlLocation -ne $p.Azure.Location -and $p.Services.DeploySql) { $aiRegion += "; Azure SQL in $($p.Azure.SqlLocation)" }
Write-SummaryLine 'Azure' "tenant $($p.Azure.TenantId), subscription $($p.Azure.SubscriptionId)"
Write-SummaryLine '' "resource group $($p.Azure.ResourceGroupName) in $($p.Azure.Location)$aiRegion"
$tags = [ordered]@{ Customer = $p.Customer.Name }
foreach ($key in $p.Azure.Tags.Keys) { $tags[$key] = $p.Azure.Tags[$key] }
Write-SummaryLine '' ('tags: ' + (($tags.Keys | ForEach-Object { "$_=$($tags[$_])" }) -join ', '))

$named = @($p.Names.Keys | Where-Object { $p.Names[$_] } | ForEach-Object { "$_ $($p.Names[$_])" })
$generated = @($p.Names.Keys | Where-Object { -not $p.Names[$_] })
Write-SummaryLine 'Names' (Join-Words $named)
if ($generated.Count -gt 0) { Write-SummaryLine '' "generated: $(Join-Words $generated)" }

if ($p.Network.Mode -eq 'Private') {
    $zones = Get-WorkforceDnsZoneScope -Parameters $p
    $links = if ($p.Network.LinkPrivateDnsZonesToVNet) { 'linked to the VNet' } else { 'not linked to this VNet: the hub resolves them' }
    Write-SummaryLine 'Network' "private, ingress $($p.Network.Ingress); VNet $($p.Network.VNetResourceGroupName)/$($p.Network.VNetName)"
    Write-SummaryLine '' "subnet A $($p.Network.AppSubnetName) (Container Apps), subnet B $($p.Network.PrivateEndpointSubnetName) (private endpoints)"
    Write-SummaryLine '' "public network access $(if ($p.Network.DisablePublicNetworkAccess) { 'off' } else { 'left on' }); registry: $(if ($p.Network.PrivateRegistry) { 'Premium, private endpoint' } else { 'Basic, public' })"
    Write-SummaryLine 'DNS zones' "in subscription $($zones.SubscriptionId), resource group $($zones.ResourceGroupName) ($links):"
    Write-SummaryLine '' (Join-Words (Get-WorkforceDnsZones -Parameters $p))
    if ($p.Network.DnsResolverVNetId) { Write-SummaryLine '' "each zone, and the environment's own zone, linked to the resolver's VNet $(($p.Network.DnsResolverVNetId -split '/')[-1])" }
    elseif ($p.Network.Ingress -eq 'Internal' -and -not $p.Network.LinkPrivateDnsZonesToVNet) { Write-SummaryLine '' "the environment's own zone: your network team links it to the resolver's VNet after the deployment" }
} else {
    Write-SummaryLine 'Network' "public endpoints secured by Microsoft Entra ID; ingress $($p.Network.Ingress)"
}

$chatVersion = if ($p.AI.ChatModelVersion) { "version $($p.AI.ChatModelVersion)" } else { 'default version' }
$embeddingVersion = if ($p.AI.EmbeddingModelVersion) { "version $($p.AI.EmbeddingModelVersion)" } else { 'default version' }
$createdEmbeddings = "$($p.AI.EmbeddingModel) ($embeddingVersion) $($p.AI.EmbeddingCapacity)K tokens per minute"
if ($p.AI.ExistingResourceId) {
    $existingName = ($p.AI.ExistingResourceId -split '/')[-1]
    Write-SummaryLine 'AI' "the existing resource ${existingName}: chat '$($p.AI.ExistingChatDeployment)'$(if ($p.AI.ExistingEmbeddingDeployment) { ", embeddings '$($p.AI.ExistingEmbeddingDeployment)'" })"
    if (-not $p.AI.ExistingEmbeddingDeployment) { Write-SummaryLine '' "created: $createdEmbeddings ($($p.AI.DeploymentType))" }
    Write-SummaryLine '' "Azure AI Services in $($p.Azure.AiLocation) for calls (Voice Live's $($p.AI.VoiceModel)) and documents"
} else {
    Write-SummaryLine 'AI' "$($p.AI.ChatModel) ($chatVersion) $($p.AI.ChatCapacity)K and $createdEmbeddings"
    Write-SummaryLine '' "$($p.AI.DeploymentType) in $($p.Azure.AiLocation); calls with Voice Live's $($p.AI.VoiceModel)"
}

$size = Get-WorkforceSize -Parameters $p
Write-SummaryLine 'Size' "$($size.Profile): $($size.Summary)"
if ($size.FabricCapacity) {
    Write-SummaryLine '' "Microsoft Fabric $($size.FabricSku) in $($size.FabricLocation), administered by $(Join-Words @(@($p.SignIn.GlobalAdmins) | Where-Object { $_ -match '@' }))"
} else {
    Write-SummaryLine '' 'no Fabric capacity: a capacity you already have is connected later in the console'
}

$signIn = if ($p.SignIn.CreateAppRegistration) {
    $known = if ($client.Missing) { 'created by New-SignInAppRegistration.ps1' } else { "created by the kit: $($client.ClientId)" }
    "app registration '$($p.SignIn.AppRegistrationName)', $known"
} elseif ($p.SignIn.ClientId) { "app registration $($p.SignIn.ClientId)" } else { 'no sign-in in front of the app' }
Write-SummaryLine 'Sign-in' $signIn
Write-SummaryLine '' "$(if ($p.SignIn.RequireSignIn) { 'sign-in required' } else { 'sign-in not required' }); first administrators: $(Join-Words $p.SignIn.GlobalAdmins)"

$hostName = Get-WorkforcePublicHostName -Parameters $p
if ($p.Publishing.FrontDoor) {
    $paths = @(Get-PublishedPaths -Parameters $p)
    if ($hostName) {
        Write-SummaryLine 'Publishing' "$hostName through Azure Front Door Premium, WAF in $($p.Publishing.WafMode) mode, over Private Link"
    } else {
        Write-SummaryLine 'Publishing' "callbacks on Front Door's own name ($($p.Names.FrontDoorEndpoint)-<hash>.<zone>.azurefd.net), WAF in $($p.Publishing.WafMode) mode, over Private Link"
        Write-SummaryLine '' "people open the app's private address; no custom domain, certificate or public DNS record"
    }
    Write-SummaryLine '' "$($paths.Count) paths: $($paths -join ' ')"
    if ($hostName) { Write-SummaryLine '' "certificate on the app: $($p.Publishing.CertificatePfxPath)" }
    if ($hostName -and $p.Publishing.InternalDnsZoneId) { Write-SummaryLine '' "internal A record added to $(($p.Publishing.InternalDnsZoneId -split '/')[-1])" }
} elseif ($hostName) {
    Write-SummaryLine 'Publishing' "$hostName on the app's own public address (custom domain)"
} else {
    Write-SummaryLine 'Publishing' "nothing published: the app keeps its own address"
}

$workspace = if ($p.Monitoring.LogAnalyticsWorkspaceId) { "workspace $(($p.Monitoring.LogAnalyticsWorkspaceId -split '/')[-1])" } else { 'a new Log Analytics workspace' }
$alerts = if ($p.Monitoring.DeployAlerts) { "alerts on, emails to $(Join-Words $p.Monitoring.AlertEmails)" } else { 'no alert rules' }
$serviceHealth = if ($p.Monitoring.DeployAlerts -and $p.Monitoring.ServiceHealthAlert) { '; Service Health alert' } else { '' }
Write-SummaryLine 'Monitoring' "$workspace; $alerts$serviceHealth"

$services = @()
if ($p.Services.DeploySql) { $services += 'Azure SQL' }
if ($p.Services.DeployMaps) { $services += 'Azure Maps' }
if ($p.Services.EnableTeams) { $services += "Teams bot '$($p.Customer.ProductName)'" }
if ($p.Services.CreateKeyVault) { $services += 'Key Vault (created)' } elseif ($p.Names.KeyVault) { $services += "Key Vault $($p.Names.KeyVault) (existing)" }
Write-SummaryLine 'Services' (Join-Words $services)
Write-SummaryLine '' "Communication Services data in $($p.Services.CommunicationDataLocation); $(if ($p.Services.AcsCallerId) { "phone number $($p.Services.AcsCallerId)" } else { 'no phone number yet' }); showcase tools $(if ($p.Services.DisableDemoTools) { 'off' } else { 'on' })"

$grants = @()
if ($p.Grants.DirectoryRead) { $grants += 'directory read (a Privileged Role Administrator)' }
if ($p.Grants.AgentsMailbox) { $grants += "mailbox $($p.Grants.AgentsMailbox) only (an Exchange administrator)" }
Write-SummaryLine 'Grants' (Join-Words $grants)
$integrations = @($p.Integrations.Keys | Where-Object { $p.Integrations[$_] })
Write-SummaryLine 'Integrations' "$(Join-Words $integrations)$(if ($integrations.Count -eq 0) { ' (all can be set later in the console)' })"

$image = switch (Get-WorkforceBuildMode -Parameters $p) {
    'Reuse' { "tag $($p.Image.Tag), already in the registry (no build)" }
    'Docker' { 'built with Docker on this machine, pushed to the private registry' }
    default { 'built in Azure Container Registry (az acr build)' }
}
Write-SummaryLine 'Image' "$($p.Names.ImageName): $image"

$next = Get-KitScriptCommand -Name 'Test-AzurePrerequisites' -Parameters $parameters
exit (Complete-KitRun -Summary "$(Format-KitPathArgument $parameters.Meta.Path) is valid$(if ($warnings.Count) { "; read the $($warnings.Count) warning$(if ($warnings.Count -ne 1) { 's' }) above" })" -Next $next -NextOnFail "Fix the problems above, then run this again: $rerun")
