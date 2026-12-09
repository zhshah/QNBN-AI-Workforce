<#
.SYNOPSIS
    Verifies the deployment end to end, read-only, and writes the report Copilot and the engineer use to declare it done.

.DESCRIPTION
    Changes nothing. Checks, one line each (PASS, WARN or FAIL, with who fixes what):

    - The app: provisioned, its latest revision ready and running the image the kit rolled out, its identity, its
      ingress (a private deployment: an internal environment, reached from the VNet only) and Container Apps
      authentication.
    - Its settings: PUBLIC_HOSTNAME (the console), CALLBACK_HOSTNAME (Front Door's name, once it is deployed without a
      custom domain), AUTH_SIGN_IN, ACCESS_REQUIRE_SIGN_IN, ACCESS_ADMINS, INDUSTRY_EDITION, DEMO_TOOLS and KEY_VAULT_URL
      as the parameter file asks.
    - The size (Production): the zone-redundant environment's two dedicated D16 nodes and the app at 8 vCPU and 32 GiB;
      Azure SQL Business Critical 8 vCores, zone-redundant, its backups on zone-redundant storage (35 days, weekly 12
      weeks, monthly 12 months); AI Search S1 with three replicas; the 1 TiB data share on Premium SSD (ZRS) and its
      vaulted backup; the Fabric capacity (F16, active); 365 days of logs.
    - The models: the app calls them where the parameter file says (an existing resource's deployments, with the app's
      identity allowed to call them, or new ones in the deployment's AI Services account).
    - The network: every private endpoint in the resource group is approved and has a private DNS zone group; the
      environment's private DNS zone has the wildcard record to its private IP and is linked to the resolver's VNet;
      from this machine the console's name resolves to that IP and answers over HTTPS (run it on the jump host: from
      outside the network these are warnings, as expected).
    - Sign-in: the app registration has the console's redirect URI.
    - Front Door: the route publishes exactly the paths the parameter file asks for, the private link is approved, the
      WAF policy is in the right mode, the smoke test passes (a published path reaches the app, the console doesn't)
      and the Teams bot's messaging endpoint is on the callback address.
    - Alerts: the alert rules and the action group with its emails.
    - Grants: the identity's Microsoft Graph permissions (with Grants.DirectoryRead).
    - In the container: scripts/preflight.js through az containerapp exec, which signs in as the app's own identity:
      Communication Services identities, embeddings, chat, Azure AI Search, a Voice Live session, Azure SQL and
      Communication Services Email must pass; WhatsApp and the avatar are set up later in the app (warnings).

    Writes Deployment/state/<rg>/verification-<yyyyMMdd-HHmm>.md, then "RESULT: PASS|WARN|FAIL" and the next step. Exit
    code 1 when a check failed.

.PARAMETER Path
    The parameter file. Default: Deployment/deployment.parameters.psd1.

.PARAMETER SkipContainerChecks
    Don't run scripts/preflight.js in the container.

.PARAMETER SkipSmokeTest
    Don't call Front Door from this machine.

.EXAMPLE
    ./Deployment/scripts/Test-WorkforceDeployment.ps1
#>
#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $Path = (Join-Path (Split-Path -Parent $PSScriptRoot) 'deployment.parameters.psd1'),
    [switch] $SkipContainerChecks,
    [switch] $SkipSmokeTest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DeploymentKit.psm1') -Force

$graph = 'https://graph.microsoft.com/v1.0'
$graphAppId = '00000003-0000-0000-c000-000000000000'
# The in-container checks a deployment can't do without; the others are set up later in the app.
$coreChecks = @('ACS identities', 'Embeddings', 'Chat', 'Azure AI Search', 'Voice Live session', 'Azure SQL', 'ACS Email')

Start-KitRun -Title 'Verify the deployment (read-only)' -Detail (Format-KitPathArgument $Path)
$self = Get-KitScriptCommand -Name 'Test-WorkforceDeployment' -Parameters @{ Meta = @{ Path = $Path } }
try {
    $parameters = Import-WorkforceParameters -Path $Path
} catch {
    foreach ($problem in @(Get-KitParameterProblems $_)) { Write-KitFail $problem }
    exit (Complete-KitRun -Failed -Summary 'The parameter file has problems' -Next (Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters @{ Meta = @{ Path = $Path } }))
}
$p = $parameters
$subscriptionId = $p.Azure.SubscriptionId
$resourceGroup = $p.Azure.ResourceGroupName
$scope = @('--resource-group', $resourceGroup, '--subscription', $subscriptionId)

Write-KitStep 'Azure sign-in'
$account = Assert-KitAzureContext -Parameters $p
if (-not $account) {
    exit (Complete-KitRun -Summary 'Not signed in to the right tenant and subscription' -Next "az login --tenant $($p.Azure.TenantId) (the engineer, in their own terminal), then: $self")
}
$state = Read-KitState -Parameters $p
$statePath = Get-KitStatePath -Parameters $p
$resolved = Resolve-KitOutputs -Parameters $p -State $state -Required @('SERVICE_WEB_NAME', 'AZURE_CONTAINER_ENVIRONMENT_NAME')
if ($resolved.Missing.Count -gt 0) {
    Write-KitFail "The deployment's outputs aren't known ($($resolved.Missing -join ', ')): deploy the app first"
    exit (Complete-KitRun -Summary 'No deployment yet' -Next (Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $p -Arguments '-Mode Deploy'))
}
$outputs = $resolved.Outputs
$appName = [string](Get-KitValue $outputs 'SERVICE_WEB_NAME' '')
$hostName = Get-WorkforcePublicHostName -Parameters $p
$console = if ($hostName) { $hostName } else { ([string](Get-KitValue $outputs 'SERVICE_WEB_FQDN' '')).ToLowerInvariant() }
$callback = Get-WorkforceCallbackHostName -Parameters $p -State $state
$staticIp = [string](Get-KitValue $outputs 'CONTAINER_ENVIRONMENT_STATIC_IP' '')
$private = $p.Network.Mode -eq 'Private'
$internal = $private -and $p.Network.Ingress -eq 'Internal'
Write-KitInfo "Console: https://$console$(if ($callback -and $callback -ne $console) { "; callbacks: https://$callback" })"

# ---- the app ----
Write-KitStep 'The app'
$app = Invoke-AzJson (@('containerapp', 'show', '--name', $appName) + $scope)
if (-not $app) {
    Add-KitCheck -Area App -Check 'The container app' -Status Fail -Detail (Get-KitAzError) -Owner Engineer -Fix 'Deploy it: Invoke-WorkforceDeployment.ps1 -Mode Deploy'
} else {
    $provisioning = [string](Get-KitValue $app 'properties.provisioningState' '')
    $running = [string](Get-KitValue $app 'properties.runningStatus' '')
    Add-KitCheck -Area App -Check 'Provisioned and running' -Status $(if ($provisioning -eq 'Succeeded' -and $running -in '', 'Running') { 'Pass' } else { 'Fail' }) -Detail "$provisioning$(if ($running) { ", $running" })" -Owner Engineer -Fix 'Read the app''s system logs: az containerapp logs show --type system'
    $latest = [string](Get-KitValue $app 'properties.latestRevisionName' '')
    $ready = [string](Get-KitValue $app 'properties.latestReadyRevisionName' '')
    Add-KitCheck -Area App -Check 'The latest revision is ready' -Status $(if ($latest -and $latest -eq $ready) { 'Pass' } else { 'Fail' }) -Detail "latest $latest, ready $ready" -Owner Engineer -Fix "Its console log says why it doesn't start: az containerapp logs show --name $appName --resource-group $resourceGroup --revision $latest --tail 100"
    $image = [string](Get-KitValue $app 'properties.template.containers.0.image' '')
    $expectedImage = [string](Get-KitValue $state 'Image' '')
    Add-KitCheck -Area App -Check 'The image the kit rolled out' -Status $(if (-not $expectedImage -or $image -eq $expectedImage) { 'Pass' } else { 'Warn' }) -Detail $image -Owner Engineer -Fix "The kit recorded ${expectedImage}: roll it out again with Invoke-WorkforceDeployment.ps1 -Mode Deploy -ImageTag <tag>"
    $identityName = [string](Get-KitValue $outputs 'MANAGED_IDENTITY_NAME' '')
    $assigned = @((Get-KitValue $app 'identity.userAssignedIdentities' @{}).Keys | ForEach-Object { ([string]$_ -split '/')[-1] })
    Add-KitCheck -Area App -Check 'Its managed identity' -Status $(if ($identityName -and $assigned -contains $identityName) { 'Pass' } else { 'Fail' }) -Detail ($assigned -join ', ') -Owner Engineer -Fix 'Deploy again: the template assigns it'
    $external = [bool](Get-KitValue $app 'properties.configuration.ingress.external' $false)
    if ($internal) {
        # Private: the environment is internal (no public address), and the app's ingress accepts traffic from the VNet
        # (external in an internal environment), which Front Door's private link and the jump host need.
        $environmentName = [string](Get-KitValue $outputs 'AZURE_CONTAINER_ENVIRONMENT_NAME' '')
        $environment = if ($environmentName) { Invoke-AzJson (@('containerapp', 'env', 'show', '--name', $environmentName) + $scope) } else { $null }
        $environmentInternal = [bool](Get-KitValue $environment 'properties.vnetConfiguration.internal' $false)
        $publicAccess = [string](Get-KitValue $environment 'properties.publicNetworkAccess' '')
        if (-not $environment) {
            Add-KitCheck -Area App -Check 'Ingress' -Status Fail -Detail "the environment can't be read: $(Get-KitAzError)" -Owner Engineer -Fix 'Deploy it: Invoke-WorkforceDeployment.ps1 -Mode Deploy'
        } elseif (-not $environmentInternal -or $publicAccess -eq 'Enabled') {
            Add-KitCheck -Area App -Check 'Ingress' -Status Fail -Detail "environment $environmentName is not internal (public network access: $publicAccess)" -Owner Engineer -Fix 'A private deployment needs an internal environment (Network.Ingress = ''Internal''), chosen when it is created: it can''t be changed afterwards'
        } elseif (-not $external) {
            Add-KitCheck -Area App -Check 'Ingress' -Status Fail -Detail 'limited to the environment: Front Door and the jump host can''t reach the app' -Owner Engineer -Fix 'Deploy again: the template accepts traffic from the VNet'
        } else {
            Add-KitCheck -Area App -Check 'Ingress' -Status Pass -Detail "inside the network only: internal environment $environmentName ($(Get-KitValue $environment 'properties.staticIp' '')), public network access $publicAccess"
        }
    } else {
        Add-KitCheck -Area App -Check 'Ingress' -Status Pass -Detail $(if ($external) { 'public' } else { 'limited to the environment' })
    }
    if ($p.SignIn.RequireSignIn) {
        $auth = Invoke-AzJson (@('containerapp', 'auth', 'show', '--name', $appName) + $scope)
        $authOn = [bool](Get-KitValue $auth 'platform.enabled' $false)
        Add-KitCheck -Area App -Check 'Container Apps authentication' -Status $(if ($authOn) { 'Pass' } else { 'Fail' }) -Detail $(if ($authOn) { 'on' } else { 'off' }) -Owner Engineer -Fix 'Deploy again with SignIn.RequireSignIn = $true and a client ID'
    }

    Write-KitStep 'Its settings'
    $settings = @{}
    foreach ($item in @(Get-KitValue $app 'properties.template.containers.0.env' @())) {
        $settings[[string](Get-KitValue $item 'name' '')] = [string](Get-KitValue $item 'value' (Get-KitValue $item 'secretRef' ''))
    }
    $setting = { param([string] $Name) if ($settings.ContainsKey($Name)) { $settings[$Name] } else { '' } }
    $value = & $setting 'PUBLIC_HOSTNAME'
    Add-KitCheck -Area Settings -Check 'PUBLIC_HOSTNAME (the console)' -Status $(if ($value -eq $console) { 'Pass' } else { 'Fail' }) -Detail $value -Owner Engineer -Fix "It must be ${console}: deploy again"
    if ($p.Publishing.FrontDoor -and -not $hostName) {
        $value = & $setting 'CALLBACK_HOSTNAME'
        if (-not $callback) { Add-KitCheck -Area Settings -Check 'CALLBACK_HOSTNAME (Front Door)' -Status Warn -Detail 'Front Door is not deployed yet' -Owner Engineer -Fix 'Deploy-FrontDoor.ps1 deploys it and sets it' }
        else { Add-KitCheck -Area Settings -Check 'CALLBACK_HOSTNAME (Front Door)' -Status $(if ($value -eq $callback) { 'Pass' } else { 'Fail' }) -Detail $value -Owner Engineer -Fix "It must be ${callback}: run Deploy-FrontDoor.ps1 again" }
    }
    if ($p.SignIn.RequireSignIn) {
        $value = & $setting 'AUTH_SIGN_IN'
        Add-KitCheck -Area Settings -Check 'AUTH_SIGN_IN' -Status $(if ($value -eq 'required') { 'Pass' } else { 'Fail' }) -Detail $value -Owner Engineer -Fix 'Deploy again with SignIn.RequireSignIn = $true and a client ID'
        $value = & $setting 'ACCESS_REQUIRE_SIGN_IN'
        Add-KitCheck -Area Settings -Check 'ACCESS_REQUIRE_SIGN_IN' -Status $(if ($value -eq 'on') { 'Pass' } else { 'Fail' }) -Detail $value -Owner Engineer -Fix 'Deploy again with SignIn.RequireSignIn = $true'
    }
    if (@($p.SignIn.GlobalAdmins).Count -gt 0) {
        $value = & $setting 'ACCESS_ADMINS'
        $named = @($value -split ',' | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
        $wanted = @($p.SignIn.GlobalAdmins | ForEach-Object { ([string]$_).ToLowerInvariant() })
        $absent = @($wanted | Where-Object { $_ -notin $named })
        Add-KitCheck -Area Settings -Check 'ACCESS_ADMINS (the first Global Administrators)' -Status $(if ($absent.Count -eq 0) { 'Pass' } else { 'Fail' }) -Detail $value -Owner Engineer -Fix "Missing $($absent -join ', '): deploy again"
    }
    $value = & $setting 'INDUSTRY_EDITION'
    Add-KitCheck -Area Settings -Check 'INDUSTRY_EDITION' -Status $(if ($value -eq $p.Customer.IndustryEdition) { 'Pass' } else { 'Warn' }) -Detail $value -Owner Engineer -Fix "The file asks for $($p.Customer.IndustryEdition): a new deployment starts in it; once started, Admin > Industry decides"
    if ($p.Services.DisableDemoTools) {
        $value = & $setting 'DEMO_TOOLS'
        Add-KitCheck -Area Settings -Check 'DEMO_TOOLS' -Status $(if ($value -eq 'off') { 'Pass' } else { 'Fail' }) -Detail $value -Owner Engineer -Fix 'Deploy again with Services.DisableDemoTools = $true'
    }
    if ($p.Services.CreateKeyVault) {
        $value = & $setting 'KEY_VAULT_URL'
        Add-KitCheck -Area Settings -Check 'KEY_VAULT_URL' -Status $(if ($value) { 'Pass' } else { 'Fail' }) -Detail $value -Owner Engineer -Fix 'Deploy again with Services.CreateKeyVault = $true'
    }
    # Where the agents' models are: an existing resource's deployments, or the deployment's own AI Services account.
    $chatEndpoint = & $setting 'CHAT_ENDPOINT'
    $chatDeployment = & $setting 'CHAT_DEPLOYMENT'
    $embeddingEndpoint = & $setting 'EMBEDDING_ENDPOINT'
    $embeddingDeployment = & $setting 'EMBEDDING_DEPLOYMENT'
    if ($p.AI.ExistingResourceId) {
        $existingId = $p.AI.ExistingResourceId
        $existingName = ($existingId -split '/')[-1]
        $existingAccount = Invoke-AzRest -Url "$($existingId)?api-version=2024-10-01"
        $expected = ([string](Get-KitValue $existingAccount 'properties.endpoint' '')).TrimEnd('/')
        $chatOk = $expected -and $chatEndpoint.TrimEnd('/') -eq $expected -and $chatDeployment -eq $p.AI.ExistingChatDeployment
        Add-KitCheck -Area Settings -Check "The chat model on $existingName" -Status $(if ($chatOk) { 'Pass' } else { 'Fail' }) -Detail "$chatDeployment at $chatEndpoint" -Owner Engineer -Fix 'Deploy again: the template points the app at the existing resource'
        $embeddingsOk = if ($p.AI.ExistingEmbeddingDeployment) { $embeddingEndpoint.TrimEnd('/') -eq $expected -and $embeddingDeployment -eq $p.AI.ExistingEmbeddingDeployment } else { $embeddingDeployment -eq $p.AI.EmbeddingModel -and $embeddingEndpoint.TrimEnd('/') -ne $expected }
        Add-KitCheck -Area Settings -Check "The embeddings model on $(if ($p.AI.ExistingEmbeddingDeployment) { $existingName } else { 'the deployment''s AI Services account' })" -Status $(if ($embeddingsOk) { 'Pass' } else { 'Fail' }) -Detail "$embeddingDeployment at $embeddingEndpoint" -Owner Engineer -Fix 'Deploy again: the template sets them'
        # The app's identity calls the existing resource with Cognitive Services OpenAI User there.
        $principal = [string](Get-KitValue $outputs 'MANAGED_IDENTITY_PRINCIPAL_ID' '')
        $roles = if ($principal) { Invoke-AzRest -Url "$existingId/providers/Microsoft.Authorization/roleAssignments?api-version=2022-04-01&`$filter=principalId%20eq%20'$principal'" } else { $null }
        $openAiUser = @(Get-KitValue $roles 'value' @()) | Where-Object { ([string](Get-KitValue $_ 'properties.roleDefinitionId' '')) -like '*/5e0bd9bd-7b93-4f28-af87-19fc36ad61bd' }
        Add-KitCheck -Area Settings -Check "Cognitive Services OpenAI User on $existingName for the app's identity" -Status $(if ($openAiUser) { 'Pass' } elseif ($roles) { 'Fail' } else { 'Warn' }) -Detail $(if ($openAiUser) { 'assigned' } elseif ($roles) { 'not assigned' } else { "the role assignments can't be read: $(Get-KitAzError)" }) -Owner 'Azure team' -Fix "The AI resource's owner runs: az role assignment create --assignee-object-id $principal --assignee-principal-type ServicePrincipal --role 5e0bd9bd-7b93-4f28-af87-19fc36ad61bd --scope $existingId"
    } else {
        $ownModels = -not $chatEndpoint -and $chatDeployment -eq $p.AI.ChatModel -and $embeddingDeployment -eq $p.AI.EmbeddingModel
        Add-KitCheck -Area Settings -Check "The models on the deployment's AI Services account" -Status $(if ($ownModels) { 'Pass' } else { 'Fail' }) -Detail "$chatDeployment and $embeddingDeployment$(if ($chatEndpoint) { "; CHAT_ENDPOINT $chatEndpoint" })" -Owner Engineer -Fix 'Deploy again: the template sets them'
    }
}

# ---- the network ----
if ($private) {
    Write-KitStep 'The network'
    $endpoints = @(Invoke-AzJson (@('network', 'private-endpoint', 'list') + $scope))
    if (-not (Test-KitAzOk)) {
        Add-KitCheck -Area Network -Check 'Private endpoints' -Status Fail -Detail (Get-KitAzError) -Owner Engineer
    } else {
        $notApproved = [System.Collections.Generic.List[string]]::new()
        $noZoneGroup = [System.Collections.Generic.List[string]]::new()
        foreach ($endpoint in $endpoints) {
            $name = [string](Get-KitValue $endpoint 'name' '')
            $connections = @(Get-KitValue $endpoint 'privateLinkServiceConnections' @()) + @(Get-KitValue $endpoint 'manualPrivateLinkServiceConnections' @())
            $statuses = @($connections | ForEach-Object { [string](Get-KitValue $_ 'privateLinkServiceConnectionState.status' '') })
            if ($statuses.Count -eq 0 -or @($statuses | Where-Object { $_ -ne 'Approved' }).Count) { $notApproved.Add("$name ($($statuses -join ', '))") }
            $groups = @(Invoke-AzJson (@('network', 'private-endpoint', 'dns-zone-group', 'list', '--endpoint-name', $name) + $scope))
            if (@($groups | Where-Object { $_ }).Count -eq 0) { $noZoneGroup.Add($name) }
        }
        Add-KitCheck -Area Network -Check 'Private endpoints approved' -Status $(if ($endpoints.Count -gt 0 -and $notApproved.Count -eq 0) { 'Pass' } else { 'Fail' }) -Detail $(if ($notApproved.Count) { $notApproved -join '; ' } elseif ($endpoints.Count -eq 0) { 'none in the resource group' } else { "$($endpoints.Count) approved" }) -Owner 'Azure team' -Fix 'Approve the pending connections on each service (Networking > Private endpoint connections)'
        Add-KitCheck -Area Network -Check 'Private DNS records for the endpoints' -Status $(if ($noZoneGroup.Count -eq 0) { 'Pass' } else { 'Warn' }) -Detail $(if ($noZoneGroup.Count) { "no DNS zone group: $($noZoneGroup -join ', ')" } else { 'every endpoint has a DNS zone group' }) -Owner 'Network team' -Fix 'Your hub''s policy may create the records instead: check each name resolves to its private IP from the jump host (nslookup <service>.privatelink...)'
    }
    if ($internal) {
        $envDomain = [string](Get-KitValue $outputs 'CONTAINER_ENVIRONMENT_DEFAULT_DOMAIN' '')
        $zoneScope = Get-WorkforceDnsZoneScope -Parameters $p
        $zoneArguments = @('--subscription', $zoneScope.SubscriptionId, '--resource-group', $zoneScope.ResourceGroupName, '--zone-name', $envDomain)
        $wildcard = Invoke-AzJson (@('network', 'private-dns', 'record-set', 'a', 'show', '--name', '*') + $zoneArguments)
        $addresses = @(@(Get-KitValue $wildcard 'aRecords' @()) | ForEach-Object { [string](Get-KitValue $_ 'ipv4Address' '') })
        Add-KitCheck -Area Network -Check "The environment's private DNS zone" -Status $(if ($staticIp -and $addresses -contains $staticIp) { 'Pass' } else { 'Fail' }) -Detail "*.$envDomain -> $($addresses -join ', ') in $($zoneScope.ResourceGroupName)" -Owner 'Network team' -Fix "Add the A record * -> $staticIp to the zone $envDomain"
        $links = @(Invoke-AzJson (@('network', 'private-dns', 'link', 'vnet', 'list') + @('--subscription', $zoneScope.SubscriptionId, '--resource-group', $zoneScope.ResourceGroupName, '--zone-name', $envDomain)))
        $linked = @($links | ForEach-Object { ([string](Get-KitValue $_ 'virtualNetwork.id' '')).ToLowerInvariant() })
        $expected = @()
        if ($p.Network.DnsResolverVNetId) { $expected += $p.Network.DnsResolverVNetId.ToLowerInvariant() }
        if ($p.Network.LinkPrivateDnsZonesToVNet) { $expected += "/subscriptions/$subscriptionId/resourcegroups/$($p.Network.VNetResourceGroupName)/providers/microsoft.network/virtualnetworks/$($p.Network.VNetName)".ToLowerInvariant() }
        $absent = @($expected | Where-Object { $_ -notin $linked })
        $linkStatus = if ($expected.Count -and $absent.Count -eq 0) { 'Pass' } elseif ($linked.Count) { 'Warn' } else { 'Fail' }
        Add-KitCheck -Area Network -Check "The zone's VNet links" -Status $linkStatus -Detail $(if ($linked.Count) { ($linked | ForEach-Object { ($_ -split '/')[-1] }) -join ', ' } else { 'none' }) -Owner 'Network team' -Fix "Link $envDomain to the VNet your DNS resolver uses (Network.DnsResolverVNetId)"
    }
    $addressesHere = @()
    try {
        $lookup = [System.Net.Dns]::GetHostAddressesAsync($console)
        if ($lookup.Wait(10000)) { $addressesHere = @($lookup.Result | ForEach-Object { $_.IPAddressToString }) }
    } catch { $addressesHere = @() }
    $resolvesPrivately = $staticIp -and $addressesHere -contains $staticIp
    if ($internal -or $hostName) {
        Add-KitCheck -Area Network -Check "From here: $console resolves" -Status $(if ($resolvesPrivately -or (-not $internal -and $addressesHere.Count)) { 'Pass' } else { 'Warn' }) -Detail $(if ($addressesHere.Count) { $addressesHere -join ', ' } else { 'not resolved' }) -Owner 'Network team' -Fix "Run this on the jump host: inside the network the name resolves to $staticIp"
    }
    $robots = $null
    try { $robots = Invoke-WebRequest -Uri "https://$console/robots.txt" -TimeoutSec 15 -SkipHttpErrorCheck -UseBasicParsing -ErrorAction Stop } catch { $robots = $null }
    Add-KitCheck -Area Network -Check "From here: https://$console answers" -Status $(if ($robots -and [int]$robots.StatusCode -eq 200) { 'Pass' } else { 'Warn' }) -Detail $(if ($robots) { "robots.txt $([int]$robots.StatusCode)" } else { 'not reached' }) -Owner 'Network team' -Fix 'Run this on the jump host; inside the network check the firewall lets HTTPS reach the app''s subnet'
}

# ---- the size ----
if ($app) {
    $size = Get-WorkforceSize -Parameters $p
    Write-KitStep "The size ($($size.Profile))"
    $profileName = [string](Get-KitValue $app 'properties.workloadProfileName' '')
    $cpu = [double](Get-KitValue $app 'properties.template.containers.0.resources.cpu' 0)
    $memory = [string](Get-KitValue $app 'properties.template.containers.0.resources.memory' '')
    $appSized = ($profileName -eq $size.WorkloadProfile) -and ($cpu -eq $size.AppCpu) -and (($memory -replace '\.0+Gi$', 'Gi') -eq $size.AppMemory)
    Add-KitCheck -Area Size -Check "The app on a dedicated $($size.WorkloadProfile), $($size.AppCpu) vCPU and $($size.AppMemory)" -Status $(if ($appSized) { 'Pass' } else { 'Fail' }) -Detail "profile $profileName, $cpu vCPU, $memory" -Owner Engineer -Fix 'Deploy again (Invoke-WorkforceDeployment.ps1 -Mode Deploy): the template sets the size'
    # Two dedicated nodes always on, in different availability zones (zone redundancy needs the VNet).
    $environmentName = [string](Get-KitValue $outputs 'AZURE_CONTAINER_ENVIRONMENT_NAME' '')
    $environment = if ($environmentName) { Invoke-AzJson (@('containerapp', 'env', 'show', '--name', $environmentName) + $scope) } else { $null }
    $workload = @(Get-KitValue $environment 'properties.workloadProfiles' @()) | Where-Object { [string](Get-KitValue $_ 'name' '') -eq $size.WorkloadProfile } | Select-Object -First 1
    $nodes = [int](Get-KitValue $workload 'minimumCount' 0)
    $environmentZones = [bool](Get-KitValue $environment 'properties.zoneRedundant' $false)
    $wantZones = $size.ZoneRedundant -and $private
    $environmentSized = $workload -and $nodes -ge $size.WorkloadNodes -and ($environmentZones -or -not $wantZones)
    Add-KitCheck -Area Size -Check "Container Apps: $($size.WorkloadNodes) $($size.WorkloadProfile) nodes always on$(if ($wantZones) { ', across availability zones' })" -Status $(if ($environmentSized) { 'Pass' } else { 'Fail' }) -Detail $(if ($environment) { "$nodes $(Get-KitValue $workload 'workloadProfileType' 'no D16') nodes at least, zone-redundant: $environmentZones" } else { "can't be read: $(Get-KitAzError)" }) -Owner Engineer -Fix $(if ($wantZones -and $environment -and -not $environmentZones) { 'Zone redundancy is chosen when the environment is created: remove the deployment and deploy again' } else { 'Deploy again: the template sets the nodes' })
    $searchName = (([string](Get-KitValue $outputs 'SEARCH_ENDPOINT' '')) -replace '^https://', '' -split '\.')[0]
    $search = if ($searchName) { Invoke-AzJson @('search', 'service', 'show', '--name', $searchName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId) } else { $null }
    $searchSku = [string](Get-KitValue $search 'sku.name' '')
    $replicas = [int](Get-KitValue $search 'replicaCount' 0)
    Add-KitCheck -Area Size -Check "Azure AI Search S1 with $($size.SearchReplicas) replicas" -Status $(if ($searchSku -eq $size.SearchSku -and $replicas -ge $size.SearchReplicas) { 'Pass' } else { 'Fail' }) -Detail $(if ($search) { "$searchSku, $replicas replicas" } else { "can't be read: $(Get-KitAzError)" }) -Owner Engineer -Fix 'Deploy again: the template sets the tier and the replicas'
    if ($p.Services.DeploySql) {
        $sqlServer = (([string](Get-KitValue $outputs 'SQL_SERVER' '')) -split '\.')[0]
        $databaseArguments = @('--server', $sqlServer, '--name', ([string](Get-KitValue $outputs 'SQL_DATABASE' 'designer')), '--resource-group', $resourceGroup, '--subscription', $subscriptionId)
        $database = if ($sqlServer) { Invoke-AzJson (@('sql', 'db', 'show') + $databaseArguments) } else { $null }
        $sqlSku = [string](Get-KitValue $database 'sku.name' '')
        $vcores = [int](Get-KitValue $database 'sku.capacity' 0)
        $sqlZones = [bool](Get-KitValue $database 'zoneRedundant' $false)
        $backupStorage = [string](Get-KitValue $database 'requestedBackupStorageRedundancy' '')
        # Azure reports a provisioned database's SKU with or without its vCores: BC_Gen5, or BC_Gen5_8.
        $sqlSized = ($sqlSku -in $size.SqlSku, "$($size.SqlSku)_$($size.SqlVCores)") -and $vcores -eq $size.SqlVCores -and $sqlZones -eq $size.SqlZoneRedundant -and $backupStorage -eq $size.SqlBackupStorage
        Add-KitCheck -Area Size -Check "Azure SQL Business Critical, $($size.SqlVCores) vCores, zone-redundant, backups on zone-redundant storage" -Status $(if ($sqlSized) { 'Pass' } else { 'Fail' }) -Detail $(if ($database) { "$sqlSku, $vcores vCores, zone-redundant: $sqlZones, backup storage: $backupStorage" } else { "can't be read: $(Get-KitAzError)" }) -Owner Engineer -Fix 'Deploy again: the template sets the database''s size'
        $shortTerm = if ($database) { Invoke-AzJson (@('sql', 'db', 'str-policy', 'show') + $databaseArguments) } else { $null }
        $longTerm = if ($database) { Invoke-AzJson (@('sql', 'db', 'ltr-policy', 'show') + $databaseArguments) } else { $null }
        $days = [int](Get-KitValue $shortTerm 'retentionDays' 0)
        $weekly = [string](Get-KitValue $longTerm 'weeklyRetention' '')
        $monthly = [string](Get-KitValue $longTerm 'monthlyRetention' '')
        Add-KitCheck -Area Size -Check "Azure SQL backups: any point of $($size.SqlBackupDays) days, weekly kept 12 weeks, monthly 12 months" -Status $(if ($days -ge $size.SqlBackupDays -and $weekly -eq 'P12W' -and $monthly -eq 'P12M') { 'Pass' } else { 'Fail' }) -Detail $(if ($database) { "$days days; weekly $weekly, monthly $monthly" } else { "can't be read: $(Get-KitAzError)" }) -Owner Engineer -Fix 'Deploy again: the template sets the retention'
    }
    $filesAccount = [string](Get-KitValue $outputs 'FILE_STORAGE_ACCOUNT_NAME' '')
    $account = if ($filesAccount) { Invoke-AzJson @('storage', 'account', 'show', '--name', $filesAccount, '--resource-group', $resourceGroup, '--subscription', $subscriptionId) } else { $null }
    $share = if ($account) { Invoke-AzJson @('storage', 'share-rm', 'show', '--storage-account', $filesAccount, '--name', 'app-data', '--resource-group', $resourceGroup, '--subscription', $subscriptionId) } else { $null }
    $accountSku = [string](Get-KitValue $account 'sku.name' '')
    $quota = [int](Get-KitValue $share 'shareQuota' 0)
    Add-KitCheck -Area Size -Check "The data share: $($size.ShareGiB) GiB on Premium SSD (ZRS)" -Status $(if ($accountSku -eq 'Premium_ZRS' -and $quota -eq $size.ShareGiB) { 'Pass' } else { 'Fail' }) -Detail $(if ($account) { "$filesAccount $accountSku, app-data $quota GiB" } else { "can't be read: $(Get-KitAzError)" }) -Owner Engineer -Fix 'Deploy again: the template sets the account and the share'
    $vault = [string](Get-KitValue $outputs 'BACKUP_VAULT_NAME' '')
    $items = if ($vault) { @(Invoke-AzJson @('backup', 'item', 'list', '--vault-name', $vault, '--resource-group', $resourceGroup, '--subscription', $subscriptionId, '--backup-management-type', 'AzureStorage', '--workload-type', 'AzureFileShare')) } else { @() }
    $item = @($items | Where-Object { [string](Get-KitValue $_ 'properties.friendlyName' '') -eq 'app-data' }) | Select-Object -First 1
    $protection = [string](Get-KitValue $item 'properties.protectionState' '')
    $policy = (([string](Get-KitValue $item 'properties.policyId' '')) -split '/')[-1]
    $lastStatus = [string](Get-KitValue $item 'properties.lastBackupStatus' '')
    $lastTime = [string](Get-KitValue $item 'properties.lastBackupTime' '')
    $backupStatus = if (-not $item -or $protection -in 'ProtectionStopped', 'ProtectionError', 'Invalid') { 'Fail' } elseif ($lastStatus -eq 'Failed') { 'Warn' } else { 'Pass' }
    Add-KitCheck -Area Size -Check 'The data share is backed up daily (vaulted)' -Status $backupStatus -Detail $(if ($item) { "vault $vault, policy $policy, $protection$(if ($lastTime) { ", last backup $lastStatus at $lastTime" })" } else { "not protected in $(if ($vault) { $vault } else { 'a vault' }): $(Get-KitAzError)" }) -Owner Engineer -Fix 'Not protected: deploy again (the template protects the share). A backup failed: read why in the vault''s Backup jobs. The first copy is made at 22:00 UTC, or now with az backup protection backup-now'
    if ($size.FabricCapacity) {
        $fabricName = [string](Get-KitValue $outputs 'FABRIC_CAPACITY_NAME' '')
        $capacity = if ($fabricName) { Invoke-AzRest -Url "/subscriptions/$subscriptionId/resourceGroups/$resourceGroup/providers/Microsoft.Fabric/capacities/$($fabricName)?api-version=2023-11-01" } else { $null }
        $fabricSku = [string](Get-KitValue $capacity 'sku.name' '')
        $fabricState = [string](Get-KitValue $capacity 'properties.state' '')
        Add-KitCheck -Area Size -Check "Microsoft Fabric $($size.FabricSku), active" -Status $(if ($fabricSku -eq $size.FabricSku -and $fabricState -eq 'Active') { 'Pass' } elseif ($capacity) { 'Warn' } else { 'Fail' }) -Detail $(if ($capacity) { "$fabricName $fabricSku, $fabricState, in $(Get-KitValue $capacity 'location' '')" } else { "can't be read: $(Get-KitAzError)" }) -Owner Engineer -Fix 'Deploy again; a paused capacity is resumed in the Azure portal (Resume)'
    }
    if (-not $p.Monitoring.LogAnalyticsWorkspaceId) {
        $workspace = Invoke-AzJson @('monitor', 'log-analytics', 'workspace', 'show', '--ids', ([string](Get-KitValue $outputs 'LOG_ANALYTICS_WORKSPACE_ID' '')))
        $retention = [int](Get-KitValue $workspace 'retentionInDays' 0)
        Add-KitCheck -Area Size -Check "Logs kept $($size.LogRetentionDays) days" -Status $(if ($retention -ge $size.LogRetentionDays) { 'Pass' } else { 'Fail' }) -Detail $(if ($workspace) { "$retention days" } else { "can't be read: $(Get-KitAzError)" }) -Owner Engineer -Fix 'Deploy again: the template sets the retention'
    }
}

# ---- sign-in ----
if ($p.SignIn.RequireSignIn) {
    Write-KitStep 'Sign-in'
    $client = Resolve-WorkforceClientId -Parameters $p -State $state
    $redirect = "https://$console/.auth/login/aad/callback"
    $registration = if ($client.ClientId) { Invoke-AzJson @('ad', 'app', 'show', '--id', $client.ClientId) } else { $null }
    if (-not $registration) {
        Add-KitCheck -Area 'Sign-in' -Check 'The app registration' -Status Fail -Detail "$($client.ClientId) $(Get-KitAzError)" -Owner 'Entra admin' -Fix 'New-SignInAppRegistration.ps1 creates it, or check SignIn.ClientId'
    } else {
        $uris = @(Get-KitValue $registration 'web.redirectUris' @())
        Add-KitCheck -Area 'Sign-in' -Check 'Its redirect URI' -Status $(if ($uris -contains $redirect) { 'Pass' } else { 'Fail' }) -Detail $redirect -Owner 'Entra admin' -Fix "An Application Administrator adds $redirect (Authentication > Web) to '$($registration['displayName'])'"
    }
}

# ---- Front Door ----
if ($p.Publishing.FrontDoor) {
    Write-KitStep 'Front Door'
    $routeId = [string](Get-KitValue $state 'FrontDoor.FRONT_DOOR_ROUTE_ID' '')
    if (-not $routeId) {
        Add-KitCheck -Area 'Front Door' -Check 'Deployed' -Status Fail -Detail 'not deployed by the kit yet' -Owner Engineer -Fix 'Run Deploy-FrontDoor.ps1'
    } else {
        $route = Invoke-AzRest -Url "$($routeId)?api-version=2025-06-01"
        $patterns = @(Get-KitValue $route 'properties.patternsToMatch' @() | ForEach-Object { [string]$_ })
        $wanted = @(Get-PublishedPaths -Parameters $p)
        $extra = @($patterns | Where-Object { $_ -notin $wanted })
        $absent = @($wanted | Where-Object { $_ -notin $patterns })
        Add-KitCheck -Area 'Front Door' -Check 'Published paths' -Status $(if ($route -and $extra.Count -eq 0 -and $absent.Count -eq 0) { 'Pass' } else { 'Fail' }) -Detail $(if (-not $route) { Get-KitAzError } elseif ($extra.Count -or $absent.Count) { "extra: $($extra -join ' '); missing: $($absent -join ' ')" } else { $patterns -join ' ' }) -Owner Engineer -Fix 'Run Deploy-FrontDoor.ps1 again: the route then publishes exactly the parameter file''s paths'
        $environmentId = [string](Get-KitValue $outputs 'CONTAINER_ENVIRONMENT_ID' '')
        $connections = if ($environmentId) { Get-KitEnvironmentConnections -EnvironmentId $environmentId } else { $null }
        $fromFrontDoor = @(@(if ($connections) { $connections.Items }) | Where-Object { Test-KitFromFrontDoor $_ })
        $approvedLinks = @($fromFrontDoor | Where-Object { (Get-KitConnectionStatus $_) -eq 'Approved' })
        Add-KitCheck -Area 'Front Door' -Check 'Private link to the environment' -Status $(if ($approvedLinks.Count -gt 0) { 'Pass' } else { 'Fail' }) -Detail $(if (-not $connections) { "can't be read: $(Get-KitAzError)" } else { "$($approvedLinks.Count) of $($fromFrontDoor.Count) approved" }) -Owner Engineer -Fix 'Run Deploy-FrontDoor.ps1 again: it approves the connection'
        $wafId = [string](Get-KitValue $state 'FrontDoor.WAF_POLICY_ID' '')
        if ($wafId) {
            $waf = Invoke-AzRest -Url "$($wafId)?api-version=2024-02-01"
            $mode = [string](Get-KitValue $waf 'properties.policySettings.mode' '')
            $enabled = [string](Get-KitValue $waf 'properties.policySettings.enabledState' '')
            Add-KitCheck -Area 'Front Door' -Check 'Web application firewall' -Status $(if ($mode -eq $p.Publishing.WafMode -and $enabled -eq 'Enabled') { 'Pass' } else { 'Warn' }) -Detail "$enabled, $mode" -Owner Engineer -Fix "The file asks for $($p.Publishing.WafMode): run Deploy-FrontDoor.ps1 again"
        }
        if ($callback -and -not $SkipSmokeTest) {
            $smoke = Test-KitThroughFrontDoor -HostName $callback
            $smokeStatus = if ($smoke.Passed) { 'Pass' } elseif ($smoke.ConsolePublished) { 'Fail' } else { 'Warn' }
            Add-KitCheck -Area 'Front Door' -Check "Smoke test on https://$callback" -Status $smokeStatus -Detail "icon: $($smoke.Published); /: $($smoke.Console)" -Owner Engineer -Fix $(if ($smoke.ConsolePublished) { 'The console must never be published: check the route''s patterns and run Deploy-FrontDoor.ps1 again' } else { 'From any computer on the internet the icon must answer 200 with X-Robots-Tag; wait for Front Door to propagate (up to 20 minutes), or allow *.azurefd.net outbound here' })
        }
        $botName = [string](Get-KitValue $outputs 'TEAMS_BOT_NAME' '')
        if ($botName -and $callback) {
            $bot = Invoke-AzJson (@('bot', 'show', '--name', $botName) + $scope)
            $endpoint = [string](Get-KitValue $bot 'properties.endpoint' '')
            $wantedEndpoint = "https://$callback/api/teams/messages"
            Add-KitCheck -Area 'Front Door' -Check "Teams bot's messaging endpoint" -Status $(if ($endpoint -eq $wantedEndpoint) { 'Pass' } else { 'Fail' }) -Detail $endpoint -Owner Engineer -Fix "Run Deploy-FrontDoor.ps1 again, or in the app: Admin > Microsoft Teams > Check the bot (it must be $wantedEndpoint)"
        }
    }
}

# ---- alerts ----
if ($p.Monitoring.DeployAlerts) {
    Write-KitStep 'Alerts'
    $rules = @(Get-KitValue $outputs 'ALERT_RULE_NAMES' @() | ForEach-Object { [string]$_ })
    # Resource types can come back in any casing: filter here, not with a case-sensitive query.
    $alertTypes = @('microsoft.insights/metricalerts', 'microsoft.insights/scheduledqueryrules', 'microsoft.insights/activitylogalerts')
    $existing = @(@(Invoke-AzJson (@('resource', 'list', '--query', '[].{name:name, type:type}') + $scope)) | Where-Object { $_ -and ([string](Get-KitValue $_ 'type' '')).ToLowerInvariant() -in $alertTypes } | ForEach-Object { [string](Get-KitValue $_ 'name' '') })
    $absent = @($rules | Where-Object { $_ -notin $existing })
    Add-KitCheck -Area Alerts -Check 'Alert rules' -Status $(if ($rules.Count -gt 0 -and $absent.Count -eq 0) { 'Pass' } else { 'Fail' }) -Detail $(if ($absent.Count) { "missing: $($absent -join ', ')" } else { "$($rules.Count) rules" }) -Owner Engineer -Fix 'Deploy again with Monitoring.DeployAlerts = $true'
    $groupName = [string](Get-KitValue $outputs 'ALERT_ACTION_GROUP_NAME' '')
    if (@($p.Monitoring.AlertEmails).Count -gt 0) {
        $group = if ($groupName) { Invoke-AzJson (@('monitor', 'action-group', 'show', '--name', $groupName) + $scope) } else { $null }
        $emails = @(@(Get-KitValue $group 'emailReceivers' @()) | ForEach-Object { ([string](Get-KitValue $_ 'emailAddress' '')).ToLowerInvariant() })
        $absent = @($p.Monitoring.AlertEmails | Where-Object { ([string]$_).ToLowerInvariant() -notin $emails })
        Add-KitCheck -Area Alerts -Check 'Action group emails' -Status $(if ($group -and $absent.Count -eq 0) { 'Pass' } else { 'Fail' }) -Detail $(if ($absent.Count) { "missing: $($absent -join ', ')" } else { $emails -join ', ' }) -Owner Engineer -Fix 'Deploy again: the template sets the action group from Monitoring.AlertEmails'
    }
}

# ---- grants ----
if ($p.Grants.DirectoryRead) {
    Write-KitStep 'Grants'
    $principalId = [string](Get-KitValue $outputs 'MANAGED_IDENTITY_PRINCIPAL_ID' '')
    $graphPrincipal = Invoke-AzRest -Url "$graph/servicePrincipals(appId='$graphAppId')?`$select=id,appRoles"
    $assignments = if ($graphPrincipal -and $principalId) { Invoke-AzRest -Url "$graph/servicePrincipals/$principalId/appRoleAssignments" } else { $null }
    $roleNames = @{}
    foreach ($role in @(Get-KitValue $graphPrincipal 'appRoles' @())) { $roleNames[[string]$role['id']] = [string]$role['value'] }
    $held = @(@(Get-KitValue $assignments 'value' @()) | Where-Object { [string](Get-KitValue $_ 'resourceId' '') -eq [string](Get-KitValue $graphPrincipal 'id' '') } | ForEach-Object { $roleNames[[string](Get-KitValue $_ 'appRoleId' '')] })
    $absent = @('User.Read.All', 'GroupMember.Read.All' | Where-Object { $_ -notin $held })
    Add-KitCheck -Area Grants -Check 'Microsoft Graph: User.Read.All, GroupMember.Read.All' -Status $(if ($assignments -and $absent.Count -eq 0) { 'Pass' } else { 'Warn' }) -Detail $(if (-not $assignments) { Get-KitAzError } elseif ($absent.Count) { "missing: $($absent -join ', ')" } else { 'granted' }) -Owner 'Entra admin' -Fix (Get-KitScriptCommand -Name 'Grant-WorkforceAccess' -Parameters $p)
}

# ---- in the container ----
if (-not $SkipContainerChecks -and $app) {
    Write-KitStep 'In the container: scripts/preflight.js, as the app''s own identity (a minute or two)'
    $execArguments = @('containerapp', 'exec', '--name', $appName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId, '--command', 'node scripts/preflight.js')
    # Not Invoke-AzJson: the preflight exits 1 when a check fails, and its lines are what this needs.
    $run = Invoke-KitAzProcess -Arguments ($execArguments + @('--only-show-errors'))
    $text = [string]$run.Output
    $execError = (@($run.Errors | Where-Object { $_ -match '\S' -and $_ -notmatch '^\s*(WARNING|INFO):' }) | Select-Object -Last 3) -join ' '
    $found = 0
    foreach ($line in ($text -split "`r?`n")) {
        $clean = ($line -replace "`e\[[0-9;?]*[A-Za-z]", '').Trim()
        if ($clean -notmatch '^(PASS|FAIL)\s+([^:]+):\s*(.*)$') { continue }
        $found++
        $outcome = $Matches[1]
        $name = $Matches[2].Trim()
        $detail = $Matches[3]
        $core = @($coreChecks | Where-Object { $name.StartsWith($_) }).Count -gt 0
        $status = if ($outcome -eq 'PASS' -and $detail -match '^skipped') { 'Warn' } elseif ($outcome -eq 'PASS') { 'Pass' } elseif ($core) { 'Fail' } else { 'Warn' }
        $fix = if ($outcome -eq 'FAIL') { 'Deployment/copilot-deployment-instructions.md, section 5 (role assignments take up to 10 minutes after a deployment: run this again first)' } else { 'Set it up in the app (Deployment/README.md, part C)' }
        Add-KitCheck -Area 'In the container' -Check $name -Status $status -Detail $detail -Owner Engineer -Fix $fix
    }
    if ($found -eq 0) {
        Add-KitCheck -Area 'In the container' -Check 'scripts/preflight.js' -Status Warn -Detail $(if ($execError) { $execError } else { 'no output' }) -Owner Engineer -Fix "Run it yourself: $(Format-KitAzCommand $execArguments) (or the Azure portal: the container app > Console, then node scripts/preflight.js)"
    }
}

$reportPath = Join-Path $statePath ('verification-{0}.md' -f (Get-Date -Format 'yyyyMMdd-HHmm'))
Write-KitReport -Title "Verification of the AI Workforce deployment in $resourceGroup" -Path $reportPath -Header @(
    "Parameter file: $(Format-KitPathArgument $p.Meta.Path)",
    "Subscription: $subscriptionId; resource group: $resourceGroup",
    "Console: https://$console$(if ($callback -and $callback -ne $console) { "; callbacks: https://$callback" })",
    "Run by: $(Get-KitValue $account 'user.name' '?') on $([Environment]::MachineName)"
)
Set-KitStateStep -Parameters $p -Name 'verify' -Result (Get-KitRunResult) -Detail (Format-KitPathArgument $reportPath) -State $state
$summary = '{0} failed, {1} warnings' -f @(Get-KitChecks | Where-Object Status -eq 'Fail').Count, @(Get-KitChecks | Where-Object Status -eq 'Warn').Count
exit (Complete-KitRun -Summary $summary -Next "Set it up in the app: Deployment/README.md, part C (sign in at https://$console as one of SignIn.GlobalAdmins, from inside the network)" -NextOnFail "Fix the failed checks (Deployment/copilot-deployment-instructions.md, section 5), then: $self")
