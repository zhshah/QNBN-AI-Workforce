<#
.SYNOPSIS
    Binds the custom domain (Publishing.PublicHostName) to the container app with the organisation's certificate. Only
    for a deployment with a custom domain.

.DESCRIPTION
    Without a custom domain (Publishing.PublicHostName = '', the default) there is nothing to do: people open the app at
    its own private address and Front Door publishes the callbacks on its own name.

    1. Checks the certificate (Publishing.CertificatePfxPath) before using it: it opens with the password, covers the
       host name, holds the private key, and is still valid (a warning within 30 days of expiry).
    2. Uploads it to the Container Apps environment as a certificate, from this PowerShell process (the password never
       reaches a command line or a file), or reuses the one already there with the same thumbprint.
    3. Binds the host name to the app with it (az containerapp hostname bind). Container Apps first checks the public
       TXT record asuid.<host> holds the app's domain verification ID: the script says when it is missing.
    4. Adds the internal A record <host> -> the environment's private IP to Publishing.InternalDnsZoneId, when it is set.
    5. Records the binding (host name, certificate, thumbprint, expiry) in the kit's state.

    An infrastructure run (Invoke-WorkforceDeployment.ps1 -Mode Deploy) resets the app's custom domains; it runs this
    again with -NoPrompt, which binds the certificate already in the environment without asking for the password. Safe
    to run again. -WhatIf changes nothing.

.PARAMETER Path
    The parameter file. Default: Deployment/deployment.parameters.psd1.

.PARAMETER PfxPassword
    The .pfx file's password. Without it the script asks (only when a person can answer, and only when the certificate
    must be uploaded).

.PARAMETER NoPrompt
    Never ask for the password: bind the certificate already in the environment, or stop and say what to run.

.PARAMETER WhatIf
    Check the certificate and DNS and print what would be uploaded and bound; change nothing.

.EXAMPLE
    ./Deployment/scripts/Set-WorkforceCustomDomain.ps1 -PfxPassword (Read-Host -AsSecureString 'Certificate password')

.EXAMPLE
    ./Deployment/scripts/Set-WorkforceCustomDomain.ps1 -WhatIf
#>
#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $Path = (Join-Path (Split-Path -Parent $PSScriptRoot) 'deployment.parameters.psd1'),
    [securestring] $PfxPassword,
    [switch] $NoPrompt,
    [switch] $WhatIf
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DeploymentKit.psm1') -Force

$certificateApiVersions = @('2025-01-01', '2024-03-01')

Start-KitRun -Title "Custom domain$(if ($WhatIf) { ' (what-if: nothing is changed)' })" -Detail (Format-KitPathArgument $Path)
$self = Get-KitScriptCommand -Name 'Set-WorkforceCustomDomain' -Parameters @{ Meta = @{ Path = $Path } } -Arguments '-PfxPassword (Read-Host -AsSecureString ''Certificate password'')'
try {
    $parameters = Import-WorkforceParameters -Path $Path
} catch {
    foreach ($problem in @(Get-KitParameterProblems $_)) { Write-KitFail $problem }
    exit (Complete-KitRun -Failed -Summary 'The parameter file has problems' -Next (Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters @{ Meta = @{ Path = $Path } }))
}
$p = $parameters
$grants = Get-KitScriptCommand -Name 'Grant-WorkforceAccess' -Parameters $p -Arguments '-WhatIf'
$hostName = Get-WorkforcePublicHostName -Parameters $p
if (-not $hostName) {
    Write-KitSkip "No custom domain (Publishing.PublicHostName is ''): the app keeps its own address, nothing to bind"
    exit (Complete-KitRun -Summary 'Nothing to bind' -Next $grants)
}
$subscriptionId = $p.Azure.SubscriptionId
$resourceGroup = $p.Azure.ResourceGroupName

Write-KitStep 'Azure sign-in'
if (-not (Assert-KitAzureContext -Parameters $p)) {
    exit (Complete-KitRun -Summary 'Not signed in to the right tenant and subscription' -Next "az login --tenant $($p.Azure.TenantId) (the engineer, in their own terminal), then: $self")
}
$state = Read-KitState -Parameters $p

