<#
.SYNOPSIS
    Creates (or finds again) the Microsoft Entra app registration people sign in to the console with, and records its
    client ID in the kit's state.

.DESCRIPTION
    Only when SignIn.CreateAppRegistration is $true (otherwise it checks the given SignIn.ClientId and stops).

    1. Finds the app registration: the one recorded in Deployment/state/<rg>/state.json, else the one named
       SignIn.AppRegistrationName; creates it when there is none: single tenant (AzureADMyOrg), with ID tokens.
    2. Makes sure ID tokens are on, that it asks Microsoft Graph for the sign-in permissions (openid, profile, email,
       offline_access, User.Read), that it has a service principal in the tenant, and that those permissions have the
       organisation's consent, so people aren't asked to consent one by one (when the signed-in account may grant it;
       otherwise it says who must).
    3. Records the client ID in the state, and prints it with the redirect URI the deployment adds:
       https://<PublicHostName>/.auth/login/aad/callback (scripts/deploy-enterprise.ps1 adds it when its account may
       change the registration).

    Needs an Application Administrator (or a tenant where users may register applications; the consent then needs an
    Application Administrator or Cloud Application Administrator). Safe to run again: it only adds what is missing.
    -WhatIf reads the directory and prints what it would change, changing nothing.

.PARAMETER Path
    The parameter file. Default: Deployment/deployment.parameters.psd1.

.PARAMETER WhatIf
    Print what would be created or changed; change nothing.

.EXAMPLE
    ./Deployment/scripts/New-SignInAppRegistration.ps1 -WhatIf

.EXAMPLE
    ./Deployment/scripts/New-SignInAppRegistration.ps1
#>
#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $Path = (Join-Path (Split-Path -Parent $PSScriptRoot) 'deployment.parameters.psd1'),
    [switch] $WhatIf
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DeploymentKit.psm1') -Force

# Microsoft Graph's delegated permissions for signing in (IDs are the same in every tenant).
$signInScopes = [ordered]@{
    'openid'         = '37f7f235-527c-4136-accd-4a02d197296e'
    'profile'        = '14dad69e-099b-42c9-810b-d002981feec1'
    'email'          = '64a6cdd6-aab1-4aaf-94b8-3cc8405e90d0'
    'offline_access' = '7427e0e9-2fba-42fe-b0c0-848c9e6a8182'
    'User.Read'      = 'e1fe6dd8-ba31-4d61-89e7-88639da4683d'
}
$graphAppId = '00000003-0000-0000-c000-000000000000'

Start-KitRun -Title "Sign-in app registration$(if ($WhatIf) { ' (what-if: nothing is changed)' })" -Detail (Format-KitPathArgument $Path)
$self = Get-KitScriptCommand -Name 'New-SignInAppRegistration' -Parameters @{ Meta = @{ Path = $Path } }

try {
    $parameters = Import-WorkforceParameters -Path $Path
} catch {
    foreach ($problem in @(Get-KitParameterProblems $_)) { Write-KitFail $problem }
    exit (Complete-KitRun -Failed -Summary 'The parameter file has problems' -Next (Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters @{ Meta = @{ Path = $Path } }))
}
$plan = Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $parameters -Arguments '-Mode Plan'
$hostName = Get-WorkforcePublicHostName -Parameters $parameters
$redirectUri = if ($hostName) { "https://$hostName/.auth/login/aad/callback" } else { "https://<the app's address, known after the deployment>/.auth/login/aad/callback" }

Write-KitStep 'Microsoft Entra sign-in'
if (-not (Assert-KitAzureContext -Parameters $parameters -TenantOnly)) {
    exit (Complete-KitRun -Summary 'Not signed in to the tenant' -Next "az login --tenant $($parameters.Azure.TenantId) (the engineer, in their own terminal), then: $self")
}

if (-not $parameters.SignIn.CreateAppRegistration) {
    $clientId = $parameters.SignIn.ClientId
    if (-not $clientId) {
        Write-KitSkip 'No sign-in in front of the app: SignIn.RequireSignIn is $false and SignIn.ClientId is empty'
        exit (Complete-KitRun -Summary 'Nothing to create' -Next $plan)
    }
    Write-KitSkip "SignIn.CreateAppRegistration is `$false: the deployment uses the app registration $clientId (SignIn.ClientId)"
    $app = Invoke-AzJson @('ad', 'app', 'show', '--id', $clientId)
    if (-not $app) {
        Write-KitFail "App registration $clientId isn't in tenant $($parameters.Azure.TenantId) ($(Get-KitAzError)): check SignIn.ClientId with the Application Administrator"
    } elseif (-not (Get-KitValue $app 'web.implicitGrantSettings.enableIdTokenIssuance' $false)) {
        Write-KitWarn "'$($app['displayName'])' doesn't issue ID tokens: an Application Administrator turns them on (Authentication, ID tokens), or runs: $(Format-KitAzCommand @('ad', 'app', 'update', '--id', $clientId, '--enable-id-token-issuance', 'true'))"
    } else {
        Write-KitOk "Found '$($app['displayName'])' with ID tokens on"
    }
    Write-KitInfo "Redirect URI the deployment adds: $redirectUri"
    exit (Complete-KitRun -Summary "The deployment uses app registration $clientId" -Next $plan)
}

