<#
.SYNOPSIS
    Removes a deployment completely, so nothing it created is left to bill: after a test deployment, or to take one
    down. It never touches the network, the hub's privatelink DNS zones or Microsoft 365.

.DESCRIPTION
    Lists what it will remove, asks for the resource group's name to be typed (-Force skips that), then:
      1. Azure Backup: stops protecting the data share and deletes its copies, unregisters the storage account and
         deletes the vault. Azure Backup enforces soft delete: it keeps them 14 days, not billed, then purges them.
      2. Log Analytics: deletes the deployment's workspace permanently (no 14-day soft delete).
      3. Deletes the resource group: the app, the data and AI services, Front Door, the Fabric capacity, the backup vault
         and the private endpoints (10 to 30 minutes). A lock on the group or its resources stops it before anything
         is deleted: the lock's owner removes it first.
      4. Azure AI Services: purges the deleted account, so its name and its model quota are free at once.
      5. Azure SQL: deletes the database's long-term retention backups (weekly and monthly), which Azure keeps, and bills,
         after their server is deleted.
      6. The Container Apps environment's private DNS zone in the hub (that zone only: the privatelink zones are shared).
      7. The sign-in app registration, when the kit created it, also from the Microsoft Entra recycle bin.
    Then it lists what stays: the backup vault and its copies in soft delete for 14 days, not billed; a Key Vault with
    purge protection stays deleted, not billed, until its purge date (a new deployment with the same name recovers it or
    uses another name); an Exchange mailbox grant; the subnets.

.PARAMETER Path
    The parameter file. Default: Deployment/deployment.parameters.psd1.

.PARAMETER Force
    Don't ask for the resource group's name.

.PARAMETER KeepSignInApp
    Keep the sign-in app registration, to deploy again with it.

.PARAMETER WhatIf
    List what would be removed; change nothing.

.EXAMPLE
    ./Deployment/scripts/Remove-WorkforceDeployment.ps1 -WhatIf

.EXAMPLE
    ./Deployment/scripts/Remove-WorkforceDeployment.ps1
#>
#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $Path = (Join-Path (Split-Path -Parent $PSScriptRoot) 'deployment.parameters.psd1'),
    [switch] $Force,
    [switch] $KeepSignInApp,
    [switch] $WhatIf
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DeploymentKit.psm1') -Force

Start-KitRun -Title "Remove the deployment$(if ($WhatIf) { ' (what-if: nothing is changed)' })" -Detail (Format-KitPathArgument $Path)
$self = Get-KitScriptCommand -Name 'Remove-WorkforceDeployment' -Parameters @{ Meta = @{ Path = $Path } }
try {
    $p = Import-WorkforceParameters -Path $Path
} catch {
    foreach ($problem in @(Get-KitParameterProblems $_)) { Write-KitFail $problem }
    exit (Complete-KitRun -Failed -Summary 'The parameter file has problems' -Next (Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters @{ Meta = @{ Path = $Path } }))
}
$subscriptionId = $p.Azure.SubscriptionId
$resourceGroup = $p.Azure.ResourceGroupName
$scope = @('--resource-group', $resourceGroup, '--subscription', $subscriptionId)

Write-KitStep 'Azure sign-in'
if (-not (Assert-KitAzureContext -Parameters $p)) {
    exit (Complete-KitRun -Summary 'Not signed in to the right tenant and subscription' -Next "az login --tenant $($p.Azure.TenantId) (the engineer, in their own terminal), then: $self")
}
$state = Read-KitState -Parameters $p
$outputs = Get-KitValue $state 'Outputs' @{}