Write-KitStep "The deployment's outputs"
$resolved = Resolve-KitOutputs -Parameters $p -State $state -Required @('SERVICE_WEB_NAME', 'AZURE_CONTAINER_ENVIRONMENT_NAME')
if ($resolved.Missing.Count -gt 0) {
    Write-KitFail "The deployment's outputs aren't known ($($resolved.Missing -join ', ')): deploy the app first"
    exit (Complete-KitRun -Summary 'No deployment yet' -Next (Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $p -Arguments '-Mode Deploy'))
}
$outputs = $resolved.Outputs
$appName = [string](Get-KitValue $outputs 'SERVICE_WEB_NAME' '')
$environmentName = [string](Get-KitValue $outputs 'AZURE_CONTAINER_ENVIRONMENT_NAME' '')
$staticIp = [string](Get-KitValue $outputs 'CONTAINER_ENVIRONMENT_STATIC_IP' '')
$app = Invoke-AzJson @('containerapp', 'show', '--name', $appName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId)
$environment = Invoke-AzJson @('containerapp', 'env', 'show', '--name', $environmentName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId)
if (-not $app -or -not $environment) {
    Write-KitFail "The app or its environment can't be read: $(Get-KitAzError)"
    exit (Complete-KitRun -Summary 'The app is not deployed' -Next (Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $p -Arguments '-Mode Deploy'))
}
$environmentId = [string]$environment['id']
$environmentLocation = [string]$environment['location']
$verificationId = [string](Get-KitValue $app 'properties.customDomainVerificationId' '')
Write-KitOk "$appName in $environmentName ($environmentLocation)"

# What is already in the environment and on the app.
$certificates = $null
$certificateApiVersion = ''
foreach ($version in $certificateApiVersions) {
    $certificates = Invoke-AzRest -Url "$environmentId/certificates?api-version=$version"
    if (Test-KitAzOk) { $certificateApiVersion = $version; break }
}
$uploaded = @(Get-KitValue $certificates 'value' @())
$bindings = @(Get-KitValue $app 'properties.configuration.ingress.customDomains' @())
$binding = $bindings | Where-Object { ([string](Get-KitValue $_ 'name' '')).ToLowerInvariant() -eq $hostName } | Select-Object -First 1
$recordedName = [string](Get-KitValue $state 'CustomDomain.CertificateName' '')

