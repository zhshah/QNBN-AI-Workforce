<#
.SYNOPSIS
  Lets the hosted app (its managed identity) read the Microsoft Entra ID directory for Access management:
  the Microsoft Graph application permissions User.Read.All and GroupMember.Read.All, read-only.

.DESCRIPTION
  Access management > Overview > Sync now reads users, groups and memberships from Microsoft Graph with the app's own
  identity. This grants that identity the two application permissions it needs (admin consent: an app role assignment
  on Microsoft Graph) and nothing else, then asks the app to read the directory.

  Run once as a Global Administrator or Privileged Role Administrator of the tenant (an active role: activate it in
  Privileged Identity Management first if it is only eligible). You sign in in the window that opens; that sign-in is
  kept in a temporary Azure CLI profile, apart from your usual `az login`, and removed at the end. Running it again only
  adds what is missing.

  Azure keeps a managed identity's token for a resource for up to a day, so the app's current Microsoft Graph token
  predates the grant. After a few minutes for Microsoft Entra ID to apply the grant, the script asks the app for a
  "fresh" sync: the app then reads with a token for Microsoft Graph's app ID, which Azure caches separately, and keeps
  using it.

  -Remove takes both permissions back.

.EXAMPLE
  pwsh scripts/graph-directory-grant.ps1 -TenantId <tenant-id> -ServicePrincipalObjectId <app-identity-principal-id> -AppUrl https://<console>
.EXAMPLE
  pwsh scripts/graph-directory-grant.ps1 -TenantId <tenant-id> -ServicePrincipalObjectId <app-identity-principal-id> -AppUrl https://<console> -Remove
#>
param(
  # The tenant, the app identity's principal (object) ID and the console's address: Grant-WorkforceAccess.ps1 prints them.
  [Parameter(Mandatory)][string]$TenantId,
  [Parameter(Mandatory)][string]$ServicePrincipalObjectId,
  [Parameter(Mandatory)][string]$AppUrl,
  [string[]]$Permissions = @("User.Read.All", "GroupMember.Read.All"),
  # How long Microsoft Entra ID gets to apply a new grant before the app asks for its token (that token is then kept).
  [int]$WaitSeconds = 300,
  # Use the current `az login` instead of a separate sign-in (it must hold one of the roles below).
  [switch]$UseCurrentLogin,
  [switch]$Remove
)
$ErrorActionPreference = "Stop"
$graph = "https://graph.microsoft.com/v1.0"
$graphAppId = "00000003-0000-0000-c000-000000000000"
$adminRoles = @{ "62e90394-69f5-4237-9190-012177145e10" = "Global Administrator"; "e8611ab8-c189-46e8-94e1-60213ab1f814" = "Privileged Role Administrator" }

function Read-Claims([string]$Jwt) {
  $part = $Jwt.Split(".")[1].Replace("-", "+").Replace("_", "/")
  switch ($part.Length % 4) { 2 { $part += "==" } 3 { $part += "=" } }
  [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($part)) | ConvertFrom-Json
}

$profileDir = $null
if (-not $UseCurrentLogin) {
  $profileDir = Join-Path ([IO.Path]::GetTempPath()) ("graph-grant-" + [guid]::NewGuid().ToString("n").Substring(0, 8))
  $env:AZURE_CONFIG_DIR = $profileDir
  $env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = "off"
  Write-Host "Sign in as a Global Administrator (or Privileged Role Administrator) of the tenant in the window that opens..."
  az login --tenant $TenantId --allow-no-subscriptions --only-show-errors --output none
  if ($LASTEXITCODE) { throw "The sign-in did not complete." }
}