Write-KitStep 'What the deployment created'
$groupExists = [bool](Invoke-AzJson @('group', 'exists', '--name', $resourceGroup, '--subscription', $subscriptionId))
$resources = if ($groupExists) { @(Invoke-AzJson (@('resource', 'list', '--query', '[].{name:name, type:type, location:location}') + $scope) | Where-Object { $_ }) } else { @() }
function Get-Deployed([string] $Type) { @($resources | Where-Object { ([string](Get-KitValue $_ 'type' '')).ToLowerInvariant() -eq $Type.ToLowerInvariant() }) }
$vaults = @(Get-Deployed 'Microsoft.RecoveryServices/vaults')
$workspaces = @(Get-Deployed 'Microsoft.OperationalInsights/workspaces')
$aiAccounts = @(Get-Deployed 'Microsoft.CognitiveServices/accounts')
$sqlServers = @(Get-Deployed 'Microsoft.Sql/servers')
$keyVaults = @(Get-Deployed 'Microsoft.KeyVault/vaults' | ForEach-Object { [string](Get-KitValue $_ 'name' '') })
# The environment's own private DNS zone (its default domain), in the hub: from the outputs, or from the environment.
$domains = [System.Collections.Generic.List[string]]::new()
$known = [string](Get-KitValue $outputs 'CONTAINER_ENVIRONMENT_DEFAULT_DOMAIN' '')
if ($known) { $domains.Add($known.ToLowerInvariant()) }
foreach ($environment in @(Get-Deployed 'Microsoft.App/managedEnvironments')) {
    $shown = Invoke-AzJson (@('containerapp', 'env', 'show', '--name', ([string](Get-KitValue $environment 'name' '')), '--query', '{domain:properties.defaultDomain}') + $scope)
    $domain = ([string](Get-KitValue $shown 'domain' '')).ToLowerInvariant()
    if ($domain -and -not $domains.Contains($domain)) { $domains.Add($domain) }
}
$zoneScope = Get-WorkforceDnsZoneScope -Parameters $p
$zoneArguments = @('--subscription', $zoneScope.SubscriptionId, '--resource-group', $zoneScope.ResourceGroupName)
$domains = @($domains | Where-Object { Invoke-AzJson (@('network', 'private-dns', 'zone', 'show', '--name', $_, '--query', 'id') + $zoneArguments) })
# The sign-in app registration, only when the kit created it (not one it found, or one an administrator gave).
$signInClientId = [string](Get-KitValue $state 'SignInClientId' '')
$signInObjectId = [string](Get-KitValue $state 'SignInAppObjectId' '')
$signInName = [string](Get-KitValue $state 'SignInAppName' $p.SignIn.AppRegistrationName)
$signInCreated = [bool]($p.SignIn.CreateAppRegistration -and $signInClientId -and ([string](Get-KitValue $state 'Steps.signInApp.Detail' '')) -match '^created')
$removeSignIn = $signInCreated -and -not $KeepSignInApp -and [bool](Invoke-AzJson @('ad', 'app', 'show', '--id', $signInClientId, '--query', 'appId'))

if ($groupExists) {
    $types = @($resources | Group-Object { ([string](Get-KitValue $_ 'type' '')).Split('/')[-1] } | Sort-Object Count -Descending | ForEach-Object { "$($_.Count) $($_.Name)" })
    Write-KitInfo "Resource group $resourceGroup in subscription ${subscriptionId}: $($resources.Count) resources ($($types -join ', '))"
} else {
    Write-KitInfo "Resource group $resourceGroup isn't in subscription $subscriptionId (already removed)"
}
foreach ($domain in $domains) { Write-KitInfo "The environment's private DNS zone $domain, in $($zoneScope.ResourceGroupName)" }
if ($removeSignIn) { Write-KitInfo "The sign-in app registration '$signInName' ($signInClientId), created by the kit" }
elseif ($signInClientId -and -not $signInCreated) { Write-KitInfo "The sign-in app registration $signInClientId stays: the kit didn't create it" }
if (-not $groupExists -and -not $domains.Count -and -not $removeSignIn) {
    exit (Complete-KitRun -Summary 'Nothing to remove' -Next 'Nothing')
}
if ($WhatIf) {
    exit (Complete-KitRun -Summary 'What-if: the items above would be removed; nothing was changed' -Next $self)
}
if (-not $Force) {
    if (-not (Test-KitInteractive)) {
        Write-KitFail "Removing needs a confirmation: run it in your own terminal and type the resource group's name, or add -Force"
        exit (Complete-KitRun -Failed -Summary 'Not confirmed: nothing was removed' -Next "$self -Force")
    }
    $typed = Read-Host "  Type the resource group's name ($resourceGroup) to remove everything above"
    if ($typed -cne $resourceGroup) {
        Write-KitFail 'The name typed is not the resource group''s: nothing was removed'
        exit (Complete-KitRun -Failed -Summary 'Not confirmed: nothing was removed' -Next $self)
    }
}

