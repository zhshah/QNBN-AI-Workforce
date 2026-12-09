#Requires -Version 7.4
<#
.SYNOPSIS
    Shared functions of the AI Workforce deployment kit (Deployment/scripts).

.DESCRIPTION
    Every script of the kit imports this module; nothing in it changes Azure by itself.

    - Import-WorkforceParameters reads Deployment/deployment.parameters.psd1 with Import-PowerShellDataFile (no code in
      the file runs), checks every value and returns a normalised, ordered hashtable, or throws one error that lists
      every problem.
    - Get-EnterpriseScriptArguments maps it to the parameters of scripts/deploy-enterprise.ps1 (a splat), and
      Test-EnterpriseScriptBinding checks offline that the script accepts them.
    - Get-PublishedPaths lists the paths Azure Front Door publishes, and Get-WorkforceCallbackHostName the address
      services outside the network call the app back on (the custom domain, else Front Door's own name).
    - Get-KitStatePath, Read-KitState, Write-KitState and Set-KitStateStep keep what the deployment learned in
      Deployment/state/<resource group>/state.json.
    - Invoke-AzJson and Invoke-AzRest run the Azure CLI and return parsed JSON or $null, keeping the last error
      (Get-KitAzError).
    - Start-KitRun, Write-KitStep, Write-KitOk, Write-KitInfo, Write-KitWarn, Write-KitFail, Add-KitCheck,
      Write-KitReport and Complete-KitRun print one line per step or check, then "RESULT: PASS|WARN|FAIL" and
      "NEXT: <the exact next command>".

    Set the environment variable WORKFORCE_KIT_STATE_ROOT to keep the state somewhere else than Deployment/state.

.EXAMPLE
    Import-Module ./Deployment/scripts/DeploymentKit.psm1
    $parameters = Import-WorkforceParameters -Path ./Deployment/deployment.parameters.psd1
    Get-EnterpriseScriptArguments -Parameters $parameters -Mode Plan -ClientId '<sign-in-app-client-id>'
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

#region Locations, fixed lists and the parameter file's schema

$script:KitRoot = Split-Path -Parent $PSScriptRoot
$script:RepositoryRoot = Split-Path -Parent $script:KitRoot
$script:DefaultParametersPath = Join-Path $script:KitRoot 'deployment.parameters.psd1'
$script:EnterpriseScriptPath = Join-Path (Join-Path $script:RepositoryRoot 'scripts') 'deploy-enterprise.ps1'

$script:IndustryEditions = @('hospitality', 'telecom', 'banking', 'healthcare', 'retail', 'oilgas', 'energy', 'media', 'construction', 'aviation', 'manufacturing')
$script:VoiceLiveRegions = @('swedencentral', 'francecentral', 'eastus2', 'westus2', 'centralindia', 'southeastasia', 'japaneast')
$script:CommunicationDataLocations = @('Africa', 'Asia Pacific', 'Australia', 'Brazil', 'Canada', 'Europe', 'France', 'Germany', 'India', 'Japan', 'Korea', 'Norway', 'Switzerland', 'UAE', 'UK', 'United States')
$script:GuidPattern = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
$script:PlaceholderPattern = '<[^<>]*>'
$script:EmailPattern = '^[^@\s<>"(),;:]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$'
$script:HostNamePattern = '^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
$script:GraphAppId = '00000003-0000-0000-c000-000000000000'

function New-KitKey {
    # -Advanced: a key the parameter file doesn't show (a fixed production value); its default is used without a warning.
    param([string] $Type, [object] $Default = $null, [switch] $Required, [string[]] $Allowed = @(), [switch] $Advanced)
    return [ordered]@{ Type = $Type; Default = $Default; Required = [bool]$Required; Allowed = $Allowed; Advanced = [bool]$Advanced }
}

# Section -> key -> type (string, bool, int, strings, map), default, required, allowed values. The defaults are the
# production defaults of a private deployment in West Europe with Azure AI Services in Sweden Central.
$script:Schema = [ordered]@{
    Customer     = [ordered]@{
        Name            = New-KitKey 'string' -Required
        ProductName     = New-KitKey 'string' 'AI Workforce'
        IndustryEdition = New-KitKey 'string' 'telecom' -Allowed $script:IndustryEditions
        RepositoryUrl   = New-KitKey 'string' ''
    }
    Azure        = [ordered]@{
        TenantId          = New-KitKey 'string' -Required
        SubscriptionId    = New-KitKey 'string' -Required
        ResourceGroupName = New-KitKey 'string' -Required
        Location          = New-KitKey 'string' 'westeurope'
        AiLocation        = New-KitKey 'string' 'swedencentral'
        SearchLocation    = New-KitKey 'string' ''
        SqlLocation       = New-KitKey 'string' ''
        FabricLocation    = New-KitKey 'string' ''
        EnvironmentName   = New-KitKey 'string' ''
        Tags              = New-KitKey 'map' @{}
    }
    Names        = [ordered]@{
        ContainerApp            = New-KitKey 'string' 'ai-workforce'
        ContainerAppEnvironment = New-KitKey 'string' ''
        ManagedIdentity         = New-KitKey 'string' ''
        ContainerRegistry       = New-KitKey 'string' ''
        AIServices              = New-KitKey 'string' ''
        SearchService           = New-KitKey 'string' ''
        StorageAccount          = New-KitKey 'string' ''
        SqlServer               = New-KitKey 'string' ''
        CommunicationService    = New-KitKey 'string' ''
        KeyVault                = New-KitKey 'string' ''
        FileStorageAccount      = New-KitKey 'string' ''
        BackupVault             = New-KitKey 'string' ''
        FabricCapacity          = New-KitKey 'string' ''
        FrontDoorProfile        = New-KitKey 'string' 'afd-ai-workforce'
        FrontDoorEndpoint       = New-KitKey 'string' 'ai-workforce'
        WafPolicy               = New-KitKey 'string' 'wafaiworkforce'
        ImageName               = New-KitKey 'string' 'ai-workforce'
    }
    Network      = [ordered]@{
        Mode                            = New-KitKey 'string' 'Private' -Allowed 'Private', 'Public'
        Ingress                         = New-KitKey 'string' 'Internal' -Allowed 'Internal', 'External'
        VNetResourceGroupName           = New-KitKey 'string' ''
        VNetName                        = New-KitKey 'string' ''
        AppSubnetName                   = New-KitKey 'string' 'snet-ai-workforce-app'
        PrivateEndpointSubnetName       = New-KitKey 'string' 'snet-ai-workforce-pe'
        PrivateDnsZoneSubscriptionId    = New-KitKey 'string' ''
        PrivateDnsZoneResourceGroupName = New-KitKey 'string' ''
        DnsResolverVNetId               = New-KitKey 'string' ''
        LinkPrivateDnsZonesToVNet       = New-KitKey 'bool' $false
        DisablePublicNetworkAccess      = New-KitKey 'bool' $true
        PrivateRegistry                 = New-KitKey 'bool' $true
    }
    # The models: an existing resource's deployments (for example provisioned throughput), or new ones in the
    # deployment's AI Services account, with these fixed production values.
    AI           = [ordered]@{
        ExistingResourceId          = New-KitKey 'string' ''
        ExistingChatDeployment      = New-KitKey 'string' ''
        ExistingEmbeddingDeployment = New-KitKey 'string' ''
        ChatModel                   = New-KitKey 'string' 'gpt-5.6-luna' -Advanced
        ChatModelVersion            = New-KitKey 'string' '' -Advanced
        ChatCapacity                = New-KitKey 'int' 150 -Advanced
        EmbeddingModel              = New-KitKey 'string' 'text-embedding-3-small' -Advanced
        EmbeddingModelVersion       = New-KitKey 'string' '1' -Advanced
        EmbeddingCapacity           = New-KitKey 'int' 120 -Advanced
        DeploymentType              = New-KitKey 'string' 'DataZoneStandard' -Allowed 'GlobalStandard', 'DataZoneStandard', 'Standard' -Advanced
        VoiceModel                  = New-KitKey 'string' 'gpt-realtime-1.5' -Advanced
    }
    SignIn       = [ordered]@{
        CreateAppRegistration = New-KitKey 'bool' $true
        AppRegistrationName   = New-KitKey 'string' 'AI Workforce'
        ClientId              = New-KitKey 'string' ''
        RequireSignIn         = New-KitKey 'bool' $true
        GlobalAdmins          = New-KitKey 'strings' @()
    }
    Publishing   = [ordered]@{
        PublicHostName     = New-KitKey 'string' ''
        FrontDoor          = New-KitKey 'bool' $true
        WafMode            = New-KitKey 'string' 'Prevention' -Allowed 'Prevention', 'Detection'
        CertificatePfxPath = New-KitKey 'string' ''
        InternalDnsZoneId  = New-KitKey 'string' ''
        PublishInfobip     = New-KitKey 'bool' $false
        PublishCopilot     = New-KitKey 'bool' $false
        PublishSignals     = New-KitKey 'bool' $false
        PublishTmfApi      = New-KitKey 'bool' $false
    }
    Monitoring   = [ordered]@{
        LogAnalyticsWorkspaceId = New-KitKey 'string' ''
        DeployAlerts            = New-KitKey 'bool' $true
        AlertEmails             = New-KitKey 'strings' @()
        ServiceHealthAlert      = New-KitKey 'bool' $true
    }
    Services     = [ordered]@{
        DeploySql                 = New-KitKey 'bool' $true
        DeployMaps                = New-KitKey 'bool' $true
        EnableTeams               = New-KitKey 'bool' $true
        CreateKeyVault            = New-KitKey 'bool' $true
        FabricCapacity            = New-KitKey 'bool' $true
        CommunicationDataLocation = New-KitKey 'string' 'Europe'
        AcsCallerId               = New-KitKey 'string' ''
        DisableDemoTools          = New-KitKey 'bool' $true
    }
    Grants       = [ordered]@{
        DirectoryRead               = New-KitKey 'bool' $true
        AgentsMailbox               = New-KitKey 'string' ''
        MailboxAdministrativeUnitId = New-KitKey 'string' ''
    }
    Integrations = [ordered]@{
        D365ServiceUrl       = New-KitKey 'string' ''
        D365SalesUrl         = New-KitKey 'string' ''
        D365ContactCenterUrl = New-KitKey 'string' ''
        FabricQueryUri       = New-KitKey 'string' ''
        FabricDatabase       = New-KitKey 'string' ''
        FabricWorkspaceId    = New-KitKey 'string' ''
        M365Mailbox          = New-KitKey 'string' ''
    }
    Image        = [ordered]@{
        Tag       = New-KitKey 'string' ''
        BuildMode = New-KitKey 'string' 'Auto' -Allowed 'Auto', 'Acr', 'Docker'
    }
}
$script:RequiredSections = @('Customer', 'Azure')

# What to put in a value: shown when one is missing or still a placeholder.
$script:Hints = @{
    'Customer.Name'                           = "the organisation's name, for example 'Contoso Telecom'"
    'Customer.ProductName'                    = "the name people see, for example 'Contoso AI Workforce'"
    'Customer.RepositoryUrl'                  = "the private repository's address (https://github.com/<organisation>/<repository>), or ''"
    'Azure.TenantId'                          = 'the Microsoft Entra tenant ID, a GUID (az account show --query tenantId), from the Azure team'
    'Azure.SubscriptionId'                    = 'the subscription ID, a GUID, from the Azure team'
    'Azure.ResourceGroupName'                 = "the solution's resource group, for example 'rg-ai-workforce', from the Azure team"
    'Azure.Location'                          = "the VNet's region, for example 'westeurope'"
    'Azure.AiLocation'                        = "the region of Azure AI Services, for example 'swedencentral'"
    'Azure.SearchLocation'                    = "'' (Azure.Location), or another region for Azure AI Search when Azure.Location can't provide it, for example 'swedencentral'"
    'Azure.SqlLocation'                       = "'' (Azure.Location), or another region for Azure SQL when Azure.Location restricts it for the subscription, for example 'swedencentral'"
    'Azure.FabricLocation'                    = "'' (Azure.Location), or the region where the subscription has Microsoft Fabric quota, for example 'swedencentral'"
    'AI.ExistingResourceId'                   = "'' (the deployment creates the models), or an existing Azure OpenAI or Azure AI Foundry resource's ID (/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.CognitiveServices/accounts/<name>), from the Azure team"
    'AI.ExistingChatDeployment'               = "the name of the existing resource's chat model deployment, from the Azure team"
    'AI.ExistingEmbeddingDeployment'          = "the name of the existing resource's text-embedding-3-small (or ada-002) deployment, or '' to create one"
    'Azure.Tags'                              = "your tags, for example @{ Owner = 'platform-team'; CostCenter = '1234' }"
    'Network.VNetResourceGroupName'           = "the VNet's resource group, from the network team"
    'Network.VNetName'                        = "the VNet's name, from the network team"
    'Network.AppSubnetName'                   = "subnet A's name (Container Apps, /27 or larger), from the network team"
    'Network.PrivateEndpointSubnetName'       = "subnet B's name (private endpoints, /26 recommended), from the network team"
    'Network.PrivateDnsZoneSubscriptionId'    = "the hub subscription that holds the privatelink DNS zones (a GUID), or '' for the deployment's subscription"
    'Network.PrivateDnsZoneResourceGroupName' = "the resource group of the privatelink DNS zones, or '' for the VNet's resource group"
    'Network.DnsResolverVNetId'               = "the resource ID of the VNet your DNS resolver or DNS servers use (/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.Network/virtualNetworks/<name>), from the network team, or ''"
    'SignIn.AppRegistrationName'              = "the sign-in app registration's display name, for example 'Contoso AI Workforce'"
    'SignIn.ClientId'                         = "the sign-in app registration's client ID (a GUID) from an Application Administrator, or ''"
    'SignIn.GlobalAdmins'                     = "the first administrators' sign-in names, for example @('first.admin@contoso.com', 'second.admin@contoso.com')"
    'Publishing.PublicHostName'               = "'' (no custom domain: people open the app's private address and Front Door uses its own), or a host name such as 'workforce.contoso.com' with a certificate from a public CA"
    'Publishing.CertificatePfxPath'           = "the certificate's .pfx path on the jump host, for example 'C:\certificates\workforce.pfx', from the certificate owner"
    'Publishing.InternalDnsZoneId'            = "the resource ID of an Azure private DNS zone for the domain, or ''"
    'Monitoring.LogAnalyticsWorkspaceId'      = "the central workspace's resource ID, or '' to create one"
    'Monitoring.AlertEmails'                  = "the addresses alerts go to, for example @('noc@contoso.com'), or @() for none"
    'Grants.AgentsMailbox'                    = "the agents' shared mailbox, for example 'ai-workforce@contoso.com', or '' to skip the mail grant"
    'Grants.MailboxAdministrativeUnitId'      = "the ID (a GUID) of the administrative unit whose only member is that mailbox, or ''"
    'Integrations.M365Mailbox'                = "the mailbox the agents send from, for example 'ai-workforce@contoso.com', or ''"
}

function Get-KitHint {
    param([string] $Name)
    if ($script:Hints.ContainsKey($Name)) { return $script:Hints[$Name] }
    return "the real value, or '' when it isn't used"
}

#endregion

#region Console output, checks and the run's result

$script:Run = $null

function Reset-KitRun {
    $script:Run = [ordered]@{
        Title    = ''
        Warnings = 0
        Failures = 0
        Checks   = [System.Collections.Generic.List[object]]::new()
    }
}
Reset-KitRun

function Start-KitRun {
    <#
    .SYNOPSIS
        Starts a script's run: resets the warning and failure counts and prints its title.
    .PARAMETER Title
        What the script does, for example "Validate the parameter file".
    .PARAMETER Detail
        A second line, for example the parameter file's path.
    .EXAMPLE
        Start-KitRun -Title 'Preflight against Azure' -Detail $Path
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [string] $Title, [string] $Detail = '')
    Reset-KitRun
    $script:Run.Title = $Title
    Write-Host ''
    Write-Host "=== AI Workforce deployment kit: $Title ===" -ForegroundColor Cyan
    if ($Detail) { Write-Host "    $Detail" -ForegroundColor DarkGray }
}

function Write-KitStep {
    <#
    .SYNOPSIS
        Prints the start of a step: "==> <message>".
    .PARAMETER Message
        The step.
    .EXAMPLE
        Write-KitStep 'Front Door'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory, Position = 0)] [AllowEmptyString()] [string] $Message)
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-KitOk {
    <#
    .SYNOPSIS
        Prints a step's success: "  [OK]   <message>".
    .PARAMETER Message
        What succeeded.
    .EXAMPLE
        Write-KitOk 'Microsoft.Cdn registered'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory, Position = 0)] [AllowEmptyString()] [string] $Message)
    Write-Host "  [OK]   $Message" -ForegroundColor Green
}

function Write-KitInfo {
    <#
    .SYNOPSIS
        Prints information: "  [INFO] <message>".
    .PARAMETER Message
        The information.
    .EXAMPLE
        Write-KitInfo 'Deploying (about 10 minutes)...'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory, Position = 0)] [AllowEmptyString()] [string] $Message)
    Write-Host "  [INFO] $Message" -ForegroundColor Gray
}

function Write-KitWarn {
    <#
    .SYNOPSIS
        Prints a warning, "  [WARN] <message>", and counts it (the run's result is then at least WARN).
    .PARAMETER Message
        The warning, with what to do about it.
    .EXAMPLE
        Write-KitWarn 'The TXT record asuid.workforce.contoso.com does not resolve yet'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory, Position = 0)] [AllowEmptyString()] [string] $Message)
    $script:Run.Warnings++
    Write-Host "  [WARN] $Message" -ForegroundColor Yellow
}

function Write-KitFail {
    <#
    .SYNOPSIS
        Prints a failure, "  [FAIL] <message>", and counts it (the run's result is then FAIL).
    .PARAMETER Message
        What failed, with how to fix it.
    .EXAMPLE
        Write-KitFail 'Not signed in to Azure: run az login --tenant <tenant-id>'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory, Position = 0)] [AllowEmptyString()] [string] $Message)
    $script:Run.Failures++
    Write-Host "  [FAIL] $Message" -ForegroundColor Red
}

