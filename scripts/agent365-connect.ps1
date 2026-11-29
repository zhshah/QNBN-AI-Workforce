<#
.SYNOPSIS
  Connects the AI agents registered in Microsoft Agent 365 to the app: each agent then acts only while the
  organisation's Microsoft Entra issues its agent identity a token, so IT switches an agent off by disabling its identity.

.DESCRIPTION
  For each agent of the running edition that scripts/agent365-register.ps1 registered (its folder under -WorkDir), the
  script reads its blueprint and agent identity, and the blueprint's client secret (the Agent 365 CLI decrypts it, on the
  machine and Windows account that registered it). It checks each agent the way the app will: Microsoft Entra issues a
  token for the agent identity, or says why not. Then it sets the app's settings (server/agent-identity.js):
    AGENT365_TENANT_ID  the organisation's tenant
    AGENT365_AGENTS     each agent's key, registry name, blueprint and agent identity (no secret)
    AGENT365_SECRETS    each blueprint's client secret: the container app secret "agent365-blueprint-secrets"
  -Apply sets them on the container app with the Azure CLI (signed in to the app's subscription): a new revision starts.
  -AzdEnv sets them in the azd environment too, so `azd provision` keeps them.
  Without either it only checks, and shows what it would set. No secret is ever shown.

  The app checks every minute: disable an agent's identity in the Microsoft Entra admin center (Entra ID > Agents >
  Agent identities > <name> Identity > Disable), or block it with a Conditional Access policy, and within a minute the
  agent stops in the app; enable it and it is back.

  To disconnect: az containerapp update -n <app> -g <group> --remove-env-vars AGENT365_TENANT_ID AGENT365_AGENTS AGENT365_SECRETS
  then az containerapp secret remove -n <app> -g <group> --secret-names agent365-blueprint-secrets (and azd env set the three to "").

.EXAMPLE
  pwsh scripts/agent365-connect.ps1 -TenantId <tenant-id> -AppUrl https://<console>
.EXAMPLE
  pwsh scripts/agent365-connect.ps1 -TenantId <tenant-id> -AppUrl https://<console> -ResourceGroup <resource-group> -AppName <container-app> -Apply -AzdEnv
#>
param(
  # The tenant the agents are registered in (the one with Microsoft Agent 365).
  [ValidatePattern("^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$")]
  [Parameter(Mandatory)][string]$TenantId,
  # The console's address.
  [Parameter(Mandatory)][string]$AppUrl,
  [string]$WorkDir = (Join-Path $HOME "agent365"),
  # The container app -Apply sets the agents' settings on.
  [string]$ResourceGroup,
  [string]$AppName,
  [switch]$Apply,
  [switch]$AzdEnv,
  # Skip asking Entra for each agent's token first.
  [switch]$NoVerify
)
$ErrorActionPreference = "Stop"
if ($Apply -and (-not $ResourceGroup -or -not $AppName)) { throw "-Apply needs -ResourceGroup and -AppName: the container app to set the agents' settings on." }

# "QNBN AI Workforce" -> "QNBN": the same registry names as scripts/agent365-register.ps1 (server/agent-identity.js too).
function Get-Prefix([string]$Product) {
  $words = ($Product -replace "\bAI Workforce\b", "") -split "[^A-Za-z0-9]+" | Where-Object { $_ }
  $prefix = ($words | ForEach-Object { $_.Substring(0, 1).ToUpper() + $_.Substring(1) }) -join ""
  if (-not $prefix) { "Workforce" } else { $prefix }
}

