#!/bin/sh
# Runs after `azd provision` and `azd up`. It changes nothing: it shows what was provisioned and the optional steps that
# connect the rest of the Microsoft Cloud. azd passes the deployment's outputs as environment variables.

show() {
  if [ -n "$2" ]; then printf '  %-24s %s\n' "$1" "$2"; fi
}

echo ""
echo "AI Workforce is provisioned"
show "Console" "$WEB_URL"
show "Resource group" "$AZURE_RESOURCE_GROUP"
show "AI Services" "$VOICELIVE_ENDPOINT"
show "Chat model" "$CHAT_DEPLOYMENT"
show "Voice model" "$VOICELIVE_MODEL"
show "AI Search" "$SEARCH_ENDPOINT"
show "Communication Services" "$ACS_ENDPOINT"
show "Email sender" "$EMAIL_SENDER"
show "Azure SQL" "$SQL_SERVER"
show "Teams bot" "$TEAMS_BOT_NAME"
show "App identity (client)" "$MANAGED_IDENTITY_CLIENT_ID"
echo ""

if [ -z "$ACS_CALLER_ID" ]; then
  echo "Give the agents a phone number (calls and texts stay off until then):"
  echo "  1. Azure portal > Communication Services > $ACS_RESOURCE_NAME > Phone numbers > Get (calling and SMS)"
  echo "  2. azd env set ACS_CALLER_ID +1XXXXXXXXXX"
  echo "  3. azd provision"
  echo ""
fi

echo "Connect the Microsoft Cloud (each step is optional; TECHNICAL-REFERENCE.md > After deployment):"
echo "  azd env get-values > .env            the deployment's settings, for the scripts below (after npm ci)"
echo "  npm run preflight                    checks every dependency the settings name"
echo "  Dynamics 365       node --env-file=.env scripts/d365-setup.js --service https://<org>.crm.dynamics.com"
echo "                     then azd env set D365_SERVICE_URL https://<org>.crm.dynamics.com"
echo "  Microsoft Fabric   node --env-file=.env scripts/fabric-setup.js --uri <query URI> --db <database> --grant <app identity client ID>"
echo "                     then azd env set FABRIC_QUERY_URI <query URI>; azd env set FABRIC_DATABASE <database>"
echo "  Exchange Online    pwsh scripts/m365-mail-grant.ps1 -Mailbox <mailbox> -AppId <identity client ID> -ServicePrincipalObjectId <identity principal ID> -AdministrativeUnitId <unit ID>"
echo "                     (mailbox-scoped Mail.Send), then azd env set M365_MAILBOX <mailbox>"
echo "  Entra directory    pwsh scripts/graph-directory-grant.ps1 -TenantId <tenant ID> -ServicePrincipalObjectId <identity principal ID> -AppUrl https://<host>"
echo "                     (read-only users and groups, for Access management)"
echo "  Microsoft Teams    azd env set ENABLE_TEAMS true, then Platform > Microsoft Teams > Download the Teams app in the console"
echo "  Sign-in            azd env set AUTH_CLIENT_ID <Entra app client ID>; azd env set ACCESS_REQUIRE_SIGN_IN on"
echo "  Microsoft 365 Copilot  azd env set COPILOT_ENTRA_CLIENT_ID <Entra app client ID>; azd env set COPILOT_ENTRA_AUDIENCES <Application ID URI>"
echo "                     then Platform > Copilot & Agent 365 > Download the Copilot agent"
echo "                     Copilot in another tenant: azd env set COPILOT_ENTRA_ALLOWED_TENANTS <this tenant ID>,<Copilot tenant ID>; azd env set COPILOT_EXTERNAL_DEFAULT_ROLE auditor"
echo "  Microsoft Agent 365    the command Platform > Microsoft Agent 365 shows (pwsh scripts/agent365-register.ps1 -TenantId -AppUrl -McpScope),"
echo "                     then pwsh scripts/agent365-connect.ps1 -TenantId <tenant ID> -AppUrl https://<host> -AzdEnv (IT switches agents off in Microsoft Entra)"
echo "  After any azd env set: azd provision"
echo ""
exit 0