function Write-KitSkip {
    <#
    .SYNOPSIS
        Prints a step that doesn't apply: "  [SKIP] <message>".
    .PARAMETER Message
        Why it is skipped.
    .EXAMPLE
        Write-KitSkip 'Publishing.FrontDoor is $false'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory, Position = 0)] [AllowEmptyString()] [string] $Message)
    Write-Host "  [SKIP] $Message" -ForegroundColor DarkGray
}

function Write-KitCommand {
    <#
    .SYNOPSIS
        Prints a command that a preview would run, or that someone else runs: "    > <command>".
    .PARAMETER Command
        The command, without secrets.
    .EXAMPLE
        Write-KitCommand 'az provider register --namespace Microsoft.Cdn --wait'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory, Position = 0)] [AllowEmptyString()] [string] $Command)
    Write-Host "    > $Command" -ForegroundColor DarkGray
}

function New-KitCheck {
    <#
    .SYNOPSIS
        Creates a check result: { Area, Check, Status = Pass|Warn|Fail|Skip, Detail, Owner, Fix }.
    .PARAMETER Area
        The group of checks, for example Tools, Rights or Network.
    .PARAMETER Check
        What is checked.
    .PARAMETER Status
        Pass, Warn, Fail or Skip.
    .PARAMETER Detail
        What was found.
    .PARAMETER Owner
        Who fixes a Warn or Fail: Engineer, Azure team, Network team, DNS team, Entra admin, Governance team,
        Certificate owner.
    .PARAMETER Fix
        How to fix it.
    .EXAMPLE
        New-KitCheck -Area Tools -Check 'Azure CLI 2.60 or later' -Status Pass -Detail '2.93.0'
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)] [string] $Area,
        [Parameter(Mandatory)] [string] $Check,
        [Parameter(Mandatory)] [ValidateSet('Pass', 'Warn', 'Fail', 'Skip')] [string] $Status,
        [string] $Detail = '',
        [string] $Owner = '',
        [string] $Fix = ''
    )
    return [pscustomobject][ordered]@{ Area = $Area; Check = $Check; Status = $Status; Detail = $Detail; Owner = $Owner; Fix = $Fix }
}

function Add-KitCheck {
    <#
    .SYNOPSIS
        Records a check result, prints it on one line (and its fix on the next for Warn and Fail) and counts it.
    .PARAMETER Area
        The group of checks.
    .PARAMETER Check
        What is checked.
    .PARAMETER Status
        Pass, Warn, Fail or Skip.
    .PARAMETER Detail
        What was found.
    .PARAMETER Owner
        Who fixes a Warn or Fail.
    .PARAMETER Fix
        How to fix it.
    .EXAMPLE
        Add-KitCheck -Area Network -Check 'Subnet A' -Status Fail -Detail '/28' -Owner 'Network team' -Fix 'Use a /27 or larger.'
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)] [string] $Area,
        [Parameter(Mandatory)] [string] $Check,
        [Parameter(Mandatory)] [ValidateSet('Pass', 'Warn', 'Fail', 'Skip')] [string] $Status,
        [string] $Detail = '',
        [string] $Owner = '',
        [string] $Fix = ''
    )
    $result = New-KitCheck -Area $Area -Check $Check -Status $Status -Detail $Detail -Owner $Owner -Fix $Fix
    $script:Run.Checks.Add($result)
    if ($Status -eq 'Warn') { $script:Run.Warnings++ }
    if ($Status -eq 'Fail') { $script:Run.Failures++ }
    $color = switch ($Status) { 'Pass' { 'Green' } 'Warn' { 'Yellow' } 'Fail' { 'Red' } default { 'DarkGray' } }
    $line = '  [{0}] {1} - {2}' -f $Status.ToUpperInvariant(), $Area, $Check
    if ($Detail) { $line += ": $Detail" }
    Write-Host $line -ForegroundColor $color
    if ($Fix -and $Status -in 'Warn', 'Fail') {
        $who = if ($Owner) { " ($Owner)" } else { '' }
        Write-Host "         Fix${who}: $Fix" -ForegroundColor $color
    }
}

function Get-KitChecks {
    <#
    .SYNOPSIS
        Returns the check results recorded since Start-KitRun.
    .EXAMPLE
        Get-KitChecks | Where-Object Status -eq 'Fail'
    #>
    [CmdletBinding()]
    param()
    return $script:Run.Checks.ToArray()
}

function Get-KitRunResult {
    <#
    .SYNOPSIS
        Returns the run's result so far: PASS, WARN or FAIL.
    .EXAMPLE
        Set-KitStateStep -Parameters $p -Name preflight -Result (Get-KitRunResult)
    #>
    [CmdletBinding()]
    param()
    if ($script:Run.Failures -gt 0) { return 'FAIL' }
    if ($script:Run.Warnings -gt 0) { return 'WARN' }
    return 'PASS'
}

function ConvertTo-KitMarkdownCell {
    param([AllowEmptyString()] [string] $Text)
    return (($Text -replace '\|', '\|') -replace '\r?\n', ' ')
}

function Write-KitReport {
    <#
    .SYNOPSIS
        Prints the checks' totals and a table of the Warn and Fail checks with owner and fix, and writes every check to a
        markdown file.
    .PARAMETER Title
        The report's title.
    .PARAMETER Path
        The markdown file to write, for example Deployment/state/<rg>/preflight-<yyyyMMdd-HHmm>.md.
    .PARAMETER Header
        Lines shown above the table (parameter file, resource group, who ran it).
    .EXAMPLE
        Write-KitReport -Title 'Preflight' -Path (Join-Path $statePath 'preflight.md') -Header @('Resource group: rg-x')
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [string] $Title, [Parameter(Mandatory)] [string] $Path, [string[]] $Header = @())
    $checks = $script:Run.Checks.ToArray()
    $counts = [ordered]@{ Pass = 0; Warn = 0; Fail = 0; Skip = 0 }
    foreach ($check in $checks) { $counts[$check.Status]++ }
    $result = if ($counts.Fail -gt 0) { 'FAIL' } elseif ($counts.Warn -gt 0) { 'WARN' } else { 'PASS' }
    $summary = '{0} failed, {1} warnings, {2} passed, {3} skipped' -f $counts.Fail, $counts.Warn, $counts.Pass, $counts.Skip
    Write-Host ''
    Write-Host "Checks: $summary" -ForegroundColor Cyan
    $attention = @($checks | Where-Object { $_.Status -in 'Fail', 'Warn' })
    if ($attention.Count -gt 0) {
        $table = $attention | Format-Table -Property Status, Area, Check, Owner, Fix -Wrap | Out-String -Width 200
        Write-Host $table.TrimEnd()
    }
    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.Add("# $Title")
    $lines.Add('')
    foreach ($line in $Header) { $lines.Add("- $line") }
    $lines.Add(('- Run: {0}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm zzz')))
    $lines.Add("- Result: **$result** ($summary)")
    $lines.Add('')
    $lines.Add('| Status | Area | Check | Detail | Owner | Fix |')
    $lines.Add('| --- | --- | --- | --- | --- | --- |')
    foreach ($check in $checks) {
        $cells = @($check.Status, $check.Area, $check.Check, $check.Detail, $check.Owner, $check.Fix) | ForEach-Object { ConvertTo-KitMarkdownCell ([string]$_) }
        $lines.Add('| ' + ($cells -join ' | ') + ' |')
    }
    $directory = Split-Path -Parent $Path
    if ($directory -and -not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
    [System.IO.File]::WriteAllText($Path, (($lines -join "`r`n") + "`r`n"), [System.Text.UTF8Encoding]::new($false))
    Write-Host "Report: $(Format-KitPathArgument $Path)"
}

function Complete-KitRun {
    <#
    .SYNOPSIS
        Prints the run's last two lines, "RESULT: PASS|WARN|FAIL - <summary>" and "NEXT: <command>", and returns the
        exit code: 0 for PASS and WARN, 1 for FAIL.
    .PARAMETER Summary
        One sentence on the outcome.
    .PARAMETER Next
        The exact next command (or action) after PASS or WARN.
    .PARAMETER NextOnFail
        The next command after FAIL (default: Next).
    .PARAMETER Failed
        Forces FAIL.
    .EXAMPLE
        exit (Complete-KitRun -Summary 'The file is valid' -Next './Deployment/scripts/Test-AzurePrerequisites.ps1')
    #>
    [CmdletBinding()]
    [OutputType([int])]
    param([string] $Summary = '', [string] $Next = '', [string] $NextOnFail = '', [switch] $Failed)
    $result = if ($Failed) { 'FAIL' } else { Get-KitRunResult }
    $color = switch ($result) { 'PASS' { 'Green' } 'WARN' { 'Yellow' } default { 'Red' } }
    $line = "RESULT: $result"
    if ($Summary) { $line += " - $Summary" }
    Write-Host ''
    Write-Host $line -ForegroundColor $color
    $nextCommand = if ($result -eq 'FAIL' -and $NextOnFail) { $NextOnFail } else { $Next }
    if ($nextCommand) { Write-Host "NEXT: $nextCommand" }
    if ($result -eq 'FAIL') { return 1 }
    return 0
}

function Test-KitSamePath {
    param([string] $First, [string] $Second)
    if (-not $First -or -not $Second) { return $false }
    $a = [System.IO.Path]::GetFullPath($First).TrimEnd('\', '/')
    $b = [System.IO.Path]::GetFullPath($Second).TrimEnd('\', '/')
    if ($IsWindows) { return $a -eq $b }
    return $a -ceq $b
}

function Format-KitPathArgument {
    <#
    .SYNOPSIS
        Shows a path the way a command run from the repository's root takes it: ./relative/path when it is inside the
        repository, else the full path; quoted when needed.
    .PARAMETER Path
        The path.
    .EXAMPLE
        Format-KitPathArgument 'C:\repo\Deployment\examples\test-private.parameters.psd1'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory, Position = 0)] [string] $Path)
    $full = [System.IO.Path]::GetFullPath($Path)
    $relative = [System.IO.Path]::GetRelativePath($script:RepositoryRoot, $full)
    $shown = if (-not [System.IO.Path]::IsPathRooted($relative) -and $relative -notmatch '^\.\.') { './' + ($relative -replace '\\', '/') } else { $full }
    if ($shown -match "[\s'`$;&()]") { return "'" + ($shown -replace "'", "''") + "'" }
    return $shown
}

function Get-KitScriptCommand {
    <#
    .SYNOPSIS
        Returns the command line of one of the kit's scripts, run from the repository's root, with -Path when the
        parameter file isn't the default one.
    .PARAMETER Name
        The script's name without .ps1, for example Test-AzurePrerequisites.
    .PARAMETER Parameters
        The normalised parameters (their Meta.Path decides -Path).
    .PARAMETER Arguments
        More arguments, for example "-Mode WhatIf".
    .EXAMPLE
        Get-KitScriptCommand -Name Invoke-WorkforceDeployment -Parameters $p -Arguments '-Mode WhatIf'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)] [string] $Name, [System.Collections.IDictionary] $Parameters, [string] $Arguments = '')
    $command = "./Deployment/scripts/$Name.ps1"
    $path = if ($Parameters) { [string](Get-KitValue $Parameters 'Meta.Path' '') } else { '' }
    if ($path -and -not (Test-KitSamePath $path $script:DefaultParametersPath)) { $command += ' -Path ' + (Format-KitPathArgument $path) }
    if ($Arguments) { $command += " $Arguments" }
    return $command
}

function Format-KitShown {
    <#
    .SYNOPSIS
        Shows a value as PowerShell would read it back: 'text', $true, 150, @('a', 'b'), @{ A = 'b' }.
    .PARAMETER Value
        The value.
    .EXAMPLE
        Format-KitShown @('a@contoso.com')
    #>
    [CmdletBinding()]
    param([Parameter(Position = 0)] [AllowNull()] [object] $Value)
    if ($null -eq $Value) { return '$null' }
    if ($Value -is [bool] -or $Value -is [System.Management.Automation.SwitchParameter]) { return $(if ([bool]$Value) { '$true' } else { '$false' }) }
    if ($Value -is [int] -or $Value -is [long] -or $Value -is [double]) { return [string]$Value }
    if ($Value -is [string]) { return "'" + ($Value -replace "'", "''") + "'" }
    if ($Value -is [System.Collections.IDictionary]) {
        $pairs = foreach ($key in $Value.Keys) { '{0} = {1}' -f $key, (Format-KitShown $Value[$key]) }
        return '@{ ' + ($pairs -join '; ') + ' }'
    }
    if ($Value -is [System.Collections.IEnumerable]) { return '@(' + ((@($Value) | ForEach-Object { Format-KitShown $_ }) -join ', ') + ')' }
    return "'" + ([string]$Value -replace "'", "''") + "'"
}

function Format-KitAzCommand {
    <#
    .SYNOPSIS
        Shows an Azure CLI command as one line a person can copy into PowerShell: az <arguments>, quoted when needed.
    .PARAMETER Arguments
        The command's arguments (never a secret).
    .EXAMPLE
        Format-KitAzCommand @('ad', 'app', 'create', '--display-name', 'Contoso AI Workforce')
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory, Position = 0)] [AllowEmptyString()] [string[]] $Arguments)
    $parts = foreach ($argument in $Arguments) {
        if ($argument -eq '' -or $argument -match '[\s"''()&|<>^;$`{}@,]') { "'" + ($argument -replace "'", "''") + "'" } else { $argument }
    }
    return 'az ' + ($parts -join ' ')
}

function Format-KitArguments {
    <#
    .SYNOPSIS
        Shows a splat as the parameters of a command, one "-Name value" per line (switches without a value).
    .PARAMETER Arguments
        The splat.
    .EXAMPLE
        Format-KitArguments (Get-EnterpriseScriptArguments -Parameters $p -Mode Plan)
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param([Parameter(Mandatory, Position = 0)] [System.Collections.IDictionary] $Arguments)
    foreach ($key in $Arguments.Keys) {
        $value = $Arguments[$key]
        if ($value -is [System.Management.Automation.SwitchParameter] -or ($value -is [bool] -and $key -in 'PlanOnly', 'WhatIf', 'CreateKeyVault', 'PrivateRegistry', 'EnableTeams', 'RequireSignIn', 'DisableDemoTools', 'SkipPrivateDnsZoneLinks', 'FabricCapacity')) {
            "-$key"
            continue
        }
        "-$key $(Format-KitShown $value)"
    }
}

#endregion

#region The parameter file: read, check, normalise

function New-KitParameterError {
    param([string] $Path, [string[]] $Problems)
    $count = $Problems.Count
    $plural = if ($count -eq 1) { '' } else { 's' }
    $list = ($Problems | ForEach-Object { "- $_" }) -join [Environment]::NewLine
    $message = 'The parameter file {0} has {1} problem{2}:{3}{4}' -f $Path, $count, $plural, [Environment]::NewLine, $list
    $exception = [System.IO.InvalidDataException]::new($message)
    return [System.Management.Automation.ErrorRecord]::new($exception, 'WorkforceParametersInvalid', [System.Management.Automation.ErrorCategory]::InvalidData, [string[]]$Problems)
}

function Get-KitParameterProblems {
    <#
    .SYNOPSIS
        Returns the problems listed by Import-WorkforceParameters' error, one "<Section>.<Key>: <problem>" per item.
    .PARAMETER ErrorRecord
        The error caught around Import-WorkforceParameters.
    .EXAMPLE
        try { Import-WorkforceParameters -Path $Path } catch { Get-KitParameterProblems $_ }
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param([Parameter(Mandatory, Position = 0)] [System.Management.Automation.ErrorRecord] $ErrorRecord)
    if ($ErrorRecord.FullyQualifiedErrorId -like 'WorkforceParametersInvalid*' -and $ErrorRecord.TargetObject -is [string[]]) { return $ErrorRecord.TargetObject }
    return @("(file): $($ErrorRecord.Exception.Message)")
}

function Get-KitEditDistance {
    param([string] $First, [string] $Second)
    $a = $First.ToLowerInvariant()
    $b = $Second.ToLowerInvariant()
    $previous = [int[]](0..$b.Length)
    for ($i = 1; $i -le $a.Length; $i++) {
        $current = [int[]]::new($b.Length + 1)
        $current[0] = $i
        for ($j = 1; $j -le $b.Length; $j++) {
            $cost = if ($a[$i - 1] -ceq $b[$j - 1]) { 0 } else { 1 }
            $current[$j] = [Math]::Min([Math]::Min($current[$j - 1] + 1, $previous[$j] + 1), $previous[$j - 1] + $cost)
        }
        $previous = $current
    }
    return $previous[$b.Length]
}

function Get-KitSuggestion {
    param([string] $Name, [string[]] $Candidates)
    $best = ''
    $bestDistance = [int]::MaxValue
    foreach ($candidate in $Candidates) {
        $distance = Get-KitEditDistance $Name $candidate
        if ($distance -lt $bestDistance) { $best = $candidate; $bestDistance = $distance }
    }
    if ($best -and $bestDistance -le [Math]::Max(2, [int][Math]::Floor($best.Length / 3))) { return " (did you mean $best?)" }
    return ''
}

