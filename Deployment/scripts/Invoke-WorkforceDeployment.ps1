<#
.SYNOPSIS
    Plans, previews or runs the deployment with scripts/deploy-enterprise.ps1, using the parameter file's values.

.DESCRIPTION
    Checks the parameter file, resolves the sign-in app registration's client ID (the one New-SignInAppRegistration.ps1
    created, or SignIn.ClientId), builds every parameter of scripts/deploy-enterprise.ps1 from the file, checks the
    script accepts them, and runs it with its output shown as it comes:

      -Mode Plan    -PlanOnly: prints the plan, every command and the template's parameters; nothing is read from or
                    changed in Azure (no sign-in needed).
      -Mode WhatIf  -WhatIf: reads Azure and runs Azure Resource Manager what-if; nothing is changed.
      -Mode Deploy  deploys: providers, subnets, private DNS, infra/app.bicep, the image, the rollout, the environment's
                    private DNS record and the sign-in redirect URI (30 to 50 minutes). The deployment's outputs go to
                    Deployment/state/<rg>/outputs.json and state.json, with the image.

    After a deployment, when the host name had been bound to the app before, it runs Set-WorkforceCustomDomain.ps1 again
    (an infrastructure run resets the container app's custom domains). Every mode is safe to run again. The last lines
    are "RESULT: PASS|WARN|FAIL" and the next command; exit code 0 unless it failed.

.PARAMETER Path
    The parameter file. Default: Deployment/deployment.parameters.psd1.

.PARAMETER Mode
    Plan (default), WhatIf or Deploy.

.PARAMETER ImageTag
    Roll out this image tag, already in the registry, instead of building one (default: Image.Tag).

.PARAMETER SkipCustomDomain
    After -Mode Deploy, don't bind the host name again.

.EXAMPLE
    ./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Plan

.EXAMPLE
    ./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode WhatIf

.EXAMPLE
    ./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy

.EXAMPLE
    # Roll out an image that is already in the registry (an earlier build), without building
    ./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy -ImageTag v1764316800
#>
#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $Path = (Join-Path (Split-Path -Parent $PSScriptRoot) 'deployment.parameters.psd1'),
    [ValidateSet('Plan', 'WhatIf', 'Deploy')] [string] $Mode = 'Plan',
    [string] $ImageTag = '',
    [switch] $SkipCustomDomain
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DeploymentKit.psm1') -Force

$modeText = @{ Plan = 'plan (-PlanOnly: nothing is read from or changed in Azure)'; WhatIf = 'what-if (Azure is read, nothing is changed)'; Deploy = 'deploy' }[$Mode]
Start-KitRun -Title "Deployment: $modeText" -Detail (Format-KitPathArgument $Path)
$self = Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters @{ Meta = @{ Path = $Path } } -Arguments "-Mode $Mode$(if ($ImageTag) { " -ImageTag $ImageTag" })"

Write-KitStep 'Read the parameter file'
try {
    $parameters = Import-WorkforceParameters -Path $Path
} catch {
    foreach ($problem in @(Get-KitParameterProblems $_)) { Write-KitFail $problem }
    exit (Complete-KitRun -Failed -Summary 'The parameter file has problems' -Next (Get-KitScriptCommand -Name 'Test-DeploymentParameters' -Parameters @{ Meta = @{ Path = $Path } }))
}
Write-KitOk "$(Format-KitPathArgument $parameters.Meta.Path) is valid"
foreach ($warning in @($parameters.Meta.Warnings)) { Write-KitInfo "File warning (accepted with Test-DeploymentParameters.ps1): $warning" }
$state = Read-KitState -Parameters $parameters

Write-KitStep 'Sign-in app registration'
$client = Resolve-WorkforceClientId -Parameters $parameters -State $state
$clientId = $client.ClientId
if ($client.Missing) {
    $create = Get-KitScriptCommand -Name 'New-SignInAppRegistration' -Parameters $parameters
    if ($Mode -eq 'Plan') {
        $clientId = '<sign-in-app-client-id>'
        Write-KitWarn "The sign-in app registration '$($parameters.SignIn.AppRegistrationName)' isn't created yet: the plan shows a placeholder; $create creates it before -Mode WhatIf"
    } else {
        Write-KitFail "The sign-in app registration '$($parameters.SignIn.AppRegistrationName)' isn't created yet: run $create first"
        exit (Complete-KitRun -Summary 'No sign-in app registration yet' -Next $create)
    }
} elseif ($clientId) {
    Write-KitOk "Client ID $clientId ($($client.Source))"
} else {
    Write-KitInfo 'No sign-in in front of the app: SignIn.RequireSignIn is $false and there is no client ID'
}

if ($Mode -ne 'Plan') {
    Write-KitStep 'Azure sign-in and the preflight'
    if (-not (Assert-KitAzureContext -Parameters $parameters)) {
        exit (Complete-KitRun -Summary 'Not signed in to the right tenant and subscription' -Next "az login --tenant $($parameters.Azure.TenantId) (the engineer, in their own terminal), then: $self")
    }
    $preflight = Get-KitValue $state 'Steps.preflight' $null
    if (-not $preflight) {
        Write-KitWarn "The preflight hasn't run for this resource group: $(Get-KitScriptCommand -Name 'Test-AzurePrerequisites' -Parameters $parameters)"
    } elseif ((Get-KitValue $preflight 'Result' '') -eq 'FAIL') {
        Write-KitWarn "The last preflight ($(Format-KitTime (Get-KitValue $preflight 'At' ''))) failed: fix it and run it again before deploying"
    } else {
        Write-KitOk "Preflight $(Get-KitValue $preflight 'Result' '') at $(Format-KitTime (Get-KitValue $preflight 'At' ''))"
    }
}

$build = Get-WorkforceBuildMode -Parameters $parameters -ImageTag $ImageTag
$buildText = switch ($build) {
    'Reuse' { "rolls out the image tag $(if ($ImageTag) { $ImageTag } else { $parameters.Image.Tag }) already in the registry (no build)" }
    'Docker' { 'built with Docker on this machine and pushed to the private registry (Docker must be running)' }
    default { 'built in Azure Container Registry (az acr build)' }
}
Write-KitInfo "Image: $buildText"

Write-KitStep 'Check scripts/deploy-enterprise.ps1 accepts the parameters'
$statePath = Get-KitStatePath -Parameters $parameters
$outputsFile = if ($Mode -eq 'Deploy') { Join-Path $statePath 'outputs.json' } else { '' }
$arguments = Get-EnterpriseScriptArguments -Parameters $parameters -Mode $Mode -ClientId $clientId -OutputsFile $outputsFile -ImageTag $ImageTag -State $state
$bindingProblems = @(Test-EnterpriseScriptBinding -Arguments $arguments)
if ($bindingProblems.Count -gt 0) {
    foreach ($problem in $bindingProblems) { Write-KitFail $problem }
    exit (Complete-KitRun -Summary 'scripts/deploy-enterprise.ps1 does not accept these parameters' -Next 'Update the repository (the kit and the script must come from the same version), then run this again')
}
Write-KitOk "It accepts all $($arguments.Count) parameters:"
Write-KitCommand './scripts/deploy-enterprise.ps1 `'
foreach ($line in @(Format-KitArguments $arguments)) { Write-KitCommand "    $line" }

Write-KitStep "Run scripts/deploy-enterprise.ps1 ($Mode)"
if ($Mode -eq 'Deploy') {
    Write-KitInfo 'About 30 to 50 minutes: providers, subnets, private DNS zones, infra/app.bicep, the image and the rollout. Do not cancel it.'
    if (Test-Path -LiteralPath $outputsFile) { Remove-Item -LiteralPath $outputsFile -Force }
}
$enterpriseScript = Get-EnterpriseScriptPath
$script:EnterpriseScriptSucceeded = $false
$failure = ''
try {
    # The enterprise script is not written for strict mode: run it in a scope without it.
    & {
        Set-StrictMode -Off
        & $enterpriseScript @arguments
        $script:EnterpriseScriptSucceeded = $?
    }
} catch {
    $script:EnterpriseScriptSucceeded = $false
    $failure = $_.Exception.Message
}
Write-Host ''
Write-KitStep 'Result'
$stepName = @{ Plan = 'plan'; WhatIf = 'whatIf'; Deploy = 'deploy' }[$Mode]
if (-not $script:EnterpriseScriptSucceeded) {
    Write-KitFail "scripts/deploy-enterprise.ps1 stopped$(if ($failure) { ": $failure" } else { ' (its ERROR line above says why)' })"
    Set-KitStateStep -Parameters $parameters -Name $stepName -Result FAIL -Detail 'scripts/deploy-enterprise.ps1 failed' -State $state
    exit (Complete-KitRun -Summary "The $Mode run failed" -Next "Fix the cause (Deployment/copilot-deployment-instructions.md, phase 4.5 and section 5), then run the same command again: $self")
}

if ($Mode -eq 'Plan') {
    Write-KitOk 'The plan is complete: nothing was read from or changed in Azure'
    Set-KitStateStep -Parameters $parameters -Name $stepName -Result (Get-KitRunResult) -Detail 'deploy-enterprise.ps1 -PlanOnly' -State $state
    exit (Complete-KitRun -Summary 'Plan printed above' -Next (Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $parameters -Arguments '-Mode WhatIf'))
}
if ($Mode -eq 'WhatIf') {
    Write-KitOk 'What-if is complete: nothing was changed (count the Create, Modify and Delete lines above)'
    Set-KitStateStep -Parameters $parameters -Name $stepName -Result (Get-KitRunResult) -Detail 'deploy-enterprise.ps1 -WhatIf' -State $state
    exit (Complete-KitRun -Summary 'What-if printed above' -Next (Get-KitScriptCommand -Name 'Invoke-WorkforceDeployment' -Parameters $parameters -Arguments "-Mode Deploy$(if ($ImageTag) { " -ImageTag $ImageTag" })"))
}

# Deploy: record what the deployment made.
if (Test-Path -LiteralPath $outputsFile -PathType Leaf) {
    $read = Read-KitOutputsFile -Path $outputsFile
    $state['Outputs'] = $read.Outputs
    if ($read.ImageTag) { $state['ImageTag'] = $read.ImageTag }
    if ($read.Image) { $state['Image'] = $read.Image }
    Write-KitOk "$($read.Outputs.Count) outputs recorded in $(Format-KitPathArgument (Join-Path $statePath 'state.json'))"
} else {
    Write-KitWarn 'scripts/deploy-enterprise.ps1 wrote no outputs file: reading the deployment''s outputs from Azure instead'
    $latest = Get-KitLatestDeploymentOutputs -Parameters $parameters
    if ($latest) {
        $state['Outputs'] = $latest.Outputs
        Write-KitOk "$($latest.Outputs.Count) outputs of deployment $($latest.Name) recorded"
    } else {
        Write-KitFail "No successful deployment of infra/app.bicep found in $($parameters.Azure.ResourceGroupName)"
    }
    $appName = [string](Get-KitValue $state 'Outputs.SERVICE_WEB_NAME' '')
    if ($appName) {
        $app = Invoke-AzJson @('containerapp', 'show', '--name', $appName, '--resource-group', $parameters.Azure.ResourceGroupName, '--subscription', $parameters.Azure.SubscriptionId)
        $image = [string](Get-KitValue $app 'properties.template.containers.0.image' '')
        if ($image) { $state['Image'] = $image; $state['ImageTag'] = ($image -split ':')[-1] }
    }
}
Write-KitState -Parameters $parameters -State $state
$outputs = $state['Outputs']
$hostName = Get-WorkforcePublicHostName -Parameters $parameters
$appAddress = if ($hostName) { "https://$hostName" } else { [string](Get-KitValue $outputs 'SERVICE_WEB_URI' '') }
Write-KitInfo "App:       $appAddress"
Write-KitInfo "Identity:  client ID $(Get-KitValue $outputs 'MANAGED_IDENTITY_CLIENT_ID' '?'), principal ID $(Get-KitValue $outputs 'MANAGED_IDENTITY_PRINCIPAL_ID' '?')"
Write-KitInfo "Image:     $(Get-KitValue $state 'Image' '?')"
if (Get-KitValue $outputs 'CONTAINER_ENVIRONMENT_STATIC_IP' '') { Write-KitInfo "Private IP: $(Get-KitValue $outputs 'CONTAINER_ENVIRONMENT_STATIC_IP' '')" }

if ((Get-KitValue $state 'CustomDomain.BoundAt' '') -and -not $SkipCustomDomain) {
    Write-KitStep 'Bind the host name again (an infrastructure run resets the container app''s custom domains)'
    $code = Invoke-KitScript -Name 'Set-WorkforceCustomDomain' -Arguments @('-Path', $parameters.Meta.Path, '-NoPrompt')
    $state = Read-KitState -Parameters $parameters
    if ($code -eq 0) {
        Write-KitOk "$hostName is bound to the app again"
    } else {
        Write-KitWarn "$hostName isn't bound again yet: the engineer runs, in their own terminal: $(Get-KitScriptCommand -Name 'Set-WorkforceCustomDomain' -Parameters $parameters -Arguments '-PfxPassword (Read-Host -AsSecureString ''Certificate password'')')"
    }
}
Set-KitStateStep -Parameters $parameters -Name $stepName -Result (Get-KitRunResult) -Detail "image $(Get-KitValue $state 'ImageTag' '')" -State $state

$next = if ($parameters.Publishing.FrontDoor -and -not (Get-KitValue $state 'Steps.frontDoor' $null)) {
    Get-KitScriptCommand -Name 'Deploy-FrontDoor' -Parameters $parameters -Arguments '-WhatIf'
} elseif ($hostName -and -not (Get-KitValue $state 'CustomDomain.BoundAt' '')) {
    Get-KitScriptCommand -Name 'Set-WorkforceCustomDomain' -Parameters $parameters -Arguments '-PfxPassword (Read-Host -AsSecureString ''Certificate password'')'
} elseif (-not (Get-KitValue $state 'Steps.grants' $null)) {
    Get-KitScriptCommand -Name 'Grant-WorkforceAccess' -Parameters $parameters -Arguments '-WhatIf'
} else {
    Get-KitScriptCommand -Name 'Test-WorkforceDeployment' -Parameters $parameters
}
exit (Complete-KitRun -Summary "Deployed: $appAddress" -Next $next)