Write-KitStep 'The certificate'
$pfx = $p.Publishing.CertificatePfxPath
$report = $null
$password = $PfxPassword
$inEnvironment = $null
if ($recordedName) { $inEnvironment = $uploaded | Where-Object { [string](Get-KitValue $_ 'name' '') -eq $recordedName } | Select-Object -First 1 }
$needPfx = -not $inEnvironment -or ($PfxPassword -or -not $NoPrompt)
if ($needPfx) {
    if (-not $pfx -or -not (Test-Path -LiteralPath $pfx -PathType Leaf)) {
        Write-KitFail "The certificate file isn't on this machine: '$pfx' (Publishing.CertificatePfxPath). The certificate owner copies the .pfx there (Deployment/README.md, A7)"
        exit (Complete-KitRun -Summary 'No certificate file' -Next "Copy the .pfx, then: $self")
    }
    if (-not $password) {
        if ($NoPrompt -or -not (Test-KitInteractive)) {
            Write-KitFail 'The certificate must be uploaded and no password was given: the engineer runs this in their own terminal, with -PfxPassword'
            exit (Complete-KitRun -Summary 'The certificate password is needed' -Next $self)
        }
        $password = Read-Host -AsSecureString "Password of $pfx"
    }
    try {
        $certificate = Read-KitPfx -Path $pfx -Password $password
    } catch {
        Write-KitFail $_.Exception.Message
        exit (Complete-KitRun -Summary "The certificate can't be opened" -Next $self)
    }
    try {
        $report = Get-KitCertificateReport -Certificate $certificate -HostName $hostName
    } finally {
        $certificate.Dispose()
    }
    if ($report.Covers) { Write-KitOk "It covers $hostName ($($report.Names -join ', '))" } else { Write-KitFail "It doesn't cover ${hostName}: it is for $($report.Names -join ', '). Ask the certificate owner for one that names $hostName (Deployment/README.md, A7)" }
    if ($report.HasPrivateKey) { Write-KitOk 'It holds the private key' } else { Write-KitFail 'It holds no private key: export the .pfx again with the private key' }
    if ($report.DaysLeft -le 0) { Write-KitFail "It expired on $($report.NotAfter.ToString('yyyy-MM-dd')) (UTC)" }
    elseif ($report.DaysLeft -le 30) { Write-KitWarn "It expires in $($report.DaysLeft) days ($($report.NotAfter.ToString('yyyy-MM-dd'))): renew it soon, then run this again" }
    else { Write-KitOk "Valid until $($report.NotAfter.ToString('yyyy-MM-dd')) ($($report.DaysLeft) days)" }
    if (-not $report.Trusted) { Write-KitWarn "Its chain isn't trusted on this machine ($($report.ChainStatus)): include the intermediate certificates in the .pfx, and use a certificate from a public CA" }
    if ((Get-KitRunResult) -eq 'FAIL') { exit (Complete-KitRun -Summary 'The certificate is not usable' -Next $self) }
    $inEnvironment = $uploaded | Where-Object { ([string](Get-KitValue $_ 'properties.thumbprint' '')).ToUpperInvariant() -eq $report.Thumbprint.ToUpperInvariant() } | Select-Object -First 1
} else {
    Write-KitOk "Using the certificate already in the environment: $recordedName (thumbprint $(Get-KitValue $inEnvironment 'properties.thumbprint' '?'), valid until $(Format-KitTime (Get-KitValue $inEnvironment 'properties.expirationDate' '')))"
}

Write-KitStep 'The certificate in the Container Apps environment'
$certificateName = ''
$certificateId = ''
if ($inEnvironment) {
    $certificateName = [string]$inEnvironment['name']
    $certificateId = [string]$inEnvironment['id']
    Write-KitOk "Already uploaded: $certificateName"
} else {
    $certificateName = ConvertTo-KitCertificateName $hostName
    if ($uploaded | Where-Object { [string](Get-KitValue $_ 'name' '') -eq $certificateName }) {
        # A renewed certificate: keep the one in use until the new one is bound.
        $certificateName = "$certificateName-$($report.Thumbprint.Substring(0, 8).ToLowerInvariant())"
    }
    $certificateId = "$environmentId/certificates/$certificateName"
    if ($WhatIf) {
        Write-KitInfo "Would upload the certificate as $certificateName (thumbprint $($report.Thumbprint))"
    } elseif (-not $certificateApiVersion) {
        Write-KitFail "The environment's certificates can't be read: $(Get-KitAzError)"
        exit (Complete-KitRun -Summary 'The environment could not be read' -Next $self)
    } else {
        $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $pfx).ProviderPath)
        $plain = [System.Net.NetworkCredential]::new('', $password).Password
        try {
            $body = @{ location = $environmentLocation; properties = @{ value = [System.Convert]::ToBase64String($bytes); password = $plain } } | ConvertTo-Json -Depth 5 -Compress
            $response = Invoke-KitArmRequest -Method PUT -Path $certificateId -ApiVersion $certificateApiVersion -JsonBody $body
        } finally {
            $plain = $null
            $body = $null
            [Array]::Clear($bytes, 0, $bytes.Length)
        }
        if ($response.StatusCode -in 200, 201) {
            Write-KitOk "Uploaded as $certificateName"
        } else {
            Write-KitFail "The upload failed: $($response.Error)"
            exit (Complete-KitRun -Summary 'The certificate was not uploaded' -Next "Fix the cause, then: $self")
        }
    }
}