function ConvertTo-KitTypedValue {
    param([string] $Type, [AllowNull()] [object] $Value)
    switch ($Type) {
        'string' {
            if ($null -eq $Value) { return @{ Ok = $true; Value = '' } }
            if ($Value -is [string]) { return @{ Ok = $true; Value = $Value.Trim() } }
            if ($Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal]) { return @{ Ok = $true; Value = [string]$Value } }
            return @{ Ok = $false; Problem = ('must be text in quotes, for example ''value'', not {0}' -f (Format-KitShown $Value)) }
        }
        'bool' {
            if ($Value -is [bool]) { return @{ Ok = $true; Value = $Value } }
            return @{ Ok = $false; Problem = ('must be $true or $false without quotes, not {0}' -f (Format-KitShown $Value)) }
        }
        'int' {
            if ($Value -is [int] -or $Value -is [long]) { return @{ Ok = $true; Value = [int]$Value } }
            if (($Value -is [double] -or $Value -is [decimal]) -and [Math]::Floor($Value) -eq $Value) { return @{ Ok = $true; Value = [int]$Value } }
            return @{ Ok = $false; Problem = ('must be a whole number without quotes, for example 150, not {0}' -f (Format-KitShown $Value)) }
        }
        'strings' {
            $items = [System.Collections.Generic.List[string]]::new()
            foreach ($item in @($Value)) {
                if ($null -eq $item) { continue }
                if ($item -isnot [string] -and $item -isnot [int] -and $item -isnot [long]) {
                    return @{ Ok = $false; Problem = "must be a list of text values, for example @('first@contoso.com', 'second@contoso.com')" }
                }
                $text = ([string]$item).Trim()
                if ($text) { $items.Add($text) }
            }
            return @{ Ok = $true; Value = [string[]]$items.ToArray() }
        }
        'map' {
            if ($null -eq $Value) { return @{ Ok = $true; Value = [ordered]@{} } }
            if ($Value -isnot [System.Collections.IDictionary]) { return @{ Ok = $false; Problem = "must be @{ Name = 'value'; ... }" } }
            $map = [ordered]@{}
            foreach ($key in $Value.Keys) {
                $item = $Value[$key]
                if ($null -ne $item -and $item -isnot [string] -and $item -isnot [int] -and $item -isnot [long] -and $item -isnot [bool]) {
                    return @{ Ok = $false; Problem = "the value of '$key' must be text" }
                }
                $map[[string]$key] = if ($null -eq $item) { '' } else { ([string]$item).Trim() }
            }
            return @{ Ok = $true; Value = $map }
        }
    }
    throw "Unknown type: $Type"
}

function Copy-KitDefault {
    param([System.Collections.IDictionary] $Spec)
    switch ($Spec.Type) {
        'strings' { return , ([string[]]@($Spec.Default | Where-Object { $_ })) }
        'map' {
            $copy = [ordered]@{}
            if ($Spec.Default -is [System.Collections.IDictionary]) { foreach ($key in $Spec.Default.Keys) { $copy[$key] = $Spec.Default[$key] } }
            return $copy
        }
        'string' { if ($null -eq $Spec.Default) { return '' }; return [string]$Spec.Default }
    }
    return $Spec.Default
}

function Find-KitPlaceholder {
    param([AllowNull()] [object] $Value)
    $texts = [System.Collections.Generic.List[string]]::new()
    if ($Value -is [string]) { $texts.Add($Value) }
    elseif ($Value -is [System.Collections.IDictionary]) { foreach ($key in $Value.Keys) { $texts.Add([string]$key); $texts.Add([string]$Value[$key]) } }
    elseif ($Value -is [System.Collections.IEnumerable]) { foreach ($item in $Value) { $texts.Add([string]$item) } }
    return @($texts | Where-Object { $_ -match $script:PlaceholderPattern } | Select-Object -Unique)
}

function ConvertTo-KitNormalText {
    param([string] $Name, [AllowEmptyString()] [string] $Text)
    if (-not $Text) { return $Text }
    $lowercase = @('Names.ContainerApp', 'Names.ContainerRegistry', 'Names.AIServices', 'Names.SearchService', 'Names.SqlServer', 'Names.StorageAccount', 'Customer.IndustryEdition',
        'Azure.TenantId', 'Azure.SubscriptionId', 'Network.PrivateDnsZoneSubscriptionId', 'SignIn.ClientId', 'Grants.MailboxAdministrativeUnitId', 'Integrations.FabricWorkspaceId')
    if ($Name -in $lowercase) { return $Text.ToLowerInvariant() }
    if ($Name -eq 'Publishing.PublicHostName') { return $Text.ToLowerInvariant().TrimEnd('.') }
    return $Text
}

function Test-KitResourceGroupName {
    param([string] $Text)
    return ($Text -match '^[-\w\.\(\)]{1,90}$' -and -not $Text.EndsWith('.'))
}

function Test-KitHttpsUrl {
    param([string] $Text)
    $uri = $null
    return [bool]([Uri]::TryCreate($Text, [UriKind]::Absolute, [ref]$uri) -and $uri.Scheme -eq 'https' -and $uri.Host)
}

$script:NameRules = @{
    'Names.ContainerApp'                = @('^[a-z][a-z0-9-]{0,30}[a-z0-9]$', '2-32 lowercase letters, digits or hyphens, starting with a letter, no "--"')
    'Names.ContainerAppEnvironment'     = @('^[A-Za-z0-9][A-Za-z0-9-]{0,58}[A-Za-z0-9]$', '2-60 letters, digits or hyphens, starting and ending with a letter or digit')
    'Names.ManagedIdentity'             = @('^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$', '3-128 letters, digits, hyphens or underscores, starting with a letter or digit')
    'Names.ContainerRegistry'           = @('^[a-z0-9]{5,50}$', '5-50 letters and digits only (no hyphens); it must be unique in Azure')
    'Names.AIServices'                  = @('^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$', '2-64 letters, digits or hyphens (also its custom subdomain, unique in Azure)')
    'Names.SearchService'               = @('^[a-z0-9][a-z0-9-]{0,58}[a-z0-9]$', '2-60 lowercase letters, digits or hyphens, no "--"; it must be unique in Azure')
    'Names.StorageAccount'              = @('^[a-z0-9]{3,24}$', '3-24 lowercase letters and digits only; it must be unique in Azure')
    'Names.SqlServer'                   = @('^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$', '1-63 lowercase letters, digits or hyphens, not starting or ending with a hyphen; it must be unique in Azure')
    'Names.CommunicationService'        = @('^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$', '1-63 letters, digits or hyphens, starting and ending with a letter or digit; it must be unique in Azure')
    'Names.KeyVault'                    = @('^[A-Za-z][A-Za-z0-9-]{1,22}[A-Za-z0-9]$', '3-24 letters, digits or hyphens, starting with a letter, ending with a letter or digit, no "--"; it must be unique in Azure')
    'Names.FileStorageAccount'          = @('^[a-z0-9]{3,24}$', '3-24 lowercase letters and digits only; it must be unique in Azure')
    'Names.BackupVault'                 = @('^[A-Za-z][A-Za-z0-9-]{1,49}$', '2-50 letters, digits or hyphens, starting with a letter')
    'Names.FabricCapacity'              = @('^[a-z][a-z0-9]{2,62}$', '3-63 lowercase letters and digits, starting with a letter')
    'Names.FrontDoorProfile'            = @('^[A-Za-z0-9]([A-Za-z0-9-]{0,258}[A-Za-z0-9])?$', '1-260 letters, digits or hyphens, starting and ending with a letter or digit')
    'Names.FrontDoorEndpoint'           = @('^[A-Za-z0-9][A-Za-z0-9-]{0,44}[A-Za-z0-9]$', '2-46 letters, digits or hyphens, starting and ending with a letter or digit')
    'Names.WafPolicy'                   = @('^[A-Za-z][A-Za-z0-9]{0,127}$', 'letters and digits only, starting with a letter (1-128)')
    'Names.ImageName'                   = @('^[a-z0-9]+([._-][a-z0-9]+)*(/[a-z0-9]+([._-][a-z0-9]+)*)*$', "lowercase letters, digits, '.', '_', '-' or '/' (an image repository's name)")
    'Network.VNetName'                  = @('^[A-Za-z0-9]([A-Za-z0-9_.-]{0,62}[A-Za-z0-9_])?$', "2-64 letters, digits, '_', '.' or '-'")
    'Network.AppSubnetName'             = @('^[A-Za-z0-9]([A-Za-z0-9_.-]{0,78}[A-Za-z0-9_])?$', "1-80 letters, digits, '_', '.' or '-'")
    'Network.PrivateEndpointSubnetName' = @('^[A-Za-z0-9]([A-Za-z0-9_.-]{0,78}[A-Za-z0-9_])?$', "1-80 letters, digits, '_', '.' or '-'")
    'Azure.EnvironmentName'             = @('^[A-Za-z0-9][A-Za-z0-9-]{0,39}$', "1-40 letters, digits or hyphens, or '' to derive it from the resource group")
    'AI.ChatModel'                      = @('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$', 'a model name such as gpt-5.6-luna')
    'AI.EmbeddingModel'                 = @('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$', 'a model name such as text-embedding-3-small')
    'AI.VoiceModel'                     = @('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$', 'a model name such as gpt-realtime-1.5')
    'AI.ChatModelVersion'               = @('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$', "a version such as 2026-07-09, or '' for the model's default version")
    'AI.EmbeddingModelVersion'          = @('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$', "a version such as 1, or '' for the model's default version")
    'AI.ExistingChatDeployment'         = @('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$', "a deployment's name: letters, digits, '.', '_' or '-'")
    'AI.ExistingEmbeddingDeployment'    = @('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$', "a deployment's name: letters, digits, '.', '_' or '-', or '' to create one")
    'Image.Tag'                         = @('^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$', "an image tag already in the registry, or '' to build a new image")
}
$script:RequiredTexts = @('Names.ImageName', 'AI.ChatModel', 'AI.EmbeddingModel', 'AI.VoiceModel')
$script:NoDoubleHyphen = @('Names.ContainerApp', 'Names.SearchService', 'Names.KeyVault')

function Get-KitFormatProblem {
    param([string] $Name, [AllowNull()] [object] $Value, [System.Collections.Generic.List[string]] $Warnings)
    $text = if ($Value -is [string]) { $Value } else { '' }
    $guidKeys = @('Azure.TenantId', 'Azure.SubscriptionId', 'Network.PrivateDnsZoneSubscriptionId', 'SignIn.ClientId', 'Grants.MailboxAdministrativeUnitId', 'Integrations.FabricWorkspaceId')
    if ($Name -in $guidKeys) {
        if (-not $text -and $Name -in 'Azure.TenantId', 'Azure.SubscriptionId') { return "required: $(Get-KitHint $Name)" }
        if ($text -and $text -notmatch $script:GuidPattern) { return "'$text' is not a GUID: use $(Get-KitHint $Name)" }
        return $null
    }
    if ($script:NameRules.ContainsKey($Name)) {
        $rule = $script:NameRules[$Name]
        if (-not $text) {
            if ($Name -in $script:RequiredTexts) { return "required: $($rule[1])" }
            return $null
        }
        if ($text -cnotmatch $rule[0] -or ($Name -in $script:NoDoubleHyphen -and $text.Contains('--'))) { return "'$text' is not valid: $($rule[1])" }
        return $null
    }
    switch ($Name) {
        'Customer.Name' {
            if (-not $text) { return "required: $(Get-KitHint $Name)" }
            if ($text.Length -gt 256) { return 'at most 256 characters (it becomes a tag)' }
        }
        'Customer.ProductName' {
            if (-not $text) { return "required: $(Get-KitHint $Name)" }
            if ($text.Length -gt 80) { return 'at most 80 characters' }
        }
        'Customer.RepositoryUrl' {
            if ($text -and -not (Test-KitHttpsUrl $text)) { return "'$text' is not an https:// address: use $(Get-KitHint $Name)" }
        }
        'Azure.ResourceGroupName' {
            if (-not $text) { return "required: $(Get-KitHint $Name)" }
            if (-not (Test-KitResourceGroupName $text)) { return "'$text' is not a valid resource group name (1-90 letters, digits, '-', '_', '.', '(' or ')', not ending with '.')" }
        }
        { $_ -in 'Network.VNetResourceGroupName', 'Network.PrivateDnsZoneResourceGroupName' } {
            if ($text -and -not (Test-KitResourceGroupName $text)) { return "'$text' is not a valid resource group name (1-90 letters, digits, '-', '_', '.', '(' or ')', not ending with '.')" }
        }
        { $_ -in 'Azure.Location', 'Azure.AiLocation', 'Azure.SearchLocation', 'Azure.SqlLocation', 'Azure.FabricLocation' } {
            if (-not $text) {
                if ($Name -eq 'Azure.Location') { return "required: $(Get-KitHint $Name)" }
                return $null
            }
            if ($text -cnotmatch '^[a-z][a-z0-9]{2,39}$') {
                $suggestion = ($text -replace '[\s_-]', '').ToLowerInvariant()
                return "'$text' is not an Azure region name: write it in lowercase without spaces, for example '$suggestion' (az account list-locations -o table)"
            }
        }
        'Azure.Tags' {
            if ($Value.Count -gt 47) { return "$($Value.Count) tags: at most 47 (Azure allows 50 per resource and the kit and the script add 3)" }
            foreach ($key in $Value.Keys) {
                if (-not $key -or $key.Length -gt 512 -or $key -match '[<>%&\\?/]') { return "the tag name '$key' isn't allowed: at most 512 characters and none of < > % & \ ? /" }
                if (([string]$Value[$key]).Length -gt 256) { return "the value of tag '$key' is longer than 256 characters" }
            }
        }
        { $_ -in 'AI.ChatCapacity', 'AI.EmbeddingCapacity' } {
            if ($Value -lt 1 -or $Value -gt 1000) { return "$Value is out of range: 1-1000 (thousands of tokens per minute)" }
        }
        'SignIn.AppRegistrationName' {
            if ($text.Length -gt 120) { return 'at most 120 characters' }
        }
        'SignIn.GlobalAdmins' {
            foreach ($item in @($Value)) {
                if ($item -notmatch $script:EmailPattern -and $item -notmatch $script:GuidPattern) { return "'$item' is not a sign-in name (name@domain) or an object ID" }
            }
        }
        'Monitoring.AlertEmails' {
            foreach ($item in @($Value)) { if ($item -notmatch $script:EmailPattern) { return "'$item' is not an email address" } }
        }
        { $_ -in 'Grants.AgentsMailbox', 'Integrations.M365Mailbox' } {
            if ($text -and $text -notmatch $script:EmailPattern) { return "'$text' is not an email address" }
        }
        'Publishing.PublicHostName' {
            if ($text -and $text -cnotmatch $script:HostNamePattern) { return "'$text' is not a host name: use a name such as 'workforce.contoso.com' (no https://, no path, no wildcard)" }
        }
        'Publishing.CertificatePfxPath' {
            if ($text -and $text -notmatch '\.(pfx|p12)$') { $Warnings.Add("Publishing.CertificatePfxPath: '$text' doesn't end in .pfx or .p12; the kit needs a PKCS#12 file with the private key and its chain") }
        }
        'Network.DnsResolverVNetId' {
            if ($text -and $text -notmatch '^/subscriptions/[0-9a-fA-F-]{36}/resourceGroups/[^/]+/providers/Microsoft\.Network/virtualNetworks/[^/]+$') {
                return "'$text' is not a virtual network's resource ID (/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.Network/virtualNetworks/<name>)"
            }
        }
        'Publishing.InternalDnsZoneId' {
            if ($text -and $text -notmatch '^/subscriptions/[0-9a-fA-F-]{36}/resourceGroups/[^/]+/providers/Microsoft\.Network/privateDnsZones/[^/]+$') {
                return "'$text' is not a private DNS zone's resource ID (/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.Network/privateDnsZones/<zone>)"
            }
        }
        'Monitoring.LogAnalyticsWorkspaceId' {
            if ($text -and $text -notmatch '^/subscriptions/[0-9a-fA-F-]{36}/resourceGroups/[^/]+/providers/Microsoft\.OperationalInsights/workspaces/[^/]+$') {
                return "'$text' is not a Log Analytics workspace's resource ID (/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.OperationalInsights/workspaces/<name>)"
            }
        }
        'AI.ExistingResourceId' {
            if ($text -and $text -notmatch '^/subscriptions/[0-9a-fA-F-]{36}/resourceGroups/[^/]+/providers/Microsoft\.CognitiveServices/accounts/[^/]+$') {
                return "'$text' is not an Azure OpenAI or Azure AI Foundry resource's ID (/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.CognitiveServices/accounts/<name>)"
            }
        }
        'Services.CommunicationDataLocation' {
            if (-not $text) { return "required: where Communication Services keeps data at rest, for example 'Europe'" }
            if ($text -notin $script:CommunicationDataLocations) {
                $Warnings.Add("Services.CommunicationDataLocation: '$text' isn't a data location the kit knows ($($script:CommunicationDataLocations -join ', ')); check it with the Azure team")
            }
        }
        'Services.AcsCallerId' {
            if ($text -and $text -notmatch '^\+[1-9][0-9]{6,14}$') { return "'$text' is not an E.164 phone number such as +15551234567" }
        }
        { $_ -in 'Integrations.D365ServiceUrl', 'Integrations.D365SalesUrl', 'Integrations.D365ContactCenterUrl', 'Integrations.FabricQueryUri' } {
            if ($text -and -not (Test-KitHttpsUrl $text)) { return "'$text' is not an https:// address" }
        }
    }
    return $null
}

