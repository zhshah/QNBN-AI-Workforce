<#
.SYNOPSIS
  Lets the hosted app (its managed identity) send, read and file email in the agents' mailbox, and in no other mailbox.

.DESCRIPTION
  Exchange RBAC for Applications: the roles "Application Mail.Send" (send as the mailbox) and "Application Mail.ReadWrite"
  (read its email and file it: move, flag, categorise, mark read) are assigned to the app's managed identity, both scoped
  to the Microsoft Entra administrative unit whose only member is the concierge mailbox. No Entra (tenant-wide) Graph
  permission is granted and the app needs no password or secret. Until Exchange applies new app permissions (within 30
  minutes to 2 hours) the app's emails wait in its outbox: it never sends from another address. It checks again every
  minute while emails wait.

  Run once as an Exchange administrator (running it again only adds what is missing). A new Exchange Online organization
  must be customizable first (Enable-OrganizationCustomization): a one-time, irreversible step with no effect on users or
  mail flow, which this script runs only with -AllowOrganizationCustomization.

  A local (not hosted) copy has no managed identity: give its own app registration Application Mail.Send only (it sends;
  only the hosted app reads the mailbox), and set GRAPH_CLIENT_ID for that copy (its certificate's key stays outside the
  repository, see TECHNICAL-REFERENCE.md).

  -Remove takes back both roles and the app's Exchange service principal pointer.

.EXAMPLE
  pwsh scripts/m365-mail-grant.ps1 -Mailbox <agents@your-domain> -AppId <app-identity-client-id> -ServicePrincipalObjectId <app-identity-principal-id> -AdministrativeUnitId <administrative-unit-id> -AllowOrganizationCustomization
.EXAMPLE
  pwsh scripts/m365-mail-grant.ps1 -Mailbox <agents@your-domain> -AppId <local-copy-app-client-id> -ServicePrincipalObjectId <local-copy-app-principal-id> -AdministrativeUnitId <administrative-unit-id> -Roles "Application Mail.Send" -DisplayName "AI Workforce local copy - mail"
.EXAMPLE
  pwsh scripts/m365-mail-grant.ps1 -ServicePrincipalObjectId <app-identity-principal-id> -AdministrativeUnitId <administrative-unit-id> -Remove
#>
param(
  # The agents' mailbox, the app identity's client and principal IDs, and the administrative unit whose only member is
  # the mailbox: Grant-WorkforceAccess.ps1 prints them.
  [string]$Mailbox,
  [string]$AppId,
  [Parameter(Mandatory)][string]$ServicePrincipalObjectId,
  [Parameter(Mandatory)][string]$AdministrativeUnitId,
  [string[]]$Roles = @("Application Mail.Send", "Application Mail.ReadWrite"),
  [string]$DisplayName = "AI Workforce (app identity)",
  [switch]$AllowOrganizationCustomization,
  [switch]$Remove
)
$ErrorActionPreference = "Stop"
if (-not $Remove -and (-not $Mailbox -or -not $AppId)) { throw "-Mailbox and -AppId are required: the agents' mailbox and the app identity's client ID." }

# -RoleAssignee also matches the default role assignment policy, so keep only the app's own assignments.
function Get-AppAssignments {
  Get-ManagementRoleAssignment -RoleAssigneeType ServicePrincipal -ErrorAction SilentlyContinue |
    Where-Object { "$($_.RoleAssignee)" -eq $ServicePrincipalObjectId -or "$($_.RoleAssigneeName)" -eq $ServicePrincipalObjectId }
}

# PowerShell's own PackageManagement first: an older copy in Documents\PowerShell\Modules (installed with older modules)
# otherwise stops the Exchange module from loading ("Assembly with same name is already loaded").
$builtIn = Join-Path $PSHOME "Modules\PackageManagement\PackageManagement.psd1"
if (Test-Path $builtIn) { Import-Module $builtIn }
if (-not (Get-Module -ListAvailable ExchangeOnlineManagement)) { Install-Module ExchangeOnlineManagement -Scope CurrentUser -Force }
Import-Module ExchangeOnlineManagement
Connect-ExchangeOnline -ShowBanner:$false

if ($Remove) {
  # Every role the app holds (Mail.Send and Mail.ReadWrite), then its Exchange service principal pointer.
  Get-AppAssignments | Remove-ManagementRoleAssignment -Confirm:$false
  if (Get-ServicePrincipal -Identity $ServicePrincipalObjectId -ErrorAction SilentlyContinue) { Remove-ServicePrincipal -Identity $ServicePrincipalObjectId -Confirm:$false }
  Write-Host "Removed the app's Exchange permissions ($($Roles -join ', ')). To delete the administrative unit too:"
  Write-Host "  az rest --method DELETE --url https://graph.microsoft.com/v1.0/directory/administrativeUnits/$AdministrativeUnitId"
  return
}

if ((Get-OrganizationConfig).IsDehydrated) {
  if (-not $AllowOrganizationCustomization) {
    throw "This Exchange Online organization isn't customizable yet. Re-run with -AllowOrganizationCustomization to run Enable-OrganizationCustomization (one-time and irreversible; no effect on users or mail flow)."
  }
  Enable-OrganizationCustomization
  Write-Host "Organization customization enabled. If the role assignment below still fails, run this script again in 30-60 minutes."
}

if (-not (Get-ServicePrincipal -Identity $ServicePrincipalObjectId -ErrorAction SilentlyContinue)) {
  New-ServicePrincipal -AppId $AppId -ObjectId $ServicePrincipalObjectId -DisplayName $DisplayName | Out-Null
}

$assigned = @(Get-AppAssignments | ForEach-Object { "$($_.Role)" })
foreach ($role in $Roles) {
  if ($assigned -notcontains $role) {
    New-ManagementRoleAssignment -App $ServicePrincipalObjectId -Role $role -RecipientAdministrativeUnitScope $AdministrativeUnitId | Out-Null
    Write-Host "Assigned $role (scope: the administrative unit with $Mailbox only)."
  }
}

Write-Host "Permission check for $Mailbox (InScope must be True for Mail.Send and Mail.ReadWrite):"
Test-ServicePrincipalAuthorization -Identity $ServicePrincipalObjectId -Resource $Mailbox | Format-Table RoleName, GrantedPermissions, InScope -AutoSize