try {
  $token = az account get-access-token --tenant $TenantId --resource-type ms-graph --query accessToken --output tsv
  if ($LASTEXITCODE -or -not $token) { throw "Could not get a Microsoft Graph token: sign in again." }
  $me = Read-Claims $token
  $held = @($me.wids | Where-Object { $adminRoles.ContainsKey($_) } | ForEach-Object { $adminRoles[$_] })
  if (-not $held) {
    throw "$($me.upn) holds neither Global Administrator nor Privileged Role Administrator as an active role, and only those can grant Microsoft Graph application permissions. Activate one in Privileged Identity Management, or run this again and sign in as an account that holds one."
  }
  Write-Host "Signed in as $($me.upn) ($($held -join ', '))."

  $headers = @{ Authorization = "Bearer $token" }
  $graphSp = (Invoke-RestMethod -Headers $headers -Uri "$graph/servicePrincipals?`$filter=appId eq '$graphAppId'&`$select=id,appRoles").value[0]
  $identity = Invoke-RestMethod -Headers $headers -Uri "$graph/servicePrincipals/$ServicePrincipalObjectId`?`$select=id,displayName,servicePrincipalType"
  $current = @((Invoke-RestMethod -Headers $headers -Uri "$graph/servicePrincipals/$ServicePrincipalObjectId/appRoleAssignments").value | Where-Object { $_.resourceId -eq $graphSp.id })
  Write-Host "App identity: $($identity.displayName) ($($identity.servicePrincipalType), $($identity.id))"

  $added = 0
  foreach ($name in $Permissions) {
    $role = $graphSp.appRoles | Where-Object { $_.value -eq $name -and $_.allowedMemberTypes -contains "Application" }
    if (-not $role) { throw "Microsoft Graph has no application permission called $name." }
    $existing = $current | Where-Object { $_.appRoleId -eq $role.id }
    if ($Remove) {
      if ($existing) {
        Invoke-RestMethod -Method Delete -Headers $headers -Uri "$graph/servicePrincipals/$ServicePrincipalObjectId/appRoleAssignments/$($existing.id)" | Out-Null
        Write-Host "  Removed $name"
      } else { Write-Host "  $name was not granted" }
      continue
    }
    if ($existing) { Write-Host "  $name already granted ($($existing.createdDateTime))"; continue }
    $body = @{ principalId = $ServicePrincipalObjectId; resourceId = $graphSp.id; appRoleId = $role.id } | ConvertTo-Json
    Invoke-RestMethod -Method Post -Headers $headers -Uri "$graph/servicePrincipals/$ServicePrincipalObjectId/appRoleAssignments" -ContentType "application/json" -Body $body | Out-Null
    Write-Host "  Granted $name"
    $added++
  }
  if ($Remove) { Write-Host "Done: the app reads the directory from its snapshot until the permissions are granted again."; return }

  if ($added -and $WaitSeconds -gt 0) {
    Write-Host "Giving Microsoft Entra ID $WaitSeconds seconds to apply the grant before the app asks for its token..."
    for ($left = $WaitSeconds; $left -gt 0; $left -= 15) {
      Write-Progress -Activity "Applying the grant" -Status "$left s left" -PercentComplete (100 * ($WaitSeconds - $left) / $WaitSeconds)
      Start-Sleep -Seconds ([Math]::Min(15, $left))
    }
    Write-Progress -Activity "Applying the grant" -Completed
  }

  Write-Host "Asking the app to read the directory with a fresh token..."
  try {
    $status = Invoke-RestMethod -Method Post -Uri "$AppUrl/api/access/directory/sync" -Headers @{ Origin = $AppUrl } -ContentType "application/json" -Body '{"fresh":true}'
  } catch {
    $status = $null
    Write-Warning "The app did not answer the sync request ($($_.Exception.Message))."
  }
  if ($status.lastAttempt.ok) {
    Write-Host "Done: $($status.lastAttempt.message). Access management > Overview now shows the live directory."
  } elseif ($status.lastAttempt) {
    Write-Warning $status.lastAttempt.message
  } else {
    Write-Host "Open Access management > Overview and press 'Just granted? Read with a new token' (the app requires sign-in for this request)."
  }
} finally {
  if ($profileDir) {
    az logout --only-show-errors 2>$null
    Remove-Item Env:AZURE_CONFIG_DIR, Env:AZURE_CORE_LOGIN_EXPERIENCE_V2 -ErrorAction SilentlyContinue
    Remove-Item $profileDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