function Add-KitRuleProblems {
    param(
        [System.Collections.IDictionary] $P,
        [System.Collections.Generic.List[string]] $Problems,
        [System.Collections.Generic.List[string]] $Warnings,
        [System.Collections.Generic.HashSet[string]] $Flagged
    )
    $net = $P.Network
    $pub = $P.Publishing
    $sign = $P.SignIn
    $private = $net.Mode -eq 'Private'

    if ($private) {
        foreach ($key in 'VNetResourceGroupName', 'VNetName', 'AppSubnetName', 'PrivateEndpointSubnetName') {
            if (-not $net[$key] -and -not $Flagged.Contains("Network.$key")) { $Problems.Add("Network.${key}: required with Network.Mode = 'Private': $(Get-KitHint "Network.$key")") }
        }
        if ($net.AppSubnetName -and $net.AppSubnetName -eq $net.PrivateEndpointSubnetName) {
            $Problems.Add("Network.PrivateEndpointSubnetName: must differ from Network.AppSubnetName (subnet A is delegated to Container Apps and can't hold private endpoints)")
        }
    }
    if ($net.Ingress -eq 'Internal' -and $net.Mode -eq 'Public') {
        $Problems.Add("Network.Ingress: 'Internal' needs Network.Mode = 'Private' (the environment must be in your VNet); use 'External' for a public deployment")
    }
    if ($net.PrivateRegistry -and $net.Mode -eq 'Public') {
        $Problems.Add("Network.PrivateRegistry: `$true needs Network.Mode = 'Private'; set it to `$false for a public deployment")
    }
    if ($pub.FrontDoor) {
        if ($net.Ingress -eq 'External') {
            $Problems.Add("Publishing.FrontDoor: `$true needs Network.Ingress = 'Internal' (Front Door reaches the app over Private Link); with 'External' ingress set FrontDoor = `$false")
        }
        # A custom domain only: the app presents the certificate for that name, to Front Door and to browsers inside the
        # network. Without one, Front Door uses its own name and certificate, and the app its environment's.
        if ($pub.PublicHostName -and -not $pub.CertificatePfxPath -and -not $Flagged.Contains('Publishing.CertificatePfxPath') -and -not $Flagged.Contains('Publishing.PublicHostName')) {
            $Problems.Add("Publishing.CertificatePfxPath: required with a custom domain (Publishing.PublicHostName) behind Front Door: the app presents it for the host name, to Front Door and to browsers inside the network: $(Get-KitHint 'Publishing.CertificatePfxPath')")
        }
        foreach ($key in 'FrontDoorProfile', 'FrontDoorEndpoint', 'WafPolicy') {
            if (-not $P.Names[$key] -and -not $Flagged.Contains("Names.$key")) { $Problems.Add("Names.${key}: required with Publishing.FrontDoor = `$true") }
        }
    }
    if ($sign.RequireSignIn -and -not $sign.CreateAppRegistration -and -not $sign.ClientId -and -not $Flagged.Contains('SignIn.ClientId')) {
        $Problems.Add("SignIn.ClientId: SignIn.RequireSignIn = `$true needs sign-in: set SignIn.CreateAppRegistration = `$true, or give the app registration's client ID here")
    }
    if ($sign.RequireSignIn -and @($sign.GlobalAdmins).Count -eq 0 -and -not $Flagged.Contains('SignIn.GlobalAdmins')) {
        $Problems.Add("SignIn.GlobalAdmins: name at least one first administrator when SignIn.RequireSignIn = `$true, for example @('first.admin@contoso.com')")
    }
    # The Fabric capacity is administered by the first administrators: Fabric takes people's sign-in names, not object IDs.
    if ($P.Services.FabricCapacity -and -not $Flagged.Contains('SignIn.GlobalAdmins') -and @(@($sign.GlobalAdmins) | Where-Object { $_ -match $script:EmailPattern }).Count -eq 0) {
        $Problems.Add("SignIn.GlobalAdmins: Services.FabricCapacity = `$true makes them the Fabric capacity's administrators: give at least one sign-in name (name@domain), or set Services.FabricCapacity = `$false")
    }
    # An existing resource for the models needs its chat deployment; its deployment names mean nothing without it.
    $ai = $P.AI
    if ($ai.ExistingResourceId -and -not $ai.ExistingChatDeployment -and -not $Flagged.Contains('AI.ExistingChatDeployment')) {
        $Problems.Add("AI.ExistingChatDeployment: required with AI.ExistingResourceId: $(Get-KitHint 'AI.ExistingChatDeployment')")
    }
    if (-not $ai.ExistingResourceId -and -not $Flagged.Contains('AI.ExistingResourceId')) {
        foreach ($key in 'ExistingChatDeployment', 'ExistingEmbeddingDeployment') {
            if ($ai[$key]) { $Problems.Add("AI.${key}: needs AI.ExistingResourceId (the resource the deployment is on), or set it to ''") }
        }
    }
    if ($sign.CreateAppRegistration -and -not $sign.AppRegistrationName -and -not $Flagged.Contains('SignIn.AppRegistrationName')) {
        $Problems.Add("SignIn.AppRegistrationName: required with SignIn.CreateAppRegistration = `$true: $(Get-KitHint 'SignIn.AppRegistrationName')")
    }
    if ($P.Grants.AgentsMailbox -and -not $P.Grants.MailboxAdministrativeUnitId -and -not $Flagged.Contains('Grants.MailboxAdministrativeUnitId')) {
        $Problems.Add("Grants.MailboxAdministrativeUnitId: required with Grants.AgentsMailbox: the ID of the administrative unit whose only member is that mailbox (Deployment/README.md, A5)")
    }
    if ($pub.InternalDnsZoneId -and -not $Flagged.Contains('Publishing.InternalDnsZoneId')) {
        $zone = ($pub.InternalDnsZoneId -split '/')[-1].ToLowerInvariant()
        if (-not $pub.PublicHostName) {
            $Problems.Add('Publishing.InternalDnsZoneId: needs Publishing.PublicHostName (the kit adds the host name''s A record to this zone)')
        } elseif ($pub.PublicHostName -ne $zone -and -not $pub.PublicHostName.EndsWith(".$zone")) {
            $Problems.Add("Publishing.InternalDnsZoneId: the zone '$zone' doesn't hold '$($pub.PublicHostName)'; give the private DNS zone of the host name's domain")
        }
    }

    if ($sign.CreateAppRegistration -and $sign.ClientId) {
        $Warnings.Add("SignIn.ClientId is ignored while SignIn.CreateAppRegistration is `$true (the kit creates or reuses the registration named '$($sign.AppRegistrationName)')")
    }
    if ($pub.CertificatePfxPath -and -not $pub.PublicHostName) {
        $Warnings.Add('Publishing.CertificatePfxPath is not used without Publishing.PublicHostName (no custom domain: nothing to bind)')
    }
    if ($private -and -not $net.LinkPrivateDnsZonesToVNet -and -not $net.DnsResolverVNetId) {
        $Warnings.Add("Network.DnsResolverVNetId is empty and LinkPrivateDnsZonesToVNet is `$false: after the deployment someone must link the environment's private DNS zone (it is created then) to the VNet your DNS resolver uses, or nobody inside the network resolves the app's address; the deployment's next steps give the command")
    }
    if ($net.DnsResolverVNetId -and -not $private) {
        $Warnings.Add("Network.DnsResolverVNetId is not used with Network.Mode = 'Public'")
    }
    if ($pub.PublicHostName -and -not $pub.FrontDoor -and $net.Ingress -eq 'Internal') {
        $Warnings.Add('Publishing.PublicHostName is not used: Front Door is off and ingress is Internal, so the app keeps its own address')
    }
    if ($pub.PublicHostName -and $net.Ingress -eq 'External' -and -not $pub.FrontDoor -and -not $pub.CertificatePfxPath) {
        $Warnings.Add('Publishing.CertificatePfxPath is empty: bind the host name to the app yourself (a Container Apps managed certificate works with External ingress)')
    }
    if (-not $pub.FrontDoor -and $net.Ingress -eq 'Internal') {
        $Warnings.Add('Publishing.FrontDoor is $false with Internal ingress: nothing is published, so calls, Microsoft Teams and outside alerts reach the app only once you publish its paths yourself')
    }
    if ($pub.PublicHostName -and $pub.PublicHostName.Split('.').Count -lt 3) {
        $Warnings.Add("Publishing.PublicHostName '$($pub.PublicHostName)' is a domain's apex: public DNS can't put a CNAME there; use a name such as 'workforce.$($pub.PublicHostName)'")
    }
    if ($pub.CertificatePfxPath -and -not (Test-Path -LiteralPath $pub.CertificatePfxPath -PathType Leaf)) {
        $Warnings.Add("Publishing.CertificatePfxPath: '$($pub.CertificatePfxPath)' isn't on this machine (fine when you check the file elsewhere; it must be on the jump host to bind the host name)")
    }
    if (-not $sign.RequireSignIn) {
        $Warnings.Add('SignIn.RequireSignIn is $false: anyone who reaches the app can use it without signing in (not for production)')
    }
    if (-not $P.Services.DisableDemoTools) {
        $Warnings.Add('Services.DisableDemoTools is $false: the showcase tools (booth page, network simulator, autopilot) are on')
    }
    if ($P.Grants.AgentsMailbox -and -not $P.Integrations.M365Mailbox) {
        $Warnings.Add("Integrations.M365Mailbox is empty: the app sends from the agents' mailbox ($($P.Grants.AgentsMailbox)) once it is set, here or later in the console (Admin, Communications)")
    } elseif ($P.Grants.AgentsMailbox -and $P.Integrations.M365Mailbox -ne $P.Grants.AgentsMailbox) {
        $Warnings.Add("Integrations.M365Mailbox ($($P.Integrations.M365Mailbox)) differs from Grants.AgentsMailbox ($($P.Grants.AgentsMailbox)): the app sends from the first, the grant covers the second")
    }
    if ($P.Image.BuildMode -eq 'Acr' -and $private -and $net.PrivateRegistry -and $net.DisablePublicNetworkAccess) {
        $Warnings.Add("Image.BuildMode 'Acr' with a private registry whose public access is off: Azure Container Registry Tasks can't push to it; use 'Auto' or 'Docker'")
    }
    if ($private -and -not $net.DisablePublicNetworkAccess) {
        $Warnings.Add('Network.DisablePublicNetworkAccess is $false: the services keep public network access next to their private endpoints')
    }
    if ($P.Monitoring.DeployAlerts -and @($P.Monitoring.AlertEmails).Count -eq 0) {
        $Warnings.Add('Monitoring.AlertEmails is empty: the alert rules get no email action group (they show in Azure Monitor and in the console only)')
    }
    if ($P.Azure.AiLocation -and $P.Azure.AiLocation -notin $script:VoiceLiveRegions -and -not $Flagged.Contains('Azure.AiLocation')) {
        $Warnings.Add("Azure.AiLocation '$($P.Azure.AiLocation)' is not a Voice Live region ($($script:VoiceLiveRegions -join ', ')): phone calls need its realtime voice models")
    }
}

function Import-WorkforceParameters {
    <#
    .SYNOPSIS
        Reads and checks the deployment's parameter file and returns it normalised.
    .DESCRIPTION
        Reads the file with Import-PowerShellDataFile (no code in it runs) and checks every value: required keys,
        unknown keys (typos), placeholders left in angle brackets, GUIDs, region names, resource name rules, email
        addresses, https addresses, host names and the rules between values.

        It returns an ordered hashtable with every section and key, defaults filled in, plus Meta.Path (the file) and
        Meta.Warnings (things to read, not errors). Otherwise it throws one error listing every problem as
        "- <Section>.<Key>: <what is wrong and how to fix it>" (Get-KitParameterProblems returns the list).
    .PARAMETER Path
        The parameter file, for example Deployment/deployment.parameters.psd1.
    .EXAMPLE
        $parameters = Import-WorkforceParameters -Path ./Deployment/deployment.parameters.psd1
        $parameters.Azure.ResourceGroupName
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param([Parameter(Mandatory)] [string] $Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        $PSCmdlet.ThrowTerminatingError((New-KitParameterError -Path $Path -Problems @("(file): '$Path' not found. Fill in Deployment/deployment.parameters.psd1, or pass -Path with your copy.")))
    }
    $fullPath = (Resolve-Path -LiteralPath $Path).ProviderPath
    try {
        $data = Import-PowerShellDataFile -LiteralPath $fullPath -ErrorAction Stop
    } catch {
        $PSCmdlet.ThrowTerminatingError((New-KitParameterError -Path $fullPath -Problems @("(file): not a valid PowerShell data file: $($_.Exception.Message) Check the quotes, commas and @{ } braces near that line.")))
    }

    $problems = [System.Collections.Generic.List[string]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()
    $flagged = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $sectionNames = @($script:Schema.Keys)

    # A file written for an earlier kit has a Sizing section: the size is fixed now (Production), and its Fabric values
    # are Services.FabricCapacity and Azure.FabricLocation.
    if ($data.ContainsKey('Sizing') -and $data['Sizing'] -is [System.Collections.IDictionary]) {
        $legacy = $data['Sizing']
        $moved = @()
        foreach ($move in @(@('FabricCapacity', 'Services'), @('FabricLocation', 'Azure'))) {
            $key, $target = $move
            if (-not $legacy.Contains($key)) { continue }
            if (-not $data.ContainsKey($target)) { $data[$target] = @{} }
            if ($data[$target] -is [System.Collections.IDictionary] -and -not $data[$target].Contains($key)) { $data[$target][$key] = $legacy[$key]; $moved += "$target.$key" }
        }
        $data.Remove('Sizing')
        $warnings.Add("Sizing: no longer used, the size is fixed (Production)$(if ($moved) { "; its values are read as $($moved -join ' and ')" }). Delete the section, or copy your values into the current Deployment/deployment.parameters.psd1")
    }

    foreach ($sectionName in @($data.Keys)) {
        if (-not $script:Schema.Contains([string]$sectionName)) {
            $problems.Add(('{0}: unknown section{1}. The sections are: {2}.' -f $sectionName, (Get-KitSuggestion $sectionName $sectionNames), ($sectionNames -join ', ')))
        }
    }

    $normalised = [ordered]@{}
    foreach ($sectionName in $sectionNames) {
        $schemaSection = $script:Schema[$sectionName]
        $keyNames = @($schemaSection.Keys)
        $present = $data.ContainsKey($sectionName)
        $raw = if ($present) { $data[$sectionName] } else { $null }
        if ($present -and $raw -isnot [System.Collections.IDictionary]) {
            $problems.Add("${sectionName}: must be a section, @{ Key = value; ... }")
            $raw = $null
        }
        if (-not $present) {
            if ($sectionName -in $script:RequiredSections) { $problems.Add("${sectionName}: the section is missing; copy it from Deployment/deployment.parameters.psd1") }
            else { $warnings.Add("${sectionName}: not in the file, so its defaults are used") }
        }
        if ($null -ne $raw) {
            foreach ($keyName in @($raw.Keys)) {
                if (-not $schemaSection.Contains([string]$keyName)) {
                    $problems.Add(('{0}.{1}: unknown key{2}. The keys of {0} are: {3}.' -f $sectionName, $keyName, (Get-KitSuggestion $keyName $keyNames), ($keyNames -join ', ')))
                }
            }
        }

        $section = [ordered]@{}
        $missing = [System.Collections.Generic.List[string]]::new()
        foreach ($keyName in $keyNames) {
            $spec = $schemaSection[$keyName]
            $name = "$sectionName.$keyName"
            if ($null -eq $raw -or -not $raw.Contains($keyName)) {
                $section[$keyName] = Copy-KitDefault $spec
                if ($spec.Required) { $problems.Add("${name}: missing; add it: $(Get-KitHint $name)"); [void]$flagged.Add($name) }
                elseif ($present -and -not $spec.Advanced) { $missing.Add($keyName) }
                continue
            }
            $converted = ConvertTo-KitTypedValue -Type $spec.Type -Value $raw[$keyName]
            if (-not $converted.Ok) {
                $problems.Add("${name}: $($converted.Problem)")
                [void]$flagged.Add($name)
                $section[$keyName] = Copy-KitDefault $spec
                continue
            }
            $value = $converted.Value
            $placeholders = @(Find-KitPlaceholder $value)
            if ($placeholders.Count -gt 0) {
                $shown = ($placeholders | ForEach-Object { "'$_'" }) -join ', '
                $verb = if ($placeholders.Count -eq 1) { 'is still a placeholder' } else { 'are still placeholders' }
                $problems.Add("${name}: $shown $verb; replace with $(Get-KitHint $name)")
                [void]$flagged.Add($name)
                $section[$keyName] = $value
                continue
            }
            if ($value -is [string]) { $value = ConvertTo-KitNormalText -Name $name -Text $value }
            if ($spec.Allowed.Count -gt 0) {
                $match = @($spec.Allowed | Where-Object { $_ -eq $value }) | Select-Object -First 1
                if (-not $match) {
                    $problems.Add("${name}: '$value' is not one of $($spec.Allowed -join ', ')$(Get-KitSuggestion $value $spec.Allowed)")
                    [void]$flagged.Add($name)
                    $section[$keyName] = $value
                    continue
                }
                $value = $match
            }
            $problem = Get-KitFormatProblem -Name $name -Value $value -Warnings $warnings
            if ($problem) { $problems.Add("${name}: $problem"); [void]$flagged.Add($name) }
            $section[$keyName] = $value
        }
        if ($missing.Count -gt 0) { $warnings.Add("${sectionName}: not in the file, so the defaults are used: $($missing -join ', ')") }
        $normalised[$sectionName] = $section
    }

    # Azure AI Services in the VNet's region when no other region is named.
    if (-not $normalised.Azure.AiLocation) { $normalised.Azure.AiLocation = $normalised.Azure.Location }

    Add-KitRuleProblems -P $normalised -Problems $problems -Warnings $warnings -Flagged $flagged

    if ($problems.Count -gt 0) {
        $PSCmdlet.ThrowTerminatingError((New-KitParameterError -Path $fullPath -Problems $problems.ToArray()))
    }
    $normalised['Meta'] = [ordered]@{ Path = $fullPath; Warnings = [string[]]$warnings.ToArray() }
    return $normalised
}

#endregion

#region The deployment: the enterprise script's parameters, published paths and derived values

function Get-WorkforcePublicHostName {
    <#
    .SYNOPSIS
        Returns the host name the deployment publishes the app on ('' when the app keeps its own address): the file's
        PublicHostName with Front Door, or with External ingress.
    .PARAMETER Parameters
        The normalised parameters.
    .EXAMPLE
        Get-WorkforcePublicHostName -Parameters $p
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters)
    $hostName = [string](Get-KitValue $Parameters 'Publishing.PublicHostName' '')
    if ($hostName -and ((Get-KitValue $Parameters 'Publishing.FrontDoor' $false) -or (Get-KitValue $Parameters 'Network.Ingress' '') -eq 'External')) { return $hostName }
    return ''
}

function Get-WorkforceCallbackHostName {
    <#
    .SYNOPSIS
        Returns the address services and people outside the network call the app back on: the custom domain when there
        is one, else Front Door's own endpoint name once Deploy-FrontDoor.ps1 has deployed it (the state), else ''.
    .PARAMETER Parameters
        The normalised parameters.
    .PARAMETER State
        The kit's state (Read-KitState).
    .EXAMPLE
        Get-WorkforceCallbackHostName -Parameters $p -State (Read-KitState -Parameters $p)
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters, [System.Collections.IDictionary] $State)
    $hostName = Get-WorkforcePublicHostName -Parameters $Parameters
    if ($hostName) { return $hostName }
    if (-not (Get-KitValue $Parameters 'Publishing.FrontDoor' $false) -or -not $State) { return '' }
    return ([string](Get-KitValue $State 'FrontDoor.FRONT_DOOR_ENDPOINT_HOSTNAME' '')).ToLowerInvariant()
}

