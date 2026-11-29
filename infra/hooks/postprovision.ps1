#!/usr/bin/env pwsh
# Runs after `azd provision` and `azd up`. It changes nothing: it shows what was provisioned and the optional steps that
# connect the rest of the Microsoft Cloud. azd passes the deployment's outputs as environment variables.

function Show([string]$label, [string]$value) {
  if ($value) { Write-Host ("  {0,-24} {1}" -f $label, $value) }
}

Write-Host ''
Write-Host 'AI Workforce is provisioned' -ForegroundColor Green
Show 'Console' $env:WEB_URL
Show 'Resource group' $env:AZURE_RESOURCE_GROUP
Show 'AI Services' $env:VOICELIVE_ENDPOINT
Show 'Chat model' $env:CHAT_DEPLOYMENT
Show 'Voice model' $env:VOICELIVE_MODEL
Show 'AI Search' $env:SEARCH_ENDPOINT
Show 'Communication Services' $env:ACS_ENDPOINT
Show 'Email sender' $env:EMAIL_SENDER
Show 'Azure SQL' $env:SQL_SERVER
Show 'Teams bot' $env:TEAMS_BOT_NAME
Show 'App identity (client)' $env:MANAGED_IDENTITY_CLIENT_ID
Write-Host ''

if (-not $env:ACS_CALLER_ID) {
  Write-Host 'Give the agents a phone number (calls and texts stay off until then):' -ForegroundColor Yellow
  Write-Host "  1. Azure portal > Communication Services > $($env:ACS_RESOURCE_NAME) > Phone numbers > Get (calling and SMS)"
  Write-Host '  2. azd env set ACS_CALLER_ID +1XXXXXXXXXX'
  Write-Host '  3. azd provision'
  Write-Host ''
}

Write-Host 'Connect the Microsoft Cloud (each step is optional; TECHNICAL-REFERENCE.md > After deployment):' -ForegroundColor Cyan
Write-Host '  azd env get-values > .env            the deployment''s settings, for the scripts below (after npm ci)'
Write-Host '  npm run preflight                    checks every dependency the settings name'
Write-Host '  Dynamics 365       node --env-file=.env scripts/d365-setup.js --service https://<org>.crm.dynamics.com'
Write-Host '                     then azd env set D365_SERVICE_URL https://<org>.crm.dynamics.com'
Write-Host '  Microsoft Fabric   node --env-file=.env scripts/fabric-setup.js --uri <query URI> --db <database> --grant <app identity client ID>'
Write-Host '                     then azd env set FABRIC_QUERY_URI <query URI>; azd env set FABRIC_DATABASE <database>'
Write-Host '  Exchange Online    pwsh scripts/m365-mail-grant.ps1 -Mailbox <mailbox> -AppId <identity client ID> -ServicePrincipalObjectId <identity principal ID> -AdministrativeUnitId <unit ID>'
Write-Host '                     (mailbox-scoped Mail.Send), then azd env set M365_MAILBOX <mailbox>'
Write-Host '  Entra directory    pwsh scripts/graph-directory-grant.ps1 -TenantId <tenant ID> -ServicePrincipalObjectId <identity principal ID> -AppUrl https://<host>'
Write-Host '                     (read-only users and groups, for Access management)'
Write-Host '  Microsoft Teams    azd env set ENABLE_TEAMS true, then Platform > Microsoft Teams > Download the Teams app in the console'
Write-Host '  Sign-in            azd env set AUTH_CLIENT_ID <Entra app client ID>; azd env set ACCESS_REQUIRE_SIGN_IN on'
Write-Host '  Microsoft 365 Copilot  azd env set COPILOT_ENTRA_CLIENT_ID <Entra app client ID>; azd env set COPILOT_ENTRA_AUDIENCES <Application ID URI>'
Write-Host '                     then Platform > Copilot & Agent 365 > Download the Copilot agent'
Write-Host '                     Copilot in another tenant: azd env set COPILOT_ENTRA_ALLOWED_TENANTS <this tenant ID>,<Copilot tenant ID>; azd env set COPILOT_EXTERNAL_DEFAULT_ROLE auditor'
Write-Host '  Microsoft Agent 365    the command Platform > Microsoft Agent 365 shows (pwsh scripts/agent365-register.ps1 -TenantId -AppUrl -McpScope),'
Write-Host '                     then pwsh scripts/agent365-connect.ps1 -TenantId <tenant ID> -AppUrl https://<host> -AzdEnv (IT switches agents off in Microsoft Entra)'
Write-Host '  After any azd env set: azd provision'
Write-Host ''
exit 0
