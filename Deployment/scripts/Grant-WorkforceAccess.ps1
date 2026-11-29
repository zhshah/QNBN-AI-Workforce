<#
.SYNOPSIS
    Grants the app's managed identity what only a directory or Exchange administrator can: reading the directory
    (Microsoft Graph) and sending from the agents' mailbox (Exchange). Both are outside Azure Resource Manager, so the
    deployment can't do them.

.DESCRIPTION
    1. Directory read (Grants.DirectoryRead): the Microsoft Graph application permissions User.Read.All and
       GroupMember.Read.All for the identity (Access management shows people, groups and their photos, and assigns
       roles to them). It checks what is already granted, then grants what is missing; that needs an active Privileged
       Role Administrator or Global Administrator role. When the signed-in account can't, it prints the exact command
       for one (scripts/graph-directory-grant.ps1, which signs them in separately).
    2. The agents' mailbox (Grants.AgentsMailbox): Exchange RBAC for Applications, "Application Mail.Send" and
       "Application Mail.ReadWrite", scoped to the administrative unit whose only member is that mailbox
       (Grants.MailboxAdministrativeUnitId). It checks the administrative unit and its members, then prints the exact
       command for an Exchange administrator (scripts/m365-mail-grant.ps1 with this deployment's values). With
       -RunMailboxGrant it runs it here instead: the engineer must be an Exchange administrator and have the
       ExchangeOnlineManagement module (the kit never installs modules).

    Safe to run again: it only adds what is missing. -WhatIf changes nothing.

.PARAMETER Path
    The parameter file. Default: Deployment/deployment.parameters.psd1.

.PARAMETER RunMailboxGrant
    Run the Exchange grant here (Connect-ExchangeOnline opens a sign-in window for an Exchange administrator).

.PARAMETER WhatIf
    Check and print what would be granted; change nothing.

.EXAMPLE
    ./Deployment/scripts/Grant-WorkforceAccess.ps1 -WhatIf

.EXAMPLE
    ./Deployment/scripts/Grant-WorkforceAccess.ps1
#>
#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $Path = (Join-Path (Split-Path -Parent $PSScriptRoot) 'deployment.parameters.psd1'),
    [switch] $RunMailboxGrant,
    [switch] $WhatIf
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DeploymentKit.psm1') -Force

$graph = 'https://graph.microsoft.com/v1.0'
$graphAppId = '00000003-0000-0000-c000-000000000000'
$directoryRoles = @('User.Read.All', 'GroupMember.Read.All')

Start-KitRun -Title "Grants for the app's identity$(if ($WhatIf) { ' (what-if: nothing is changed)' })" -Detail (Format-KitPathArgument $Path)
$self = Get-KitScriptCommand -Name 'Grant-WorkforceAccess' -Parameters @{ Meta = @{ Path = $Path } }
try {
    $parameters = Import-WorkforceParameters -Path $Path
} catch {
    foreach ($problem in @(Get-KitParameterProblems $_)) { Write-KitFail $problem }
    exit (Complete-KitRun -Failed -Summary 'The parameter file has problems' -Next (Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters @{ Meta = @{ Path = $Path } }))
}
$p = $parameters
$verify = Get-KitScriptCommand -Name 'Test-WorkforceDeployment' -Parameters $p

Write-KitStep 'Azure sign-in'
if (-not (Assert-KitAzureContext -Parameters $p)) {
    exit (Complete-KitRun -Summary 'Not signed in to the right tenant and subscription' -Next "az login --tenant $($p.Azure.TenantId) (the engineer, in their own terminal), then: $self")
}
$state = Read-KitState -Parameters $p

Write-KitStep "The app's managed identity"
$resolved = Resolve-KitOutputs -Parameters $p -State $state -Required @('MANAGED_IDENTITY_PRINCIPAL_ID', 'MANAGED_IDENTITY_CLIENT_ID')
if ($resolved.Missing.Count -gt 0) {
    Write-KitFail "The deployment's outputs aren't known ($($resolved.Missing -join ', ')): deploy the app first"
    exit (Complete-KitRun -Summary 'No deployment yet' -Next (Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $p -Arguments '-Mode Deploy'))
}
$outputs = $resolved.Outputs
$principalId = [string](Get-KitValue $outputs 'MANAGED_IDENTITY_PRINCIPAL_ID' '')
$clientId = [string](Get-KitValue $outputs 'MANAGED_IDENTITY_CLIENT_ID' '')
$identityName = [string](Get-KitValue $outputs 'MANAGED_IDENTITY_NAME' 'the app''s identity')
$console = [string](Get-KitValue $outputs 'SERVICE_WEB_URI' '')
$hostName = Get-WorkforcePublicHostName -Parameters $p
if ($hostName) { $console = "https://$hostName" }
Write-KitOk "$identityName (client ID $clientId, principal ID $principalId)"
$results = [ordered]@{}

Write-KitStep 'Directory read (Microsoft Graph: User.Read.All, GroupMember.Read.All)'
if (-not $p.Grants.DirectoryRead) {
    Write-KitSkip 'Grants.DirectoryRead is $false: Access management works from the people and groups the administrators type in'
    $results['DirectoryRead'] = 'off'
} else {
    $graphPrincipal = Invoke-AzRest -Url "$graph/servicePrincipals(appId='$graphAppId')?`$select=id,appRoles"
    $assignments = if ($graphPrincipal) { Invoke-AzRest -Url "$graph/servicePrincipals/$principalId/appRoleAssignments" } else { $null }
    if (-not $graphPrincipal -or -not (Test-KitAzOk)) {
        Write-KitFail "Microsoft Graph can't be read with this sign-in: $(Get-KitAzError)"
        $results['DirectoryRead'] = 'unknown'
    } else {
        $held = @(@(Get-KitValue $assignments 'value' @()) | Where-Object { [string](Get-KitValue $_ 'resourceId' '') -eq [string]$graphPrincipal['id'] } | ForEach-Object { [string](Get-KitValue $_ 'appRoleId' '') })
        $missing = [System.Collections.Generic.List[object]]::new()
        foreach ($name in $directoryRoles) {
            $role = @(Get-KitValue $graphPrincipal 'appRoles' @()) | Where-Object { [string](Get-KitValue $_ 'value' '') -eq $name -and @(Get-KitValue $_ 'allowedMemberTypes' @()) -contains 'Application' } | Select-Object -First 1
            if (-not $role) { Write-KitFail "Microsoft Graph has no application permission $name"; continue }
            if ($held -contains [string]$role['id']) { Write-KitOk "$name is granted" } else { $missing.Add([pscustomobject]@{ Name = $name; Id = [string]$role['id'] }) }
        }
        $handOver = "pwsh ./scripts/graph-directory-grant.ps1 -TenantId $($p.Azure.TenantId) -ServicePrincipalObjectId $principalId -AppUrl $console"
        if ($missing.Count -eq 0) {
            $results['DirectoryRead'] = 'granted'
        } elseif ($WhatIf) {
            Write-KitInfo "Would grant $(@($missing.Name) -join ', ') (needs an active Privileged Role Administrator or Global Administrator role)"
            $results['DirectoryRead'] = 'to grant'
        } else {
            $refused = 0
            foreach ($item in $missing) {
                $body = @{ principalId = $principalId; resourceId = [string]$graphPrincipal['id']; appRoleId = $item.Id }
                $null = Invoke-AzRest -Method POST -Url "$graph/servicePrincipals/$principalId/appRoleAssignments" -Body $body
                if (Test-KitAzOk) { Write-KitOk "$($item.Name) granted" } else { $refused++; Write-KitInfo "$($item.Name) not granted: $(Get-KitAzError)" }
            }
            if ($refused -eq 0) {
                $results['DirectoryRead'] = 'granted'
                Write-KitInfo 'Microsoft Entra ID applies a grant within minutes; the app reads the directory with a new token from Access management > Overview ("Just granted? Read with a new token")'
            } else {
                $results['DirectoryRead'] = 'handed over'
                Write-KitWarn "This account may not grant Microsoft Graph application permissions. A Privileged Role Administrator or Global Administrator (an active role) runs, in their own terminal on this machine: $handOver"
            }
        }
    }
}

Write-KitStep "The agents' mailbox (Exchange RBAC for Applications)"
$mailbox = $p.Grants.AgentsMailbox
$unitId = $p.Grants.MailboxAdministrativeUnitId
if (-not $mailbox) {
    Write-KitSkip "Grants.AgentsMailbox is empty: the agents' emails go through Azure Communication Services Email only"
    $results['Mailbox'] = 'off'
} else {
    $unit = Invoke-AzRest -Url "$graph/directory/administrativeUnits/$($unitId)?`$select=id,displayName"
    if (-not $unit) {
        Write-KitWarn "The administrative unit $unitId can't be read ($(Get-KitAzError)): an Entra administrator checks it exists and holds only $mailbox (Deployment/README.md, A5)"
    } else {
        $members = @(Get-KitValue (Invoke-AzRest -Url "$graph/directory/administrativeUnits/$unitId/members?`$select=id,mail,userPrincipalName") 'value' @())
        $addresses = @($members | ForEach-Object { ([string](Get-KitValue $_ 'mail' (Get-KitValue $_ 'userPrincipalName' ''))).ToLowerInvariant() })
        if ($addresses.Count -eq 1 -and $addresses[0] -eq $mailbox.ToLowerInvariant()) { Write-KitOk "Administrative unit '$($unit['displayName'])' holds only $mailbox" }
        elseif ($addresses -contains $mailbox.ToLowerInvariant()) { Write-KitWarn "Administrative unit '$($unit['displayName'])' holds $($addresses.Count) members: the grant reaches every mailbox in it, so keep only $mailbox (Deployment/README.md, A5)" }
        else { Write-KitWarn "Administrative unit '$($unit['displayName'])' doesn't hold $mailbox$(if ($addresses.Count) { " (it holds $($addresses -join ', '))" }): an Entra administrator adds the mailbox to it (Deployment/README.md, A5)" }
    }
    $displayName = "$identityName ($($p.Customer.ProductName))"
    $grantArguments = @('-Mailbox', $mailbox, '-AppId', $clientId, '-ServicePrincipalObjectId', $principalId, '-AdministrativeUnitId', $unitId, '-DisplayName', $displayName)
    $mailCommand = "pwsh ./scripts/m365-mail-grant.ps1 -Mailbox $mailbox -AppId $clientId -ServicePrincipalObjectId $principalId -AdministrativeUnitId $unitId -DisplayName '$($displayName -replace "'", "''")'"
    if ($WhatIf) {
        Write-KitInfo "Would assign Application Mail.Send and Application Mail.ReadWrite to $identityName, scoped to the administrative unit: $mailCommand"
        $results['Mailbox'] = 'to grant'
    } elseif (-not $RunMailboxGrant) {
        Write-KitWarn "An Exchange administrator runs, in their own terminal on this machine (it signs them in to Exchange Online; add -AllowOrganizationCustomization only if it asks): $mailCommand"
        $results['Mailbox'] = 'handed over'
    } elseif (-not (Get-Module -ListAvailable -Name ExchangeOnlineManagement)) {
        Write-KitFail "The ExchangeOnlineManagement module isn't installed: the engineer installs it (Install-Module ExchangeOnlineManagement -Scope CurrentUser), then runs this again with -RunMailboxGrant; or an Exchange administrator runs: $mailCommand"
        $results['Mailbox'] = 'not granted'
    } else {
        $pwsh = (Get-Process -Id $PID).Path
        $script = Join-Path (Join-Path (Get-KitRepositoryRoot) 'scripts') 'm365-mail-grant.ps1'
        Write-KitInfo 'Exchange Online asks an Exchange administrator to sign in...'
        & $pwsh -NoProfile -NoLogo -File $script @grantArguments | Out-Host
        if ($LASTEXITCODE -eq 0) {
            Write-KitOk "Assigned (Exchange applies new app permissions within 30 minutes to 2 hours; the app's emails wait in its outbox until then)"
            $results['Mailbox'] = 'granted'
        } else {
            Write-KitFail "scripts/m365-mail-grant.ps1 stopped (exit code $LASTEXITCODE): see its message above; an Exchange administrator can run: $mailCommand"
            $results['Mailbox'] = 'not granted'
        }
    }
}

if ($WhatIf) {
    exit (Complete-KitRun -Summary 'What-if: nothing was changed' -Next $self)
}
$state['Grants'] = $results
Write-KitState -Parameters $p -State $state
$detail = ($results.Keys | ForEach-Object { "$_ $($results[$_])" }) -join '; '
Set-KitStateStep -Parameters $p -Name 'grants' -Result (Get-KitRunResult) -Detail $detail -State $state
exit (Complete-KitRun -Summary $detail -Next $verify -NextOnFail "Fix what is above, then: $self")