function Get-WorkforceSize {
    <#
    .SYNOPSIS
        Returns what the deployment's fixed Production size deploys, as infra/app.bicep sizes it: Container Apps' nodes
        and the app, Azure SQL, AI Search, the data share, the logs and the Fabric capacity (its SKU, units and region).
    .PARAMETER Parameters
        The normalised parameters.
    .EXAMPLE
        (Get-WorkforceSize -Parameters $p).Summary
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters)
    return [ordered]@{
        Profile          = 'Production'
        WorkloadProfile  = 'D16'
        WorkloadNodes    = 2
        ContainerCores   = 32
        ZoneRedundant    = $true
        AppCpu           = 8.0
        AppMemory        = '32Gi'
        SearchSku        = 'standard'
        SearchReplicas   = 3
        SqlSku           = 'BC_Gen5'
        SqlTier          = 'BusinessCritical'
        SqlVCores        = 8
        SqlZoneRedundant = $true
        SqlBackupStorage = 'Zone'
        SqlBackupDays    = 35
        ShareGiB         = 1024
        LogRetentionDays = 365
        FabricCapacity   = [bool]$Parameters.Services.FabricCapacity
        FabricSku        = 'F16'
        FabricUnits      = 16
        FabricLocation   = if ($Parameters.Azure.FabricLocation) { $Parameters.Azure.FabricLocation } else { $Parameters.Azure.Location }
        Summary          = 'Container Apps on 2 dedicated D16 nodes (16 vCPU, 64 GiB each) across availability zones, the app at 8 vCPU and 32 GiB; Azure SQL Business Critical 8 vCores, zone-redundant, backups on zone-redundant storage (35 days, weekly 12 weeks, monthly 12 months); AI Search S1 with 3 replicas; data share 1 TiB Premium SSD (ZRS) with daily Azure Backup; zone-redundant queues; logs 365 days'
    }
}

function Get-WorkforceBuildMode {
    <#
    .SYNOPSIS
        Returns how the image is produced: Reuse (an image tag is given), Docker (on this machine: a private registry
        with public access off, or BuildMode Docker) or Acr (Azure Container Registry Tasks).
    .PARAMETER Parameters
        The normalised parameters.
    .PARAMETER ImageTag
        An image tag given on the command line.
    .EXAMPLE
        Get-WorkforceBuildMode -Parameters $p
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters, [string] $ImageTag = '')
    if ($ImageTag -or $Parameters.Image.Tag) { return 'Reuse' }
    if ($Parameters.Image.BuildMode -in 'Docker', 'Acr') { return $Parameters.Image.BuildMode }
    $network = $Parameters.Network
    if ($network.Mode -eq 'Private' -and $network.PrivateRegistry -and $network.DisablePublicNetworkAccess) { return 'Docker' }
    return 'Acr'
}

function Get-WorkforceDnsZoneScope {
    <#
    .SYNOPSIS
        Returns where the privatelink DNS zones are: the subscription and resource group (the file's, else the
        deployment's subscription and the VNet's resource group, as scripts/deploy-enterprise.ps1 does).
    .PARAMETER Parameters
        The normalised parameters.
    .EXAMPLE
        (Get-WorkforceDnsZoneScope -Parameters $p).ResourceGroupName
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters)
    $network = $Parameters.Network
    $subscription = if ($network.PrivateDnsZoneSubscriptionId) { $network.PrivateDnsZoneSubscriptionId } else { $Parameters.Azure.SubscriptionId }
    $resourceGroup = if ($network.PrivateDnsZoneResourceGroupName) { $network.PrivateDnsZoneResourceGroupName } elseif ($network.VNetResourceGroupName) { $network.VNetResourceGroupName } else { $Parameters.Azure.ResourceGroupName }
    return [pscustomobject]@{ SubscriptionId = $subscription; ResourceGroupName = $resourceGroup }
}

function Get-WorkforceDnsZones {
    <#
    .SYNOPSIS
        Returns the privatelink DNS zones a private deployment registers its private endpoints in.
    .PARAMETER Parameters
        The normalised parameters.
    .EXAMPLE
        Get-WorkforceDnsZones -Parameters $p
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters)
    $zones = [System.Collections.Generic.List[string]]::new()
    foreach ($zone in 'privatelink.cognitiveservices.azure.com', 'privatelink.openai.azure.com', 'privatelink.services.ai.azure.com', 'privatelink.search.windows.net', 'privatelink.file.core.windows.net', 'privatelink.queue.core.windows.net') { $zones.Add($zone) }
    if (Get-KitValue $Parameters 'Services.DeploySql' $true) { $zones.Add('privatelink.database.windows.net') }
    if (Get-KitValue $Parameters 'Services.CreateKeyVault' $false) { $zones.Add('privatelink.vaultcore.azure.net') }
    if (Get-KitValue $Parameters 'Network.PrivateRegistry' $false) { $zones.Add('privatelink.azurecr.io') }
    return $zones.ToArray()
}

function Get-PublishedPaths {
    <#
    .SYNOPSIS
        Returns the paths Azure Front Door publishes (the route's patterns): the callbacks always, the optional paths
        the file switches on. Each is a path server/sign-in-gate.js leaves open; the console itself never is.
    .PARAMETER Parameters
        The normalised parameters (only Publishing.Publish* are read).
    .EXAMPLE
        Get-PublishedPaths -Parameters $p
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters)
    $paths = [System.Collections.Generic.List[string]]::new()
    # /brand-assets/* carries the pictures uploaded in Admin, which Teams cards load from outside the network.
    foreach ($path in '/api/acs/callbacks', '/ws/acs-media', '/api/teams/messages', '/api/teams/assets/*', '/brand-assets/*', '/api/public/*') { $paths.Add($path) }
    if (Get-KitValue $Parameters 'Publishing.PublishInfobip' $false) { $paths.Add('/api/whatsapp/infobip'); $paths.Add('/api/sms/infobip') }
    if (Get-KitValue $Parameters 'Publishing.PublishCopilot' $false) { $paths.Add('/mcp'); $paths.Add('/a2a'); $paths.Add('/.well-known/*') }
    if (Get-KitValue $Parameters 'Publishing.PublishSignals' $false) { $paths.Add('/api/signals/*') }
    if (Get-KitValue $Parameters 'Publishing.PublishTmfApi' $false) { $paths.Add('/tmf-api'); $paths.Add('/tmf-api/*') }
    return $paths.ToArray()
}

function Resolve-WorkforceClientId {
    <#
    .SYNOPSIS
        Returns the sign-in app registration's client ID: the one the kit created (state) when
        SignIn.CreateAppRegistration is $true, else SignIn.ClientId. Missing is $true when the kit hasn't created it yet.
    .PARAMETER Parameters
        The normalised parameters.
    .PARAMETER State
        The kit's state (Read-KitState).
    .EXAMPLE
        (Resolve-WorkforceClientId -Parameters $p -State (Read-KitState -Parameters $p)).ClientId
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters, [System.Collections.IDictionary] $State)
    if ($Parameters.SignIn.CreateAppRegistration) {
        $clientId = if ($State) { [string](Get-KitValue $State 'SignInClientId' '') } else { '' }
        return [pscustomobject]@{ ClientId = $clientId; Source = 'created by the kit'; Missing = (-not $clientId) }
    }
    return [pscustomobject]@{ ClientId = $Parameters.SignIn.ClientId; Source = 'SignIn.ClientId'; Missing = $false }
}

function Get-EnterpriseScriptArguments {
    <#
    .SYNOPSIS
        Returns the splat for scripts/deploy-enterprise.ps1 built from the normalised parameters.
    .DESCRIPTION
        Maps every value of the parameter file to the enterprise script's parameters (switches only when true). The
        sign-in client ID comes from -ClientId (created by the kit or given); GrantDirectoryRead is never passed
        (Grant-WorkforceAccess.ps1 does the grant). Mode Plan adds -PlanOnly, Mode WhatIf adds -WhatIf.
    .PARAMETER Parameters
        The normalised parameters (Import-WorkforceParameters).
    .PARAMETER Mode
        Plan, WhatIf or Deploy.
    .PARAMETER ClientId
        The sign-in app registration's client ID. Empty: SignIn.ClientId when the kit doesn't create one.
    .PARAMETER OutputsFile
        Where the script writes the deployment's outputs after a real deployment.
    .PARAMETER ImageTag
        An image tag to roll out instead of building one (default: Image.Tag).
    .PARAMETER State
        The kit's state: once Front Door is deployed without a custom domain, its endpoint name is passed as
        -CallbackHostName, so every later infrastructure run keeps the app's callbacks on it.
    .EXAMPLE
        $splat = Get-EnterpriseScriptArguments -Parameters $p -Mode Plan -ClientId $clientId
        & ./scripts/deploy-enterprise.ps1 @splat
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters,
        [Parameter(Mandatory)] [ValidateSet('Plan', 'WhatIf', 'Deploy')] [string] $Mode,
        [string] $ClientId = '',
        [string] $OutputsFile = '',
        [string] $ImageTag = '',
        [System.Collections.IDictionary] $State = $null
    )
    $p = $Parameters
    $a = [ordered]@{}
    $a.SubscriptionId = $p.Azure.SubscriptionId
    $a.ResourceGroupName = $p.Azure.ResourceGroupName
    $a.Location = $p.Azure.Location
    $a.AiLocation = $p.Azure.AiLocation
    if ($p.Azure.SearchLocation -and $p.Azure.SearchLocation -ne $p.Azure.Location) { $a.SearchLocation = $p.Azure.SearchLocation }
    if ($p.Azure.SqlLocation -and $p.Azure.SqlLocation -ne $p.Azure.Location) { $a.SqlLocation = $p.Azure.SqlLocation }
    $a.EnvironmentName = $p.Azure.EnvironmentName
    $tags = @{}
    foreach ($key in $p.Azure.Tags.Keys) { $tags[$key] = [string]$p.Azure.Tags[$key] }
    if (-not $tags.ContainsKey('Customer')) { $tags['Customer'] = $p.Customer.Name }
    $a.Tags = $tags

    $a.ContainerAppName = $p.Names.ContainerApp
    $a.ContainerAppEnvName = $p.Names.ContainerAppEnvironment
    $a.ManagedIdentityName = $p.Names.ManagedIdentity
    $a.ContainerRegistryName = $p.Names.ContainerRegistry
    $a.AIServicesName = $p.Names.AIServices
    $a.SearchServiceName = $p.Names.SearchService
    $a.StorageAccountName = $p.Names.StorageAccount
    $a.SqlServerName = $p.Names.SqlServer
    $a.CommunicationServiceName = $p.Names.CommunicationService
    $a.KeyVaultName = $p.Names.KeyVault
    $a.FileStorageAccountName = $p.Names.FileStorageAccount
    $a.BackupVaultName = $p.Names.BackupVault
    $a.FabricCapacityName = $p.Names.FabricCapacity
    $a.ImageName = $p.Names.ImageName

    $a.ChatModel = $p.AI.ChatModel
    $a.ChatModelVersion = $p.AI.ChatModelVersion
    $a.ChatModelCapacity = [int]$p.AI.ChatCapacity
    $a.EmbeddingModel = $p.AI.EmbeddingModel
    $a.EmbeddingModelVersion = $p.AI.EmbeddingModelVersion
    $a.EmbeddingModelCapacity = [int]$p.AI.EmbeddingCapacity
    $a.ModelDeploymentType = $p.AI.DeploymentType
    $a.VoiceModel = $p.AI.VoiceModel
    # The models of an existing resource (for example provisioned throughput) instead of new ones.
    if ($p.AI.ExistingResourceId) {
        $a.ExistingAiResourceId = $p.AI.ExistingResourceId
        $a.ExistingChatDeployment = $p.AI.ExistingChatDeployment
        if ($p.AI.ExistingEmbeddingDeployment) { $a.ExistingEmbeddingDeployment = $p.AI.ExistingEmbeddingDeployment }
    }

    # The production size; the Fabric capacity is administered by the first administrators (their sign-in names).
    $a.Sizing = 'Production'
    if ($p.Services.FabricCapacity) {
        $a.FabricCapacity = $true
        if ($p.Azure.FabricLocation -and $p.Azure.FabricLocation -ne $p.Azure.Location) { $a.FabricLocation = $p.Azure.FabricLocation }
        $fabricAdmins = @(@($p.SignIn.GlobalAdmins) | Where-Object { $_ -match $script:EmailPattern })
        if ($fabricAdmins.Count) { $a.FabricAdmins = [string[]]$fabricAdmins }
    }

    $a.DeploymentMode = $p.Network.Mode
    $a.IngressMode = $p.Network.Ingress
    if ($p.Network.Mode -eq 'Private') {
        $a.VNetResourceGroupName = $p.Network.VNetResourceGroupName
        $a.VNetName = $p.Network.VNetName
        $a.SubnetName = $p.Network.AppSubnetName
        $a.PrivateEndpointSubnetName = $p.Network.PrivateEndpointSubnetName
        $a.PrivateDnsZoneSubscriptionId = $p.Network.PrivateDnsZoneSubscriptionId
        $a.PrivateDnsZoneResourceGroupName = $p.Network.PrivateDnsZoneResourceGroupName
        if (-not $p.Network.LinkPrivateDnsZonesToVNet) { $a.SkipPrivateDnsZoneLinks = $true }
        if ($p.Network.DnsResolverVNetId) { $a.DnsLinkVNetId = $p.Network.DnsResolverVNetId }
    }
    $a.DisablePublicNetworkAccess = [bool]$p.Network.DisablePublicNetworkAccess
    if ($p.Network.PrivateRegistry) { $a.PrivateRegistry = $true }

    $a.LogAnalyticsWorkspaceId = $p.Monitoring.LogAnalyticsWorkspaceId
    $a.DeployAlerts = [bool]$p.Monitoring.DeployAlerts
    $a.AlertEmails = [string[]]@($p.Monitoring.AlertEmails)
    $a.ServiceHealthAlert = [bool]$p.Monitoring.ServiceHealthAlert

    $a.DeploySql = [bool]$p.Services.DeploySql
    $a.DeployMaps = [bool]$p.Services.DeployMaps
    if ($p.Services.EnableTeams) { $a.EnableTeams = $true }
    if ($p.Services.CreateKeyVault) { $a.CreateKeyVault = $true }
    $a.CommunicationDataLocation = $p.Services.CommunicationDataLocation
    $a.AcsCallerId = $p.Services.AcsCallerId
    if ($p.Services.DisableDemoTools) { $a.DisableDemoTools = $true }

    $signInClientId = if ($ClientId) { $ClientId } elseif (-not $p.SignIn.CreateAppRegistration) { $p.SignIn.ClientId } else { '' }
    if ($signInClientId) { $a.EntraAppClientId = $signInClientId }
    $a.EntraTenantId = $p.Azure.TenantId
    if ($p.SignIn.RequireSignIn) { $a.RequireSignIn = $true }
    if (@($p.SignIn.GlobalAdmins).Count -gt 0) { $a.GlobalAdmins = [string[]]@($p.SignIn.GlobalAdmins) }

    $hostName = Get-WorkforcePublicHostName -Parameters $p
    if ($hostName) { $a.PublicHostName = $hostName }
    # Without a custom domain the console keeps its own address; the callbacks go to Front Door's, once it exists.
    $callbackHost = Get-WorkforceCallbackHostName -Parameters $p -State $State
    if ($callbackHost -and $callbackHost -ne $hostName) { $a.CallbackHostName = $callbackHost }

    $a.TeamsBotDisplayName = $p.Customer.ProductName
    $a.IndustryEdition = $p.Customer.IndustryEdition
    if ($p.Customer.RepositoryUrl) { $a.SourceRepositoryUrl = $p.Customer.RepositoryUrl }

    $integrationKeys = [ordered]@{
        D365ServiceUrl       = 'd365ServiceUrl'
        D365SalesUrl         = 'd365SalesUrl'
        D365ContactCenterUrl = 'd365ContactCenterUrl'
        FabricQueryUri       = 'fabricQueryUri'
        FabricDatabase       = 'fabricDatabase'
        FabricWorkspaceId    = 'fabricWorkspaceId'
        M365Mailbox          = 'm365Mailbox'
    }
    $integrations = @{}
    foreach ($key in $integrationKeys.Keys) { if ($p.Integrations[$key]) { $integrations[$integrationKeys[$key]] = $p.Integrations[$key] } }
    $a.Integrations = $integrations

    $tag = if ($ImageTag) { $ImageTag } else { $p.Image.Tag }
    if ($tag) { $a.ImageTag = $tag }
    $a.BuildMode = $p.Image.BuildMode

    if ($Mode -eq 'Plan') { $a.PlanOnly = $true }
    if ($Mode -eq 'WhatIf') { $a.WhatIf = $true }
    if ($OutputsFile) { $a.OutputsFile = $OutputsFile }
    return $a
}

function Get-EnterpriseScriptPath {
    <#
    .SYNOPSIS
        Returns the path of scripts/deploy-enterprise.ps1 in this repository.
    .EXAMPLE
        & (Get-EnterpriseScriptPath) -PlanOnly
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()
    return $script:EnterpriseScriptPath
}

function Get-KitRepositoryRoot {
    <#
    .SYNOPSIS
        Returns the repository's root folder.
    .EXAMPLE
        Join-Path (Get-KitRepositoryRoot) 'infra/front-door.bicep'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()
    return $script:RepositoryRoot
}

function Get-KitDefaultParametersPath {
    <#
    .SYNOPSIS
        Returns the default parameter file, Deployment/deployment.parameters.psd1.
    .EXAMPLE
        Import-WorkforceParameters -Path (Get-KitDefaultParametersPath)
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()
    return $script:DefaultParametersPath
}