if ($groupExists) {
    # A lock stops the deletion halfway: check before anything is deleted (the kit sets none, an organisation's policy may).
    $locks = @(Invoke-AzJson (@('lock', 'list') + $scope) | Where-Object { $_ })
    if ($locks.Count) {
        foreach ($lock in $locks) { Write-KitFail "Lock $(Get-KitValue $lock 'name' '') ($(Get-KitValue $lock 'level' '')) on $(([string](Get-KitValue $lock 'id' '')) -replace '/providers/Microsoft.Authorization/locks/.*', '')" }
        exit (Complete-KitRun -Failed -Summary 'Locks stop the deletion: nothing was removed' -Next "The lock's owner removes it (az lock delete --ids <lock ID>), then: $self")
    }

    # Azure Backup enforces soft delete (secure by default): it can't be turned off, and deleted backups, storage account
    # registrations and the vault itself are kept 14 days, not billed, then purged. A backup in progress doesn't stop it.
    foreach ($vault in @($vaults | ForEach-Object { [string](Get-KitValue $_ 'name' '') })) {
        Write-KitStep "Azure Backup: vault $vault"
        $items = @(Invoke-AzJson (@('backup', 'item', 'list', '--vault-name', $vault, '--backup-management-type', 'AzureStorage', '--workload-type', 'AzureFileShare') + $scope) | Where-Object { $_ })
        foreach ($item in $items) {
            $itemName = [string](Get-KitValue $item 'name' '')
            $friendly = [string](Get-KitValue $item 'properties.friendlyName' $itemName)
            if ([bool](Get-KitValue $item 'properties.isScheduledForDeferredDelete' $false)) { Write-KitOk "${friendly}: already deleted"; continue }
            $null = Invoke-AzJson (@('backup', 'protection', 'disable', '--delete-backup-data', 'true', '--yes', '--vault-name', $vault, '--container-name', ([string](Get-KitValue $item 'properties.containerName' '')), '--item-name', $itemName, '--backup-management-type', 'AzureStorage', '--workload-type', 'AzureFileShare') + $scope)
            if (Test-KitAzOk) { Write-KitOk "${friendly}: protection stopped, its copies deleted" } else { Write-KitFail "${friendly}: $(Get-KitAzError)" }
        }
        $containersQuery = @('backup', 'container', 'list', '--vault-name', $vault, '--backup-management-type', 'AzureStorage') + $scope
        foreach ($container in @(Invoke-AzJson $containersQuery | Where-Object { $_ -and [string](Get-KitValue $_ 'properties.registrationStatus' '') -ne 'SoftDeleted' })) {
            $containerName = [string](Get-KitValue $container 'name' '')
            $null = Invoke-AzJson (@('backup', 'container', 'unregister', '--vault-name', $vault, '--container-name', $containerName, '--backup-management-type', 'AzureStorage', '--yes') + $scope)
            # The call can end in an internal error although the registration was removed: the container's state says.
            $left = @(Invoke-AzJson $containersQuery | Where-Object { [string](Get-KitValue $_ 'name' '') -eq $containerName -and [string](Get-KitValue $_ 'properties.registrationStatus' '') -ne 'SoftDeleted' })
            if (-not $left.Count) { Write-KitOk "Storage account unregistered ($containerName)" } else { Write-KitWarn "${containerName}: $(Get-KitAzError)" }
        }
        $null = Invoke-AzJson (@('backup', 'vault', 'delete', '--name', $vault, '--yes') + $scope)
        if (Test-KitAzOk) { Write-KitOk 'Vault deleted: Azure Backup keeps it and the deleted copies 14 days, not billed, then purges them' } else { Write-KitWarn "Vault not deleted: $(Get-KitAzError) (the resource group's deletion tries again)" }
    }

    foreach ($workspace in @($workspaces | ForEach-Object { [string](Get-KitValue $_ 'name' '') })) {
        Write-KitStep "Log Analytics workspace $workspace"
        $null = Invoke-AzJson (@('monitor', 'log-analytics', 'workspace', 'delete', '--workspace-name', $workspace, '--force', 'true', '--yes') + $scope)
        if (Test-KitAzOk) { Write-KitOk 'Deleted permanently' } else { Write-KitWarn "$(Get-KitAzError) (the resource group's deletion keeps it 14 days, not billed)" }
    }

    Write-KitStep "Resource group $resourceGroup (10 to 30 minutes)"
    $null = Invoke-AzJson @('group', 'delete', '--name', $resourceGroup, '--subscription', $subscriptionId, '--yes')
    if (-not (Test-KitAzOk)) {
        Write-KitFail "Not deleted: $(Get-KitAzError)"
        exit (Complete-KitRun -Failed -Summary 'The resource group was not deleted' -Next "Read why in the Azure portal (the resource group, Deployments and Activity log), then: $self")
    }
    Write-KitOk 'Deleted, with every resource in it'

    foreach ($account in $aiAccounts) {
        $name = [string](Get-KitValue $account 'name' '')
        $location = [string](Get-KitValue $account 'location' '')
        Write-KitStep "Azure AI Services $name"
        $null = Invoke-AzJson @('cognitiveservices', 'account', 'purge', '--location', $location, '--resource-group', $resourceGroup, '--name', $name, '--subscription', $subscriptionId)
        if (Test-KitAzOk) { Write-KitOk 'Purged: its name and model quota are free' } else { Write-KitWarn "Not purged ($(Get-KitAzError)): it is purged automatically after 48 hours, not billed" }
    }

    # Long-term retention backups outlive their server, and are billed until they expire: delete them too.
    foreach ($server in $sqlServers) {
        $serverName = [string](Get-KitValue $server 'name' '')
        $location = [string](Get-KitValue $server 'location' '')
        Write-KitStep "Azure SQL long-term backups of $serverName"
        $backups = @(Invoke-AzJson @('sql', 'db', 'ltr-backup', 'list', '--location', $location, '--server', $serverName, '--subscription', $subscriptionId) | Where-Object { $_ })
        if (-not (Test-KitAzOk)) { Write-KitWarn "They can't be listed ($(Get-KitAzError)): check them with az sql db ltr-backup list --location $location --server $serverName"; continue }
        if (-not $backups.Count) { Write-KitOk 'None'; continue }
        $left = 0
        foreach ($backup in $backups) {
            $null = Invoke-AzJson @('sql', 'db', 'ltr-backup', 'delete', '--location', $location, '--server', $serverName, '--database', ([string](Get-KitValue $backup 'databaseName' '')), '--name', ([string](Get-KitValue $backup 'name' '')), '--subscription', $subscriptionId, '--yes')
            if (-not (Test-KitAzOk)) { $left++ }
        }
        if ($left) { Write-KitWarn "$left of $($backups.Count) not deleted ($(Get-KitAzError)): they are billed until they expire; delete them with az sql db ltr-backup delete" }
        else { Write-KitOk "$($backups.Count) deleted" }
    }
}