Write-KitStep "Bind $hostName to the app"
$bound = $binding -and ([string](Get-KitValue $binding 'certificateId' '')) -ieq $certificateId -and (Get-KitValue $binding 'bindingType' '') -eq 'SniEnabled'
$bindArguments = @('containerapp', 'hostname', 'bind', '--hostname', $hostName, '--name', $appName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId, '--environment', $environmentName, '--certificate', $certificateId)
if ($bound) {
    Write-KitOk "Bound with $certificateName"
} else {
    $txt = Resolve-KitPublicDns -Name "asuid.$hostName" -Type TXT
    $txtReady = $txt.Answered -and $verificationId -and (@($txt.Values) -contains $verificationId)
    if ($txtReady) { Write-KitOk "Public DNS has asuid.$hostName" }
    elseif (-not $txt.Answered) { Write-KitWarn "Public DNS can't be checked from here ($($txt.Error)): Container Apps needs the TXT record asuid.$hostName = $verificationId" }
    else { Write-KitWarn "Public DNS has no TXT record asuid.$hostName = $verificationId yet: the DNS team creates it (Deploy-FrontDoor.ps1 saved the list in dns-records.md); binding fails until it is there" }
    if ($WhatIf) {
        Write-KitInfo 'Would bind it:'
        Write-KitCommand (Format-KitAzCommand $bindArguments)
    } else {
        $null = Invoke-AzJson $bindArguments
        if (Test-KitAzOk) {
            Write-KitOk "Bound with $certificateName"
            $bound = $true
        } else {
            Write-KitFail "Could not bind ${hostName}: $(Get-KitAzError)"
            Write-KitCommand (Format-KitAzCommand $bindArguments)
        }
    }
}

Write-KitStep 'Internal DNS'
if ($p.Publishing.InternalDnsZoneId -and $staticIp) {
    $record = Set-KitInternalARecord -ZoneId $p.Publishing.InternalDnsZoneId -HostName $hostName -Address $staticIp -WhatIf:$WhatIf
    if ($record.Status -match '^not added') { Write-KitWarn "$hostName -> ${staticIp}: $($record.Status). The DNS team runs: $($record.Command)" }
    else { Write-KitOk "$hostName -> ${staticIp}: $($record.Status)" }
    if ($record.Stale.Count) { Write-KitWarn "The record also points at $($record.Stale -join ', '): remove the old address once you have checked it" }
} elseif ($staticIp) {
    Write-KitInfo "Inside the network, $hostName must resolve to ${staticIp}: the DNS team adds that A record to the internal zone (Publishing.InternalDnsZoneId lets the kit do it)"
}

if ($WhatIf) {
    exit (Complete-KitRun -Summary 'What-if: nothing was changed' -Next $self)
}
if ($bound) {
    $state['CustomDomain'] = [ordered]@{
        HostName        = $hostName
        CertificateName = $certificateName
        Thumbprint      = $(if ($report) { $report.Thumbprint } else { [string](Get-KitValue $inEnvironment 'properties.thumbprint' '') })
        NotAfter        = $(if ($report) { $report.NotAfter.ToString('o') } else { [string](Get-KitValue $inEnvironment 'properties.expirationDate' '') })
        BoundAt         = Get-KitTimestamp
    }
    Write-KitState -Parameters $p -State $state
}
Set-KitStateStep -Parameters $p -Name 'customDomain' -Result (Get-KitRunResult) -Detail "$hostName $(if ($bound) { "bound with $certificateName" } else { 'not bound' })" -State $state
$next = if (-not $bound) { "When asuid.$hostName is in public DNS, run this again: $self" }
elseif ($p.Publishing.FrontDoor -and (Get-KitValue $state 'Steps.frontDoor.Result' '') -ne 'PASS') { Get-KitScriptCommand -Name 'Deploy-FrontDoor' -Parameters $p }
else { $grants }
exit (Complete-KitRun -Summary "$hostName $(if ($bound) { 'is bound to the app' } else { 'is not bound yet' })" -Next $next)