function Test-EnterpriseScriptBinding {
    <#
    .SYNOPSIS
        Checks offline that scripts/deploy-enterprise.ps1 accepts a splat: every name is one of its parameters, every
        value converts to the parameter's type and passes its ValidateSet, ValidatePattern and ValidateRange. Returns
        the problems (none when it binds).
    .PARAMETER Arguments
        The splat (Get-EnterpriseScriptArguments).
    .PARAMETER ScriptPath
        The script (default: scripts/deploy-enterprise.ps1 of this repository).
    .EXAMPLE
        Test-EnterpriseScriptBinding -Arguments (Get-EnterpriseScriptArguments -Parameters $p -Mode Plan)
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Arguments, [string] $ScriptPath = $script:EnterpriseScriptPath)
    $problems = [System.Collections.Generic.List[string]]::new()
    if (-not (Test-Path -LiteralPath $ScriptPath -PathType Leaf)) {
        $problems.Add("$ScriptPath not found: run the kit from a full clone of the repository")
        return $problems.ToArray()
    }
    try {
        $command = Get-Command -Name $ScriptPath -CommandType ExternalScript -ErrorAction Stop
        $declared = $command.Parameters
    } catch {
        $problems.Add("scripts/deploy-enterprise.ps1 doesn't parse: $($_.Exception.Message)")
        return $problems.ToArray()
    }
    foreach ($key in $Arguments.Keys) {
        $value = $Arguments[$key]
        if (-not $declared.ContainsKey($key)) {
            $problems.Add("-${key}: scripts/deploy-enterprise.ps1 has no such parameter; the kit and the script must come from the same version of the repository")
            continue
        }
        $metadata = $declared[$key]
        try { $null = [System.Management.Automation.LanguagePrimitives]::ConvertTo($value, $metadata.ParameterType) }
        catch { $problems.Add("-${key}: $(Format-KitShown $value) can't be a $($metadata.ParameterType.Name)"); continue }
        foreach ($attribute in $metadata.Attributes) {
            if ($attribute -is [System.Management.Automation.ValidateSetAttribute]) {
                foreach ($item in @($value)) {
                    $allowed = if ($attribute.IgnoreCase) { $attribute.ValidValues -contains [string]$item } else { $attribute.ValidValues -ccontains [string]$item }
                    if (-not $allowed) { $problems.Add("-${key}: '$item' is not one of $($attribute.ValidValues -join ', ')") }
                }
            } elseif ($attribute -is [System.Management.Automation.ValidatePatternAttribute]) {
                foreach ($item in @($value)) { if ([string]$item -notmatch $attribute.RegexPattern) { $problems.Add("-${key}: '$item' doesn't match $($attribute.RegexPattern)") } }
            } elseif ($attribute -is [System.Management.Automation.ValidateRangeAttribute]) {
                foreach ($item in @($value)) {
                    if (($null -ne $attribute.MinRange -and $item -lt $attribute.MinRange) -or ($null -ne $attribute.MaxRange -and $item -gt $attribute.MaxRange)) {
                        $problems.Add("-${key}: $item is outside $($attribute.MinRange)-$($attribute.MaxRange)")
                    }
                }
            }
        }
    }
    return $problems.ToArray()
}

#endregion

#region State: Deployment/state/<resource group>/state.json

function Get-KitStateRoot {
    <#
    .SYNOPSIS
        Returns the folder that holds every deployment's state: WORKFORCE_KIT_STATE_ROOT, else Deployment/state.
    .EXAMPLE
        Get-KitStateRoot
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()
    if ($env:WORKFORCE_KIT_STATE_ROOT) { return $env:WORKFORCE_KIT_STATE_ROOT }
    return (Join-Path $script:KitRoot 'state')
}

function Get-KitStatePath {
    <#
    .SYNOPSIS
        Returns Deployment/state/<ResourceGroupName>/, created on demand.
    .PARAMETER Parameters
        The normalised parameters (Azure.ResourceGroupName names the folder).
    .PARAMETER ResourceGroupName
        The resource group, instead of -Parameters.
    .PARAMETER NoCreate
        Don't create the folder.
    .EXAMPLE
        Join-Path (Get-KitStatePath -Parameters $p) 'outputs.json'
    #>
    [CmdletBinding(DefaultParameterSetName = 'Parameters')]
    [OutputType([string])]
    param(
        [Parameter(Mandatory, ParameterSetName = 'Parameters', Position = 0)] [System.Collections.IDictionary] $Parameters,
        [Parameter(Mandatory, ParameterSetName = 'Name')] [string] $ResourceGroupName,
        [switch] $NoCreate
    )
    $name = if ($PSCmdlet.ParameterSetName -eq 'Parameters') { [string](Get-KitValue $Parameters 'Azure.ResourceGroupName' '') } else { $ResourceGroupName }
    if (-not $name) { throw 'No resource group name: the state folder is named after Azure.ResourceGroupName.' }
    $path = Join-Path (Get-KitStateRoot) ($name -replace '[^\w\.\-\(\)]', '_')
    if (-not $NoCreate -and -not (Test-Path -LiteralPath $path)) { New-Item -ItemType Directory -Path $path -Force | Out-Null }
    return $path
}

function New-KitState {
    return [ordered]@{
        Schema            = 1
        ResourceGroupName = ''
        SubscriptionId    = ''
        TenantId          = ''
        ParameterFile     = ''
        SignInClientId    = ''
        SignInAppObjectId = ''
        SignInAppName     = ''
        ImageTag          = ''
        Image             = ''
        Outputs           = [ordered]@{}
        FrontDoor         = [ordered]@{}
        CustomDomain      = [ordered]@{}
        Steps             = [ordered]@{}
        UpdatedAt         = ''
    }
}

function Read-KitState {
    <#
    .SYNOPSIS
        Reads Deployment/state/<rg>/state.json: the sign-in client ID the kit created, the deployment's outputs, Front
        Door's outputs, the custom domain, the image and the steps done with their times. Returns an empty state when
        there is none yet.
    .PARAMETER Parameters
        The normalised parameters.
    .EXAMPLE
        $state = Read-KitState -Parameters $p; $state.Outputs.SERVICE_WEB_NAME
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters)
    $state = New-KitState
    $file = Join-Path (Get-KitStatePath -Parameters $Parameters -NoCreate) 'state.json'
    if (Test-Path -LiteralPath $file -PathType Leaf) {
        $text = Get-Content -LiteralPath $file -Raw
        if ($text -and $text.Trim()) {
            $loaded = ConvertTo-KitOrdered ($text | ConvertFrom-Json -AsHashtable)
            foreach ($key in @($loaded.Keys)) { $state[$key] = $loaded[$key] }
        }
    }
    foreach ($key in 'Outputs', 'FrontDoor', 'CustomDomain', 'Steps') {
        if ($state[$key] -isnot [System.Collections.IDictionary]) { $state[$key] = [ordered]@{} }
    }
    foreach ($key in 'Outputs', 'FrontDoor') { $state[$key] = ConvertFrom-KitOutputs $state[$key] }
    return $state
}

function ConvertTo-KitOrdered {
    # JSON read with -AsHashtable gives case-sensitive tables: the state is read case-insensitively, like the rest of
    # PowerShell, so $state.Outputs['SERVICE_WEB_NAME'] finds the value whatever casing it was saved in.
    param([AllowNull()] [object] $Value)
    if ($Value -is [System.Collections.IDictionary]) {
        $copy = [ordered]@{}
        foreach ($key in @($Value.Keys)) { $copy[[string]$key] = ConvertTo-KitOrdered $Value[$key] }
        return $copy
    }
    if ($Value -is [System.Collections.IList]) { return , @(foreach ($item in $Value) { ConvertTo-KitOrdered $item }) }
    return $Value
}

function Write-KitState {
    <#
    .SYNOPSIS
        Writes Deployment/state/<rg>/state.json (UTF-8, replaced in one move). It never holds a secret.
    .PARAMETER Parameters
        The normalised parameters.
    .PARAMETER State
        The state (Read-KitState, changed).
    .EXAMPLE
        $state.ImageTag = 'v1764316800'; Write-KitState -Parameters $p -State $state
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters, [Parameter(Mandatory)] [System.Collections.IDictionary] $State)
    $State['ResourceGroupName'] = $Parameters.Azure.ResourceGroupName
    $State['SubscriptionId'] = $Parameters.Azure.SubscriptionId
    $State['TenantId'] = $Parameters.Azure.TenantId
    $State['ParameterFile'] = [string](Get-KitValue $Parameters 'Meta.Path' '')
    $State['UpdatedAt'] = Get-KitTimestamp
    $file = Join-Path (Get-KitStatePath -Parameters $Parameters) 'state.json'
    $temporary = "$file.tmp"
    [System.IO.File]::WriteAllText($temporary, ($State | ConvertTo-Json -Depth 30), [System.Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath $temporary -Destination $file -Force
}

function Set-KitStateStep {
    <#
    .SYNOPSIS
        Records a step in the state: its time (UTC), result and a detail.
    .PARAMETER Parameters
        The normalised parameters.
    .PARAMETER Name
        The step, for example preflight, deploy or frontDoor.
    .PARAMETER Result
        PASS, WARN or FAIL.
    .PARAMETER Detail
        One line on what was done.
    .PARAMETER State
        A state already read (it is written back); default: read it.
    .EXAMPLE
        Set-KitStateStep -Parameters $p -Name deploy -Result PASS -Detail 'image v1764316800'
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters,
        [Parameter(Mandatory)] [string] $Name,
        [ValidateSet('PASS', 'WARN', 'FAIL')] [string] $Result = 'PASS',
        [string] $Detail = '',
        [System.Collections.IDictionary] $State
    )
    $current = if ($State) { $State } else { Read-KitState -Parameters $Parameters }
    $current['Steps'][$Name] = [ordered]@{ At = Get-KitTimestamp; Result = $Result; Detail = $Detail }
    Write-KitState -Parameters $Parameters -State $current
}

function Get-KitTimestamp {
    return [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ', [System.Globalization.CultureInfo]::InvariantCulture)
}

function Format-KitTime {
    <#
    .SYNOPSIS
        Shows a time from the state as "yyyy-MM-dd HH:mm UTC".
    .PARAMETER Value
        A DateTime or an ISO 8601 text.
    .EXAMPLE
        Format-KitTime $state.Steps.deploy.At
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Position = 0)] [AllowNull()] [object] $Value)
    if ($null -eq $Value -or $Value -eq '') { return '' }
    try {
        $time = if ($Value -is [DateTime]) { [DateTimeOffset]$Value } elseif ($Value -is [DateTimeOffset]) { $Value } else { [DateTimeOffset]::Parse([string]$Value, [System.Globalization.CultureInfo]::InvariantCulture) }
        return $time.ToUniversalTime().ToString('yyyy-MM-dd HH:mm', [System.Globalization.CultureInfo]::InvariantCulture) + ' UTC'
    } catch { return [string]$Value }
}

#endregion

#region Azure CLI and REST

$script:AzInvocation = $null
$script:AzLastError = ''
$script:AzLastExitCode = 0
$script:ArmEndpoint = ''
$script:Tokens = @{}

function Get-KitAzInvocation {
    if ($script:AzInvocation) { return $script:AzInvocation }
    $command = Get-Command -Name 'az' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $command) { return $null }
    $invocation = [pscustomobject]@{ FilePath = $command.Source; Prefix = [string[]]@(); Installer = '' }
    # The Windows installer's az.cmd runs its python.exe through cmd.exe, which misreads an argument that has ( ) & | < > ^
    # and no space (JMESPath queries, URLs). Run that python.exe directly so every argument arrives as written, in UTF-8
    # mode (-X utf8): -I ignores PYTHONIOENCODING, and without it captured output is cp1252, which can't carry an Arabic
    # name, a curly quote in an error or a build log's tick (UnicodeEncodeError).
    if ($IsWindows -and $command.Source -match '\.(cmd|bat)$') {
        $python = Join-Path (Split-Path -Parent (Split-Path -Parent $command.Source)) 'python.exe'
        if (Test-Path -LiteralPath $python -PathType Leaf) { $invocation = [pscustomobject]@{ FilePath = $python; Prefix = [string[]]@('-X', 'utf8', '-IBm', 'azure.cli'); Installer = 'MSI' } }
    }
    $script:AzInvocation = $invocation
    return $invocation
}

function Test-KitAzInstalled {
    <#
    .SYNOPSIS
        Returns $true when the Azure CLI (az) is on PATH.
    .EXAMPLE
        if (-not (Test-KitAzInstalled)) { Write-KitFail 'Install the Azure CLI' }
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param()
    return [bool](Get-KitAzInvocation)
}

function Invoke-KitAzProcess {
    <#
    .SYNOPSIS
        Runs the Azure CLI and returns { ExitCode, Output, Errors } whatever its exit code (Invoke-AzJson returns
        nothing when az fails): for a command whose output matters even then, such as az containerapp exec.
    .PARAMETER Arguments
        The command's arguments, as an array.
    .PARAMETER Stream
        Show the output as it comes instead of returning it.
    .EXAMPLE
        (Invoke-KitAzProcess -Arguments @('version')).Output
    #>
    [CmdletBinding()]
    param([string[]] $Arguments, [switch] $Stream)
    $invocation = Get-KitAzInvocation
    if (-not $invocation) {
        return [pscustomobject]@{ ExitCode = 127; Output = ''; Errors = [string[]]@('The Azure CLI (az) is not installed or not on PATH (https://aka.ms/installazurecli).') }
    }
    $savedEncoding = $null
    try { $savedEncoding = [Console]::OutputEncoding } catch { $savedEncoding = $null }
    $savedPythonEncoding = $env:PYTHONIOENCODING
    $savedInstaller = $env:AZ_INSTALLER
    $output = [System.Collections.Generic.List[string]]::new()
    $errors = [System.Collections.Generic.List[string]]::new()
    $exitCode = 0
    try {
        try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch { $null = $_ }
        $env:PYTHONIOENCODING = 'utf-8'
        if ($invocation.Installer) { $env:AZ_INSTALLER = $invocation.Installer }
        $all = @($invocation.Prefix) + @($Arguments)
        if ($Stream) {
            & $invocation.FilePath @all | Out-Host
            $exitCode = $LASTEXITCODE
        } else {
            $lines = & $invocation.FilePath @all 2>&1
            $exitCode = $LASTEXITCODE
            foreach ($line in @($lines)) {
                if ($line -is [System.Management.Automation.ErrorRecord]) { $errors.Add($line.ToString()) } else { $output.Add([string]$line) }
            }
        }
    } finally {
        if ($null -ne $savedEncoding) { try { [Console]::OutputEncoding = $savedEncoding } catch { $null = $_ } }
        $env:PYTHONIOENCODING = $savedPythonEncoding
        $env:AZ_INSTALLER = $savedInstaller
    }
    return [pscustomobject]@{ ExitCode = $exitCode; Output = ($output -join "`n"); Errors = $errors.ToArray() }
}

function Invoke-AzJson {
    <#
    .SYNOPSIS
        Runs one Azure CLI command and returns its JSON output parsed into hashtables and lists, or $null when it fails
        (Get-KitAzError then has the error, Test-KitAzOk is $false).
    .PARAMETER Arguments
        The command's arguments, as an array: @('group', 'show', '--name', $name). --output json and
        --only-show-errors are added.
    .PARAMETER Raw
        Return the text output instead of parsing it (for --output tsv).
    .EXAMPLE
        $group = Invoke-AzJson @('group', 'show', '--name', 'rg-ai-workforce', '--subscription', $subscriptionId)
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory, Position = 0)] [string[]] $Arguments, [switch] $Raw)
    $list = [System.Collections.Generic.List[string]]::new()
    foreach ($argument in $Arguments) { $list.Add($argument) }
    if (-not $Raw -and -not ($list.Contains('-o') -or $list.Contains('--output'))) { $list.Add('--output'); $list.Add('json') }
    if (-not $list.Contains('--only-show-errors')) { $list.Add('--only-show-errors') }
    $result = Invoke-KitAzProcess -Arguments $list.ToArray()
    $script:AzLastExitCode = $result.ExitCode
    if ($result.ExitCode -ne 0) {
        $message = @($result.Errors | Where-Object { $_ -match '\S' -and $_ -notmatch '^\s*WARNING:' }) | Select-Object -Last 4
        $script:AzLastError = if ($message) { (($message -join ' ') -replace '\s+', ' ').Trim() } else { "az exited with code $($result.ExitCode)" }
        return $null
    }
    $script:AzLastError = ''
    $text = $result.Output.Trim()
    if ($Raw) { return $text }
    if (-not $text) { return $null }
    try {
        return ($text | ConvertFrom-Json -AsHashtable)
    } catch {
        $script:AzLastExitCode = -1
        $script:AzLastError = "az returned output that isn't JSON: $($text.Substring(0, [Math]::Min(200, $text.Length)))"
        return $null
    }
}

function Invoke-AzStream {
    <#
    .SYNOPSIS
        Runs one Azure CLI command with its output shown as it comes (for what-if) and returns its exit code.
    .PARAMETER Arguments
        The command's arguments, as an array.
    .EXAMPLE
        Invoke-AzStream @('deployment', 'group', 'what-if', '--resource-group', $rg, '--template-file', $template)
    #>
    [CmdletBinding()]
    [OutputType([int])]
    param([Parameter(Mandatory, Position = 0)] [string[]] $Arguments)
    $result = Invoke-KitAzProcess -Arguments $Arguments -Stream
    $script:AzLastExitCode = $result.ExitCode
    $script:AzLastError = if ($result.ExitCode -ne 0) { "az exited with code $($result.ExitCode)" } else { '' }
    return $result.ExitCode
}

function Get-KitAzError {
    <#
    .SYNOPSIS
        Returns the last Azure CLI error (the last lines it wrote on stderr), '' after a success.
    .EXAMPLE
        if (-not (Test-KitAzOk)) { Write-KitFail (Get-KitAzError) }
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()
    return $script:AzLastError
}

function Test-KitAzOk {
    <#
    .SYNOPSIS
        Returns $true when the last Azure CLI command succeeded.
    .EXAMPLE
        $vnet = Invoke-AzJson @('network', 'vnet', 'show', '-g', $rg, '-n', $name); if (Test-KitAzOk) { 'found' }
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param()
    return ($script:AzLastExitCode -eq 0)
}