foreach ($domain in $domains) {
    Write-KitStep "The environment's private DNS zone $domain"
    foreach ($link in @(Invoke-AzJson (@('network', 'private-dns', 'link', 'vnet', 'list', '--zone-name', $domain) + $zoneArguments) | Where-Object { $_ })) {
        $null = Invoke-AzJson (@('network', 'private-dns', 'link', 'vnet', 'delete', '--zone-name', $domain, '--name', ([string](Get-KitValue $link 'name' '')), '--yes') + $zoneArguments)
    }
    $null = Invoke-AzJson (@('network', 'private-dns', 'zone', 'delete', '--name', $domain, '--yes') + $zoneArguments)
    if (Test-KitAzOk) { Write-KitOk "Deleted from $($zoneScope.ResourceGroupName), with its VNet links" } else { Write-KitWarn "Not deleted: $(Get-KitAzError) (the DNS team deletes it; it costs 0.50 USD a month)" }
}

if ($removeSignIn) {
    Write-KitStep "The sign-in app registration '$signInName'"
    $null = Invoke-AzJson @('ad', 'app', 'delete', '--id', $signInClientId)
    if (Test-KitAzOk) {
        $purged = if ($signInObjectId) { $null = Invoke-AzRest -Method DELETE -Url "https://graph.microsoft.com/v1.0/directory/deletedItems/$signInObjectId"; Test-KitAzOk } else { $false }
        # Its service principal goes to the recycle bin with it, a few seconds later.
        foreach ($attempt in 1..3) {
            $principals = @(Get-KitValue (Invoke-AzRest -Url "https://graph.microsoft.com/v1.0/directory/deletedItems/microsoft.graph.servicePrincipal?`$filter=appId eq '$signInClientId'") 'value' @() | Where-Object { $_ })
            foreach ($principal in $principals) { $null = Invoke-AzRest -Method DELETE -Url "https://graph.microsoft.com/v1.0/directory/deletedItems/$(Get-KitValue $principal 'id' '')" }
            if ($principals.Count) { break }
            Start-Sleep -Seconds 10
        }
        Write-KitOk "Deleted$(if ($purged) { ', and from the recycle bin' } else { ' (Microsoft Entra keeps it 30 days in its recycle bin)' })"
    } else {
        Write-KitWarn "Not deleted: $(Get-KitAzError) (an Application Administrator deletes it in App registrations)"
    }
}