$state = Read-KitState -Parameters $parameters
$name = $parameters.SignIn.AppRegistrationName
$app = $null
$created = $false

Write-KitStep "Find the app registration '$name'"
$recorded = [string](Get-KitValue $state 'SignInClientId' '')
if ($recorded) {
    $app = Invoke-AzJson @('ad', 'app', 'show', '--id', $recorded)
    if ($app) { Write-KitOk "Found the one created before: $($app['displayName']), client ID $recorded" }
    else { Write-KitWarn "The client ID recorded before ($recorded) isn't in the tenant any more: looking for '$name'" }
}
if (-not $app) {
    $found = @(Invoke-AzJson @('ad', 'app', 'list', '--display-name', $name))
    if (-not (Test-KitAzOk)) {
        Write-KitFail "Could not list the app registrations: $(Get-KitAzError)"
        exit (Complete-KitRun -Summary 'Microsoft Entra ID could not be read' -Next "Fix the cause, then: $self")
    }
    $exact = @($found | Where-Object { [string]$_['displayName'] -eq $name })
    if ($exact.Count -gt 1) {
        Write-KitFail "$($exact.Count) app registrations are named '$name' ($(($exact | ForEach-Object { $_['appId'] }) -join ', ')): put the right client ID in SignIn.ClientId with SignIn.CreateAppRegistration = `$false, or choose another SignIn.AppRegistrationName"
        exit (Complete-KitRun -Summary 'The name is ambiguous' -Next (Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters $parameters))
    }
    if ($exact.Count -eq 1) {
        $app = $exact[0]
        Write-KitOk "Found by name: client ID $($app['appId'])"
    }
}
$createArguments = @('ad', 'app', 'create', '--display-name', $name, '--sign-in-audience', 'AzureADMyOrg', '--enable-id-token-issuance', 'true')
if (-not $app) {
    if ($WhatIf) {
        Write-KitInfo "Would create a single-tenant app registration '$name' with ID tokens, ask Microsoft Graph for $($signInScopes.Keys -join ', '), add its service principal and grant the organisation's consent:"
        Write-KitCommand (Format-KitAzCommand $createArguments)
        Write-KitInfo "Redirect URI the deployment adds later: $redirectUri"
        exit (Complete-KitRun -Summary 'What-if: nothing was changed' -Next $self)
    }
    $app = Invoke-AzJson $createArguments
    if (-not $app) {
        Write-KitFail "Could not create the app registration: $(Get-KitAzError)"
        Write-KitInfo 'Ask an Application Administrator to create it: a single-tenant app registration (accounts in this organisational directory only), named as below, with ID tokens (Authentication, ID tokens); or to run:'
        Write-KitCommand (Format-KitAzCommand $createArguments)
        Write-KitInfo "Then put its client ID in SignIn.ClientId, set SignIn.CreateAppRegistration = `$false, and run $(Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters $parameters)"
        exit (Complete-KitRun -Summary 'No right to create app registrations' -Next 'Send the request above to an Application Administrator')
    }
    $created = $true
    Write-KitOk "Created '$name': client ID $($app['appId'])"
}
$appId = [string]$app['appId']
$objectId = [string]$app['id']

Write-KitStep 'Its settings'
if (Get-KitValue $app 'web.implicitGrantSettings.enableIdTokenIssuance' $false) {
    Write-KitOk 'ID tokens are on'
} elseif ($WhatIf) {
    Write-KitInfo 'Would turn ID tokens on:'
    Write-KitCommand (Format-KitAzCommand @('ad', 'app', 'update', '--id', $appId, '--enable-id-token-issuance', 'true'))
} else {
    $null = Invoke-AzJson @('ad', 'app', 'update', '--id', $appId, '--enable-id-token-issuance', 'true')
    if (Test-KitAzOk) { Write-KitOk 'ID tokens turned on' } else { Write-KitFail "Could not turn ID tokens on: $(Get-KitAzError)" }
}
$audience = [string](Get-KitValue $app 'signInAudience' '')
if ($audience -and $audience -ne 'AzureADMyOrg') {
    Write-KitWarn "It accepts $audience, not only this organisation: an Application Administrator sets it to accounts in this organisational directory only"
}