function Get-KitArmEndpoint {
    <#
    .SYNOPSIS
        Returns the Azure Resource Manager endpoint of the signed-in cloud, without a trailing slash.
    .EXAMPLE
        (Get-KitArmEndpoint) + '/subscriptions?api-version=2022-12-01'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()
    if (-not $script:ArmEndpoint) {
        $endpoint = Invoke-AzJson @('cloud', 'show', '--query', 'endpoints.resourceManager', '--output', 'tsv') -Raw
        $script:ArmEndpoint = if ($endpoint) { $endpoint.Trim().TrimEnd('/') } else { 'https://management.azure.com' }
    }
    return $script:ArmEndpoint
}

function New-KitTemporaryFile {
    param([string] $Extension = '.tmp')
    $folder = Join-Path (Get-KitStateRoot) '.tmp'
    if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder -Force | Out-Null }
    return (Join-Path $folder ([guid]::NewGuid().ToString('N') + $Extension))
}

function Invoke-AzRest {
    <#
    .SYNOPSIS
        Calls an Azure Resource Manager or Microsoft Graph REST API with az rest and returns the parsed JSON, or $null
        when it fails (Get-KitAzError). A body (never a secret) goes through a temporary file that is deleted at once.
    .PARAMETER Method
        GET, POST, PUT, PATCH or DELETE.
    .PARAMETER Url
        A full https:// URL, or a path such as /subscriptions/<id>/...?api-version=... on Azure Resource Manager.
    .PARAMETER Body
        The request body: an object (sent as JSON) or a JSON text.
    .PARAMETER Resource
        The token's resource, when az rest can't tell from the URL.
    .EXAMPLE
        Invoke-AzRest -Url "$environmentId/privateEndpointConnections?api-version=2024-10-02-preview"
    #>
    [CmdletBinding()]
    param(
        [ValidateSet('GET', 'POST', 'PUT', 'PATCH', 'DELETE')] [string] $Method = 'GET',
        [Parameter(Mandatory)] [string] $Url,
        [AllowNull()] [object] $Body = $null,
        [string] $Resource = ''
    )
    $uri = if ($Url -match '^https://') { $Url } else { (Get-KitArmEndpoint) + $Url }
    $arguments = [System.Collections.Generic.List[string]]::new()
    foreach ($item in 'rest', '--method', $Method.ToLowerInvariant(), '--url', $uri) { $arguments.Add($item) }
    $bodyFile = $null
    try {
        if ($null -ne $Body) {
            $bodyFile = New-KitTemporaryFile -Extension '.json'
            $json = if ($Body -is [string]) { $Body } else { $Body | ConvertTo-Json -Depth 30 -Compress }
            [System.IO.File]::WriteAllText($bodyFile, $json, [System.Text.UTF8Encoding]::new($false))
            foreach ($item in '--body', "@$bodyFile", '--headers', 'Content-Type=application/json') { $arguments.Add($item) }
        }
        if ($Resource) { $arguments.Add('--resource'); $arguments.Add($Resource) }
        return Invoke-AzJson -Arguments $arguments.ToArray()
    } finally {
        if ($bodyFile) { Remove-Item -LiteralPath $bodyFile -Force -ErrorAction SilentlyContinue }
    }
}

function Get-KitAccessToken {
    param([ValidateSet('Arm', 'Graph')] [string] $Audience = 'Arm')
    if ($script:Tokens.ContainsKey($Audience)) {
        $cached = $script:Tokens[$Audience]
        if ($cached.ExpiresOn -gt [DateTimeOffset]::UtcNow.AddMinutes(5)) { return $cached.Token }
    }
    $arguments = if ($Audience -eq 'Graph') { @('account', 'get-access-token', '--resource-type', 'ms-graph') } else { @('account', 'get-access-token', '--resource', ((Get-KitArmEndpoint) + '/')) }
    $result = Invoke-AzJson -Arguments $arguments
    if (-not $result -or -not $result['accessToken']) { return $null }
    $expires = [DateTimeOffset]::UtcNow.AddMinutes(30)
    if ($result['expires_on']) { $expires = [DateTimeOffset]::FromUnixTimeSeconds([long]$result['expires_on']) }
    $script:Tokens[$Audience] = @{ Token = [string]$result['accessToken']; ExpiresOn = $expires }
    return [string]$result['accessToken']
}

function Invoke-KitArmRequest {
    <#
    .SYNOPSIS
        Sends one Azure Resource Manager request from this PowerShell process, with the signed-in Azure CLI's token:
        for a body that holds a secret, which then never reaches a command line or a file.
    .PARAMETER Method
        GET, PUT, POST, PATCH or DELETE.
    .PARAMETER Path
        The resource's path, /subscriptions/<id>/resourceGroups/<rg>/providers/...
    .PARAMETER ApiVersion
        The API version.
    .PARAMETER JsonBody
        The body, as JSON text.
    .EXAMPLE
        Invoke-KitArmRequest -Method GET -Path $environmentId -ApiVersion '2025-01-01'
    #>
    [CmdletBinding()]
    param(
        [ValidateSet('GET', 'PUT', 'POST', 'PATCH', 'DELETE')] [string] $Method = 'GET',
        [Parameter(Mandatory)] [string] $Path,
        [Parameter(Mandatory)] [string] $ApiVersion,
        [string] $JsonBody = ''
    )
    $token = Get-KitAccessToken -Audience Arm
    if (-not $token) { return [pscustomobject]@{ StatusCode = 0; Content = $null; Error = "No Azure token: $(Get-KitAzError)" } }
    $uri = '{0}{1}?api-version={2}' -f (Get-KitArmEndpoint), $Path, $ApiVersion
    $request = @{ Method = $Method; Uri = $uri; Headers = @{ Authorization = "Bearer $token" }; SkipHttpErrorCheck = $true; ErrorAction = 'Stop' }
    if ($JsonBody) { $request.Body = [System.Text.Encoding]::UTF8.GetBytes($JsonBody); $request.ContentType = 'application/json' }
    try {
        $response = Invoke-WebRequest @request
    } catch {
        return [pscustomobject]@{ StatusCode = 0; Content = $null; Error = $_.Exception.Message }
    }
    $content = $null
    if ($response.Content) { try { $content = [string]$response.Content | ConvertFrom-Json -AsHashtable } catch { $content = $null } }
    $errorText = ''
    if ([int]$response.StatusCode -ge 400) { $errorText = [string](Get-KitValue $content 'error.message' "HTTP $([int]$response.StatusCode)") }
    return [pscustomobject]@{ StatusCode = [int]$response.StatusCode; Content = $content; Error = $errorText }
}

function Assert-KitAzureContext {
    <#
    .SYNOPSIS
        Checks the Azure CLI is signed in to Azure.TenantId and can use Azure.SubscriptionId (enabled). Prints one
        line; returns the subscription (az account show) or $null after a [FAIL] line.
    .PARAMETER Parameters
        The normalised parameters.
    .PARAMETER TenantOnly
        Check the tenant only (Microsoft Entra steps).
    .EXAMPLE
        if (-not (Assert-KitAzureContext -Parameters $p)) { exit (Complete-KitRun -Failed) }
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters, [switch] $TenantOnly)
    $tenantId = $Parameters.Azure.TenantId
    $subscriptionId = $Parameters.Azure.SubscriptionId
    if (-not (Test-KitAzInstalled)) { Write-KitFail 'The Azure CLI (az) is not installed or not on PATH: install it (https://aka.ms/installazurecli), then run this again'; return $null }
    $account = Invoke-AzJson @('account', 'show')
    if (-not $account) { Write-KitFail "Not signed in to Azure. The engineer runs, in their own terminal: az login --tenant $tenantId"; return $null }
    $user = [string](Get-KitValue $account 'user.name' '')
    if ([string]$account['tenantId'] -ne $tenantId) {
        Write-KitFail "Signed in to tenant $($account['tenantId']) as $user, not Azure.TenantId ${tenantId}: az login --tenant $tenantId"
        return $null
    }
    if ($TenantOnly) { Write-KitOk "Signed in as $user in tenant $tenantId"; return $account }
    $subscription = Invoke-AzJson @('account', 'show', '--subscription', $subscriptionId)
    if (-not $subscription) {
        Write-KitFail "Subscription $subscriptionId is not available to ${user}: ask the Azure team for access, then run az account list --refresh ($(Get-KitAzError))"
        return $null
    }
    if ([string]$subscription['tenantId'] -ne $tenantId) { Write-KitFail "Subscription $subscriptionId belongs to tenant $($subscription['tenantId']), not Azure.TenantId $tenantId"; return $null }
    if ([string]$subscription['state'] -ne 'Enabled') { Write-KitFail "Subscription $subscriptionId is $($subscription['state']), not Enabled: the Azure team reactivates it"; return $null }
    Write-KitOk "Signed in as $user; subscription $($subscription['name']) ($subscriptionId)"
    return $subscription
}

#endregion

#region The deployment's outputs

function ConvertFrom-KitOutputs {
    param([AllowNull()] [object] $Outputs)
    $flat = [ordered]@{}
    if ($Outputs -isnot [System.Collections.IDictionary]) { return $flat }
    foreach ($key in $Outputs.Keys) {
        $value = $Outputs[$key]
        if ($value -is [System.Collections.IDictionary] -and @($value.Keys) -contains 'value') { $value = $value['value'] }
        # Azure Resource Manager returns output names re-cased (SERVICE_WEB_NAME comes back as servicE_WEB_NAME): the
        # templates name them in capitals with underscores, so they are kept that way.
        $name = [string]$key
        if ($name.Contains('_') -and $name.ToUpperInvariant() -cmatch '^[A-Z][A-Z0-9_]*$') { $name = $name.ToUpperInvariant() }
        $flat[$name] = $value
    }
    return $flat
}

function Read-KitOutputsFile {
    <#
    .SYNOPSIS
        Reads the outputs file scripts/deploy-enterprise.ps1 writes (-OutputsFile): the deployment's outputs (name and
        value) plus imageTag, image, resourceGroup and subscriptionId. Returns Outputs, ImageTag and Image.
    .PARAMETER Path
        The file, Deployment/state/<rg>/outputs.json.
    .EXAMPLE
        (Read-KitOutputsFile -Path $file).Outputs.SERVICE_WEB_NAME
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [string] $Path)
    $data = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json -AsHashtable
    $outputs = $data
    foreach ($key in @($data.Keys)) { if ($key -eq 'outputs' -and $data[$key] -is [System.Collections.IDictionary]) { $outputs = $data[$key] } }
    $flat = ConvertFrom-KitOutputs $outputs
    $extra = @{ imageTag = ''; image = '' }
    foreach ($name in 'imageTag', 'image', 'resourceGroup', 'subscriptionId') {
        foreach ($key in @($data.Keys)) { if ($key -eq $name -and $data[$key] -isnot [System.Collections.IDictionary]) { $extra[$name] = [string]$data[$key] } }
        foreach ($key in @($flat.Keys)) { if ($key -eq $name) { $flat.Remove($key) } }
    }
    return [pscustomobject]@{ Outputs = $flat; ImageTag = $extra.imageTag; Image = $extra.image }
}

function ConvertTo-KitDateTimeOffset {
    param([AllowNull()] [object] $Value)
    if ($null -eq $Value) { return [DateTimeOffset]::MinValue }
    if ($Value -is [DateTimeOffset]) { return $Value }
    if ($Value -is [DateTime]) { return [DateTimeOffset]$Value }
    $parsed = [DateTimeOffset]::MinValue
    if ([DateTimeOffset]::TryParse([string]$Value, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::AssumeUniversal, [ref]$parsed)) { return $parsed }
    return [DateTimeOffset]::MinValue
}

function Get-KitLatestDeploymentOutputs {
    <#
    .SYNOPSIS
        Reads (read-only) the outputs of the latest successful deployment of infra/app.bicep in the resource group: the
        one whose outputs name SERVICE_WEB_NAME. Returns Name, Outputs and Time, or $null.
    .PARAMETER Parameters
        The normalised parameters.
    .EXAMPLE
        (Get-KitLatestDeploymentOutputs -Parameters $p).Outputs
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters)
    $list = @(Invoke-AzJson @('deployment', 'group', 'list', '--resource-group', $Parameters.Azure.ResourceGroupName, '--subscription', $Parameters.Azure.SubscriptionId))
    $best = $null
    $bestTime = [DateTimeOffset]::MinValue
    foreach ($deployment in $list) {
        if ((Get-KitValue $deployment 'properties.provisioningState' '') -ne 'Succeeded') { continue }
        if (-not (Get-KitValue $deployment 'properties.outputs.SERVICE_WEB_NAME' $null)) { continue }
        $time = ConvertTo-KitDateTimeOffset (Get-KitValue $deployment 'properties.timestamp' $null)
        if ($time -gt $bestTime) { $best = $deployment; $bestTime = $time }
    }
    if (-not $best) { return $null }
    return [pscustomobject]@{ Name = [string]$best['name']; Outputs = (ConvertFrom-KitOutputs (Get-KitValue $best 'properties.outputs' $null)); Time = $bestTime }
}

function Resolve-KitOutputs {
    <#
    .SYNOPSIS
        Returns the deployment's outputs: from the state, else (read-only) from the latest successful deployment in the
        resource group, recorded in the state. Fills SERVICE_WEB_FQDN, AZURE_RESOURCE_GROUP and AZURE_LOCATION when an
        older template didn't output them. Missing lists the -Required names that have no value.
    .PARAMETER Parameters
        The normalised parameters.
    .PARAMETER State
        The kit's state (Read-KitState); updated in place.
    .PARAMETER Required
        Output names the caller needs.
    .EXAMPLE
        $resolved = Resolve-KitOutputs -Parameters $p -State $state -Required 'SERVICE_WEB_NAME'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [System.Collections.IDictionary] $Parameters, [Parameter(Mandatory)] [System.Collections.IDictionary] $State, [string[]] $Required = @())
    $outputs = $State['Outputs']
    if ($outputs.Count -eq 0 -and (Test-KitAzInstalled)) {
        $latest = Get-KitLatestDeploymentOutputs -Parameters $Parameters
        if ($latest) {
            $outputs = $latest.Outputs
            $State['Outputs'] = $outputs
            Write-KitInfo "The state had no outputs: read them from deployment $($latest.Name) ($(Format-KitTime $latest.Time))"
            Write-KitState -Parameters $Parameters -State $State
        }
    }
    if ($outputs.Count -gt 0) {
        $uri = [string](Get-KitValue $outputs 'SERVICE_WEB_URI' '')
        if (-not (Get-KitValue $outputs 'SERVICE_WEB_FQDN' '') -and $uri) { $outputs['SERVICE_WEB_FQDN'] = ($uri -replace '^https?://', '') -replace '/.*$', '' }
        if (-not (Get-KitValue $outputs 'AZURE_RESOURCE_GROUP' '')) { $outputs['AZURE_RESOURCE_GROUP'] = $Parameters.Azure.ResourceGroupName }
        if (-not (Get-KitValue $outputs 'AZURE_LOCATION' '')) { $outputs['AZURE_LOCATION'] = $Parameters.Azure.Location }
    }
    $missing = @($Required | Where-Object { -not (Get-KitValue $outputs $_ '') })
    return [pscustomobject]@{ Outputs = $outputs; Missing = [string[]]$missing }
}

#endregion

#region Values, certificates, DNS and prompts

function Get-KitValue {
    <#
    .SYNOPSIS
        Reads a nested value ("properties.configuration.ingress.fqdn", list items by number) from hashtables, objects
        and lists without failing under strict mode; returns -Default when a part is missing or null.
    .PARAMETER InputObject
        The object.
    .PARAMETER Path
        The dotted path.
    .PARAMETER Default
        The value when the path doesn't exist.
    .EXAMPLE
        Get-KitValue $app 'properties.configuration.ingress.customDomains' @()
    #>
    [CmdletBinding()]
    param([Parameter(Position = 0)] [AllowNull()] [object] $InputObject, [Parameter(Mandatory, Position = 1)] [string] $Path, [Parameter(Position = 2)] [AllowNull()] [object] $Default = $null)
    $current = $InputObject
    foreach ($part in $Path.Split('.')) {
        if ($null -eq $current) { return $Default }
        if ($current -is [System.Collections.IDictionary]) {
            $found = $false
            foreach ($key in @($current.Keys)) {
                if ([string]$key -eq $part) { $current = $current[$key]; $found = $true; break }
            }
            if (-not $found) { return $Default }
            continue
        }
        if ($part -match '^\d+$' -and $current -is [System.Collections.IList]) {
            $index = [int]$part
            if ($index -ge $current.Count) { return $Default }
            $current = $current[$index]
            continue
        }
        if ($current -is [string] -or $current -is [ValueType]) { return $Default }
        $property = $current.PSObject.Properties[$part]
        if ($null -eq $property) { return $Default }
        $current = $property.Value
    }
    if ($null -eq $current) { return $Default }
    return $current
}

function ConvertTo-KitCertificateName {
    <#
    .SYNOPSIS
        Returns the name the kit gives the host name's certificate in the Container Apps environment: the host name in
        lowercase with every other character a hyphen, for example workforce-contoso-com.
    .PARAMETER HostName
        The host name.
    .EXAMPLE
        ConvertTo-KitCertificateName 'workforce.contoso.com'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory, Position = 0)] [string] $HostName)
    $name = (($HostName.ToLowerInvariant() -replace '[^a-z0-9-]', '-') -replace '-{2,}', '-').Trim('-')
    if ($name -notmatch '^[a-z]') { $name = "cert-$name" }
    if ($name.Length -gt 60) { $name = $name.Substring(0, 60).TrimEnd('-') }
    return $name
}

