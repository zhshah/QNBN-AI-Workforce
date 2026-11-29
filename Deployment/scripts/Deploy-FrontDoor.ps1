<#
.SYNOPSIS
    Publishes the app's callback paths through Azure Front Door Premium with a web application firewall, over Private
    Link to the Container Apps environment, and points the app's callbacks at it.

.DESCRIPTION
    Runs after Invoke-WorkforceDeployment.ps1 -Mode Deploy (it reads the deployment's outputs from the kit's state).

    1. Registers Microsoft.Cdn when it isn't.
    2. Deploys infra/front-door.bicep with the parameter file's names, WAF mode and custom domain (if any), the published paths
       (only the callbacks, plus the optional paths the file switches on), the app's own address as the origin, the
       environment as the Private Link target in its region, and the Log Analytics workspace for the access and WAF
       logs. -WhatIf runs Azure Resource Manager what-if instead. When nothing changed since the last run it isn't
       deployed again (-Force deploys it anyway).
    3. Approves Front Door's private endpoint connection on the Container Apps environment and waits until it is
       Approved.

    Without a custom domain (Publishing.PublicHostName = '', the default), Front Door publishes the paths on its own
    name, <endpoint>-<hash>.<zone>.azurefd.net, with Microsoft's certificate: no DNS record and no certificate to buy.
    4. Sets the app's CALLBACK_HOSTNAME to that name (az containerapp update: a new revision), so Communication
       Services, Teams, monitoring tools and a case's parties call the app back there, and records it in the state:
       every later infrastructure run keeps it. People keep opening the console at its private address.
    5. Points the Teams bot's messaging endpoint at https://<that name>/api/teams/messages.
    6. Smoke test through Front Door, from this machine: a published path (the Teams cards' icon) is answered by the
       app (it sets X-Robots-Tag on every answer), and the console (/) is not. Front Door's configuration takes up to
       20 minutes to reach every edge: it tries again for -SmokeTestMinutes, then reports WARN.

    With a custom domain:
    4. Prints the DNS records, and saves them in Deployment/state/<rg>/dns-records.md: public CNAME to Front Door, TXT
       _dnsauth (Front Door's validation token), TXT asuid (the app's domain verification ID), and the internal A
       record to the environment's private IP (added by the kit when Publishing.InternalDnsZoneId is set). It shows
       which records public DNS already answers.
    5. Shows the custom domain's validation. Run it again to follow the progress: it doesn't re-create anything.

    The last lines are "RESULT: PASS|WARN|FAIL" and the next command (WARN while the private link, DNS, validation or
    Front Door's propagation is pending).

.PARAMETER Path
    The parameter file. Default: Deployment/deployment.parameters.psd1.

.PARAMETER WhatIf
    Run Azure Resource Manager what-if and print what would be approved; change nothing.

.PARAMETER Force
    Deploy infra/front-door.bicep even when nothing changed since the last run.

.PARAMETER ApprovalTimeoutMinutes
    How long to wait for Front Door's private endpoint connection to appear and be approved (default 15).

.PARAMETER SmokeTestMinutes
    Without a custom domain: how long to keep trying the smoke test while Front Door's configuration propagates
    (default 20; 0 tries once).

.EXAMPLE
    ./Deployment/scripts/Deploy-FrontDoor.ps1 -WhatIf

.EXAMPLE
    ./Deployment/scripts/Deploy-FrontDoor.ps1
#>
#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $Path = (Join-Path (Split-Path -Parent $PSScriptRoot) 'deployment.parameters.psd1'),
    [switch] $WhatIf,
    [switch] $Force,
    [ValidateRange(0, 120)] [int] $ApprovalTimeoutMinutes = 15,
    [ValidateRange(0, 60)] [int] $SmokeTestMinutes = 20
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DeploymentKit.psm1') -Force

$cdnApiVersion = '2025-06-01'

Start-KitRun -Title "Azure Front Door$(if ($WhatIf) { ' (what-if: nothing is changed)' })" -Detail (Format-KitPathArgument $Path)
$self = Get-KitScriptCommand -Name 'Deploy-FrontDoor' -Parameters @{ Meta = @{ Path = $Path } }
try {
    $parameters = Import-WorkforceParameters -Path $Path
} catch {
    foreach ($problem in @(Get-KitParameterProblems $_)) { Write-KitFail $problem }
    exit (Complete-KitRun -Failed -Summary 'The parameter file has problems' -Next (Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters @{ Meta = @{ Path = $Path } }))
}
$p = $parameters
$bindCommand = Get-KitScriptCommand -Name 'Set-WorkforceCustomDomain' -Parameters $p -Arguments '-PfxPassword (Read-Host -AsSecureString ''Certificate password'')'
if (-not $p.Publishing.FrontDoor) {
    Write-KitSkip 'Publishing.FrontDoor is $false: nothing to deploy'
    $nextStep = if (Get-WorkforcePublicHostName -Parameters $p) { $bindCommand } else { Get-KitScriptCommand -Name 'Grant-WorkforceAccess' -Parameters $p -Arguments '-WhatIf' }
    exit (Complete-KitRun -Summary 'Front Door is off in the parameter file' -Next $nextStep)
}
$subscriptionId = $p.Azure.SubscriptionId
$resourceGroup = $p.Azure.ResourceGroupName
$hostName = $p.Publishing.PublicHostName

Write-KitStep 'Azure sign-in'
if (-not (Assert-KitAzureContext -Parameters $p)) {
    exit (Complete-KitRun -Summary 'Not signed in to the right tenant and subscription' -Next "az login --tenant $($p.Azure.TenantId) (the engineer, in their own terminal), then: $self")
}
$state = Read-KitState -Parameters $p
$statePath = Get-KitStatePath -Parameters $p

Write-KitStep "The deployment's outputs"
$resolved = Resolve-KitOutputs -Parameters $p -State $state -Required @('SERVICE_WEB_NAME', 'AZURE_CONTAINER_ENVIRONMENT_NAME')
if ($resolved.Missing.Count -gt 0) {
    Write-KitFail "The deployment's outputs aren't known ($($resolved.Missing -join ', ')): deploy the app first"
    exit (Complete-KitRun -Summary 'No deployment yet' -Next (Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $p -Arguments '-Mode Deploy'))
}
$outputs = $resolved.Outputs
$appName = [string](Get-KitValue $outputs 'SERVICE_WEB_NAME' '')
$environmentName = [string](Get-KitValue $outputs 'AZURE_CONTAINER_ENVIRONMENT_NAME' '')
$environmentId = [string](Get-KitValue $outputs 'CONTAINER_ENVIRONMENT_ID' '')
if (-not $environmentId) {
    $environment = Invoke-AzJson @('containerapp', 'env', 'show', '--name', $environmentName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId)
    $environmentId = [string](Get-KitValue $environment 'id' '')
}
$app = Invoke-AzJson @('containerapp', 'show', '--name', $appName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId)
$originHost = [string](Get-KitValue $outputs 'SERVICE_WEB_FQDN' (Get-KitValue $app 'properties.configuration.ingress.fqdn' ''))
$location = [string](Get-KitValue $outputs 'AZURE_LOCATION' $p.Azure.Location)
$workspaceId = [string](Get-KitValue $outputs 'LOG_ANALYTICS_WORKSPACE_ID' $p.Monitoring.LogAnalyticsWorkspaceId)
$staticIp = [string](Get-KitValue $outputs 'CONTAINER_ENVIRONMENT_STATIC_IP' '')
if (-not $environmentId -or -not $originHost) {
    Write-KitFail "The Container Apps environment or the app's address can't be found ($(Get-KitAzError))"
    exit (Complete-KitRun -Summary 'The app is not deployed' -Next (Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $p -Arguments '-Mode Deploy'))
}
Write-KitOk "Origin: $originHost, over Private Link to $environmentName ($location)"

Write-KitStep 'Microsoft.Cdn resource provider'
$cdnState = [string](Invoke-AzJson @('provider', 'show', '--namespace', 'Microsoft.Cdn', '--subscription', $subscriptionId, '--query', 'registrationState', '--output', 'tsv') -Raw)
$registerArguments = @('provider', 'register', '--namespace', 'Microsoft.Cdn', '--subscription', $subscriptionId, '--wait')
if ($cdnState -eq 'Registered') {
    Write-KitOk 'Registered'
} elseif ($WhatIf) {
    Write-KitInfo "$cdnState; would register it:"
    Write-KitCommand (Format-KitAzCommand $registerArguments)
} else {
    Write-KitInfo "$cdnState; registering (a few minutes)..."
    $null = Invoke-AzJson $registerArguments -Raw
    if (Test-KitAzOk) { Write-KitOk 'Registered' }
    else {
        Write-KitFail "Could not register Microsoft.Cdn: $(Get-KitAzError)"
        exit (Complete-KitRun -Summary 'Microsoft.Cdn is not registered' -Next "The subscription owner runs: $(Format-KitAzCommand $registerArguments); then: $self")
    }
}

Write-KitStep 'Front Door, its route and the firewall (infra/front-door.bicep)'
$template = Join-Path (Join-Path (Get-KitRepositoryRoot) 'infra') 'front-door.bicep'
if (-not (Test-Path -LiteralPath $template -PathType Leaf)) {
    Write-KitFail 'infra/front-door.bicep is not in this repository: update it'
    exit (Complete-KitRun -Summary 'No Front Door template')
}
$tags = [ordered]@{ Customer = $p.Customer.Name }
foreach ($key in $p.Azure.Tags.Keys) { $tags[$key] = $p.Azure.Tags[$key] }
$tags['deployed-by'] = 'Deployment/scripts/Deploy-FrontDoor.ps1'
$paths = @(Get-PublishedPaths -Parameters $p)
$templateParameters = [ordered]@{
    '$schema'      = 'https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#'
    contentVersion = '1.0.0.0'
    parameters     = [ordered]@{
        profileName             = @{ value = $p.Names.FrontDoorProfile }
        endpointName            = @{ value = $p.Names.FrontDoorEndpoint }
        wafPolicyName           = @{ value = $p.Names.WafPolicy }
        wafMode                 = @{ value = $p.Publishing.WafMode }
        environmentResourceId   = @{ value = $environmentId }
        privateLinkLocation     = @{ value = $location }
        originHostName          = @{ value = $originHost }
        publicHostName          = @{ value = $hostName }
        publishedPaths          = @{ value = [string[]]$paths }
        logAnalyticsWorkspaceId = @{ value = $workspaceId }
        tags                    = @{ value = $tags }
    }
}
$parametersJson = $templateParameters | ConvertTo-Json -Depth 10
$parametersFile = Join-Path $statePath 'front-door.parameters.json'
[System.IO.File]::WriteAllText($parametersFile, $parametersJson, [System.Text.UTF8Encoding]::new($false))
$hashInput = [System.Text.Encoding]::UTF8.GetBytes($parametersJson + [System.IO.File]::ReadAllText($template))
$parametersHash = [System.Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($hashInput))
Write-KitInfo "Profile $($p.Names.FrontDoorProfile), endpoint $($p.Names.FrontDoorEndpoint), WAF policy $($p.Names.WafPolicy) in $($p.Publishing.WafMode) mode, $(if ($hostName) { "custom domain $hostName" } else { "no custom domain (the endpoint's own azurefd.net name)" })"
Write-KitInfo "Published paths: $($paths -join ' ')"
Write-KitInfo "Parameters: $(Format-KitPathArgument $parametersFile)"

$deploymentName = 'front-door-' + (Get-Date -Format 'yyyyMMddHHmm')
$deployArguments = @('--resource-group', $resourceGroup, '--subscription', $subscriptionId, '--name', $deploymentName, '--template-file', $template, '--parameters', "@$parametersFile")
if ($WhatIf) {
    Write-KitInfo 'Azure Resource Manager what-if (nothing is changed):'
    $code = Invoke-AzStream (@('deployment', 'group', 'what-if') + $deployArguments + @('--only-show-errors'))
    if ($code -ne 0) { Write-KitFail "what-if failed (exit code $code)" }
} else {
    $previous = $state['FrontDoor']
    $unchanged = -not $Force -and (Get-KitValue $previous 'ParametersHash' '') -eq $parametersHash -and (Get-KitValue $previous 'FRONT_DOOR_ID' '')
    if ($unchanged) { $unchanged = [bool](Invoke-AzJson @('resource', 'show', '--ids', [string]$previous['FRONT_DOOR_ID'])) }
    if ($unchanged) {
        Write-KitOk "Unchanged since $(Format-KitTime (Get-KitValue $previous 'DeployedAt' '')): not deployed again (-Force deploys it again)"
    } else {
        Write-KitInfo "Deploying $deploymentName (5 to 15 minutes; don't cancel it)..."
        $result = Invoke-AzJson (@('deployment', 'group', 'create') + $deployArguments + @('--query', 'properties.outputs'))
        if (-not $result) {
            Write-KitFail "The Front Door deployment failed: $(Get-KitAzError)"
            Write-KitInfo "Details: az deployment group show -g $resourceGroup -n $deploymentName --query properties.error"
            Set-KitStateStep -Parameters $p -Name 'frontDoor' -Result FAIL -Detail "$deploymentName failed" -State $state
            exit (Complete-KitRun -Summary 'Front Door was not deployed' -Next "Fix the cause, then run it again: $self")
        }
        $frontDoor = ConvertFrom-KitOutputs $result
        $frontDoor['ParametersHash'] = $parametersHash
        $frontDoor['DeployedAt'] = Get-KitTimestamp
        $frontDoor['DeploymentName'] = $deploymentName
        $state['FrontDoor'] = $frontDoor
        Write-KitState -Parameters $p -State $state
        Write-KitOk "Deployed: endpoint $($frontDoor['FRONT_DOOR_ENDPOINT_HOSTNAME'])"
    }
}

Write-KitStep "Front Door's private endpoint connection on the environment"
$approved = $false
$connections = Get-KitEnvironmentConnections -EnvironmentId $environmentId
if (-not $connections) {
    Write-KitFail "The environment's private endpoint connections can't be read: $(Get-KitAzError)"
} elseif ($WhatIf) {
    $pending = @($connections.Items | Where-Object { (Test-KitFromFrontDoor $_) -and (Get-KitConnectionStatus $_) -eq 'Pending' })
    if ($pending.Count) { Write-KitInfo "Would approve: $(($pending | ForEach-Object { $_['name'] }) -join ', ')" }
    else { Write-KitInfo 'Front Door asks for its connection once it is deployed; this script then approves it' }
} else {
    $deadline = [DateTime]::UtcNow.AddMinutes($ApprovalTimeoutMinutes)
    $announced = $false
    $requested = @{}
    while ($true) {
        $fromFrontDoor = @($connections.Items | Where-Object { Test-KitFromFrontDoor $_ })
        $pending = @($fromFrontDoor | Where-Object { (Get-KitConnectionStatus $_) -eq 'Pending' })
        foreach ($connection in $pending) {
            # Right after Front Door is deployed an approval is accepted, then completes in the background (a few
            # minutes): ask again only if the connection is still pending after that.
            $name = [string]$connection['name']
            if ($requested.ContainsKey($name) -and ([DateTime]::UtcNow - $requested[$name]).TotalMinutes -lt 3) { continue }
            $body = @{ properties = @{ privateLinkServiceConnectionState = @{ status = 'Approved'; description = 'Azure Front Door'; actionsRequired = 'None' } } }
            $null = Invoke-AzRest -Method PUT -Url "$($connection['id'])?api-version=$($connections.Version)" -Body $body
            if (Test-KitAzOk) { $requested[$name] = [DateTime]::UtcNow; Write-KitInfo "Approval requested: $name (it completes in the background, a few minutes)" }
            else { Write-KitFail "Could not approve ${name}: $(Get-KitAzError)" }
        }
        $approvedNow = @($fromFrontDoor | Where-Object { (Get-KitConnectionStatus $_) -eq 'Approved' })
        if ($approvedNow.Count -gt 0 -and $pending.Count -eq 0) {
            $approved = $true
            Write-KitOk "Approved: $(($approvedNow | ForEach-Object { $_['name'] }) -join ', ')"
            break
        }
        if ([DateTime]::UtcNow -ge $deadline) { break }
        if (-not $announced) { Write-KitInfo "Waiting for Front Door's connection to be approved (up to $ApprovalTimeoutMinutes minutes)..."; $announced = $true }
        Start-Sleep -Seconds 20
        $connections = Get-KitEnvironmentConnections -EnvironmentId $environmentId
        if (-not $connections) { Write-KitFail "The environment's private endpoint connections can't be read: $(Get-KitAzError)"; break }
    }
    if (-not $approved -and $connections) {
        Write-KitWarn "Front Door's private endpoint connection isn't approved yet: run this again in a few minutes ($self)"
    }
    $others = @($connections.Items | Where-Object { -not (Test-KitFromFrontDoor $_) -and (Get-KitConnectionStatus $_) -eq 'Pending' })
    if ($others.Count) { Write-KitInfo "Left pending (not from Front Door): $(($others | ForEach-Object { $_['name'] }) -join ', ')" }
}

$endpointHost = ([string](Get-KitValue $state 'FrontDoor.FRONT_DOOR_ENDPOINT_HOSTNAME' '')).ToLowerInvariant()
if (-not $hostName) {
    Write-KitStep "The app's callback address (Front Door's own name)"
    $callbackSet = $false
    $botSet = $true
    if (-not $endpointHost) {
        if ($WhatIf) { Write-KitInfo "Once Front Door is deployed, the app gets its endpoint's name as CALLBACK_HOSTNAME (a new revision) and the Teams bot its messaging endpoint" }
        else { Write-KitFail "Front Door's endpoint name isn't known: run this again ($self)" }
    } else {
        $settings = @(Get-KitValue $app 'properties.template.containers.0.env' @())
        $current = [string](@($settings | Where-Object { [string](Get-KitValue $_ 'name' '') -eq 'CALLBACK_HOSTNAME' } | ForEach-Object { Get-KitValue $_ 'value' '' }) | Select-Object -First 1)
        $updateArguments = @('containerapp', 'update', '--name', $appName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId, '--set-env-vars', "CALLBACK_HOSTNAME=$endpointHost")
        if ($current -eq $endpointHost) {
            Write-KitOk "The app calls back on $endpointHost"
            $callbackSet = $true
        } elseif ($WhatIf) {
            Write-KitInfo "Would set CALLBACK_HOSTNAME=$endpointHost on $appName (a new revision):"
            Write-KitCommand (Format-KitAzCommand $updateArguments)
        } else {
            Write-KitInfo "Setting CALLBACK_HOSTNAME=$endpointHost on $appName (a new revision, a minute or two)..."
            $null = Invoke-AzJson ($updateArguments + @('--query', 'properties.latestRevisionName', '--output', 'tsv')) -Raw
            if (Test-KitAzOk) {
                Write-KitOk "The app calls back on $endpointHost; people keep opening it at $originHost"
                $callbackSet = $true
            } else {
                Write-KitFail "Could not set CALLBACK_HOSTNAME on ${appName}: $(Get-KitAzError)"
                Write-KitCommand (Format-KitAzCommand $updateArguments)
            }
        }
        if ($callbackSet -and -not $WhatIf -and (Get-KitValue $state 'CallbackHostName' '') -ne $endpointHost) {
            $state['CallbackHostName'] = $endpointHost
            Write-KitState -Parameters $p -State $state
        }
        $botName = [string](Get-KitValue $outputs 'TEAMS_BOT_NAME' '')
        if ($botName) {
            $wanted = "https://$endpointHost/api/teams/messages"
            $bot = Invoke-AzJson @('bot', 'show', '--name', $botName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId)
            $botEndpoint = [string](Get-KitValue $bot 'properties.endpoint' '')
            $botArguments = @('bot', 'update', '--name', $botName, '--resource-group', $resourceGroup, '--subscription', $subscriptionId, '--endpoint', $wanted)
            if ($botEndpoint -eq $wanted) {
                Write-KitOk "The Teams bot's messaging endpoint is $wanted"
            } elseif ($WhatIf) {
                Write-KitInfo "Would point the Teams bot $botName at ${wanted}:"
                Write-KitCommand (Format-KitAzCommand $botArguments)
            } else {
                $null = Invoke-AzJson $botArguments
                if (Test-KitAzOk) { Write-KitOk "The Teams bot $botName sends messages to $wanted" }
                else {
                    $botSet = $false
                    Write-KitWarn "Could not set the Teams bot's messaging endpoint ($(Get-KitAzError)); run, or set it in Admin > Microsoft Teams > Check the bot:"
                    Write-KitCommand (Format-KitAzCommand $botArguments)
                }
            }
        }
    }

    Write-KitStep 'Smoke test through Front Door'
    $smoke = $null
    if ($WhatIf) {
        Write-KitInfo 'Shown after the deployment: a published path is answered by the app, the console is not published'
    } elseif (-not $endpointHost) {
        Write-KitSkip 'No endpoint name yet'
    } else {
        $deadline = [DateTime]::UtcNow.AddMinutes($SmokeTestMinutes)
        $announced = $false
        while ($true) {
            $smoke = Test-KitThroughFrontDoor -HostName $endpointHost
            if ($smoke.Passed -or $smoke.ConsolePublished -or [DateTime]::UtcNow -ge $deadline) { break }
            if (-not $announced) { Write-KitInfo "Waiting for Front Door's configuration to reach its edges (up to $SmokeTestMinutes minutes): $($smoke.Published)..."; $announced = $true }
            Start-Sleep -Seconds 30
        }
        if ($smoke.ConsolePublished) {
            Write-KitFail "https://$endpointHost/ is answered by the app: the console must never be published. Check the route's patterns (Publishing.Publish* and infra/front-door.bicep), then run this again"
        } elseif ($smoke.Passed) {
            Write-KitOk "https://$endpointHost/api/teams/assets/app-icon.png: $($smoke.Published); /: $($smoke.Console)"
        } elseif (-not $smoke.Reached) {
            Write-KitWarn "Front Door can't be reached from this machine ($($smoke.Published)): from any computer on the internet, https://$endpointHost/api/teams/assets/app-icon.png must answer 200 with the header X-Robots-Tag; or allow *.azurefd.net outbound here and run this again"
        } else {
            Write-KitWarn "Not through yet: $($smoke.Published); /: $($smoke.Console). Front Door may still be propagating, or the private link isn't approved: run this again in 10 minutes ($self)"
        }
    }

    if ($WhatIf) {
        exit (Complete-KitRun -Summary 'What-if: nothing was changed' -Next (Get-KitScriptCommand -Name 'Deploy-FrontDoor' -Parameters $p))
    }
    $smokeText = if (-not $smoke) { 'not run' } elseif ($smoke.Passed) { 'passed' } elseif ($smoke.ConsolePublished) { 'the console is published' } else { 'pending' }
    $detail = "endpoint $endpointHost; private link $(if ($approved) { 'approved' } else { 'pending' }); callbacks $(if ($callbackSet) { 'set' } else { 'not set' }); smoke test $smokeText"
    Set-KitStateStep -Parameters $p -Name 'frontDoor' -Result (Get-KitRunResult) -Detail $detail -State $state
    $done = $approved -and $callbackSet -and $botSet -and $smoke -and $smoke.Passed
    $next = if ($done) { Get-KitScriptCommand -Name 'Grant-WorkforceAccess' -Parameters $p -Arguments '-WhatIf' } else { "Fix what is above or wait 10 minutes, then run this again: $self" }
    exit (Complete-KitRun -Summary $detail -Next $next)
}

Write-KitStep 'DNS records'
$customDomainId = [string](Get-KitValue $state 'FrontDoor.CUSTOM_DOMAIN_ID' '')
$verificationId = [string](Get-KitValue $app 'properties.customDomainVerificationId' '')
$domain = $null
$token = [string](Get-KitValue $state 'FrontDoor.CUSTOM_DOMAIN_VALIDATION_TOKEN' '')
if ($customDomainId -and -not $WhatIf) {
    for ($attempt = 0; $attempt -lt 8; $attempt++) {
        $domain = Invoke-AzRest -Url "$($customDomainId)?api-version=$cdnApiVersion"
        $token = [string](Get-KitValue $domain 'properties.validationProperties.validationToken' $token)
        $validationNow = [string](Get-KitValue $domain 'properties.domainValidationState' '')
        if ($token -or $validationNow -eq 'Approved' -or -not $domain) { break }
        if ($attempt -eq 0) { Write-KitInfo "Waiting for Front Door's validation token..." }
        Start-Sleep -Seconds 15
    }
}
$unknown = '<known after the deployment>'
$records = @(
    [pscustomobject]@{ Where = 'Public DNS'; Name = $hostName; Type = 'CNAME'; Value = $(if ($endpointHost) { $endpointHost } else { $unknown }); For = 'the internet reaches Front Door (callbacks only)' }
    [pscustomobject]@{ Where = 'Public DNS'; Name = "_dnsauth.$hostName"; Type = 'TXT'; Value = $(if ($token) { $token } else { $unknown }); For = "Front Door validates the domain and issues its certificate" }
    [pscustomobject]@{ Where = 'Public DNS'; Name = "asuid.$hostName"; Type = 'TXT'; Value = $(if ($verificationId) { $verificationId } else { $unknown }); For = 'Container Apps checks the domain before binding it to the app' }
    [pscustomobject]@{ Where = 'Internal DNS'; Name = $hostName; Type = 'A'; Value = $(if ($staticIp) { $staticIp } else { $unknown }); For = "people and services inside the network reach the app's private IP" }
)
$missingPublic = 0
foreach ($record in $records) {
    $status = 'to create'
    if ($record.Where -eq 'Public DNS' -and $record.Value -ne $unknown) {
        $lookup = if ($record.Type -eq 'CNAME') { Resolve-KitPublicDns -Name $record.Name -Type A } else { Resolve-KitPublicDns -Name $record.Name -Type TXT }
        if (-not $lookup.Answered) { $status = "can't check: no public resolver answers from here" }
        elseif ($record.Type -eq 'CNAME' -and @($lookup.Chain) -contains $record.Value.ToLowerInvariant()) { $status = 'present' }
        elseif ($record.Type -eq 'TXT' -and @($lookup.Values) -contains $record.Value) { $status = 'present' }
        elseif ($record.Type -eq 'CNAME' -and @($lookup.Chain).Count) { $status = "points elsewhere ($(@($lookup.Chain)[0]))" }
        elseif ($record.Type -eq 'TXT' -and @($lookup.Values).Count) { $status = "other value ($(@($lookup.Values) -join ', '))" }
        else { $status = 'not in public DNS yet' }
        if ($status -ne 'present') { $missingPublic++ }
    }
    $record | Add-Member -NotePropertyName Status -NotePropertyValue $status
}

$internalZoneId = $p.Publishing.InternalDnsZoneId
if ($internalZoneId -and $staticIp) {
    $zoneParts = $internalZoneId -split '/'
    $zoneName = $zoneParts[-1].ToLowerInvariant()
    $recordName = if ($hostName -eq $zoneName) { '@' } else { $hostName.Substring(0, $hostName.Length - $zoneName.Length - 1) }
    $zoneArguments = @('--subscription', $zoneParts[2], '--resource-group', $zoneParts[4], '--zone-name', $zoneName, '--name', $recordName)
    $existing = Invoke-AzJson (@('network', 'private-dns', 'record-set', 'a', 'show') + $zoneArguments)
    $addresses = @(@(Get-KitValue $existing 'aRecords' @()) | ForEach-Object { [string](Get-KitValue $_ 'ipv4Address' '') })
    $internalRecord = $records | Where-Object { $_.Where -eq 'Internal DNS' }
    if ($addresses -contains $staticIp) {
        $internalRecord.Status = "present in $zoneName"
    } elseif ($WhatIf) {
        $internalRecord.Status = "would be added to $zoneName"
        Write-KitCommand (Format-KitAzCommand (@('network', 'private-dns', 'record-set', 'a', 'add-record', '--subscription', $zoneParts[2], '--resource-group', $zoneParts[4], '--zone-name', $zoneName, '--record-set-name', $recordName, '--ipv4-address', $staticIp)))
    } else {
        $null = Invoke-AzJson @('network', 'private-dns', 'record-set', 'a', 'add-record', '--subscription', $zoneParts[2], '--resource-group', $zoneParts[4], '--zone-name', $zoneName, '--record-set-name', $recordName, '--ipv4-address', $staticIp)
        if (Test-KitAzOk) { $internalRecord.Status = "added to $zoneName"; Write-KitOk "Internal A record $recordName.$zoneName -> $staticIp added" }
        else { $internalRecord.Status = 'to create'; Write-KitWarn "Could not add the internal A record to ${zoneName}: $(Get-KitAzError)" }
    }
    $stale = @($addresses | Where-Object { $_ -and $_ -ne $staticIp })
    if ($stale.Count) {
        Write-KitWarn "The internal A record also points at $($stale -join ', '): remove the old address(es) once you have checked them: $(Format-KitAzCommand @('network', 'private-dns', 'record-set', 'a', 'remove-record', '--subscription', $zoneParts[2], '--resource-group', $zoneParts[4], '--zone-name', $zoneName, '--record-set-name', $recordName, '--ipv4-address', $stale[0]))"
    }
}
$table = $records | Format-Table -Property Where, Type, Name, Value, Status -Wrap | Out-String -Width 220
Write-Host $table.TrimEnd()
$dnsFile = Join-Path $statePath 'dns-records.md'
$lines = [System.Collections.Generic.List[string]]::new()
$lines.Add("# DNS records for $hostName")
$lines.Add('')
$lines.Add("For the DNS team. Front Door publishes only the callback paths on this name; inside the network the same name reaches the app's private IP. Written by Deploy-FrontDoor.ps1 on $(Get-Date -Format 'yyyy-MM-dd HH:mm zzz').")
$lines.Add('')
$lines.Add('| Where | Type | Name | Value | For | Status |')
$lines.Add('| --- | --- | --- | --- | --- | --- |')
foreach ($record in $records) { $lines.Add("| $($record.Where) | $($record.Type) | ``$($record.Name)`` | ``$($record.Value)`` | $($record.For) | $($record.Status) |") }
$lines.Add('')
$lines.Add('- The TXT `_dnsauth` value expires after 7 days without validation: run Deploy-FrontDoor.ps1 again to read the current one.')
$lines.Add('- Keep the TXT `asuid` record: Container Apps checks it each time the host name is bound again.')
[System.IO.File]::WriteAllText($dnsFile, (($lines -join "`r`n") + "`r`n"), [System.Text.UTF8Encoding]::new($false))
Write-KitInfo "Saved for the DNS team: $(Format-KitPathArgument $dnsFile)"
if ($missingPublic -gt 0 -and -not $WhatIf) { Write-KitWarn "$missingPublic public record(s) not answered by public DNS yet: give $(Format-KitPathArgument $dnsFile) to the DNS team" }

Write-KitStep "The custom domain's validation"
$validation = [string](Get-KitValue $domain 'properties.domainValidationState' (Get-KitValue $state 'FrontDoor.CUSTOM_DOMAIN_VALIDATION_STATE' ''))
$validated = $false
if ($WhatIf) {
    Write-KitInfo 'Shown after the deployment'
} elseif ($validation -eq 'Approved') {
    $validated = $true
    $certificateState = [string](Get-KitValue $domain 'properties.deploymentStatus' '')
    Write-KitOk "Validated; Front Door's managed certificate: $(if ($certificateState) { $certificateState } else { 'requested' })"
} elseif ($validation -in 'Rejected', 'TimedOut') {
    $domainName = ($customDomainId -split '/')[-1]
    Write-KitFail "$($validation): regenerate the token ($(Format-KitAzCommand @('afd', 'custom-domain', 'regenerate-validation-token', '--resource-group', $resourceGroup, '--profile-name', $p.Names.FrontDoorProfile, '--custom-domain-name', $domainName))), update the TXT record _dnsauth.$hostName, then run this again"
} else {
    Write-KitWarn "$(if ($validation) { $validation } else { 'Pending' }): Front Door validates the domain once the TXT record _dnsauth.$hostName is in public DNS (up to an hour after); run this again every 10 to 15 minutes"
}

if ($WhatIf) {
    exit (Complete-KitRun -Summary 'What-if: nothing was changed' -Next (Get-KitScriptCommand -Name 'Deploy-FrontDoor' -Parameters $p))
}
$detail = "endpoint $endpointHost; private link $(if ($approved) { 'approved' } else { 'pending' }); domain $(if ($validation) { $validation } else { 'Pending' })"
Set-KitStateStep -Parameters $p -Name 'frontDoor' -Result (Get-KitRunResult) -Detail $detail -State $state
$bound = [bool](Get-KitValue $state 'CustomDomain.BoundAt' '')
$next = if (-not $bound) {
    "When the DNS team has created the records in $(Format-KitPathArgument $dnsFile), the engineer runs: $bindCommand"
} elseif (-not $approved -or -not $validated -or $missingPublic -gt 0) {
    "Run this again in 10 to 15 minutes until the private link and the domain are approved: $self"
} else {
    Get-KitScriptCommand -Name 'Grant-WorkforceAccess' -Parameters $p -Arguments '-WhatIf'
}
exit (Complete-KitRun -Summary $detail -Next $next)
