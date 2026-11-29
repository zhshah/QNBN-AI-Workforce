<#
.SYNOPSIS
  Registers each AI agent of the running edition in Microsoft Agent 365, one by one, and the app's MCP server for their
  tools: every agent gets its own agent blueprint, Microsoft Entra agent identity and Agent 365 registration.

.DESCRIPTION
  The agents are read from the app's public agent card (/.well-known/agent-card.json): the running edition's workforce
  (Al Thuraya Bank: 7 agents; QNBN: 12). For each, a config-free `a365 setup all` creates "<Prefix>-<Name> Blueprint",
  "<Prefix>-<Name> Identity" and its registration ("<Prefix>-<Name> Agent") in the target tenant, so each agent appears
  and is governed on its own in the Microsoft 365 admin center (Agents). The agents keep running on this app: no Azure
  hosting is created and no messaging endpoint is registered.

  Then `a365 develop-mcp register-external-mcp-server` registers the app's MCP server with Microsoft Entra sign-in
  (EntraOAuth, the app's access_as_user scope): Agent 365 calls its tools as the signed-in person, under that person's
  role in Access management, and the calls show as Agent 365 in Integration Hub. Its input file comes from
  scripts/agent365-mcp.mjs: the tools exactly as the server lists them in the running edition (Node.js and the
  repository's packages are needed). During preview a registered MCP server can't be republished with other tools (an
  administrator can delete it in Agents > Tools > Registry), so run the script while the edition you want is live. A
  tenant administrator then approves the server once in the Microsoft 365 admin center (Agents > Tools > Requests).

  The script shows what it will register and asks before it changes anything (-Yes skips that question and answers the
  Agent 365 CLI's yes/no questions with yes, for a run without a person at the keyboard; sign-in still needs one).

  The target tenant must allow the app's Microsoft Entra sign-in: COPILOT_ENTRA_ALLOWED_TENANTS lists it, and admin
  consent for the app's Copilot Entra app is granted there (as for Microsoft 365 Copilot).

  Run it as a Global Administrator of the target tenant (an active role), so admin consent completes in the same run.
  You sign in in the window that opens; that sign-in is kept in a temporary Azure CLI profile, apart from your usual
  `az login`, and removed at the end. The Agent 365 CLI may ask you to sign in once more in its own window, and asks
  before it grants consent or creates a missing service principal. Each agent's generated settings (including its
  blueprint's client secret, protected for this Windows account) stay under -WorkDir, outside the repository.

  -DryRun shows what would be created, without signing in or changing anything.

.EXAMPLE
  pwsh scripts/agent365-register.ps1 -TenantId <tenant-id> -AppUrl https://<console> -McpScope api://<copilot-app-id-uri>/access_as_user -DryRun
.EXAMPLE
  pwsh scripts/agent365-register.ps1 -TenantId <tenant-id> -AppUrl https://<console> -McpScope api://<copilot-app-id-uri>/access_as_user
.EXAMPLE
  pwsh scripts/agent365-register.ps1 -TenantId <tenant-id> -AppUrl https://<console> -Only concierge,operations -SkipMcp
#>
param(
  # The Microsoft 365 tenant with Microsoft 365 Copilot and Agent 365 licences.
  [ValidatePattern("^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$")]
  [Parameter(Mandatory)][string]$TenantId,
  # The console's address.
  [Parameter(Mandatory)][string]$AppUrl,
  # The scope Agent 365 asks for when it calls the MCP server for a person: the app's Copilot Entra app (its Application
  # ID URI, as in COPILOT_ENTRA_AUDIENCES) and its access_as_user scope.
  [string]$McpScope,
  # Only these agents (their keys on the agent card, e.g. concierge,operations).
  [string[]]$Only = @(),
  [string]$WorkDir = (Join-Path $HOME "agent365"),
  [switch]$SkipMcp,
  # Only the MCP server (the agents are registered already).
  [switch]$SkipAgents,
  # The MCP server's name in Agent 365 ("ext_" and up to 16 letters or digits) instead of one made from the product's.
  [ValidatePattern("^ext_[A-Za-z0-9]{1,16}$")]
  [string]$McpServerName,
  # Use the current `az login` instead of a separate sign-in (it must be signed in to the target tenant).
  [switch]$UseCurrentLogin,
  # Do not ask before registering, and answer the Agent 365 CLI's yes/no questions with yes.
  [switch]$Yes,
  [switch]$DryRun
)
$ErrorActionPreference = "Stop"
if (-not $SkipMcp -and -not $McpScope) { throw "-McpScope is required to register the MCP server: api://<the Copilot Entra app's Application ID URI>/access_as_user (as in COPILOT_ENTRA_AUDIENCES; Platform > Microsoft Agent 365 shows the command with it), or -SkipMcp." }

# "Al Thuraya Bank AI Workforce" -> "AlThurayaBank"; "QNBN AI Workforce" -> "QNBN".
function Get-Prefix([string]$Product) {
  $words = ($Product -replace "\bAI Workforce\b", "") -split "[^A-Za-z0-9]+" | Where-Object { $_ }
  $prefix = ($words | ForEach-Object { $_.Substring(0, 1).ToUpper() + $_.Substring(1) }) -join ""
  if (-not $prefix) { "Workforce" } else { $prefix }
}

function Invoke-A365([string[]]$Arguments) {
  if ($DryRun) { $Arguments += "--dry-run" }
  Write-Host "> a365 $($Arguments -join ' ')" -ForegroundColor DarkGray
  # With -Yes, its yes/no questions (consent, a missing service principal, proceeding) are answered yes.
  if ($Yes -and -not $DryRun) { @("y") * 12 | & a365 @Arguments } else { & a365 @Arguments }
  if ($LASTEXITCODE) { throw "a365 $($Arguments[0]) $($Arguments[1]) failed (exit code $LASTEXITCODE): see the output above." }
}

# The Agent 365 CLI reads a scope as api://<application ID>/<scope>, so with an Application ID URI that has a path (the
# Teams Developer Portal's api://auth-…/<client ID>) it cannot add the scope to "<server>-RemoteProxy", the app Agent 365's
# connector signs people in with. Added here through Microsoft Graph; the administrator's approval then consents to it.
function Add-RemoteProxyScope([string]$Server, [string]$Scope) {
  $cut = $Scope.LastIndexOf("/")
  $resource = $Scope.Substring(0, $cut)
  $scopeName = $Scope.Substring($cut + 1)
  $token = az account get-access-token --resource-type ms-graph --query accessToken -o tsv
  if ($LASTEXITCODE -or -not $token) { throw "No Microsoft Graph token for the target tenant." }
  $headers = @{ Authorization = "Bearer $token"; "Content-Type" = "application/json" }
  $graph = "https://graph.microsoft.com/v1.0"
  $filter = [uri]::EscapeDataString("servicePrincipalNames/any(n:n eq '$resource')")
  $api = @((Invoke-RestMethod -Uri "$graph/servicePrincipals?`$filter=$filter&`$select=appId,oauth2PermissionScopes" -Headers $headers).value)[0]
  $scopeId = @($api.oauth2PermissionScopes | Where-Object { $_.value -eq $scopeName })[0].id
  if (-not $scopeId) { throw "The app for $resource has no '$scopeName' scope in this tenant (grant its admin consent here first)." }
  $filter = [uri]::EscapeDataString("displayName eq '$Server-RemoteProxy'")
  $proxy = @((Invoke-RestMethod -Uri "$graph/applications?`$filter=$filter&`$select=id,requiredResourceAccess" -Headers $headers).value)[0]
  if (-not $proxy) { Write-Warning "No app named '$Server-RemoteProxy' found: check its API permissions in the Entra admin center."; return }
  $access = @($proxy.requiredResourceAccess | Where-Object { $_.resourceAppId -ne $api.appId })
  $mine = @($proxy.requiredResourceAccess | Where-Object { $_.resourceAppId -eq $api.appId } | ForEach-Object { $_.resourceAccess })
  if ($mine | Where-Object { $_.id -eq $scopeId }) { Write-Host "'$Server-RemoteProxy' already has $scopeName."; return }
  $access += @{ resourceAppId = $api.appId; resourceAccess = @($mine) + @(@{ id = $scopeId; type = "Scope" }) }
  Invoke-RestMethod -Method Patch -Uri "$graph/applications/$($proxy.id)" -Headers $headers -Body (@{ requiredResourceAccess = $access } | ConvertTo-Json -Depth 6) | Out-Null
  Write-Host "Added $scopeName ($resource) to '$Server-RemoteProxy': the administrator's approval consents to it."
}

# The Agent 365 CLI (a .NET tool).
if (-not (Get-Command a365 -ErrorAction SilentlyContinue)) {
  $tools = Join-Path $HOME ".dotnet/tools"
  if (Test-Path (Join-Path $tools "a365*")) { $env:PATH = "$env:PATH$([IO.Path]::PathSeparator)$tools" }
  else {
    Write-Host "Installing the Agent 365 CLI..."
    dotnet tool install --global Microsoft.Agents.A365.DevTools.Cli | Out-Host
    if ($LASTEXITCODE) { throw "The Agent 365 CLI could not be installed (needs the .NET SDK)." }
    $env:PATH = "$env:PATH$([IO.Path]::PathSeparator)$tools"
  }
}

# The running edition's workforce, from the app's public agent card.
$card = Invoke-RestMethod -Uri "$($AppUrl.TrimEnd('/'))/.well-known/agent-card.json" -Headers @{ Accept = "application/json" }
$product = ($card.name -split " · ")[0]
$organisation = $card.provider.organization
$prefix = Get-Prefix $product
$agents = @($card.skills | Where-Object { -not $Only.Count -or $Only -contains $_.id } | ForEach-Object {
    $first = ($_.name -split " · ")[0].Trim()
    [pscustomobject]@{ Key = $_.id; Title = ($_.name -split " · ")[1]; Base = "$prefix-$($first -replace '[^A-Za-z0-9]', '')" }
  })
if (-not $agents.Count) { throw "No agents to register (check -Only against the agent card's keys: $(($card.skills.id) -join ', '))." }
$telecom = $product -match "QNBN" -or ($card.skills.id -contains "aya")
New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null

# The MCP server's registration: the running edition's tools exactly as the server lists them (scripts/agent365-mcp.mjs).
$mcpFile = $null
$mcp = $null
if (-not $SkipMcp) {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is needed to list the MCP server's tools (or pass -SkipMcp)." }
  $mcpFile = Join-Path $WorkDir "mcp-server.json"
  $helperArgs = @((Join-Path $PSScriptRoot "agent365-mcp.mjs"), "--product", $product, "--organisation", $organisation,
    "--url", "$($AppUrl.TrimEnd('/'))/mcp?client=agent365", "--scope", $McpScope, "--out", $mcpFile)
  if ($telecom) { $helperArgs += "--telecom" }
  Push-Location (Split-Path $PSScriptRoot -Parent)
  try {
    & node @helperArgs
    if ($LASTEXITCODE) { throw "The MCP server's tools could not be listed (run 'npm install' in the repository first)." }
  } finally {
    Pop-Location
  }
  $mcp = Get-Content $mcpFile -Raw | ConvertFrom-Json
  if ($McpServerName) {
    $mcp.serverName = $McpServerName
    $mcp | ConvertTo-Json -Depth 5 | Set-Content -Path $mcpFile -Encoding utf8
  }
}

Write-Host ""
Write-Host "$product ($organisation): $(if ($SkipAgents) { 'no agents (-SkipAgents)' } else { "$($agents.Count) agents" }) to register in tenant $TenantId$(if ($DryRun) { ' (dry run: nothing changes)' })" -ForegroundColor Cyan
if (-not $SkipAgents) { $agents | ForEach-Object { Write-Host ("  {0,-24} {1}" -f $_.Base, $_.Title) } }
if ($mcp) {
  Write-Host "and the MCP server $($mcp.serverName) ($(@($mcp.tools).Count) tools, Microsoft Entra sign-in): $((@($mcp.tools) | ForEach-Object name) -join ', ')"
}
Write-Host ""
if (-not $DryRun -and -not $Yes) {
  $answer = Read-Host "Register them in tenant $TenantId now? A registered MCP server can't be republished with other tools during preview. [y/N]"
  if ($answer -notmatch "^(y|yes)$") { Write-Host "Nothing was changed."; return }
}

$profileDir = $null
if (-not $DryRun -and -not $UseCurrentLogin) {
  $profileDir = Join-Path ([IO.Path]::GetTempPath()) ("agent365-" + [guid]::NewGuid().ToString("n").Substring(0, 8))
  $env:AZURE_CONFIG_DIR = $profileDir
  $env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = "off"
  Write-Host "Sign in as a Global Administrator of tenant $TenantId in the window that opens..."
  az login --tenant $TenantId --allow-no-subscriptions --only-show-errors --output none
  if ($LASTEXITCODE) { throw "The sign-in did not complete." }
}

$done = @()
$mcpDone = $false
try {
  if (-not $DryRun) {
    # Advisory: config-free setup needs no Azure hosting, so not every check applies; setup stops if a needed one fails.
    if ($Yes) { @("y") * 12 | & a365 setup requirements } else { & a365 setup requirements }
    if ($LASTEXITCODE) { Write-Warning "Some prerequisites need attention (above). Setup continues, and stops if one of them is needed." }
  }
  foreach ($agent in $(if ($SkipAgents) { @() } else { $agents })) {
    Write-Host ""
    Write-Host "== $($agent.Base): $($agent.Title) ==" -ForegroundColor Cyan
    # Each agent in its own folder: the CLI writes its generated settings (and the blueprint's secret) where it runs.
    $folder = Join-Path $WorkDir $agent.Base
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    Push-Location $folder
    try {
      Invoke-A365 @("setup", "all", "--agent-name", $agent.Base, "--tenant-id", $TenantId, "--skip-requirements")
    } finally {
      Pop-Location
    }
    $done += $agent.Base
  }
  if ($mcp) {
    Write-Host ""
    Write-Host "== MCP server $($mcp.serverName) ($(@($mcp.tools).Count) tools) ==" -ForegroundColor Cyan
    Push-Location $WorkDir
    try {
      # It registers in the tenant `az login` is signed in to (the target tenant, from the sign-in above).
      # ?client=agent365 in its address: the app shows these calls as Agent 365's (Integration Hub, the Agent 365 page).
      Invoke-A365 @("develop-mcp", "register-external-mcp-server", "--input-file", $mcpFile)
      $mcpDone = $true
      if (-not $DryRun) {
        try { Add-RemoteProxyScope -Server $mcp.serverName -Scope $McpScope }
        catch { Write-Warning "Add the API permission $McpScope to the app '$($mcp.serverName)-RemoteProxy' in the Entra admin center: $($_.Exception.Message)" }
      }
    } catch {
      Write-Warning "The MCP server was not registered: $($_.Exception.Message)"
      Write-Warning "If it says the server exists, it is registered already: approve it in the admin center. If it failed after creating Entra apps named '$($mcp.serverName)-…', delete them before trying again, or try again with -SkipAgents -McpServerName ext_<another name>."
    } finally {
      Pop-Location
    }
  }
} finally {
  if ($profileDir) {
    Remove-Item Env:AZURE_CONFIG_DIR -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $profileDir -ErrorAction SilentlyContinue
  }
}

Write-Host ""
if ($DryRun) {
  Write-Host "Dry run complete for $($done.Count) agents$(if ($mcp) { " and the MCP server $($mcp.serverName)" }): run again without -DryRun to create them." -ForegroundColor Green
} else {
  Write-Host "Registered $($done.Count) agents: $($done -join ', ')." -ForegroundColor Green
  if ($done.Count) { Write-Host "Their settings are in $WorkDir (keep it private: it holds each blueprint's secret)." }
  Write-Host "Next, in the Microsoft 365 admin center (as a Global or AI Administrator):"
  if ($mcpDone) { Write-Host "  - Approve the MCP server $($mcp.serverName) and consent to its permissions: https://admin.cloud.microsoft/#/agents/tools/requests" }
  Write-Host "  - See and govern each agent: https://admin.cloud.microsoft/#/agents/all"
  if ($mcp -and -not $mcpDone) { exit 1 }
}