function Read-KitPfx {
    <#
    .SYNOPSIS
        Opens a .pfx file with its password (a SecureString, never shown) and returns the certificate with the private
        key; throws a clear error when the password doesn't open it.
    .PARAMETER Path
        The .pfx file.
    .PARAMETER Password
        Its password.
    .EXAMPLE
        $certificate = Read-KitPfx -Path $pfx -Password (Read-Host -AsSecureString 'Certificate password')
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [string] $Path, [Parameter(Mandatory)] [securestring] $Password)
    $flags = if ($IsMacOS) { [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::DefaultKeySet } else { [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet }
    try {
        return [System.Security.Cryptography.X509Certificates.X509Certificate2]::new((Resolve-Path -LiteralPath $Path).ProviderPath, $Password, $flags)
    } catch {
        throw "The certificate file '$Path' can't be opened with that password, or isn't a .pfx file ($($_.Exception.Message))"
    }
}

function Test-KitHostNameMatch {
    param([string] $Pattern, [string] $HostName)
    $candidate = $Pattern.ToLowerInvariant().TrimEnd('.')
    $name = $HostName.ToLowerInvariant().TrimEnd('.')
    if ($candidate -eq $name) { return $true }
    if ($candidate.StartsWith('*.')) {
        $suffix = $candidate.Substring(1)
        if (-not $name.EndsWith($suffix)) { return $false }
        $label = $name.Substring(0, $name.Length - $suffix.Length)
        return ($label.Length -gt 0 -and -not $label.Contains('.'))
    }
    return $false
}

function Get-KitCertificateReport {
    <#
    .SYNOPSIS
        Describes a certificate for the host name: its DNS names (subject alternative names and common name), whether
        one covers the host name (wildcards: one label), expiry, private key and whether its chain is trusted here.
    .PARAMETER Certificate
        The certificate (Read-KitPfx).
    .PARAMETER HostName
        The host name it must cover.
    .EXAMPLE
        Get-KitCertificateReport -Certificate $certificate -HostName 'workforce.contoso.com'
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [System.Security.Cryptography.X509Certificates.X509Certificate2] $Certificate, [string] $HostName = '')
    $names = [System.Collections.Generic.List[string]]::new()
    foreach ($extension in $Certificate.Extensions) {
        if ($extension.Oid.Value -eq '2.5.29.17') {
            $san = [System.Security.Cryptography.X509Certificates.X509SubjectAlternativeNameExtension]::new($extension.RawData, $extension.Critical)
            foreach ($dnsName in $san.EnumerateDnsNames()) { if (-not $names.Contains($dnsName.ToLowerInvariant())) { $names.Add($dnsName.ToLowerInvariant()) } }
        }
    }
    $commonName = $Certificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
    if ($commonName -and $commonName -match '^[A-Za-z0-9*.-]+$' -and -not $names.Contains($commonName.ToLowerInvariant())) { $names.Add($commonName.ToLowerInvariant()) }
    $covers = $false
    if ($HostName) { foreach ($name in $names) { if (Test-KitHostNameMatch -Pattern $name -HostName $HostName) { $covers = $true; break } } }
    $trusted = $false
    $chainStatus = ''
    $chain = [System.Security.Cryptography.X509Certificates.X509Chain]::new()
    try {
        $chain.ChainPolicy.RevocationMode = [System.Security.Cryptography.X509Certificates.X509RevocationMode]::NoCheck
        $trusted = $chain.Build($Certificate)
        $chainStatus = (@($chain.ChainStatus | ForEach-Object { $_.StatusInformation.Trim() }) -join '; ')
    } catch {
        $chainStatus = $_.Exception.Message
    } finally {
        $chain.Dispose()
    }
    $notAfter = $Certificate.NotAfter.ToUniversalTime()
    return [pscustomobject]@{
        Subject       = $Certificate.Subject
        Issuer        = $Certificate.Issuer
        Thumbprint    = $Certificate.Thumbprint
        NotAfter      = $notAfter
        DaysLeft      = [int][Math]::Floor(($notAfter - [DateTime]::UtcNow).TotalDays)
        HasPrivateKey = $Certificate.HasPrivateKey
        Names         = $names.ToArray()
        Covers        = $covers
        Trusted       = [bool]$trusted
        ChainStatus   = $chainStatus
    }
}

function Resolve-KitPublicDns {
    <#
    .SYNOPSIS
        Resolves a name through public DNS only (8.8.8.8, then 1.1.1.1, then DNS over HTTPS from Google or Cloudflare),
        never the machine's own resolver. Returns Answered (a resolver answered, even "no such name"), Values (TXT
        strings or IPv4 addresses), Chain (CNAME targets), Resolver and Error.
    .PARAMETER Name
        The DNS name.
    .PARAMETER Type
        TXT or A.
    .EXAMPLE
        (Resolve-KitPublicDns -Name 'asuid.workforce.contoso.com' -Type TXT).Values
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [string] $Name, [ValidateSet('TXT', 'A')] [string] $Type = 'TXT')
    $errors = [System.Collections.Generic.List[string]]::new()
    $empty = [string[]]@()
    if (Get-Command -Name 'Resolve-DnsName' -ErrorAction SilentlyContinue) {
        foreach ($server in '8.8.8.8', '1.1.1.1') {
            try {
                $records = @(Resolve-DnsName -Name $Name -Type $Type -Server $server -DnsOnly -QuickTimeout -ErrorAction Stop)
                $values = [System.Collections.Generic.List[string]]::new()
                $chain = [System.Collections.Generic.List[string]]::new()
                foreach ($record in $records) {
                    $recordType = [string](Get-KitValue $record 'Type' '')
                    if ($Type -eq 'TXT' -and $recordType -eq 'TXT') { $values.Add((@(Get-KitValue $record 'Strings' @()) -join '')) }
                    if ($Type -eq 'A' -and $recordType -eq 'A') { $values.Add([string](Get-KitValue $record 'IPAddress' '')) }
                    if ($recordType -eq 'CNAME') { $chain.Add(([string](Get-KitValue $record 'NameHost' '')).TrimEnd('.').ToLowerInvariant()) }
                }
                return [pscustomobject]@{ Answered = $true; Values = $values.ToArray(); Chain = $chain.ToArray(); Resolver = $server; Error = '' }
            } catch {
                $code = [int](Get-KitValue $_.Exception 'NativeErrorCode' 0)
                if ($code -in 9003, 9501 -or $_.Exception.Message -match 'does not exist|No records') {
                    return [pscustomobject]@{ Answered = $true; Values = $empty; Chain = $empty; Resolver = $server; Error = '' }
                }
                $errors.Add("${server}: $($_.Exception.Message)")
            }
        }
    }
    foreach ($endpoint in 'https://dns.google/resolve', 'https://cloudflare-dns.com/dns-query') {
        try {
            $uri = '{0}?name={1}&type={2}' -f $endpoint, [Uri]::EscapeDataString($Name), $Type
            $response = Invoke-RestMethod -Uri $uri -Headers @{ accept = 'application/dns-json' } -TimeoutSec 10 -ErrorAction Stop
            $status = [int](Get-KitValue $response 'Status' -1)
            if ($status -eq 3) { return [pscustomobject]@{ Answered = $true; Values = $empty; Chain = $empty; Resolver = $endpoint; Error = '' } }
            if ($status -ne 0) { $errors.Add("${endpoint}: status $status"); continue }
            $values = [System.Collections.Generic.List[string]]::new()
            $chain = [System.Collections.Generic.List[string]]::new()
            foreach ($answer in @(Get-KitValue $response 'Answer' @())) {
                $answerType = [int](Get-KitValue $answer 'type' 0)
                $data = [string](Get-KitValue $answer 'data' '')
                if ($answerType -eq 16 -and $Type -eq 'TXT') { $values.Add((($data -replace '"\s*"', '') -replace '^"|"$', '')) }
                if ($answerType -eq 1 -and $Type -eq 'A') { $values.Add($data) }
                if ($answerType -eq 5) { $chain.Add($data.TrimEnd('.').ToLowerInvariant()) }
            }
            return [pscustomobject]@{ Answered = $true; Values = $values.ToArray(); Chain = $chain.ToArray(); Resolver = $endpoint; Error = '' }
        } catch {
            $errors.Add("${endpoint}: $($_.Exception.Message)")
        }
    }
    return [pscustomobject]@{ Answered = $false; Values = $empty; Chain = $empty; Resolver = ''; Error = ($errors -join '; ') }
}

function Get-KitEnvironmentConnections {
    <#
    .SYNOPSIS
        Reads the private endpoint connections of a Container Apps environment (Front Door's among them): returns
        Version (the API version that answered, for a PUT on a connection) and Items, or $null (Get-KitAzError).
        This sub-resource doesn't take every API version the environment does (2025-01-01 is refused): the first
        that answers is used.
    .PARAMETER EnvironmentId
        The environment's resource ID.
    .EXAMPLE
        (Get-KitEnvironmentConnections -EnvironmentId $environmentId).Items | Where-Object { Test-KitFromFrontDoor $_ }
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [string] $EnvironmentId)
    foreach ($version in '2025-07-01', '2025-02-02-preview', '2024-10-02-preview', '2024-08-02-preview') {
        $result = Invoke-AzRest -Url "$EnvironmentId/privateEndpointConnections?api-version=$version"
        if (Test-KitAzOk) { return [pscustomobject]@{ Version = $version; Items = @(Get-KitValue $result 'value' @()) } }
    }
    return $null
}

function Test-KitFromFrontDoor {
    <#
    .SYNOPSIS
        $true when a private endpoint connection is Front Door's: its request names Front Door, or its private endpoint
        is in Front Door's own subscription (resource group eafd-...).
    .PARAMETER Connection
        One item of Get-KitEnvironmentConnections.
    .EXAMPLE
        Test-KitFromFrontDoor $connection
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param([Parameter(Mandatory, Position = 0)] [AllowNull()] [object] $Connection)
    $description = [string](Get-KitValue $Connection 'properties.privateLinkServiceConnectionState.description' '')
    $endpoint = [string](Get-KitValue $Connection 'properties.privateEndpoint.id' '')
    return ($description -match 'Front Door' -or $endpoint -match '/eafd-')
}

function Get-KitConnectionStatus {
    <#
    .SYNOPSIS
        A private endpoint connection's status: Pending, Approved, Rejected or Disconnected ('' when unknown).
    .PARAMETER Connection
        One item of Get-KitEnvironmentConnections.
    .EXAMPLE
        Get-KitConnectionStatus $connection
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory, Position = 0)] [AllowNull()] [object] $Connection)
    return [string](Get-KitValue $Connection 'properties.privateLinkServiceConnectionState.status' '')
}

function Test-KitThroughFrontDoor {
    <#
    .SYNOPSIS
        Smoke test through Azure Front Door from this machine: a published path (the Teams cards' icon, always served)
        must be answered by the app, and the console (/) must not. The app sets X-Robots-Tag on every answer; Front
        Door's own answers (no route, an origin it can't reach) don't. Returns Passed, ConsolePublished, Reached and
        one line for each request.
    .PARAMETER HostName
        Front Door's endpoint name or the custom domain.
    .EXAMPLE
        (Test-KitThroughFrontDoor -HostName 'ai-workforce-abc123.z01.azurefd.net').Passed
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [string] $HostName)
    $ask = {
        param([string] $Url)
        try {
            $response = Invoke-WebRequest -Uri $Url -Method Get -MaximumRedirection 0 -SkipHttpErrorCheck -TimeoutSec 30 -UseBasicParsing -ErrorAction Stop
            $robots = [string]($response.Headers['X-Robots-Tag'] -join ' ')
            [pscustomobject]@{ Reached = $true; Status = [int]$response.StatusCode; FromApp = ($robots -match 'noindex'); Error = '' }
        } catch {
            [pscustomobject]@{ Reached = $false; Status = 0; FromApp = $false; Error = $_.Exception.Message }
        }
    }
    $published = & $ask "https://$HostName/api/teams/assets/app-icon.png"
    $console = & $ask "https://$HostName/"
    $publishedOk = $published.Reached -and $published.Status -eq 200 -and $published.FromApp
    $consoleOk = $console.Reached -and -not $console.FromApp
    $publishedText = if (-not $published.Reached) { "not reached ($($published.Error))" } elseif ($published.FromApp) { "$($published.Status) from the app" } else { "$($published.Status) from Front Door, not the app" }
    $consoleText = if (-not $console.Reached) { "not reached ($($console.Error))" } elseif ($console.FromApp) { "$($console.Status) from the app: the console is published" } else { "$($console.Status) from Front Door: not published" }
    return [pscustomobject]@{ Passed = ($publishedOk -and $consoleOk); ConsolePublished = ($console.Reached -and $console.FromApp); Reached = ($published.Reached -or $console.Reached); Published = $publishedText; Console = $consoleText }
}

function Set-KitInternalARecord {
    <#
    .SYNOPSIS
        Makes sure a private DNS zone has the A record <host name> -> <address> (a custom domain's internal record), and
        returns what it found or did: present, added, would be added, or the error. Never removes another address: it
        reports it (Stale).
    .PARAMETER ZoneId
        The private DNS zone's resource ID (Publishing.InternalDnsZoneId).
    .PARAMETER HostName
        The host name, in that zone.
    .PARAMETER Address
        The environment's private IP.
    .PARAMETER WhatIf
        Report what would be added; change nothing.
    .EXAMPLE
        Set-KitInternalARecord -ZoneId $p.Publishing.InternalDnsZoneId -HostName 'workforce.contoso.com' -Address 10.1.2.4
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)] [string] $ZoneId, [Parameter(Mandatory)] [string] $HostName, [Parameter(Mandatory)] [string] $Address, [switch] $WhatIf)
    $parts = $ZoneId -split '/'
    $zone = $parts[-1].ToLowerInvariant()
    $name = $HostName.ToLowerInvariant()
    $recordName = if ($name -eq $zone) { '@' } else { $name.Substring(0, $name.Length - $zone.Length - 1) }
    $scope = @('--subscription', $parts[2], '--resource-group', $parts[4], '--zone-name', $zone)
    $add = @('network', 'private-dns', 'record-set', 'a', 'add-record') + $scope + @('--record-set-name', $recordName, '--ipv4-address', $Address)
    $existing = Invoke-AzJson (@('network', 'private-dns', 'record-set', 'a', 'show') + $scope + @('--name', $recordName))
    $addresses = @(@(Get-KitValue $existing 'aRecords' @()) | ForEach-Object { [string](Get-KitValue $_ 'ipv4Address' '') } | Where-Object { $_ })
    $stale = [string[]]@($addresses | Where-Object { $_ -ne $Address })
    $result = [pscustomobject]@{ Status = ''; Zone = $zone; Record = $recordName; Stale = $stale; Command = (Format-KitAzCommand $add) }
    if ($addresses -contains $Address) { $result.Status = "present in $zone"; return $result }
    if ($WhatIf) { $result.Status = "would be added to $zone"; return $result }
    $null = Invoke-AzJson $add
    $result.Status = if (Test-KitAzOk) { "added to $zone" } else { "not added: $(Get-KitAzError)" }
    return $result
}

function Test-KitInteractive {
    <#
    .SYNOPSIS
        Returns $true when a person can answer a prompt here: not -NonInteractive, input not redirected, not CI, and
        WORKFORCE_KIT_NONINTERACTIVE not set.
    .EXAMPLE
        if (Test-KitInteractive) { $password = Read-Host -AsSecureString 'Certificate password' }
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param()
    if ($env:WORKFORCE_KIT_NONINTERACTIVE -or $env:CI -or $env:GITHUB_ACTIONS -or $env:TF_BUILD) { return $false }
    foreach ($argument in [Environment]::GetCommandLineArgs()) { if ($argument -match '^-noni') { return $false } }
    try { if ([Console]::IsInputRedirected) { return $false } } catch { return $false }
    return [Environment]::UserInteractive
}

function Invoke-KitScript {
    <#
    .SYNOPSIS
        Runs another of the kit's scripts in its own PowerShell process (its output shown as it comes) and returns its
        exit code.
    .PARAMETER Name
        The script's name without .ps1.
    .PARAMETER Arguments
        Its arguments.
    .EXAMPLE
        Invoke-KitScript -Name Set-WorkforceCustomDomain -Arguments @('-Path', $Path, '-NoPrompt')
    #>
    [CmdletBinding()]
    [OutputType([int])]
    param([Parameter(Mandatory)] [string] $Name, [string[]] $Arguments = @())
    $pwsh = (Get-Process -Id $PID).Path
    $scriptPath = Join-Path $PSScriptRoot "$Name.ps1"
    & $pwsh -NoProfile -NoLogo -File $scriptPath @Arguments | Out-Host
    return $LASTEXITCODE
}

#endregion

Export-ModuleMember -Function @(
    'Import-WorkforceParameters', 'Get-KitParameterProblems', 'Get-EnterpriseScriptArguments', 'Test-EnterpriseScriptBinding',
    'Get-PublishedPaths', 'Get-WorkforceDnsZones', 'Get-WorkforceDnsZoneScope', 'Get-WorkforceBuildMode', 'Get-WorkforceSize', 'Get-WorkforcePublicHostName', 'Get-WorkforceCallbackHostName',
    'Resolve-WorkforceClientId', 'Get-EnterpriseScriptPath', 'Get-KitRepositoryRoot', 'Get-KitDefaultParametersPath',
    'Get-KitStateRoot', 'Get-KitStatePath', 'Read-KitState', 'Write-KitState', 'Set-KitStateStep', 'Format-KitTime', 'Get-KitTimestamp',
    'Start-KitRun', 'Write-KitStep', 'Write-KitOk', 'Write-KitInfo', 'Write-KitWarn', 'Write-KitFail', 'Write-KitSkip', 'Write-KitCommand',
    'New-KitCheck', 'Add-KitCheck', 'Get-KitChecks', 'Get-KitRunResult', 'Write-KitReport', 'Complete-KitRun',
    'Format-KitPathArgument', 'Get-KitScriptCommand', 'Format-KitShown', 'Format-KitArguments', 'Format-KitAzCommand',
    'Test-KitAzInstalled', 'Invoke-KitAzProcess', 'Invoke-AzJson', 'Invoke-AzStream', 'Invoke-AzRest', 'Get-KitAzError', 'Test-KitAzOk', 'Get-KitArmEndpoint',
    'Invoke-KitArmRequest', 'Assert-KitAzureContext', 'ConvertFrom-KitOutputs', 'Read-KitOutputsFile', 'Get-KitLatestDeploymentOutputs', 'Resolve-KitOutputs',
    'Get-KitValue', 'ConvertTo-KitCertificateName', 'Read-KitPfx', 'Get-KitCertificateReport', 'Resolve-KitPublicDns', 'Test-KitThroughFrontDoor', 'Set-KitInternalARecord',
    'Get-KitEnvironmentConnections', 'Test-KitFromFrontDoor', 'Get-KitConnectionStatus',
    'Test-KitInteractive', 'Invoke-KitScript'
)
