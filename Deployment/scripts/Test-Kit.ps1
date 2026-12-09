<#
.SYNOPSIS
    The kit's offline self-test: proves the scripts, the parameter files and scripts/deploy-enterprise.ps1 still fit
    together. Nothing touches Azure; for CI and before every change to the kit.

.DESCRIPTION
    1. Every kit script, the module, scripts/deploy-enterprise.ps1 and Deployment/Setup-DevMachine.ps1 parse, and the
       setup script still runs in Windows PowerShell 5.1 (ASCII, no PowerShell 7 syntax): it installs PowerShell 7.
    2. The module's derived values: the published paths (the callbacks, /brand-assets/* included, never the console),
       the callback host (the custom domain, else Front Door's name from the state), and the enterprise script's
       arguments with and without Front Door's name (CallbackHostName, DnsLinkVNetId), which the script accepts.
    3. Every file in Deployment/examples passes Test-DeploymentParameters.ps1 and plans with
       Invoke-WorkforceDeployment.ps1 -Mode Plan (scripts/deploy-enterprise.ps1 -PlanOnly: no Azure).
    4. The template, Deployment/deployment.parameters.psd1, fails with placeholder problems only.

    The state goes to a temporary folder (WORKFORCE_KIT_STATE_ROOT), removed at the end. The last line is
    "RESULT: PASS|FAIL"; exit code 0 or 1.

.EXAMPLE
    ./Deployment/scripts/Test-Kit.ps1
#>
#Requires -Version 7.4
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

$kit = $PSScriptRoot
$root = Split-Path -Parent (Split-Path -Parent $kit)
$pwsh = (Get-Process -Id $PID).Path
$failures = [System.Collections.Generic.List[string]]::new()
$passed = 0

function Test-That {
    param([string] $Name, [scriptblock] $Check)
    try {
        $detail = & $Check
        Write-Host "  [PASS] $Name$(if ($detail) { ": $detail" })" -ForegroundColor Green
        $script:passed++
    } catch {
        Write-Host "  [FAIL] ${Name}: $($_.Exception.Message)" -ForegroundColor Red
        $script:failures.Add($Name)
    }
}

function Invoke-KitScriptProcess {
    param([string] $Name, [string[]] $Arguments)
    $output = & $pwsh -NoProfile -NoLogo -File (Join-Path $kit "$Name.ps1") @Arguments 2>&1 | ForEach-Object { "$_" }
    return [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = @($output) }
}

$stateRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('workforce-kit-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$savedStateRoot = $env:WORKFORCE_KIT_STATE_ROOT
$savedNonInteractive = $env:WORKFORCE_KIT_NONINTERACTIVE
$env:WORKFORCE_KIT_STATE_ROOT = $stateRoot
$env:WORKFORCE_KIT_NONINTERACTIVE = '1'
try {
    Write-Host ''
    Write-Host '=== AI Workforce deployment kit: self-test (offline) ===' -ForegroundColor Cyan

    Write-Host '==> The scripts parse' -ForegroundColor Cyan
    $setup = Join-Path (Split-Path -Parent $kit) 'Setup-DevMachine.ps1'
    $files = @(Get-ChildItem -Path $kit -Include '*.ps1', '*.psm1' -File -Recurse) + @(Get-Item (Join-Path (Join-Path $root 'scripts') 'deploy-enterprise.ps1')) + @(Get-Item $setup)
    foreach ($file in $files) {
        Test-That "$($file.Name) parses" {
            $errors = $null
            $null = [System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$null, [ref]$errors)
            if ($errors.Count) { throw (($errors | Select-Object -First 3 | ForEach-Object { "line $($_.Extent.StartLineNumber): $($_.Message)" }) -join '; ') }
        }
    }
    Test-That 'Setup-DevMachine.ps1 runs in Windows PowerShell 5.1 (it installs PowerShell 7)' {
        $bytes = [System.IO.File]::ReadAllBytes($setup)
        $high = [array]::FindIndex($bytes, [Predicate[byte]] { param($b) $b -gt 127 })
        if ($high -ge 0) { throw "a non-ASCII character at byte ${high}: Windows PowerShell reads a file without a BOM as ANSI" }
        $ast = [System.Management.Automation.Language.Parser]::ParseFile($setup, [ref]$null, [ref]$null)
        $newer = @($ast.FindAll({
                    param($n)
                    $n -is [System.Management.Automation.Language.TernaryExpressionAst] -or $n -is [System.Management.Automation.Language.PipelineChainAst] -or
                    ($n -is [System.Management.Automation.Language.BinaryExpressionAst] -and $n.Operator -eq 'QuestionQuestion') -or
                    ($n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Operator -eq 'QuestionQuestionEquals') -or
                    (($n -is [System.Management.Automation.Language.MemberExpressionAst] -or $n -is [System.Management.Automation.Language.IndexExpressionAst]) -and $n.NullConditional) -or
                    ($n -is [System.Management.Automation.Language.CommandParameterAst] -and $n.ParameterName -in 'Parallel', 'AsHashtable', 'SkipCertificateCheck', 'SkipHttpErrorCheck', 'AsByteStream', 'AdditionalChildPath') -or
                    ($n -is [System.Management.Automation.Language.VariableExpressionAst] -and $n.VariablePath.UserPath -in 'IsWindows', 'IsLinux', 'IsMacOS', 'IsCoreCLR')
                }, $true))
        if ($newer.Count) { throw ('PowerShell 7 only, line ' + (($newer | ForEach-Object { $_.Extent.StartLineNumber } | Select-Object -Unique) -join ', ')) }
        if ($ast.ScriptRequirements -and $ast.ScriptRequirements.RequiredPSVersion -and $ast.ScriptRequirements.RequiredPSVersion.Major -gt 5) { throw '#Requires a version above 5.1' }
        'ASCII, Windows PowerShell 5.1 syntax'
    }

    Write-Host "==> The module's derived values" -ForegroundColor Cyan
    Import-Module (Join-Path $kit 'DeploymentKit.psm1') -Force
    $example = Join-Path (Join-Path (Split-Path -Parent $kit) 'examples') 'test-private.parameters.psd1'
    $custom = Join-Path (Join-Path (Split-Path -Parent $kit) 'examples') 'custom-domain.parameters.psd1'
    $p = Import-WorkforceParameters -Path $example
    $c = Import-WorkforceParameters -Path $custom
    $edge = 'ai-workforce-abc123.z01.azurefd.net'
    $frontDoorState = @{ FrontDoor = @{ FRONT_DOOR_ENDPOINT_HOSTNAME = $edge.ToUpperInvariant() } }

    Test-That 'The published paths: the callbacks and the cards'' pictures, never the console' {
        $paths = @(Get-PublishedPaths -Parameters $p)
        foreach ($path in '/api/acs/callbacks', '/ws/acs-media', '/api/teams/messages', '/api/teams/assets/*', '/brand-assets/*', '/api/public/*') { if ($path -notin $paths) { throw "$path is missing" } }
        foreach ($path in '/', '/*', '/api/*', '/index.html') { if ($path -in $paths) { throw "$path would publish the console" } }
        $gate = Get-Content -Raw (Join-Path (Join-Path $root 'server') 'sign-in-gate.js')
        foreach ($path in $paths) { if (-not $gate.Contains("`"$path`"")) { throw "$path is not one of the sign-in gate's public paths (server/sign-in-gate.js)" } }
        "$($paths.Count) paths"
    }
    Test-That 'The callback host: Front Door''s name once deployed, the custom domain when there is one' {
        if (Get-WorkforceCallbackHostName -Parameters $p -State @{}) { throw 'a host before Front Door is deployed' }
        $got = Get-WorkforceCallbackHostName -Parameters $p -State $frontDoorState
        if ($got -ne $edge) { throw "got '$got'" }
        $got = Get-WorkforceCallbackHostName -Parameters $c -State $frontDoorState
        if ($got -ne 'workforce.contoso.com') { throw "custom domain: got '$got'" }
        $edge
    }
    Test-That 'The enterprise script''s arguments keep the callback host and link the resolver''s VNet' {
        $before = Get-EnterpriseScriptArguments -Parameters $p -Mode Plan -ClientId '11111111-1111-1111-1111-111111111111' -State @{}
        if ($before.Contains('CallbackHostName') -or $before.Contains('PublicHostName')) { throw 'a host name before Front Door is deployed' }
        if ($before['DnsLinkVNetId'] -ne $p.Network.DnsResolverVNetId) { throw 'DnsLinkVNetId is not the resolver''s VNet' }
        $after = Get-EnterpriseScriptArguments -Parameters $p -Mode Deploy -ClientId '11111111-1111-1111-1111-111111111111' -State $frontDoorState
        if ($after['CallbackHostName'] -ne $edge) { throw "CallbackHostName is '$($after['CallbackHostName'])'" }
        $problems = @(Test-EnterpriseScriptBinding -Arguments $after)
        if ($problems.Count) { throw ($problems -join '; ') }
        $withDomain = Get-EnterpriseScriptArguments -Parameters $c -Mode Plan -ClientId '11111111-1111-1111-1111-111111111111' -State $frontDoorState
        if ($withDomain.Contains('CallbackHostName') -or $withDomain['PublicHostName'] -ne 'workforce.contoso.com') { throw 'with a custom domain, the one name serves both' }
        "$($after.Count) arguments accepted"
    }
    Test-That 'The size: Production, the same in the kit and the template; the Fabric capacity administered by the first administrators' {
        $splat = Get-EnterpriseScriptArguments -Parameters $p -Mode Plan -ClientId '11111111-1111-1111-1111-111111111111' -State @{}
        if ($splat['Sizing'] -ne 'Production') { throw "Sizing is '$($splat['Sizing'])'" }
        if (-not $splat['FabricCapacity']) { throw 'no Fabric capacity' }
        $admins = @($splat['FabricAdmins']) -join ', '
        if ($admins -ne 'first.admin@contoso.com, second.admin@contoso.com') { throw "FabricAdmins: $admins" }
        $template = Import-PowerShellDataFile -Path (Join-Path (Split-Path -Parent $kit) 'deployment.parameters.psd1')
        if ($template.ContainsKey('Sizing')) { throw 'deployment.parameters.psd1 still asks for a size' }
        if (-not $template.Services.FabricCapacity) { throw 'deployment.parameters.psd1 doesn''t create the Fabric capacity' }
        $bicep = Get-Content -Raw (Join-Path (Join-Path $root 'infra') 'app.bicep')
        if ($bicep -notmatch "param sizing string = 'Production'") { throw 'infra/app.bicep doesn''t default to Production' }
        # The kit checks what the template deploys: the two must describe the same size.
        $block = [regex]::Match($bicep, '(?s)\n  Production: \{(.*?)\n  \}').Groups[1].Value
        $size = Get-WorkforceSize -Parameters $p
        $expected = [ordered]@{
            workloadProfile = "'$($size.WorkloadProfile)'"; workloadNodes = $size.WorkloadNodes; zoneRedundant = "$($size.ZoneRedundant)".ToLowerInvariant()
            cpu = "'$($size.AppCpu.ToString('0.0', [cultureinfo]::InvariantCulture))'"; memory = "'$($size.AppMemory -replace 'Gi$', '.0Gi')'"
            searchSku = "'$($size.SearchSku)'"; searchReplicas = $size.SearchReplicas; sqlZoneRedundant = "$($size.SqlZoneRedundant)".ToLowerInvariant()
            shareGiB = $size.ShareGiB; logRetentionDays = $size.LogRetentionDays; fabricSku = "'$($size.FabricSku)'"
        }
        foreach ($key in $expected.Keys) {
            if ($block -notmatch "(?m)^\s+$key`: $([regex]::Escape([string]$expected[$key]))\s*$") { throw "app.bicep's Production $key isn't $($expected[$key]) (Get-WorkforceSize)" }
        }
        if ($block -notmatch "sqlSku: \{ name: '$($size.SqlSku)', tier: '$($size.SqlTier)', family: 'Gen5', capacity: $($size.SqlVCores) \}") { throw "app.bicep's Production sqlSku isn't $($size.SqlSku) with $($size.SqlVCores) vCores" }
        if ($bicep -notmatch "retentionDays: $($size.SqlBackupDays),") { throw "app.bicep doesn't keep the database's backups $($size.SqlBackupDays) days" }
        "Production ($($expected.Count + 2) values match), Fabric $($size.FabricSku) for $admins"
    }
    Test-That 'The models: an existing resource''s deployments reach the enterprise script; an old file''s Sizing still reads' {
        $splat = Get-EnterpriseScriptArguments -Parameters $c -Mode Plan -ClientId '11111111-1111-1111-1111-111111111111' -State @{}
        if (-not $splat['ExistingAiResourceId'] -or $splat['ExistingChatDeployment'] -ne $c.AI.ExistingChatDeployment -or $splat['ExistingEmbeddingDeployment'] -ne $c.AI.ExistingEmbeddingDeployment) { throw 'the existing resource''s values are not passed' }
        $own = Get-EnterpriseScriptArguments -Parameters $p -Mode Plan -ClientId '11111111-1111-1111-1111-111111111111' -State @{}
        if ($own.Contains('ExistingAiResourceId') -or $own.Contains('ExistingChatDeployment')) { throw 'an existing resource without one in the file' }
        $legacy = Join-Path $stateRoot 'legacy.parameters.psd1'
        New-Item -ItemType Directory -Path $stateRoot -Force | Out-Null
        $text = (Get-Content -Raw $example).Replace("    AI           = @{", "    Sizing       = @{ Profile = 'Launch'; FabricCapacity = `$false; FabricLocation = 'swedencentral' }`r`n    AI           = @{")
        $text = $text -replace "(?m)^\s+FabricCapacity\s+= \`$true\r?\n", '' -replace "(?m)^\s+FabricLocation\s+= ''\r?\n", ''
        Set-Content -LiteralPath $legacy -Value $text -Encoding utf8
        $old = Import-WorkforceParameters -Path $legacy
        if ($old.Services.FabricCapacity -or $old.Azure.FabricLocation -ne 'swedencentral') { throw "the old Sizing values were not read (FabricCapacity $($old.Services.FabricCapacity), FabricLocation '$($old.Azure.FabricLocation)')" }
        if (-not @($old.Meta.Warnings | Where-Object { $_ -like 'Sizing:*' }).Count) { throw 'no warning about the old Sizing section' }
        "$(($splat['ExistingAiResourceId'] -split '/')[-1]): $($splat['ExistingChatDeployment']), $($splat['ExistingEmbeddingDeployment']); an old Sizing section is read with a warning"
    }
    Test-That 'The state keeps the deployment''s outputs whatever casing Azure returns their names in' {
        # Azure Resource Manager returns SERVICE_WEB_NAME as servicE_WEB_NAME; the phase scripts must still find it.
        $isolated = Import-WorkforceParameters -Path $example
        $isolated.Azure.ResourceGroupName = 'rg-kit-selftest-outputs'
        $file = Join-Path (Get-KitStatePath -Parameters $isolated) 'outputs.json'
        '{"outputs":{"servicE_WEB_NAME":{"type":"String","value":"ai-workforce"},"azurE_CONTAINER_ENVIRONMENT_NAME":{"type":"String","value":"cae-x"},"alerT_RULE_NAMES":{"type":"Array","value":["alr-a"]}},"imageTag":"v1"}' | Set-Content -LiteralPath $file -Encoding utf8
        $state = Read-KitState -Parameters $isolated
        $state['Outputs'] = (Read-KitOutputsFile -Path $file).Outputs
        Write-KitState -Parameters $isolated -State $state
        $again = Read-KitState -Parameters $isolated
        if ($again.Outputs['SERVICE_WEB_NAME'] -ne 'ai-workforce' -or $again.Outputs['service_web_name'] -ne 'ai-workforce') { throw "Outputs['SERVICE_WEB_NAME'] is '$($again.Outputs['SERVICE_WEB_NAME'])'" }
        if ('SERVICE_WEB_NAME' -cnotin @($again.Outputs.Keys)) { throw "saved as $(@($again.Outputs.Keys) -join ', ')" }
        if ($again.Outputs['ALERT_RULE_NAMES'] -isnot [array] -or @($again.Outputs['ALERT_RULE_NAMES']).Count -ne 1) { throw 'a one-item list lost its list' }
        $resolved = Resolve-KitOutputs -Parameters $isolated -State $again -Required 'SERVICE_WEB_NAME', 'AZURE_CONTAINER_ENVIRONMENT_NAME'
        if ($resolved.Missing.Count) { throw "missing $($resolved.Missing -join ', ')" }
        'servicE_WEB_NAME is saved and read as SERVICE_WEB_NAME'
    }
    Test-That 'The template needs no custom domain or certificate' {
        $schemaDefault = (Import-PowerShellDataFile -Path (Join-Path (Split-Path -Parent $kit) 'deployment.parameters.psd1')).Publishing
        if ($schemaDefault.PublicHostName -or $schemaDefault.CertificatePfxPath) { throw 'the template asks for a custom domain or a certificate' }
    }

    Write-Host '==> The examples validate and plan' -ForegroundColor Cyan
    foreach ($file in @(Get-ChildItem -Path (Join-Path (Split-Path -Parent $kit) 'examples') -Filter '*.psd1' -File)) {
        Test-That "$($file.Name): Test-DeploymentParameters.ps1" {
            $run = Invoke-KitScriptProcess -Name 'Test-DeploymentParameters' -Arguments @('-Path', $file.FullName)
            if ($run.ExitCode -ne 0) { throw (@($run.Output | Where-Object { $_ -match '\[FAIL\]|RESULT' }) -join ' | ') }
            ($run.Output | Where-Object { $_ -match '^RESULT' } | Select-Object -Last 1)
        }
        Test-That "$($file.Name): Invoke-WorkforceDeployment.ps1 -Mode Plan" {
            $run = Invoke-KitScriptProcess -Name 'Invoke-WorkforceDeployment' -Arguments @('-Path', $file.FullName, '-Mode', 'Plan')
            if ($run.ExitCode -ne 0) { throw (@($run.Output | Where-Object { $_ -match '\[FAIL\]|ERROR|RESULT' } | Select-Object -First 5) -join ' | ') }
            ($run.Output | Where-Object { $_ -match '^RESULT' } | Select-Object -Last 1)
        }
    }

    Write-Host '==> The template' -ForegroundColor Cyan
    Test-That 'deployment.parameters.psd1 fails with placeholder problems only' {
        $run = Invoke-KitScriptProcess -Name 'Test-DeploymentParameters' -Arguments @()
        if ($run.ExitCode -eq 0) { throw 'it passed: the template must keep its placeholders' }
        $problems = @($run.Output | Where-Object { $_ -match '\[FAIL\]' })
        $others = @($problems | Where-Object { $_ -notmatch 'still (a placeholder|placeholders)' })
        if ($problems.Count -eq 0) { throw 'it failed without a [FAIL] line' }
        if ($others.Count) { throw ($others -join ' | ') }
        "$($problems.Count) placeholders"
    }
} finally {
    $env:WORKFORCE_KIT_STATE_ROOT = $savedStateRoot
    $env:WORKFORCE_KIT_NONINTERACTIVE = $savedNonInteractive
    Remove-Item -LiteralPath $stateRoot -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($failures.Count) {
    Write-Host "RESULT: FAIL - $($failures.Count) of $($passed + $failures.Count) checks failed: $($failures -join '; ')" -ForegroundColor Red
    exit 1
}
Write-Host "RESULT: PASS - $passed checks" -ForegroundColor Green
exit 0
