<#
.SYNOPSIS
    Preflight against Azure, read-only: checks everything the deployment needs before it runs, with an owner and a fix
    for each problem.

.DESCRIPTION
    Never changes Azure. One line per check (Pass, Warn, Fail or Skip, with who fixes it and how), then a summary table,
    a report in Deployment/state/<rg>/preflight-<yyyyMMdd-HHmm>.md, "RESULT: PASS|WARN|FAIL" and the next command.

      Tools        PowerShell 7.4+, Azure CLI 2.60+, Bicep, the containerapp extension, az afd, Git, Docker (its daemon
                   answers) when the image is built on this machine, Node.js 24 (optional).
      Sign-in      the tenant is Azure.TenantId; the subscription is available and enabled.
      Rights       the signed-in account's role assignments, including groups and inherited ones: Owner, or Contributor
                   and Role Based Access Control Administrator, on the resource group (the subscription when the group
                   doesn't exist yet); Network Contributor on the VNet; Private DNS Zone Contributor on the zones'
                   resource group; Network Contributor on the DNS resolver's VNet (its zone links); Reader on the
                   subscription for the Service Health alert.
      Providers    the resource providers the deployment uses (Microsoft.Cdn with Front Door).
      Network      the VNet in Azure.Location; subnet A (/27 or larger, delegated, empty, 16+ free addresses); subnet B
                   (network policies, free addresses); the VNet's DNS servers.
      DNS zones    each privatelink zone in the hub, and whether it is linked to the VNet; the DNS resolver's VNet
                   (Network.DnsResolverVNetId) exists.
      AI           the models and their deployment type in Azure.AiLocation, and their quota; Voice Live's regions; or the
                   existing resource (AI.ExistingResourceId): its deployments, and that this machine reaches it privately.
      Capacity     the Production size: availability zones in the regions, Azure SQL vCores (8, Business Critical), an AI
                   Search S1 service, Microsoft Fabric capacity units (16) in Azure.FabricLocation, Container Apps' cores
                   for two D16 nodes (once the environment exists); the Fabric capacity's administrators are users of the
                   tenant.
      Names        global name availability (registry, storage, Key Vault, AI Services, Search, SQL, Communication
                   Services, the data share's storage account, the Fabric capacity), soft-deleted Key Vaults and AI
                   Services accounts; a resource of that name already in the resource group passes (a re-run).
      Sign-in app  the given app registration (ID tokens), or whether this account may create one.
      Front Door   Microsoft.Cdn; with a custom domain only, the certificate file exists, opens with -PfxPassword,
                   covers the host name, has its private key, a trusted chain and more than 30 days left.
      Policy       Azure Policy assignments whose names suggest location, public network or SKU restrictions (a hint).
      Logs         the Log Analytics workspace and the internal DNS zone, when given.

    Exit code 0 when no check fails, 1 otherwise.

.PARAMETER Path
    The parameter file. Default: Deployment/deployment.parameters.psd1.

.PARAMETER PfxPassword
    The certificate's password, to open the .pfx and check it covers the host name and isn't about to expire. Never
    asked for: without it those checks are skipped.

.EXAMPLE
    ./Deployment/scripts/Test-AzurePrerequisites.ps1

.EXAMPLE
    # The engineer, in their own terminal, so the certificate is checked too
    ./Deployment/scripts/Test-AzurePrerequisites.ps1 -PfxPassword (Read-Host -AsSecureString 'Certificate password')
#>
#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $Path = (Join-Path (Split-Path -Parent $PSScriptRoot) 'deployment.parameters.psd1'),
    [securestring] $PfxPassword
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DeploymentKit.psm1') -Force

$Owners = @{ Engineer = 'Engineer'; Azure = 'Azure team'; Network = 'Network team'; Dns = 'DNS team'; Entra = 'Entra admin'; Governance = 'Governance team'; Certificate = 'Certificate owner'; Subscription = 'Subscription owner' }

function Add-Check {
    param([string] $Area, [string] $Name, [string] $Status, [string] $Detail = '', [string] $Who = '', [string] $Fix = '')
    Add-KitCheck -Area $Area -Check $Name -Status $Status -Detail $Detail -Owner $Who -Fix $Fix
}

function Test-ScopeCovers {
    param([string] $Scope, [string] $Target)
    $assigned = $Scope.TrimEnd('/').ToLowerInvariant()
    $wanted = $Target.TrimEnd('/').ToLowerInvariant()
    # The listing includes inherited assignments only: a management group's (or the root's) applies here.
    if ($assigned -eq '' -or $assigned -like '/providers/microsoft.management/managementgroups/*') { return $true }
    return ($wanted -eq $assigned -or $wanted.StartsWith("$assigned/"))
}

function Get-Assignments {
    param([string] $SubscriptionId, [string] $PrincipalId)
    $items = @(Invoke-AzJson @('role', 'assignment', 'list', '--assignee', $PrincipalId, '--all', '--include-groups', '--include-inherited', '--subscription', $SubscriptionId))
    if (Test-KitAzOk) { return [pscustomobject]@{ Ok = $true; Groups = $true; Items = $items; Error = '' } }
    $items = @(Invoke-AzJson @('role', 'assignment', 'list', '--assignee', $PrincipalId, '--all', '--include-inherited', '--subscription', $SubscriptionId))
    if (Test-KitAzOk) { return [pscustomobject]@{ Ok = $true; Groups = $false; Items = $items; Error = '' } }
    return [pscustomobject]@{ Ok = $false; Groups = $false; Items = @(); Error = (Get-KitAzError) }
}

function Find-Roles {
    param([object] $Assignments, [string] $Target, [string[]] $Roles)
    return @($Assignments.Items | Where-Object { [string]$_['roleDefinitionName'] -in $Roles -and (Test-ScopeCovers ([string]$_['scope']) $Target) } | ForEach-Object { [string]$_['roleDefinitionName'] } | Select-Object -Unique)
}

function Get-RolesAt {
    param([object] $Assignments, [string] $Target)
    return @($Assignments.Items | Where-Object { Test-ScopeCovers ([string]$_['scope']) $Target } | ForEach-Object { [string]$_['roleDefinitionName'] } | Select-Object -Unique)
}

function Add-RightsResult {
    param([string] $Name, [object] $Assignments, [string] $Target, [bool] $Satisfied, [string[]] $Found, [string] $Who, [string] $Fix)
    if (-not $Assignments.Ok) {
        Add-Check 'Rights' $Name 'Warn' "the role assignments can't be read ($($Assignments.Error)), so the rights can't be checked" $Who $Fix
        return
    }
    if ($Satisfied) {
        Add-Check 'Rights' $Name 'Pass' (@($Found | Select-Object -Unique) -join ', ')
        return
    }
    $held = @(Get-RolesAt $Assignments $Target)
    $detail = if ($held.Count) { "only $($held -join ', ')" } else { 'no role there' }
    if (-not $Assignments.Groups) {
        Add-Check 'Rights' $Name 'Warn' "$detail (group memberships couldn't be read, so a group's role isn't counted)" $Who $Fix
    } else {
        Add-Check 'Rights' $Name 'Fail' "$detail (an eligible role must be activated in Privileged Identity Management first)" $Who $Fix
    }
}

function Get-SubnetPrefix {
    param([object] $Subnet)
    $prefix = [string](Get-KitValue $Subnet 'addressPrefix' '')
    if (-not $prefix) { $prefix = [string](@(Get-KitValue $Subnet 'addressPrefixes' @()) | Select-Object -First 1) }
    return $prefix
}

Start-KitRun -Title 'Preflight against Azure (read-only: nothing is changed)' -Detail (Format-KitPathArgument $Path)
$self = Get-KitScriptCommand -Name 'Test-AzurePrerequisites' -Parameters @{ Meta = @{ Path = $Path } }
try {
    $parameters = Import-WorkforceParameters -Path $Path
} catch {
    foreach ($problem in @(Get-KitParameterProblems $_)) { Write-KitFail $problem }
    exit (Complete-KitRun -Failed -Summary 'The parameter file has problems' -Next (Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters @{ Meta = @{ Path = $Path } }))
}
$p = $parameters
$subscriptionId = $p.Azure.SubscriptionId
$tenantId = $p.Azure.TenantId
$resourceGroup = $p.Azure.ResourceGroupName
$private = $p.Network.Mode -eq 'Private'
$hostName = Get-WorkforcePublicHostName -Parameters $p
$buildMode = Get-WorkforceBuildMode -Parameters $p
$state = Read-KitState -Parameters $p
$resourceGroupId = "/subscriptions/$subscriptionId/resourceGroups/$resourceGroup"
$subscriptionScope = "/subscriptions/$subscriptionId"

# ---- Tools -------------------------------------------------------------------------------------------------------
Write-KitStep 'Tools'
Add-Check 'Tools' 'PowerShell 7.4 or later' 'Pass' ([string]$PSVersionTable.PSVersion)
$azInstalled = Test-KitAzInstalled
if (-not $azInstalled) {
    Add-Check 'Tools' 'Azure CLI 2.60 or later' 'Fail' 'not installed or not on PATH' $Owners.Engineer 'Install it: https://aka.ms/installazurecli'
} else {
    $version = Invoke-AzJson @('version')
    $cli = [string](Get-KitValue $version 'azure-cli' '')
    $cliVersion = [version]'0.0'
    if (-not [version]::TryParse($cli, [ref]$cliVersion)) { $cliVersion = [version]'0.0' }
    if ($cliVersion -ge [version]'2.60.0') { Add-Check 'Tools' 'Azure CLI 2.60 or later' 'Pass' $cli }
    else { Add-Check 'Tools' 'Azure CLI 2.60 or later' 'Fail' "$(if ($cli) { $cli } else { 'unknown version' })" $Owners.Engineer 'az upgrade' }
    $bicep = Invoke-AzJson @('bicep', 'version') -Raw
    if ((Test-KitAzOk) -and $bicep) { Add-Check 'Tools' 'Bicep' 'Pass' (($bicep -split "`n")[0].Trim()) }
    else { Add-Check 'Tools' 'Bicep' 'Warn' 'not installed (the deployment installs it)' $Owners.Engineer 'az bicep install' }
    $extensions = Get-KitValue $version 'extensions' $null
    $containerApp = [string](Get-KitValue $extensions 'containerapp' '')
    if ($containerApp) { Add-Check 'Tools' 'Azure CLI extension containerapp' 'Pass' $containerApp }
    else { Add-Check 'Tools' 'Azure CLI extension containerapp' 'Warn' 'not installed (the deployment adds it)' $Owners.Engineer 'az extension add --name containerapp --upgrade --only-show-errors' }
    if ($p.Publishing.FrontDoor) {
        $null = Invoke-AzJson @('afd', 'profile', 'list', '--help') -Raw
        if (Test-KitAzOk) { Add-Check 'Tools' 'az afd (Front Door commands)' 'Pass' 'available (Front Door itself is deployed with Bicep)' }
        else { Add-Check 'Tools' 'az afd (Front Door commands)' 'Warn' 'not available in this Azure CLI' $Owners.Engineer 'az upgrade' }
    }
}
if (Get-Command -Name 'git' -CommandType Application -ErrorAction SilentlyContinue) {
    Add-Check 'Tools' 'Git' 'Pass' ((& git --version 2>$null) -replace '^git version ', '')
} else {
    Add-Check 'Tools' 'Git' 'Warn' 'not installed' $Owners.Engineer 'Install Git (https://git-scm.com) to update the repository on this machine'
}
if ($buildMode -eq 'Docker') {
    if (-not (Get-Command -Name 'docker' -CommandType Application -ErrorAction SilentlyContinue)) {
        Add-Check 'Tools' 'Docker (the image is built on this machine)' 'Fail' 'not installed' $Owners.Engineer 'Install Docker Engine or Docker Desktop on the jump host (the private registry is reached from inside the network only)'
    } else {
        $dockerServer = & docker version --format '{{.Server.Version}}' 2>$null
        if ($LASTEXITCODE -eq 0 -and $dockerServer) { Add-Check 'Tools' 'Docker (the image is built on this machine)' 'Pass' "daemon $(([string]$dockerServer).Trim())" }
        else { Add-Check 'Tools' 'Docker (the image is built on this machine)' 'Fail' "installed, but its daemon doesn't answer" $Owners.Engineer 'Start Docker (Docker Desktop or the docker service), then run this again' }
    }
} else {
    Add-Check 'Tools' 'Docker' 'Skip' $(if ($buildMode -eq 'Reuse') { 'an existing image is rolled out' } else { 'the image is built in Azure Container Registry' })
}
if (Get-Command -Name 'node' -CommandType Application -ErrorAction SilentlyContinue) {
    $node = ([string](& node --version 2>$null)).Trim()
    if ($node -match '^v(\d+)\.' -and [int]$Matches[1] -ge 24) { Add-Check 'Tools' 'Node.js 24 (optional)' 'Pass' $node }
    else { Add-Check 'Tools' 'Node.js 24 (optional)' 'Warn' "$node (to run the app's scripts and tests on this machine)" $Owners.Engineer 'Install Node.js 24 (https://nodejs.org)' }
} else {
    Add-Check 'Tools' 'Node.js 24 (optional)' 'Skip' "not installed (only to run the app's scripts and tests on this machine)"
}

# ---- Sign-in -----------------------------------------------------------------------------------------------------
Write-KitStep 'Sign-in'
$signedIn = $false
$userName = ''
$userType = ''
if ($azInstalled) {
    $account = Invoke-AzJson @('account', 'show')
    if (-not $account) {
        Add-Check 'Sign-in' 'Signed in to Azure' 'Fail' 'not signed in' $Owners.Engineer "The engineer runs, in their own terminal: az login --tenant $tenantId"
    } else {
        $userName = [string](Get-KitValue $account 'user.name' '')
        $userType = [string](Get-KitValue $account 'user.type' '')
        if ([string]$account['tenantId'] -ne $tenantId) {
            Add-Check 'Sign-in' 'Tenant is Azure.TenantId' 'Fail' "signed in to $($account['tenantId']) as $userName" $Owners.Engineer "az login --tenant $tenantId"
        } else {
            Add-Check 'Sign-in' 'Tenant is Azure.TenantId' 'Pass' "$tenantId as $userName"
            $subscription = Invoke-AzJson @('account', 'show', '--subscription', $subscriptionId)
            if (-not $subscription) {
                Add-Check 'Sign-in' 'Subscription available' 'Fail' "$subscriptionId isn't available to $userName ($(Get-KitAzError))" $Owners.Azure "Give $userName access to the subscription, then run az account list --refresh"
            } elseif ([string]$subscription['state'] -ne 'Enabled' -or [string]$subscription['tenantId'] -ne $tenantId) {
                Add-Check 'Sign-in' 'Subscription available' 'Fail' "$($subscription['name']) is $($subscription['state']) in tenant $($subscription['tenantId'])" $Owners.Azure 'Use an enabled subscription of Azure.TenantId'
            } else {
                Add-Check 'Sign-in' 'Subscription available' 'Pass' "$($subscription['name']) ($subscriptionId), enabled"
                $signedIn = $true
            }
        }
    }
}

$areas = @('Rights', 'Providers', 'Network', 'DNS zones', 'AI', 'Names', 'Sign-in app', 'Front Door', 'Policy', 'Logs')
if (-not $signedIn) {
    foreach ($area in $areas) { Add-Check $area 'Checks against Azure' 'Skip' 'not signed in to the right tenant and subscription' }
} else {
    $resourceGroupExists = [bool](Invoke-AzJson @('group', 'exists', '--name', $resourceGroup, '--subscription', $subscriptionId))
    $principalId = if ($userType -eq 'user') {
        [string](Invoke-AzJson @('ad', 'signed-in-user', 'show', '--query', 'id', '--output', 'tsv') -Raw)
    } else {
        [string](Invoke-AzJson @('ad', 'sp', 'show', '--id', $userName, '--query', 'id', '--output', 'tsv') -Raw)
    }

    # ---- Rights --------------------------------------------------------------------------------------------------
    Write-KitStep 'Rights (role assignments, with groups and inherited ones)'
    $assignments = if ($principalId) { Get-Assignments -SubscriptionId $subscriptionId -PrincipalId $principalId } else { [pscustomobject]@{ Ok = $false; Groups = $false; Items = @(); Error = "the signed-in account's object ID can't be read ($(Get-KitAzError))" } }
    $target = if ($resourceGroupExists) { $resourceGroupId } else { $subscriptionScope }
    $where = if ($resourceGroupExists) { "the resource group $resourceGroup" } else { "the subscription ($resourceGroup doesn't exist yet: the deployment creates it)" }
    $ownerRoles = @(Find-Roles $assignments $target @('Owner'))
    $contributorRoles = @(Find-Roles $assignments $target @('Contributor'))
    $accessRoles = @(Find-Roles $assignments $target @('Role Based Access Control Administrator', 'User Access Administrator'))
    Add-RightsResult -Name "Owner, or Contributor and Role Based Access Control Administrator, on $where" -Assignments $assignments -Target $target `
        -Satisfied ([bool]($ownerRoles.Count -or ($contributorRoles.Count -and $accessRoles.Count))) -Found ($ownerRoles + $contributorRoles + $accessRoles) -Who $Owners.Azure `
        -Fix "Give $userName Owner, or Contributor and Role Based Access Control Administrator, on $(if ($resourceGroupExists) { $resourceGroup } else { "the subscription, or create $resourceGroup first and give them there" })"
    if ($private) {
        $vnetScope = "/subscriptions/$subscriptionId/resourceGroups/$($p.Network.VNetResourceGroupName)/providers/Microsoft.Network/virtualNetworks/$($p.Network.VNetName)"
        $networkRoles = @(Find-Roles $assignments $vnetScope @('Owner', 'Contributor', 'Network Contributor'))
        Add-RightsResult -Name "Network Contributor on the VNet $($p.Network.VNetName)" -Assignments $assignments -Target $vnetScope -Satisfied ([bool]$networkRoles.Count) -Found $networkRoles -Who $Owners.Network `
            -Fix "Give $userName Network Contributor on the VNet $($p.Network.VNetName) (it delegates subnet A, creates subnet B when missing, and places the private endpoints)"
        $zoneScope = Get-WorkforceDnsZoneScope -Parameters $p
        $zoneGroupId = "/subscriptions/$($zoneScope.SubscriptionId)/resourceGroups/$($zoneScope.ResourceGroupName)"
        $hubAssignments = if ($zoneScope.SubscriptionId -eq $subscriptionId -or -not $principalId) { $assignments } else { Get-Assignments -SubscriptionId $zoneScope.SubscriptionId -PrincipalId $principalId }
        $dnsRoles = @(Find-Roles $hubAssignments $zoneGroupId @('Owner', 'Contributor', 'Network Contributor', 'Private DNS Zone Contributor'))
        Add-RightsResult -Name "Private DNS Zone Contributor on the zones' resource group $($zoneScope.ResourceGroupName)" -Assignments $hubAssignments -Target $zoneGroupId -Satisfied ([bool]$dnsRoles.Count) -Found $dnsRoles -Who $Owners.Network `
            -Fix "Give $userName Private DNS Zone Contributor on $($zoneScope.ResourceGroupName) in subscription $($zoneScope.SubscriptionId) (the private endpoints' records, missing zones and links)"
        if ($p.Network.DnsResolverVNetId) {
            $resolverVNet = $p.Network.DnsResolverVNetId
            $resolverSubscription = ($resolverVNet -split '/')[2]
            $resolverAssignments = if ($resolverSubscription -eq $subscriptionId -or -not $principalId) { $assignments } elseif ($resolverSubscription -eq $zoneScope.SubscriptionId) { $hubAssignments } else { Get-Assignments -SubscriptionId $resolverSubscription -PrincipalId $principalId }
            $resolverRoles = @(Find-Roles $resolverAssignments $resolverVNet @('Owner', 'Contributor', 'Network Contributor'))
            Add-RightsResult -Name "Network Contributor on the DNS resolver's VNet $(($resolverVNet -split '/')[-1])" -Assignments $resolverAssignments -Target $resolverVNet -Satisfied ([bool]$resolverRoles.Count) -Found $resolverRoles -Who $Owners.Network `
                -Fix "Give $userName Network Contributor on that VNet (linking a private DNS zone to it needs virtualNetworks/join/action), or the network team links the environment's zone after the deployment"
        }
    } else {
        Add-Check 'Rights' 'Network Contributor and Private DNS Zone Contributor' 'Skip' 'public deployment'
    }
    if ($p.Publishing.InternalDnsZoneId) {
        $internalZone = $p.Publishing.InternalDnsZoneId
        $internalSubscription = ($internalZone -split '/')[2]
        $internalAssignments = if ($internalSubscription -eq $subscriptionId -or -not $principalId) { $assignments } else { Get-Assignments -SubscriptionId $internalSubscription -PrincipalId $principalId }
        $internalRoles = @(Find-Roles $internalAssignments $internalZone @('Owner', 'Contributor', 'Network Contributor', 'Private DNS Zone Contributor'))
        Add-RightsResult -Name "Private DNS Zone Contributor on the internal zone $(($internalZone -split '/')[-1])" -Assignments $internalAssignments -Target $internalZone -Satisfied ([bool]$internalRoles.Count) -Found $internalRoles -Who $Owners.Dns `
            -Fix "Give $userName Private DNS Zone Contributor on that zone, or the DNS team adds the host name's A record (Deploy-FrontDoor.ps1 prints it)"
    }
    if ($p.Monitoring.DeployAlerts -and $p.Monitoring.ServiceHealthAlert) {
        $subscriptionRoles = @(Get-RolesAt $assignments $subscriptionScope)
        Add-RightsResult -Name 'Reader on the subscription (the Service Health alert)' -Assignments $assignments -Target $subscriptionScope -Satisfied ([bool]$subscriptionRoles.Count) -Found $subscriptionRoles -Who $Owners.Azure `
            -Fix "Give $userName Reader on the subscription, or set Monitoring.ServiceHealthAlert = `$false"
    }
    # An existing resource for the models: the deployment gives the app's identity access to it, when it may.
    if ($p.AI.ExistingResourceId) {
        $aiResource = $p.AI.ExistingResourceId
        $aiSubscription = ($aiResource -split '/')[2]
        $aiAssignments = if ($aiSubscription -eq $subscriptionId -or -not $principalId) { $assignments } else { Get-Assignments -SubscriptionId $aiSubscription -PrincipalId $principalId }
        $aiRoles = @(Find-Roles $aiAssignments $aiResource @('Owner', 'Role Based Access Control Administrator', 'User Access Administrator'))
        $aiTitle = "Role Based Access Control Administrator on the AI resource $(($aiResource -split '/')[-1])"
        $aiFix = "Give $userName Role Based Access Control Administrator on that resource (the deployment gives the app's identity Cognitive Services OpenAI User there), or its owner runs the command the deployment prints"
        if (-not $aiAssignments.Ok) { Add-Check 'Rights' $aiTitle 'Warn' "the role assignments can't be read ($($aiAssignments.Error))" $Owners.Azure $aiFix }
        elseif ($aiRoles.Count) { Add-Check 'Rights' $aiTitle 'Pass' ($aiRoles -join ', ') }
        else { Add-Check 'Rights' $aiTitle 'Warn' "not held, so the deployment can't give the app's identity access to the models itself" $Owners.Azure $aiFix }
    }
    $canRegister = [bool](@(Find-Roles $assignments $subscriptionScope @('Owner', 'Contributor')).Count)

    # ---- Resource providers --------------------------------------------------------------------------------------
    Write-KitStep 'Resource providers'
    $needed = @('Microsoft.App', 'Microsoft.ContainerRegistry', 'Microsoft.CognitiveServices', 'Microsoft.Search', 'Microsoft.Storage', 'Microsoft.Communication',
        'Microsoft.EventGrid', 'Microsoft.ManagedIdentity', 'Microsoft.OperationalInsights', 'Microsoft.Insights', 'Microsoft.Network')
    if ($p.Services.DeploySql) { $needed += 'Microsoft.Sql' }
    if ($p.Services.EnableTeams) { $needed += 'Microsoft.BotService' }
    if ($p.Services.CreateKeyVault -or $p.Names.KeyVault) { $needed += 'Microsoft.KeyVault' }
    if ($p.Services.DeployMaps) { $needed += 'Microsoft.Maps' }
    # The production size backs the data share up; the Fabric capacity has its own provider.
    $needed += 'Microsoft.RecoveryServices'
    if ($p.Services.FabricCapacity) { $needed += 'Microsoft.Fabric' }
    $providerList = @(Invoke-AzJson @('provider', 'list', '--subscription', $subscriptionId, '--query', '[].{namespace:namespace, state:registrationState}'))
    $providersRead = Test-KitAzOk
    $providerStates = @{}
    foreach ($provider in $providerList) { $providerStates[[string]$provider['namespace']] = [string]$provider['state'] }
    if (-not $providersRead) {
        Add-Check 'Providers' 'Resource providers registered' 'Warn' "they can't be listed ($(Get-KitAzError))" $Owners.Azure 'Check them in the Azure portal: Subscriptions, Resource providers'
    } else {
        $registered = @($needed | Where-Object { $providerStates[$_] -eq 'Registered' })
        if ($registered.Count) { Add-Check 'Providers' "$($registered.Count) of $($needed.Count) registered" 'Pass' ($registered -join ', ') }
        foreach ($namespace in @($needed | Where-Object { $providerStates[$_] -ne 'Registered' })) {
            $current = if ($providerStates.ContainsKey($namespace)) { $providerStates[$namespace] } else { 'unknown' }
            if ($canRegister) { Add-Check 'Providers' $namespace 'Warn' "$current (the deployment registers it)" $Owners.Engineer "Or register it ahead: az provider register --namespace $namespace --wait" }
            else { Add-Check 'Providers' $namespace 'Warn' "$current; $userName may not register providers (the deployment tries)" $Owners.Subscription "az provider register --namespace $namespace --subscription $subscriptionId --wait" }
        }
    }

    # ---- Network -------------------------------------------------------------------------------------------------
    Write-KitStep 'Network'
    $vnetId = ''
    if (-not $private) {
        Add-Check 'Network' 'Private networking' 'Skip' 'Network.Mode is Public'
    } else {
        $vnetGroup = $p.Network.VNetResourceGroupName
        $vnetName = $p.Network.VNetName
        $vnet = Invoke-AzJson @('network', 'vnet', 'show', '--resource-group', $vnetGroup, '--name', $vnetName, '--subscription', $subscriptionId)
        if (-not $vnet) {
            Add-Check 'Network' "VNet $vnetName" 'Fail' "not found in $vnetGroup ($(Get-KitAzError))" $Owners.Network 'Check Network.VNetName and Network.VNetResourceGroupName (the VNet is in Azure.SubscriptionId)'
        } else {
            $vnetId = [string]$vnet['id']
            $spaces = @(Get-KitValue $vnet 'addressSpace.addressPrefixes' @()) -join ', '
            $vnetLocation = [string]$vnet['location']
            if ($vnetLocation -eq $p.Azure.Location) { Add-Check 'Network' "VNet $vnetName in $($p.Azure.Location)" 'Pass' $spaces }
            else { Add-Check 'Network' "VNet $vnetName in $($p.Azure.Location)" 'Fail' "it is in $vnetLocation" $Owners.Engineer "Set Azure.Location = '$vnetLocation': the Container Apps environment must be in the VNet's region" }

            $appSubnetName = $p.Network.AppSubnetName
            $subnetA = Invoke-AzJson @('network', 'vnet', 'subnet', 'show', '--resource-group', $vnetGroup, '--vnet-name', $vnetName, '--name', $appSubnetName, '--subscription', $subscriptionId)
            if (-not $subnetA) {
                Add-Check 'Network' "Subnet A ($appSubnetName)" 'Fail' 'not found' $Owners.Network 'Create a dedicated, empty subnet of /27 or larger, delegated to Microsoft.App/environments, with the route table to your firewall'
            } else {
                $prefixA = Get-SubnetPrefix $subnetA
                $maskA = if ($prefixA -match '/(\d+)$') { [int]$Matches[1] } else { 0 }
                if ($maskA -gt 0 -and $maskA -le 27) { Add-Check 'Network' "Subnet A ($appSubnetName) is /27 or larger" 'Pass' $prefixA }
                else { Add-Check 'Network' "Subnet A ($appSubnetName) is /27 or larger" 'Fail' $prefixA $Owners.Network 'Container Apps (workload profiles) needs a /27 or larger subnet' }
                $delegations = @(@(Get-KitValue $subnetA 'delegations' @()) | ForEach-Object { [string](Get-KitValue $_ 'serviceName' '') })
                if ($delegations -contains 'Microsoft.App/environments') { Add-Check 'Network' "Subnet A ($appSubnetName) delegation" 'Pass' 'Microsoft.App/environments' }
                elseif ($delegations.Count) { Add-Check 'Network' "Subnet A ($appSubnetName) delegation" 'Fail' "delegated to $($delegations -join ', ')" $Owners.Network 'Use a subnet dedicated to Container Apps (delegated to Microsoft.App/environments only)' }
                else { Add-Check 'Network' "Subnet A ($appSubnetName) delegation" 'Warn' 'not delegated yet' $Owners.Network 'Nothing to do: the deployment delegates it to Microsoft.App/environments (or delegate it ahead)' }
                $links = @(Get-KitValue $subnetA 'serviceAssociationLinks' @())
                $environmentName = [string](Get-KitValue $state 'Outputs.AZURE_CONTAINER_ENVIRONMENT_NAME' $p.Names.ContainerAppEnvironment)
                # Container Apps' link names the subnet, not the environment: an environment of this resource group on subnet A is ours.
                $ownSubnets = if ($resourceGroupExists) { @(@(Invoke-AzJson @('containerapp', 'env', 'list', '--resource-group', $resourceGroup, '--subscription', $subscriptionId, '--query', '[].properties.vnetConfiguration.infrastructureSubnetId')) | ForEach-Object { ([string]$_).ToLowerInvariant() }) } else { @() }
                $subnetAId = ([string](Get-KitValue $subnetA 'id' '')).ToLowerInvariant()
                $ours = @($links | Where-Object {
                        $link = [string](Get-KitValue $_ 'link' '')
                        [string](Get-KitValue $_ 'linkedResourceType' '') -eq 'Microsoft.App/environments' -and (($subnetAId -and $ownSubnets -contains $subnetAId) -or $link -match "/resourceGroups/$([regex]::Escape($resourceGroup))/" -or ($environmentName -and $link -match "/$([regex]::Escape($environmentName))$"))
                    })
                $others = @($links | Where-Object { $ours -notcontains $_ })
                $ipCount = @(Get-KitValue $subnetA 'ipConfigurations' @()).Count
                if ($ours.Count) { Add-Check 'Network' "Subnet A ($appSubnetName) is dedicated" 'Pass' "used by this deployment's Container Apps environment (a re-run)" }
                elseif ($others.Count) { Add-Check 'Network' "Subnet A ($appSubnetName) is dedicated" 'Warn' "used by $(($others | ForEach-Object { Get-KitValue $_ 'link' (Get-KitValue $_ 'linkedResourceType' '') }) -join ', ')" $Owners.Network "Use a dedicated, empty subnet unless that is this deployment's environment" }
                elseif ($ipCount) { Add-Check 'Network' "Subnet A ($appSubnetName) is dedicated" 'Fail' "not empty: $ipCount IP configurations (network interfaces or endpoints) use it" $Owners.Network 'Use a dedicated, empty subnet' }
                else { Add-Check 'Network' "Subnet A ($appSubnetName) is dedicated" 'Pass' 'empty' }
                if (-not $ours.Count -and $maskA -gt 0) {
                    $usable = [int][Math]::Pow(2, 32 - $maskA) - 5 - $ipCount
                    if ($usable -ge 16) { Add-Check 'Network' "Subnet A ($appSubnetName) free addresses" 'Pass' "$usable usable" }
                    else { Add-Check 'Network' "Subnet A ($appSubnetName) free addresses" 'Fail' "$usable usable, 16 or more needed" $Owners.Network 'Use a larger or emptier subnet' }
                }
                $routeTable = [string](Get-KitValue $subnetA 'routeTable.id' '')
                $securityGroup = [string](Get-KitValue $subnetA 'networkSecurityGroup.id' '')
                Add-Check 'Network' "Subnet A ($appSubnetName) outbound" 'Pass' "route table $(if ($routeTable) { ($routeTable -split '/')[-1] } else { 'none' }); NSG $(if ($securityGroup) { ($securityGroup -split '/')[-1] } else { 'none' }) (the firewall must allow Deployment/README.md's outbound list)"
            }

            $peSubnetName = $p.Network.PrivateEndpointSubnetName
            $endpointAddresses = 5 + [int]$p.Services.DeploySql + [int]$p.Services.CreateKeyVault + 2 * [int]$p.Network.PrivateRegistry
            $subnetB = Invoke-AzJson @('network', 'vnet', 'subnet', 'show', '--resource-group', $vnetGroup, '--vnet-name', $vnetName, '--name', $peSubnetName, '--subscription', $subscriptionId)
            if (-not $subnetB) {
                Add-Check 'Network' "Subnet B ($peSubnetName)" 'Warn' "not found: the deployment creates it as a /27 on the VNet's last free /27" $Owners.Network 'Create it first as a /26 (recommended), with your NSG and route table'
            } else {
                $prefixB = Get-SubnetPrefix $subnetB
                $maskB = if ($prefixB -match '/(\d+)$') { [int]$Matches[1] } else { 32 }
                $delegationsB = @(@(Get-KitValue $subnetB 'delegations' @()) | ForEach-Object { [string](Get-KitValue $_ 'serviceName' '') })
                if ($delegationsB.Count) { Add-Check 'Network' "Subnet B ($peSubnetName) delegation" 'Fail' "delegated to $($delegationsB -join ', ')" $Owners.Network 'Private endpoints need a subnet without delegation' }
                $configs = @(@(Get-KitValue $subnetB 'ipConfigurations' @()) | ForEach-Object { [string](Get-KitValue $_ 'id' '') })
                $oursB = @($configs | Where-Object { $_ -match "/resourceGroups/$([regex]::Escape($resourceGroup))/" })
                $freeB = [int][Math]::Pow(2, 32 - $maskB) - 5 - $configs.Count + $oursB.Count
                $recommended = if ($maskB -gt 26) { ' (/26 recommended)' } else { '' }
                if ($freeB -ge $endpointAddresses) { Add-Check 'Network' "Subnet B ($peSubnetName) has room for the private endpoints" 'Pass' "$($prefixB): $freeB free addresses, $endpointAddresses needed$recommended" }
                else { Add-Check 'Network' "Subnet B ($peSubnetName) has room for the private endpoints" 'Fail' "$($prefixB): $freeB free addresses, $endpointAddresses needed" $Owners.Network 'Use a larger subnet (/26 recommended)' }
                $policies = [string](Get-KitValue $subnetB 'privateEndpointNetworkPolicies' 'Disabled')
                if ($policies -eq 'Disabled') { Add-Check 'Network' "Subnet B ($peSubnetName) network policies" 'Pass' 'Disabled' }
                else { Add-Check 'Network' "Subnet B ($peSubnetName) network policies" 'Warn' "$($policies): the subnet's NSG and route table apply to the private endpoints" $Owners.Network 'Fine when intended; otherwise set the private endpoint network policies to Disabled' }
            }

            $dnsServers = @(Get-KitValue $vnet 'dhcpOptions.dnsServers' @())
            if ($dnsServers.Count) {
                if ($p.Network.LinkPrivateDnsZonesToVNet) { Add-Check 'Network' 'VNet DNS servers' 'Warn' "custom ($($dnsServers -join ', ')): names resolve through those servers, so linking the zones to this VNet doesn't help" $Owners.Network 'Set Network.LinkPrivateDnsZonesToVNet = $false and make the hub''s resolver answer the privatelink zones' }
                else { Add-Check 'Network' 'VNet DNS servers' 'Pass' "custom ($($dnsServers -join ', ')): the hub resolves the privatelink zones" }
            } elseif ($p.Network.LinkPrivateDnsZonesToVNet) {
                Add-Check 'Network' 'VNet DNS servers' 'Pass' 'Azure-provided: the deployment links the privatelink zones to this VNet'
            } elseif ($vnetId -and $p.Network.DnsResolverVNetId -and $p.Network.DnsResolverVNetId -ieq $vnetId) {
                Add-Check 'Network' 'VNet DNS servers' 'Pass' 'Azure-provided: this VNet is Network.DnsResolverVNetId, so the deployment links the zones to it'
            } else {
                Add-Check 'Network' 'VNet DNS servers' 'Warn' 'Azure-provided, and LinkPrivateDnsZonesToVNet is $false: the privatelink zones resolve here only when they are linked to this VNet' $Owners.Network 'Set Network.LinkPrivateDnsZonesToVNet = $true, or point the VNet at the hub''s DNS'
            }
        }
    }

    # ---- Private DNS zones ---------------------------------------------------------------------------------------
    Write-KitStep 'Private DNS zones'
    if (-not $private) {
        Add-Check 'DNS zones' 'privatelink zones' 'Skip' 'Network.Mode is Public'
    } else {
        $zoneScope = Get-WorkforceDnsZoneScope -Parameters $p
        $zoneGroupExists = Invoke-AzJson @('group', 'exists', '--name', $zoneScope.ResourceGroupName, '--subscription', $zoneScope.SubscriptionId)
        if (-not (Test-KitAzOk)) {
            Add-Check 'DNS zones' "Resource group $($zoneScope.ResourceGroupName)" 'Fail' "subscription $($zoneScope.SubscriptionId) can't be read ($(Get-KitAzError))" $Owners.Network "Give $userName Private DNS Zone Contributor on $($zoneScope.ResourceGroupName) in that subscription"
        } elseif (-not $zoneGroupExists) {
            Add-Check 'DNS zones' "Resource group $($zoneScope.ResourceGroupName)" 'Fail' "not found in subscription $($zoneScope.SubscriptionId)" $Owners.Network 'Check Network.PrivateDnsZoneSubscriptionId and Network.PrivateDnsZoneResourceGroupName'
        } else {
            $existingZones = @(@(Invoke-AzJson @('network', 'private-dns', 'zone', 'list', '--resource-group', $zoneScope.ResourceGroupName, '--subscription', $zoneScope.SubscriptionId)) | ForEach-Object { [string]$_['name'] })
            foreach ($zone in @(Get-WorkforceDnsZones -Parameters $p)) {
                if ($zone -notin $existingZones) {
                    Add-Check 'DNS zones' $zone 'Warn' "missing in $($zoneScope.ResourceGroupName): the deployment creates it there" $Owners.Dns 'Fine when the engineer may (Private DNS Zone Contributor); otherwise the DNS team creates it, with its resolution for the VNet'
                    continue
                }
                $zoneLinks = @(Invoke-AzJson @('network', 'private-dns', 'link', 'vnet', 'list', '--resource-group', $zoneScope.ResourceGroupName, '--zone-name', $zone, '--subscription', $zoneScope.SubscriptionId))
                $linked = [bool]($vnetId -and @($zoneLinks | Where-Object { [string](Get-KitValue $_ 'virtualNetwork.id' '') -eq $vnetId }).Count)
                $detail = if ($linked) { "exists, linked to $($p.Network.VNetName)" } elseif ($p.Network.LinkPrivateDnsZonesToVNet) { "exists; the deployment links it to $($p.Network.VNetName)" } else { "exists, not linked to $($p.Network.VNetName): resolved through the hub ($($zoneLinks.Count) links)" }
                Add-Check 'DNS zones' $zone 'Pass' $detail
            }
        }
        if ($p.Network.DnsResolverVNetId) {
            $resolver = Invoke-AzJson @('resource', 'show', '--ids', $p.Network.DnsResolverVNetId)
            if ($resolver) { Add-Check 'DNS zones' "DNS resolver's VNet $($resolver['name'])" 'Pass' "in $($resolver['location']): the deployment links its zones, and the environment's, to it" }
            else { Add-Check 'DNS zones' "DNS resolver's VNet" 'Fail' "not found ($(Get-KitAzError))" $Owners.Network "Check Network.DnsResolverVNetId and the engineer's access to it (Reader at least), or set '' and the network team links the environment's zone after the deployment" }
        } elseif ($p.Network.Ingress -eq 'Internal' -and -not $p.Network.LinkPrivateDnsZonesToVNet) {
            Add-Check 'DNS zones' "DNS resolver's VNet" 'Warn' 'not given: nothing links the environment''s own zone to your resolver' $Owners.Network "Set Network.DnsResolverVNetId, or the network team links the environment's zone after the deployment (its next steps give the command)"
        }
    }

    # ---- Azure AI Services ---------------------------------------------------------------------------------------
    $aiLocation = $p.Azure.AiLocation
    $type = $p.AI.DeploymentType
    Write-KitStep "Azure AI Services in $aiLocation"
    $models = @(Invoke-AzJson @('cognitiveservices', 'model', 'list', '--location', $aiLocation, '--subscription', $subscriptionId))
    $modelsRead = Test-KitAzOk
    $modelsError = Get-KitAzError
    $usages = @(Invoke-AzJson @('cognitiveservices', 'usage', 'list', '--location', $aiLocation, '--subscription', $subscriptionId))
    $usagesRead = Test-KitAzOk
    $usagesError = Get-KitAzError
    $aiName = [string](Get-KitValue $state 'Outputs.AI_SERVICES_NAME' $p.Names.AIServices)
    $existingDeployments = @()
    if ($aiName -and $resourceGroupExists) {
        $existingDeployments = @(Invoke-AzJson @('cognitiveservices', 'account', 'deployment', 'list', '--resource-group', $resourceGroup, '--name', $aiName, '--subscription', $subscriptionId))
        if (-not (Test-KitAzOk)) { $existingDeployments = @() }
    }
    $wantedModels = @(
        [pscustomobject]@{ Label = 'Chat model'; Name = $p.AI.ChatModel; Version = $p.AI.ChatModelVersion; Capacity = [int]$p.AI.ChatCapacity; Key = 'AI.ChatCapacity' }
        [pscustomobject]@{ Label = 'Embeddings model'; Name = $p.AI.EmbeddingModel; Version = $p.AI.EmbeddingModelVersion; Capacity = [int]$p.AI.EmbeddingCapacity; Key = 'AI.EmbeddingCapacity' }
    )
    # The models an existing resource serves are not created here, so they need no quota here.
    if ($p.AI.ExistingResourceId) {
        $wantedModels = @($wantedModels | Where-Object { $_.Label -ne 'Chat model' -and -not ($_.Label -eq 'Embeddings model' -and $p.AI.ExistingEmbeddingDeployment) })
        if (-not $wantedModels.Count) { Add-Check 'AI' 'Models created here' 'Skip' "both come from the existing resource $(($p.AI.ExistingResourceId -split '/')[-1])" }
    }
    foreach ($model in $wantedModels) {
        $title = "$($model.Label) $($model.Name)$(if ($model.Version) { " $($model.Version)" }) as $type"
        $usageName = "OpenAI.$type.$($model.Name)"
        if (-not $modelsRead) {
            Add-Check 'AI' $title 'Warn' "the models can't be listed ($modelsError)" $Owners.Azure "az cognitiveservices model list -l $aiLocation -o table"
        } else {
            $entries = @($models | Where-Object { [string](Get-KitValue $_ 'model.name' '') -eq $model.Name -and [string](Get-KitValue $_ 'model.format' '') -eq 'OpenAI' })
            $preferred = @($entries | Where-Object { [string](Get-KitValue $_ 'kind' '') -eq 'AIServices' })
            if ($preferred.Count) { $entries = $preferred }
            if ($model.Version) { $entries = @($entries | Where-Object { [string](Get-KitValue $_ 'model.version' '') -eq $model.Version }) }
            $withType = @($entries | Where-Object { @(@(Get-KitValue $_ 'model.skus' @()) | ForEach-Object { [string](Get-KitValue $_ 'name' '') }) -contains $type })
            if (-not $entries.Count) {
                Add-Check 'AI' $title 'Fail' "not offered in $aiLocation" $Owners.Azure "Choose a model and version offered there (az cognitiveservices model list -l $aiLocation -o table), or another Azure.AiLocation"
            } elseif (-not $withType.Count) {
                $offered = @($entries | ForEach-Object { @(Get-KitValue $_ 'model.skus' @()) | ForEach-Object { [string](Get-KitValue $_ 'name' '') } } | Select-Object -Unique)
                Add-Check 'AI' $title 'Fail' "offered in $aiLocation as $($offered -join ', ') only" $Owners.Azure 'Set AI.DeploymentType to one of them, or choose another Azure.AiLocation'
            } else {
                $chosen = @($withType | Where-Object { Get-KitValue $_ 'model.isDefaultVersion' $false }) | Select-Object -First 1
                if (-not $chosen) { $chosen = $withType[0] }
                $sku = @(Get-KitValue $chosen 'model.skus' @()) | Where-Object { [string](Get-KitValue $_ 'name' '') -eq $type } | Select-Object -First 1
                $usageName = [string](Get-KitValue $sku 'usageName' $usageName)
                $detail = "version $(Get-KitValue $chosen 'model.version' '?')$(if (-not $model.Version) { ' (the default)' })"
                $retires = Get-KitValue $chosen 'model.deprecation.inference' $null
                $retiresAt = $null
                if ($retires) { try { $retiresAt = [DateTimeOffset]$retires } catch { $retiresAt = $null } }
                if ($retiresAt -and $retiresAt -lt [DateTimeOffset]::UtcNow.AddDays(90)) {
                    Add-Check 'AI' $title 'Warn' "$detail retires on $($retiresAt.ToString('yyyy-MM-dd'))" $Owners.Azure 'Choose a newer version (AI.ChatModelVersion or AI.EmbeddingModelVersion)'
                } else {
                    Add-Check 'AI' $title 'Pass' $detail
                }
            }
        }
        $quotaTitle = "Quota $usageName for $($model.Capacity)K tokens per minute"
        if (-not $usagesRead) {
            Add-Check 'AI' $quotaTitle 'Warn' "the quota can't be read ($usagesError)" $Owners.Azure "Check it in Azure AI Foundry, Quotas, or: az cognitiveservices usage list -l $aiLocation -o table"
            continue
        }
        $usage = @($usages | Where-Object { [string](Get-KitValue $_ 'name.value' '') -eq $usageName }) | Select-Object -First 1
        if (-not $usage) {
            if ($providerStates.ContainsKey('Microsoft.CognitiveServices') -and $providerStates['Microsoft.CognitiveServices'] -ne 'Registered') {
                Add-Check 'AI' $quotaTitle 'Warn' "not shown until Microsoft.CognitiveServices is registered (the deployment registers it)" $Owners.Azure "Register it now to see the quota: az provider register --namespace Microsoft.CognitiveServices --subscription $subscriptionId --wait; then run this again"
            } else {
                Add-Check 'AI' $quotaTitle 'Warn' "no quota entry for this subscription in $aiLocation" $Owners.Azure "Check Azure AI Foundry, Quotas, for $type $($model.Name) in $aiLocation; request quota at https://aka.ms/oai/stuquotarequest"
            }
            continue
        }
        $limit = [double](Get-KitValue $usage 'limit' 0)
        $inUse = [double](Get-KitValue $usage 'currentValue' 0)
        $ourCapacity = [double](@($existingDeployments | Where-Object { [string](Get-KitValue $_ 'name' '') -eq $model.Name -and [string](Get-KitValue $_ 'sku.name' '') -eq $type } | ForEach-Object { [double](Get-KitValue $_ 'sku.capacity' 0) }) | Measure-Object -Sum).Sum
        $available = $limit - $inUse + $ourCapacity
        $usageDetail = "$($available)K available (limit $limit, in use $inUse$(if ($ourCapacity) { ", $ourCapacity of it this deployment's" }))"
        if ($available -ge $model.Capacity) { Add-Check 'AI' $quotaTitle 'Pass' $usageDetail }
        else { Add-Check 'AI' $quotaTitle 'Fail' $usageDetail $Owners.Azure "Request quota at https://aka.ms/oai/stuquotarequest (Azure AI Foundry, Quotas), or lower $($model.Key)" }
    }
    $voiceLiveRegions = @('swedencentral', 'francecentral', 'eastus2', 'westus2', 'centralindia', 'southeastasia', 'japaneast')
    if ($aiLocation -in $voiceLiveRegions) { Add-Check 'AI' "Voice Live in $aiLocation" 'Pass' $p.AI.VoiceModel }
    else { Add-Check 'AI' "Voice Live in $aiLocation" 'Warn' "not one of Voice Live's regions ($($voiceLiveRegions -join ', '))" $Owners.Azure 'Set Azure.AiLocation to a Voice Live region (calls need its realtime models)' }

    # ---- An existing resource for the models (for example provisioned throughput) -------------------------------
    if ($p.AI.ExistingResourceId) {
        $existingId = $p.AI.ExistingResourceId
        $existingName = ($existingId -split '/')[-1]
        Write-KitStep "The existing AI resource $existingName"
        $existingAccount = Invoke-AzRest -Url "$($existingId)?api-version=2024-10-01"
        if (-not $existingAccount) {
            Add-Check 'AI' "The AI resource $existingName" 'Fail' "can't be read ($(Get-KitAzError))" $Owners.Azure "Check AI.ExistingResourceId, and give $userName Reader on the resource"
        } else {
            $existingKind = [string](Get-KitValue $existingAccount 'kind' '')
            $existingEndpoint = [string](Get-KitValue $existingAccount 'properties.endpoint' '')
            if ($existingKind -notin 'OpenAI', 'AIServices') {
                Add-Check 'AI' "The AI resource $existingName" 'Fail' "a '$existingKind' resource" $Owners.Azure 'Give an Azure OpenAI (kind OpenAI) or Azure AI Foundry (kind AIServices) resource'
            } else {
                Add-Check 'AI' "The AI resource $existingName" 'Pass' "$existingKind in $(Get-KitValue $existingAccount 'location' ''): $existingEndpoint"
            }
            $wantedDeployments = @(@{ Label = 'Chat deployment'; Name = $p.AI.ExistingChatDeployment; Key = 'AI.ExistingChatDeployment' })
            if ($p.AI.ExistingEmbeddingDeployment) { $wantedDeployments += @{ Label = 'Embeddings deployment'; Name = $p.AI.ExistingEmbeddingDeployment; Key = 'AI.ExistingEmbeddingDeployment' } }
            foreach ($wanted in $wantedDeployments) {
                $title = "$($wanted.Label) $($wanted.Name)"
                $deployment = Invoke-AzRest -Url "$existingId/deployments/$($wanted.Name)?api-version=2024-10-01"
                if (-not $deployment) { Add-Check 'AI' $title 'Fail' "not on $existingName ($(Get-KitAzError))" $Owners.Azure "Check $($wanted.Key): the deployment's name on that resource (Azure AI Foundry, Deployments)"; continue }
                $modelName = [string](Get-KitValue $deployment 'properties.model.name' '')
                $skuName = [string](Get-KitValue $deployment 'sku.name' '')
                $skuCapacity = Get-KitValue $deployment 'sku.capacity' ''
                $detail = "$modelName $(Get-KitValue $deployment 'properties.model.version' ''), $skuName $(if ($skuName -match 'Provisioned') { "$skuCapacity PTU" } else { "${skuCapacity}K tokens per minute" })"
                # The knowledge index has 1536 dimensions: only these two embeddings models fit it.
                if ($wanted.Label -eq 'Embeddings deployment' -and $modelName -notin 'text-embedding-3-small', 'text-embedding-ada-002') {
                    Add-Check 'AI' $title 'Fail' "$detail (the knowledge index needs 1536 dimensions)" $Owners.Engineer "Name a text-embedding-3-small or text-embedding-ada-002 deployment, or set AI.ExistingEmbeddingDeployment = '' (the deployment creates text-embedding-3-small)"
                } else {
                    Add-Check 'AI' $title 'Pass' $detail
                }
            }
            # The app reaches the models from the VNet: inside the network (this machine, the jump host) the endpoint's
            # name must resolve to its private endpoint.
            $existingHost = if ($existingEndpoint) { ([Uri]$existingEndpoint).Host } else { '' }
            $resolved = @()
            if ($existingHost) {
                try {
                    $lookup = [System.Net.Dns]::GetHostAddressesAsync($existingHost)
                    if ($lookup.Wait(10000)) { $resolved = @($lookup.Result | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | ForEach-Object { $_.IPAddressToString }) }
                } catch { $resolved = @() }
            }
            $privateAddress = @($resolved | Where-Object { $_ -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' })
            $publicAccess = [string](Get-KitValue $existingAccount 'properties.publicNetworkAccess' 'Enabled')
            $title = "From here: $existingHost resolves privately"
            if ($privateAddress.Count) { Add-Check 'AI' $title 'Pass' "$($privateAddress -join ', ') (its private endpoint)" }
            elseif ($publicAccess -eq 'Disabled') {
                Add-Check 'AI' $title 'Fail' "$(if ($resolved.Count) { "a public address ($($resolved -join ', '))" } else { 'not resolved' }), and its public network access is off: the app can't reach it" $Owners.Network "Give the resource a private endpoint the app's VNet reaches, with its record in the hub's privatelink zone (privatelink.openai.azure.com, or privatelink.cognitiveservices.azure.com for Foundry); run this on the jump host"
            } else {
                Add-Check 'AI' $title 'Warn' "$(if ($resolved.Count) { "a public address ($($resolved -join ', '))" } else { 'not resolved' }): the app would reach it over the internet" $Owners.Network 'For a private deployment, give it a private endpoint and turn its public network access off; run this on the jump host'
            }
        }
    }

    # ---- Azure SQL and AI Search's regions ----------------------------------------------------------------------
    if ($p.Services.DeploySql) {
        $sqlRegion = if ($p.Azure.SqlLocation) { $p.Azure.SqlLocation } else { $p.Azure.Location }
        Write-KitStep "Azure SQL in $sqlRegion"
        # The location's capabilities say when the region doesn't let this subscription create Azure SQL (status Visible, with why).
        $capabilities = Invoke-AzRest -Url "/subscriptions/$subscriptionId/providers/Microsoft.Sql/locations/$sqlRegion/capabilities?api-version=2021-11-01"
        $sqlStatus = [string](Get-KitValue $capabilities 'status' '')
        $sqlReason = [string](Get-KitValue $capabilities 'reason' '')
        if (-not $capabilities) {
            Add-Check 'Data' "Azure SQL in $sqlRegion" 'Warn' "its availability can't be read ($(Get-KitAzError))" $Owners.Azure "Check that the subscription may create Azure SQL in $sqlRegion"
        } elseif ($sqlStatus -in 'Available', 'Default') {
            Add-Check 'Data' "Azure SQL in $sqlRegion" 'Pass' 'the subscription may create it there'
        } else {
            $fallback = if ($sqlRegion -ne 'swedencentral') { " Or set Azure.SqlLocation = 'swedencentral' (its private endpoint stays in $($p.Azure.Location))" } else { '' }
            Add-Check 'Data' "Azure SQL in $sqlRegion" 'Fail' "$sqlStatus$(if ($sqlReason) { ": $sqlReason" })" $Owners.Azure "Ask Microsoft support (a request of type Service and subscription limits) to allow Azure SQL Database in $sqlRegion for this subscription.$fallback"
        }
    }
    $searchRegion = if ($p.Azure.SearchLocation) { $p.Azure.SearchLocation } else { $p.Azure.Location }
    Add-Check 'Data' "Azure AI Search in $searchRegion" 'Skip' "a region's capacity can't be checked ahead; if the deployment reports ResourcesForSkuUnavailable, set Azure.SearchLocation (for example 'swedencentral') and run it again"

    # ---- Names ---------------------------------------------------------------------------------------------------
    Write-KitStep 'Names'
    $inGroup = if ($resourceGroupExists) { @(Invoke-AzJson @('resource', 'list', '--resource-group', $resourceGroup, '--subscription', $subscriptionId)) } else { @() }
    $nameChecks = @(
        @{ Label = 'Container registry'; Key = 'ContainerRegistry'; Type = 'Microsoft.ContainerRegistry/registries' }
        @{ Label = 'Storage account'; Key = 'StorageAccount'; Type = 'Microsoft.Storage/storageAccounts' }
        @{ Label = 'Key Vault'; Key = 'KeyVault'; Type = 'Microsoft.KeyVault/vaults' }
        @{ Label = 'Azure AI Services'; Key = 'AIServices'; Type = 'Microsoft.CognitiveServices/accounts' }
        @{ Label = 'Azure AI Search'; Key = 'SearchService'; Type = 'Microsoft.Search/searchServices' }
        @{ Label = 'Azure SQL server'; Key = 'SqlServer'; Type = 'Microsoft.Sql/servers' }
        @{ Label = 'Communication Services'; Key = 'CommunicationService'; Type = 'Microsoft.Communication/communicationServices' }
        @{ Label = 'Data share storage account'; Key = 'FileStorageAccount'; Type = 'Microsoft.Storage/storageAccounts' }
        @{ Label = 'Fabric capacity'; Key = 'FabricCapacity'; Type = 'Microsoft.Fabric/capacities' }
    )
    foreach ($nameCheck in $nameChecks) {
        $name = [string]$p.Names[$nameCheck.Key]
        $label = "$($nameCheck.Label) name"
        $exists = [bool](@($inGroup | Where-Object { [string]$_['name'] -eq $name -and [string]$_['type'] -eq $nameCheck.Type }).Count)
        if ($nameCheck.Key -eq 'SqlServer' -and -not $p.Services.DeploySql) { Add-Check 'Names' $label 'Skip' 'Services.DeploySql is $false'; continue }
        if ($nameCheck.Key -eq 'FabricCapacity' -and -not $p.Services.FabricCapacity) { Add-Check 'Names' $label 'Skip' 'Services.FabricCapacity is $false'; continue }
        if ($nameCheck.Key -eq 'KeyVault' -and -not $p.Services.CreateKeyVault) {
            if (-not $name) { Add-Check 'Names' $label 'Skip' 'no Key Vault (Services.CreateKeyVault is $false)' }
            elseif ($exists) { Add-Check 'Names' $label 'Pass' "$name exists in $resourceGroup (the app's identity gets Key Vault Secrets Officer on it)" }
            else { Add-Check 'Names' $label 'Fail' "$name is not in $resourceGroup" $Owners.Azure 'Create the vault in the resource group first, or set Services.CreateKeyVault = $true' }
            continue
        }
        if (-not $name) { Add-Check 'Names' $label 'Skip' 'generated by the template (unique per subscription, resource group and region)'; continue }
        if ($exists) { Add-Check 'Names' $label 'Pass' "$name exists in $resourceGroup (a re-run)"; continue }
        $available = $null
        $reason = ''
        switch ($nameCheck.Key) {
            'ContainerRegistry' {
                $answer = Invoke-AzJson @('acr', 'check-name', '--name', $name, '--subscription', $subscriptionId)
                if ($answer) { $available = [bool](Get-KitValue $answer 'nameAvailable' $false); $reason = [string](Get-KitValue $answer 'message' '') }
            }
            { $_ -in 'StorageAccount', 'FileStorageAccount' } {
                $answer = Invoke-AzJson @('storage', 'account', 'check-name', '--name', $name, '--subscription', $subscriptionId)
                if ($answer) { $available = [bool](Get-KitValue $answer 'nameAvailable' $false); $reason = [string](Get-KitValue $answer 'message' '') }
            }
            'FabricCapacity' {
                $fabricRegion = (Get-WorkforceSize -Parameters $p).FabricLocation
                $answer = Invoke-AzRest -Method POST -Url "/subscriptions/$subscriptionId/providers/Microsoft.Fabric/locations/$fabricRegion/checkNameAvailability?api-version=2023-11-01" -Body @{ name = $name; type = 'Microsoft.Fabric/capacities' }
                if ($answer) { $available = [bool](Get-KitValue $answer 'nameAvailable' $false); $reason = [string](Get-KitValue $answer 'message' '') }
            }
            'KeyVault' {
                $answer = Invoke-AzRest -Method POST -Url "/subscriptions/$subscriptionId/providers/Microsoft.KeyVault/checkNameAvailability?api-version=2024-11-01" -Body @{ name = $name; type = 'Microsoft.KeyVault/vaults' }
                if ($answer) { $available = [bool](Get-KitValue $answer 'nameAvailable' $false); $reason = [string](Get-KitValue $answer 'message' '') }
                if ($available -eq $false) {
                    $deleted = @(Invoke-AzJson @('keyvault', 'list-deleted', '--subscription', $subscriptionId, '--resource-type', 'vault')) | Where-Object { [string]$_['name'] -eq $name } | Select-Object -First 1
                    if ($deleted) { $reason = "a deleted vault keeps the name until $(Get-KitValue $deleted 'properties.scheduledPurgeDate' '?') (purge protection): recover it (az keyvault recover --name $name) or choose another name" }
                }
            }
            'AIServices' {
                $answer = Invoke-AzRest -Method POST -Url "/subscriptions/$subscriptionId/providers/Microsoft.CognitiveServices/checkDomainAvailability?api-version=2024-10-01" -Body @{ subdomainName = $name; type = 'Microsoft.CognitiveServices/accounts'; kind = 'AIServices' }
                if ($answer) { $available = [bool](Get-KitValue $answer 'isSubdomainAvailable' $false); $reason = [string](Get-KitValue $answer 'reason' '') }
                if ($available -eq $false) {
                    $deleted = @(Invoke-AzJson @('cognitiveservices', 'account', 'list-deleted', '--subscription', $subscriptionId)) | Where-Object { [string]$_['name'] -eq $name } | Select-Object -First 1
                    if ($deleted) { $reason = "a deleted account keeps the name for 48 hours: purge it (az cognitiveservices account purge --location $($deleted['location']) --resource-group $(([string]$deleted['id'] -split '/')[8]) --name $name) or choose another name" }
                }
            }
            'SearchService' {
                $answer = Invoke-AzJson @('search', 'service', 'check-name-availability', '--name', $name, '--type', 'searchServices', '--subscription', $subscriptionId)
                if ($answer) { $available = [bool](Get-KitValue $answer 'nameAvailable' (Get-KitValue $answer 'isNameAvailable' $false)); $reason = [string](Get-KitValue $answer 'message' '') }
            }
            'SqlServer' {
                $answer = Invoke-AzRest -Method POST -Url "/subscriptions/$subscriptionId/providers/Microsoft.Sql/checkNameAvailability?api-version=2021-11-01" -Body @{ name = $name; type = 'Microsoft.Sql/servers' }
                if ($answer) { $available = [bool](Get-KitValue $answer 'available' $false); $reason = [string](Get-KitValue $answer 'message' '') }
            }
            'CommunicationService' {
                $answer = Invoke-AzRest -Method POST -Url "/subscriptions/$subscriptionId/providers/Microsoft.Communication/checkNameAvailability?api-version=2023-04-01" -Body @{ name = $name; type = 'Microsoft.Communication/CommunicationServices' }
                if ($answer) { $available = [bool](Get-KitValue $answer 'nameAvailable' $false); $reason = [string](Get-KitValue $answer 'message' '') }
            }
        }
        if ($null -eq $available) { Add-Check 'Names' $label 'Warn' "$name couldn't be checked ($(Get-KitAzError))" $Owners.Engineer 'The deployment fails if the name is taken: check it in the Azure portal' }
        elseif ($available) { Add-Check 'Names' $label 'Pass' "$name is available" }
        else { Add-Check 'Names' $label 'Fail' "$name is taken$(if ($reason) { ": $reason" })" $Owners.Engineer "Choose another Names.$($nameCheck.Key) (names of this kind are unique in Azure), or '' for a generated one" }
    }

    # ---- Capacity for the size ----------------------------------------------------------------------------------
    $size = Get-WorkforceSize -Parameters $p
    Write-KitStep "Capacity for the $($size.Profile) size"
    $deployed = { param([string] $Type) @($inGroup | Where-Object { ([string]$_['type']).ToLowerInvariant() -eq $Type.ToLowerInvariant() }).Count -gt 0 }
    # Container Apps, the data share and Azure SQL are zone-redundant: their regions need availability zones.
    $sqlRegion = if ($p.Azure.SqlLocation) { $p.Azure.SqlLocation } else { $p.Azure.Location }
    $locations = @(Invoke-AzJson @('account', 'list-locations'))
    $zonesRead = Test-KitAzOk
    $zonal = @($locations | Where-Object { @(Get-KitValue $_ 'availabilityZoneMappings' @()).Count -gt 0 } | ForEach-Object { [string](Get-KitValue $_ 'name' '') })
    foreach ($region in @($p.Azure.Location, $(if ($p.Services.DeploySql) { $sqlRegion })) | Where-Object { $_ } | Select-Object -Unique) {
        $title = "Availability zones in $region"
        if (-not $zonesRead) { Add-Check 'Capacity' $title 'Warn' "the regions can't be listed ($(Get-KitAzError))" $Owners.Azure 'Check that the region has availability zones (Container Apps, the data share and Azure SQL are zone-redundant)' }
        elseif ($region -in $zonal) { Add-Check 'Capacity' $title 'Pass' 'zone-redundant Container Apps, data share and Azure SQL' }
        else { Add-Check 'Capacity' $title 'Fail' 'the region has none, so the zone-redundant resources fail there' $Owners.Azure "Choose a region with availability zones (westeurope, swedencentral, ...)$(if ($region -eq $sqlRegion -and $region -ne $p.Azure.Location) { ' for Azure.SqlLocation' })" }
    }
    if ($p.Services.DeploySql) {
        $title = "Azure SQL Business Critical: $($size.SqlVCores) vCores in $sqlRegion"
        $usages = Invoke-AzRest -Url "/subscriptions/$subscriptionId/providers/Microsoft.Sql/locations/$sqlRegion/usages?api-version=2021-11-01"
        $quota = @(Get-KitValue $usages 'value' @()) | Where-Object { [string](Get-KitValue $_ 'name' '') -eq 'RegionalVCoreQuotaForSQLDBAndDW' } | Select-Object -First 1
        if (-not $quota) { Add-Check 'Capacity' $title 'Warn' "the quota can't be read ($(Get-KitAzError))" $Owners.Azure "Check it in the Azure portal: Quotas, Azure SQL Database, $sqlRegion" }
        else {
            $limit = [double](Get-KitValue $quota 'properties.limit' 0)
            $free = $limit - [double](Get-KitValue $quota 'properties.currentValue' 0)
            if ($free -ge $size.SqlVCores -or (& $deployed 'Microsoft.Sql/servers')) { Add-Check 'Capacity' $title 'Pass' "$free of $limit vCores free" }
            else { Add-Check 'Capacity' $title 'Fail' "$free of $limit vCores free" $Owners.Azure "Request more vCores (Azure portal: Quotas, Azure SQL Database, $sqlRegion), or set Azure.SqlLocation to a region with quota" }
        }
    }
    $searchRegion = if ($p.Azure.SearchLocation) { $p.Azure.SearchLocation } else { $p.Azure.Location }
    $title = "Azure AI Search: one S1 service ($($size.SearchReplicas) replicas) in $searchRegion"
    $usages = Invoke-AzRest -Url "/subscriptions/$subscriptionId/providers/Microsoft.Search/locations/$searchRegion/usages?api-version=2023-11-01"
    $quota = @(Get-KitValue $usages 'value' @()) | Where-Object { [string](Get-KitValue $_ 'name.value' '') -eq $size.SearchSku } | Select-Object -First 1
    if (-not $quota) { Add-Check 'Capacity' $title 'Warn' "the quota can't be read ($(Get-KitAzError))" $Owners.Azure "Check it in the Azure portal: Quotas, Azure AI Search, $searchRegion" }
    else {
        $limit = [double](Get-KitValue $quota 'limit' 0)
        $free = $limit - [double](Get-KitValue $quota 'currentValue' 0)
        if ($free -ge 1 -or (& $deployed 'Microsoft.Search/searchServices')) { Add-Check 'Capacity' $title 'Pass' "$free of $limit S1 services free" }
        else { Add-Check 'Capacity' $title 'Fail' "$free of $limit S1 services free" $Owners.Azure "Request an S1 quota increase (Azure portal: Quotas, Azure AI Search, $searchRegion), or set Azure.SearchLocation" }
    }
    # Container Apps' quota is per environment: General Purpose (D-series) cores for the two D16 nodes.
    $environmentName = [string](Get-KitValue $state 'Outputs.AZURE_CONTAINER_ENVIRONMENT_NAME' $p.Names.ContainerAppEnvironment)
    $title = "Container Apps: $($size.WorkloadNodes) dedicated $($size.WorkloadProfile) nodes ($($size.ContainerCores) General Purpose cores)"
    $environmentUsages = if ($environmentName -and (& $deployed 'Microsoft.App/managedEnvironments')) { @(Invoke-AzJson @('containerapp', 'env', 'list-usages', '--name', $environmentName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId)) } else { @() }
    $coreQuota = @($environmentUsages | Where-Object { [string](Get-KitValue $_ 'name.value' '') -eq 'ManagedEnvironmentGeneralPurposeCores' }) | Select-Object -First 1
    if ($coreQuota) {
        $limit = [double](Get-KitValue $coreQuota 'limit' 0)
        if ($limit -ge $size.ContainerCores) { Add-Check 'Capacity' $title 'Pass' "the environment's limit: $limit cores" }
        else { Add-Check 'Capacity' $title 'Fail' "the environment's limit: $limit cores" $Owners.Azure "Request $($size.ContainerCores) General Purpose cores on the environment's Quota page (Azure portal), then deploy again" }
    } else {
        Add-Check 'Capacity' $title 'Skip' "a new environment's quota shows once it exists; if the deployment stops with 'Maximum Allowed Cores exceeded', request $($size.ContainerCores) cores on its Quota page and deploy again"
    }
    if ($size.FabricCapacity) {
        $title = "Microsoft Fabric: $($size.FabricUnits) capacity units ($($size.FabricSku)) in $($size.FabricLocation)"
        $usages = Invoke-AzRest -Url "/subscriptions/$subscriptionId/providers/Microsoft.Fabric/locations/$($size.FabricLocation)/usages?api-version=2023-11-01"
        $quota = @(Get-KitValue $usages 'value' @()) | Where-Object { [string](Get-KitValue $_ 'name.value' '') -eq 'CapacityQuota' } | Select-Object -First 1
        if (-not $quota) {
            Add-Check 'Capacity' $title 'Warn' "the quota can't be read ($(Get-KitAzError)); it shows once Microsoft.Fabric is registered" $Owners.Azure "az provider register --namespace Microsoft.Fabric --subscription $subscriptionId --wait; then run this again"
        } else {
            $limit = [double](Get-KitValue $quota 'limit' 0)
            $free = $limit - [double](Get-KitValue $quota 'currentValue' 0)
            if ($free -ge $size.FabricUnits -or (& $deployed 'Microsoft.Fabric/capacities')) { Add-Check 'Capacity' $title 'Pass' "$free of $limit units free" }
            else { Add-Check 'Capacity' $title 'Fail' "$free of $limit units free" $Owners.Azure "Request Fabric capacity quota for $($size.FabricUnits) units in $($size.FabricLocation) (Azure portal: Quotas, Microsoft Fabric, or a support request), set Azure.FabricLocation to a region with quota, or set Services.FabricCapacity = `$false" }
        }
        # Fabric makes the first administrators the capacity's administrators: they must be people of this tenant.
        foreach ($admin in @(@($p.SignIn.GlobalAdmins) | Where-Object { $_ -match '@' })) {
            $user = Invoke-AzRest -Url "https://graph.microsoft.com/v1.0/users/$([uri]::EscapeDataString($admin))?`$select=id,userPrincipalName"
            if ($user) { Add-Check 'Capacity' "Fabric administrator $admin" 'Pass' 'a user of the tenant' }
            else { Add-Check 'Capacity' "Fabric administrator $admin" 'Fail' "not found in tenant $tenantId ($(Get-KitAzError))" $Owners.Entra "Use the person's sign-in name (user principal name) in SignIn.GlobalAdmins" }
        }
    }

    # ---- Sign-in app registration --------------------------------------------------------------------------------
    Write-KitStep 'Sign-in app registration'
    if ($p.SignIn.CreateAppRegistration) {
        $recorded = [string](Get-KitValue $state 'SignInClientId' '')
        $existingApp = if ($recorded) { Invoke-AzJson @('ad', 'app', 'show', '--id', $recorded) } else { $null }
        if ($existingApp) {
            Add-Check 'Sign-in app' "App registration '$($p.SignIn.AppRegistrationName)'" 'Pass' "created before: $recorded"
        } else {
            $sameName = @(@(Invoke-AzJson @('ad', 'app', 'list', '--display-name', $p.SignIn.AppRegistrationName)) | Where-Object { [string]$_['displayName'] -eq $p.SignIn.AppRegistrationName })
            if ($sameName.Count -gt 1) {
                Add-Check 'Sign-in app' "App registration '$($p.SignIn.AppRegistrationName)'" 'Fail' "$($sameName.Count) app registrations have that name" $Owners.Entra 'Set SignIn.ClientId to the right one with SignIn.CreateAppRegistration = $false, or choose another SignIn.AppRegistrationName'
            } elseif ($sameName.Count -eq 1) {
                Add-Check 'Sign-in app' "App registration '$($p.SignIn.AppRegistrationName)'" 'Pass' "exists ($($sameName[0]['appId'])): New-SignInAppRegistration.ps1 reuses it"
            } else {
                $roles = @()
                if ($userType -eq 'user') {
                    $memberOf = Invoke-AzRest -Url 'https://graph.microsoft.com/v1.0/me/transitiveMemberOf/microsoft.graph.directoryRole?$select=displayName'
                    $roles = @(@(Get-KitValue $memberOf 'value' @()) | ForEach-Object { [string](Get-KitValue $_ 'displayName' '') })
                }
                $adminRoles = @($roles | Where-Object { $_ -in 'Global Administrator', 'Application Administrator', 'Cloud Application Administrator' })
                $policy = Invoke-AzRest -Url 'https://graph.microsoft.com/v1.0/policies/authorizationPolicy'
                $usersMayCreate = [bool](Get-KitValue $policy 'defaultUserRolePermissions.allowedToCreateApps' $false)
                if ($adminRoles.Count) {
                    Add-Check 'Sign-in app' 'Who may create it' 'Pass' "$userName holds $($adminRoles -join ', ') (active)"
                } elseif ($usersMayCreate -or $roles -contains 'Application Developer') {
                    Add-Check 'Sign-in app' 'Who may create it' 'Warn' "$userName may create app registrations, but the organisation's consent for signing in needs an Application Administrator" $Owners.Entra 'An Application Administrator runs New-SignInAppRegistration.ps1 (or grants the consent afterwards: App registrations, API permissions, Grant admin consent)'
                } else {
                    Add-Check 'Sign-in app' 'Who may create it' 'Warn' "$userName holds no role that creates app registrations, and users may not" $Owners.Entra 'An Application Administrator runs New-SignInAppRegistration.ps1, or creates it (single tenant, ID tokens) and you set SignIn.ClientId with SignIn.CreateAppRegistration = $false'
                }
            }
        }
    } elseif ($p.SignIn.ClientId) {
        $givenApp = Invoke-AzJson @('ad', 'app', 'show', '--id', $p.SignIn.ClientId)
        if (-not $givenApp) { Add-Check 'Sign-in app' "App registration $($p.SignIn.ClientId)" 'Fail' "not found in tenant $tenantId ($(Get-KitAzError))" $Owners.Entra 'Check SignIn.ClientId with the Application Administrator' }
        elseif (Get-KitValue $givenApp 'web.implicitGrantSettings.enableIdTokenIssuance' $false) { Add-Check 'Sign-in app' "App registration $($p.SignIn.ClientId)" 'Pass' "$($givenApp['displayName']), ID tokens on" }
        else { Add-Check 'Sign-in app' "App registration $($p.SignIn.ClientId)" 'Warn' "$($givenApp['displayName']) doesn't issue ID tokens" $Owners.Entra "Turn ID tokens on (Authentication), or: az ad app update --id $($p.SignIn.ClientId) --enable-id-token-issuance true" }
    } else {
        Add-Check 'Sign-in app' 'App registration' 'Skip' 'no sign-in in front of the app'
    }

    # ---- Front Door and the certificate --------------------------------------------------------------------------
    Write-KitStep 'Front Door and the certificate'
    if ($p.Publishing.FrontDoor) {
        $cdn = if ($providerStates.ContainsKey('Microsoft.Cdn')) { $providerStates['Microsoft.Cdn'] } else { 'unknown' }
        if ($cdn -eq 'Registered') { Add-Check 'Front Door' 'Microsoft.Cdn registered' 'Pass' 'Registered' }
        elseif ($canRegister) { Add-Check 'Front Door' 'Microsoft.Cdn registered' 'Warn' "$cdn (Deploy-FrontDoor.ps1 registers it)" $Owners.Engineer 'Or register it ahead: az provider register --namespace Microsoft.Cdn --wait' }
        else { Add-Check 'Front Door' 'Microsoft.Cdn registered' 'Fail' "$cdn, and $userName may not register providers on the subscription" $Owners.Subscription "az provider register --namespace Microsoft.Cdn --subscription $subscriptionId --wait" }
    } else {
        Add-Check 'Front Door' 'Azure Front Door' 'Skip' 'Publishing.FrontDoor is $false'
    }
    $pfx = $p.Publishing.CertificatePfxPath
    $certificate = $null
    if (-not $hostName) {
        Add-Check 'Front Door' 'Certificate' 'Skip' 'no custom domain: Front Door uses its own name and certificate'
    } elseif (-not $pfx) {
        Add-Check 'Front Door' 'Certificate' 'Skip' 'no certificate file (Publishing.CertificatePfxPath): bind the host name yourself'
    } elseif (-not (Test-Path -LiteralPath $pfx -PathType Leaf)) {
        Add-Check 'Front Door' 'Certificate file' 'Fail' "$pfx not found on this machine" $Owners.Certificate 'Copy the .pfx (with its private key and chain) to that path on the jump host'
    } else {
        Add-Check 'Front Door' 'Certificate file' 'Pass' "$pfx ($([Math]::Round((Get-Item -LiteralPath $pfx).Length / 1KB, 1)) KB)"
        if (-not $PfxPassword) {
            Add-Check 'Front Door' 'Certificate contents' 'Skip' "not opened without -PfxPassword (the engineer runs: $self -PfxPassword (Read-Host -AsSecureString 'Certificate password'))"
        } else {
            try {
                $certificate = Read-KitPfx -Path $pfx -Password $PfxPassword
                $report = Get-KitCertificateReport -Certificate $certificate -HostName $hostName
                if ($report.HasPrivateKey) { Add-Check 'Front Door' 'Certificate private key' 'Pass' 'included' }
                else { Add-Check 'Front Door' 'Certificate private key' 'Fail' 'the .pfx has no private key' $Owners.Certificate 'Export the certificate with its private key' }
                if ($report.Covers) { Add-Check 'Front Door' "Certificate covers $hostName" 'Pass' ($report.Names -join ', ') }
                else { Add-Check 'Front Door' "Certificate covers $hostName" 'Fail' "it is for $($report.Names -join ', ')" $Owners.Certificate "Use a certificate for $hostName (or a wildcard of its domain)" }
                $until = $report.NotAfter.ToString('yyyy-MM-dd')
                if ($report.DaysLeft -lt 0) { Add-Check 'Front Door' 'Certificate validity' 'Fail' "expired on $until" $Owners.Certificate 'Renew it' }
                elseif ($report.DaysLeft -le 30) { Add-Check 'Front Door' 'Certificate validity' 'Warn' "expires on $until ($($report.DaysLeft) days)" $Owners.Certificate 'Renew it before the deployment, or plan its renewal (Set-WorkforceCustomDomain.ps1 with the new file)' }
                else { Add-Check 'Front Door' 'Certificate validity' 'Pass' "until $until ($($report.DaysLeft) days)" }
                if ($report.Trusted) { Add-Check 'Front Door' 'Certificate chain' 'Pass' "trusted (issued by $($report.Issuer))" }
                else { Add-Check 'Front Door' 'Certificate chain' 'Warn' "not trusted on this machine ($($report.ChainStatus))" $Owners.Certificate 'Use a certificate from a public CA, with its full chain in the .pfx: Front Door checks it on the private link' }
            } catch {
                Add-Check 'Front Door' 'Certificate password' 'Fail' $_.Exception.Message $Owners.Certificate 'Check the password (type it again) and the file'
            } finally {
                if ($certificate) { $certificate.Dispose() }
            }
        }
    }

    # ---- Azure Policy --------------------------------------------------------------------------------------------
    Write-KitStep 'Azure Policy (a hint from the assignments'' names, not an evaluation)'
    $policyScope = if ($resourceGroupExists) { $resourceGroupId } else { $subscriptionScope }
    $policyAssignments = @(Invoke-AzJson @('policy', 'assignment', 'list', '--scope', $policyScope, '--disable-scope-strict-match'))
    if (-not (Test-KitAzOk)) {
        Add-Check 'Policy' 'Policy assignments' 'Warn' "they can't be listed ($(Get-KitAzError))" $Owners.Governance 'Check the assignments on the resource group and the subscription for denied locations, public network access or SKUs'
    } else {
        $pattern = '(?i)location|region|public ?network|private ?(link|endpoint)|\bsku|deny|not allowed|allowed resource'
        $suspects = @($policyAssignments | Where-Object { ('{0} {1} {2}' -f (Get-KitValue $_ 'displayName' ''), (Get-KitValue $_ 'name' ''), (Get-KitValue $_ 'description' '')) -match $pattern -or [string](Get-KitValue $_ 'parameters.effect.value' '') -eq 'Deny' })
        if ($suspects.Count) {
            $names = @($suspects | Select-Object -First 8 | ForEach-Object { [string](Get-KitValue $_ 'displayName' (Get-KitValue $_ 'name' '')) })
            Add-Check 'Policy' 'Assignments that may deny' 'Warn' "$($suspects.Count) of $($policyAssignments.Count): $($names -join '; ')" $Owners.Governance "Check they allow $($p.Azure.Location), $aiLocation and global, Azure Front Door, the managed resource group Container Apps creates and the storage account's trusted-service access; or exempt $resourceGroup"
        } else {
            Add-Check 'Policy' 'Assignments that may deny' 'Pass' "$($policyAssignments.Count) assignments; none named after locations, public network access or SKUs"
        }
    }

    # ---- Log Analytics and the internal DNS zone -----------------------------------------------------------------
    Write-KitStep 'Log Analytics and the internal DNS zone'
    if ($p.Monitoring.LogAnalyticsWorkspaceId) {
        $workspace = Invoke-AzJson @('resource', 'show', '--ids', $p.Monitoring.LogAnalyticsWorkspaceId)
        if ($workspace) { Add-Check 'Logs' 'Log Analytics workspace' 'Pass' "$($workspace['name']) in $($workspace['location'])" }
        else { Add-Check 'Logs' 'Log Analytics workspace' 'Fail' "not found ($(Get-KitAzError))" $Owners.Azure "Check Monitoring.LogAnalyticsWorkspaceId and the engineer's access to it, or set '' to create one" }
    } else {
        Add-Check 'Logs' 'Log Analytics workspace' 'Skip' 'a new workspace is created'
    }
    if ($p.Publishing.InternalDnsZoneId) {
        $internal = Invoke-AzJson @('resource', 'show', '--ids', $p.Publishing.InternalDnsZoneId)
        if ($internal) { Add-Check 'Logs' 'Internal DNS zone' 'Pass' "$($internal['name'])" }
        else { Add-Check 'Logs' 'Internal DNS zone' 'Fail' "not found ($(Get-KitAzError))" $Owners.Dns "Check Publishing.InternalDnsZoneId, or '' and the DNS team adds the A record" }
    }
}

# ---- Report ------------------------------------------------------------------------------------------------------
$statePath = Get-KitStatePath -Parameters $p
$reportPath = Join-Path $statePath ('preflight-{0}.md' -f (Get-Date -Format 'yyyyMMdd-HHmm'))
Write-KitReport -Title "Preflight: $resourceGroup" -Path $reportPath -Header @(
    "Parameter file: $(Format-KitPathArgument $p.Meta.Path)",
    "Subscription $subscriptionId, resource group $resourceGroup ($($p.Azure.Location)); Azure AI Services in $($p.Azure.AiLocation)",
    "Signed in as: $(if ($userName) { $userName } else { 'nobody' })"
)
Set-KitStateStep -Parameters $p -Name 'preflight' -Result (Get-KitRunResult) -Detail (Format-KitPathArgument $reportPath) -State $state
$next = if ($p.SignIn.CreateAppRegistration -and -not (Get-KitValue $state 'SignInClientId' '')) {
    Get-KitScriptCommand -Name 'New-SignInAppRegistration' -Parameters $p -Arguments '-WhatIf'
} else {
    Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $p -Arguments '-Mode Plan'
}
exit (Complete-KitRun -Summary "Report: $(Format-KitPathArgument $reportPath)" -Next $next -NextOnFail "Fix each Fail with its owner (the report says who and how), then run this again: $self")