Write-KitStep 'What stays'
foreach ($vault in @($vaults | ForEach-Object { [string](Get-KitValue $_ 'name' '') })) {
    Write-KitInfo "Backup vault ${vault}: in soft delete with its deleted copies for 14 days, not billed; Azure Backup then purges it"
}
$deletedVaults = @(Invoke-AzJson @('keyvault', 'list-deleted', '--subscription', $subscriptionId, '--resource-type', 'vault')) | Where-Object { [string](Get-KitValue $_ 'name' '') -in $keyVaults }
foreach ($vault in $deletedVaults) {
    $vaultName = [string](Get-KitValue $vault 'name' '')
    $purgeOn = ([string](Get-KitValue $vault 'properties.scheduledPurgeDate' '')) -replace 'T.*$', ''
    Write-KitInfo "Key Vault ${vaultName}: deleted with purge protection, not billed$(if ($purgeOn) { ", purged on $purgeOn" }); a new deployment recovers it (az keyvault recover --name $vaultName) or uses another Names.KeyVault"
}
if ($p.Grants.AgentsMailbox) {
    Write-KitInfo "The Exchange grant for $($p.Grants.AgentsMailbox): an Exchange administrator removes the identity's 'Application Mail.Send' and 'Application Mail.ReadWrite' role assignments (Remove-ManagementRoleAssignment) and its service principal (Remove-ServicePrincipal)"
}
if ($p.Network.Mode -eq 'Private') { Write-KitInfo "Subnets $($p.Network.AppSubnetName) and $($p.Network.PrivateEndpointSubnetName), the VNet and the hub's privatelink DNS zones: kept (the network team's)" }
Set-KitStateStep -Parameters $p -Name 'remove' -Result (Get-KitRunResult) -Detail "removed $resourceGroup" -State $state
exit (Complete-KitRun -Summary "The deployment in $resourceGroup is removed" -Next 'Nothing: Azure bills none of what stays')