$graphAccess = @(Get-KitValue $app 'requiredResourceAccess' @()) | Where-Object { [string](Get-KitValue $_ 'resourceAppId' '') -eq $graphAppId } | Select-Object -First 1
$requested = @(@(Get-KitValue $graphAccess 'resourceAccess' @()) | ForEach-Object { [string](Get-KitValue $_ 'id' '') })
$missingScopes = @($signInScopes.Keys | Where-Object { $signInScopes[$_] -notin $requested })
if ($missingScopes.Count -eq 0) {
    Write-KitOk "It asks Microsoft Graph for $($signInScopes.Keys -join ', ')"
} else {
    $permissionArguments = @('ad', 'app', 'permission', 'add', '--id', $appId, '--api', $graphAppId, '--api-permissions') + @($missingScopes | ForEach-Object { "$($signInScopes[$_])=Scope" })
    if ($WhatIf) {
        Write-KitInfo "Would ask Microsoft Graph for $($missingScopes -join ', '):"
        Write-KitCommand (Format-KitAzCommand $permissionArguments)
    } else {
        $null = Invoke-AzJson $permissionArguments
        if (Test-KitAzOk) { Write-KitOk "It now asks Microsoft Graph for $($missingScopes -join ', ')" } else { Write-KitWarn "Could not add $($missingScopes -join ', '): $(Get-KitAzError)" }
    }
}

$servicePrincipal = Invoke-AzJson @('ad', 'sp', 'show', '--id', $appId)
if ($servicePrincipal) {
    Write-KitOk 'Its service principal exists in the tenant'
} elseif ($WhatIf) {
    Write-KitInfo 'Would add its service principal:'
    Write-KitCommand (Format-KitAzCommand @('ad', 'sp', 'create', '--id', $appId))
} else {
    $servicePrincipal = Invoke-AzJson @('ad', 'sp', 'create', '--id', $appId)
    if ($servicePrincipal) { Write-KitOk 'Its service principal was added' } else { Write-KitWarn "Could not add its service principal: $(Get-KitAzError)" }
}

$wanted = @($signInScopes.Keys)
$consentFix = "an Application Administrator (or Cloud Application Administrator) grants it: Microsoft Entra admin center, App registrations, '$name', API permissions, Grant admin consent. Until then, people may be asked to consent when they first sign in, if the tenant lets them"
if ($servicePrincipal) {
    $graphSpId = [string](Invoke-AzJson @('ad', 'sp', 'show', '--id', $graphAppId, '--query', 'id', '--output', 'tsv') -Raw)
    $grants = @(Invoke-AzJson @('ad', 'app', 'permission', 'list-grants', '--id', $appId))
    $grant = $grants | Where-Object { [string](Get-KitValue $_ 'resourceId' '') -eq $graphSpId -and [string](Get-KitValue $_ 'consentType' '') -eq 'AllPrincipals' } | Select-Object -First 1
    $granted = if ($grant) { @(([string](Get-KitValue $grant 'scope' '')).Split(' ', [StringSplitOptions]::RemoveEmptyEntries)) } else { @() }
    $notGranted = @($wanted | Where-Object { $_ -notin $granted })
    if ($notGranted.Count -eq 0) {
        Write-KitOk "The organisation's consent covers $($wanted -join ', ')"
    } elseif ($WhatIf) {
        Write-KitInfo "Would grant the organisation's consent for $($notGranted -join ', ')"
    } elseif ($grant) {
        $scope = (@($granted) + @($notGranted)) -join ' '
        $null = Invoke-AzRest -Method PATCH -Url "https://graph.microsoft.com/v1.0/oauth2PermissionGrants/$($grant['id'])" -Body @{ scope = $scope }
        if (Test-KitAzOk) { Write-KitOk "The organisation's consent now covers $($wanted -join ', ')" } else { Write-KitWarn "Consent not granted ($(Get-KitAzError)): $consentFix" }
    } else {
        $null = Invoke-AzJson @('ad', 'app', 'permission', 'grant', '--id', $appId, '--api', $graphAppId, '--scope', ($wanted -join ' '), '--consent-type', 'AllPrincipals')
        if (Test-KitAzOk) { Write-KitOk "The organisation's consent granted for $($wanted -join ', ')" } else { Write-KitWarn "Consent not granted ($(Get-KitAzError)): $consentFix" }
    }
} elseif (-not $WhatIf) {
    Write-KitWarn "The organisation's consent can't be granted without the service principal: $consentFix"
}

if ($WhatIf) {
    exit (Complete-KitRun -Summary "What-if: nothing was changed (client ID $appId)" -Next $self)
}
$state['SignInClientId'] = $appId
$state['SignInAppObjectId'] = $objectId
$state['SignInAppName'] = $name
Write-KitState -Parameters $parameters -State $state
Set-KitStateStep -Parameters $parameters -Name 'signInApp' -Result (Get-KitRunResult) -Detail "$(if ($created) { 'created' } else { 'found' }) $appId" -State $state

Write-KitStep 'Result'
Write-KitOk "Client ID: $appId (recorded in the state; the deployment uses it)"
Write-KitInfo "Redirect URI the deployment adds: $redirectUri (scripts/deploy-enterprise.ps1 adds it when the signed-in account may change the registration; otherwise an Application Administrator adds it under Authentication, Web)"
exit (Complete-KitRun -Summary "App registration '$name': $appId" -Next $plan)