# Microsoft Entra's answer for one agent: its blueprint asks for the agent identity, then the identity for its own token.
function Test-AgentIdentity($Agent, [string]$Secret) {
  $url = "https://login.microsoftonline.com/$TenantId/oauth2/v2.0/token"
  try {
    $exchange = Invoke-RestMethod -Method Post -Uri $url -ContentType "application/x-www-form-urlencoded" -Body @{ client_id = $Agent.blueprint; client_secret = $Secret; scope = "api://AzureADTokenExchange/.default"; grant_type = "client_credentials"; fmi_path = $Agent.identity }
    $null = Invoke-RestMethod -Method Post -Uri $url -ContentType "application/x-www-form-urlencoded" -Body @{ client_id = $Agent.identity; client_assertion_type = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"; client_assertion = $exchange.access_token; scope = "https://graph.microsoft.com/.default"; grant_type = "client_credentials" }
    "active"
  } catch {
    $message = ($_.ErrorDetails.Message | ConvertFrom-Json -ErrorAction SilentlyContinue).error_description
    "refused: $((($message ?? $_.Exception.Message) -split "`r?`n")[0])"
  }
}

if (-not (Get-Command a365 -ErrorAction SilentlyContinue)) {
  $tools = Join-Path $HOME ".dotnet/tools"
  if (Test-Path (Join-Path $tools "a365*")) { $env:PATH = "$env:PATH$([IO.Path]::PathSeparator)$tools" }
  else { throw "The Agent 365 CLI is not installed: run scripts/agent365-register.ps1 first." }
}

# The running edition's agents, from the app's public agent card, and each one's registration from its folder.
$card = Invoke-RestMethod -Uri "$($AppUrl.TrimEnd('/'))/.well-known/agent-card.json" -Headers @{ Accept = "application/json" }
$product = ($card.name -split " · ")[0]
$prefix = Get-Prefix $product
$agents = @()
$secrets = @{}
$missing = @()
foreach ($skill in $card.skills) {
  $name = "$prefix-$((($skill.name -split ' · ')[0]).Trim() -replace '[^A-Za-z0-9]', '')"
  $folder = Join-Path $WorkDir $name
  $file = Join-Path $folder "a365.generated.config.json"
  if (-not (Test-Path $file)) { $missing += "$name ($($skill.id))"; continue }
  $generated = Get-Content $file -Raw | ConvertFrom-Json
  if (-not $generated.agentBlueprintId -or -not $generated.agenticAppId) { $missing += "$name ($($skill.id))"; continue }
  # The CLI decrypts the blueprint's secret (DPAPI) for this machine and account; it is kept in memory only.
  Push-Location $folder
  try { $shown = (& a365 setup blueprint --show-secret 2>&1 | Out-String) } finally { Pop-Location }
  $line = ($shown -split "`r?`n" | Where-Object { $_ -match "(?i)secret\s*[:=]\s*\S{20,}" } | Select-Object -Last 1)
  if (-not $line) { $missing += "$name ($($skill.id): its secret could not be read)"; continue }
  $agent = [ordered]@{ key = $skill.id; name = $name; blueprint = $generated.agentBlueprintId.ToLower(); identity = $generated.agenticAppId.ToLower() }
  $agents += [pscustomobject]$agent
  $secrets[$agent.blueprint] = ($line -replace "(?i)^.*secret\s*[:=]\s*", "").Trim()
}
if (-not $agents.Count) { throw "No registered agent of $product found under ${WorkDir}: run scripts/agent365-register.ps1 first." }

Write-Host ""
Write-Host "$product`: $($agents.Count) agents registered in tenant $TenantId" -ForegroundColor Cyan
foreach ($a in $agents) {
  $state = if ($NoVerify) { "not checked" } else { Test-AgentIdentity $a $secrets[$a.blueprint] }
  Write-Host ("  {0,-22} {1,-12} {2}" -f $a.name, $a.key, $state) -ForegroundColor $(if ($state -eq "active") { "Green" } elseif ($state -like "refused*") { "Yellow" } else { "Gray" })
}
if ($missing.Count) { Write-Host "Not registered (run scripts/agent365-register.ps1 -Only <key>): $($missing -join ', ')" -ForegroundColor Yellow }

$agentsJson = @{ agents = @($agents) } | ConvertTo-Json -Depth 4 -Compress
$secretsJson = $secrets | ConvertTo-Json -Compress
# base64: no quotes for the shell to mangle (the app reads "base64:<JSON>" as the JSON).
$agentsValue = "base64:" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($agentsJson))
$secretsValue = "base64:" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($secretsJson))
Write-Host ""
Write-Host "AGENT365_TENANT_ID = $TenantId"
Write-Host "AGENT365_AGENTS    = $agentsJson"
Write-Host "AGENT365_SECRETS   = <$($secrets.Count) blueprint secrets, kept as the container app secret agent365-blueprint-secrets>"

try {
  if ($Apply) {
    Write-Host ""
    Write-Host "Setting them on $AppName ($ResourceGroup)..."
    az containerapp secret set --name $AppName --resource-group $ResourceGroup --secrets "agent365-blueprint-secrets=$secretsValue" --only-show-errors --output none
    if ($LASTEXITCODE) { throw "The secret could not be set (az login to the app's subscription?)" }
    az containerapp update --name $AppName --resource-group $ResourceGroup --set-env-vars "AGENT365_TENANT_ID=$TenantId" "AGENT365_AGENTS=$agentsValue" "AGENT365_SECRETS=secretref:agent365-blueprint-secrets" --only-show-errors --output none
    if ($LASTEXITCODE) { throw "The settings could not be set." }
    Write-Host "Done: a new revision starts. Platform > Microsoft Agent 365 shows each agent's identity live." -ForegroundColor Green
  }
  if ($AzdEnv) {
    azd env set AGENT365_TENANT_ID $TenantId | Out-Null
    azd env set AGENT365_AGENTS $agentsValue | Out-Null
    azd env set AGENT365_SECRETS $secretsValue | Out-Null
    if ($LASTEXITCODE) { throw "azd env set failed." }
    Write-Host "Set in the azd environment: azd provision keeps them." -ForegroundColor Green
  }
  if (-not $Apply -and -not $AzdEnv) { Write-Host ""; Write-Host "Nothing changed: run again with -Apply (and -AzdEnv) to connect them." }
} finally {
  Remove-Variable secrets, secretsJson, secretsValue -ErrorAction SilentlyContinue
}
