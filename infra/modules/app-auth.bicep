// Microsoft Entra ID sign-in for the console (Container Apps authentication). The app reads the signed-in person from
// its headers, shows its own sign-in page to anyone not signed in, and with AUTH_SIGN_IN=required lets them reach
// nothing else (server/sign-in-gate.js); ACCESS_REQUIRE_SIGN_IN=on makes Access management enforce each person's roles.
// The routes other services call stay open, because each one proves itself to the app: ACS signs its callbacks and
// media streams, Infobip sends its webhook token, and the Bot Framework signs Teams activities. Microsoft 365 Copilot,
// Copilot Studio, Agent 365 and connected business systems (MCP, A2A, signals and the TM Forum Open APIs) present a
// connector key, and the A2A agent card is public by design. The pictures Teams cards load stay open too, and so do the
// booth's visitor page (/lead) and its form (/api/public/leads), which a visitor opens from the QR code on their phone,
// monitoring tools' alerts (/api/public/alerts/<source>, each source with its own token) and the update links partners
// and suppliers answer a case on (/api/public/party/<token>, a hashed, expiring token for one party of one case).
// Whether people must sign in at all is the app's AUTH_SIGN_IN (infra/app.bicep: required, or open with authOpenAccess).

@description('Name of the container app.')
param containerAppName string

@description('Client ID of the Microsoft Entra app registration people sign in with.')
param clientId string

@description('True when the container app holds the client secret as microsoft-provider-authentication-secret.')
param hasClientSecret bool = false

@description('Tenant of the app registration (it may be another tenant than the deployment\'s).')
param tenantId string = tenant().tenantId

resource app 'Microsoft.App/containerApps@2025-01-01' existing = {
  name: containerAppName
}

resource auth 'Microsoft.App/containerApps/authConfigs@2025-01-01' = {
  parent: app
  name: 'current'
  properties: {
    platform: {
      enabled: true
    }
    globalValidation: {
      // Requests come in without a session too: the app shows its own sign-in page to anyone not signed in and, with
      // sign-in required (AUTH_SIGN_IN=required), lets them reach nothing else but the paths below
      // (server/sign-in-gate.js). Easy Auth still signs people in on /.auth/login/aad, keeps their session and strips
      // principal headers a client sends. The paths below are the app's own public list as well (the test keeps them the
      // same), so they stay open if this is ever set back to RedirectToLoginPage.
      unauthenticatedClientAction: 'AllowAnonymous'
      redirectToProvider: 'azureactivedirectory'
      excludedPaths: [
        '/api/acs/callbacks'
        '/ws/acs-media'
        '/api/whatsapp/infobip'
        '/api/sms/infobip'
        '/api/teams/messages'
        '/api/teams/assets/*'
        '/brand-assets/*'
        '/mcp'
        '/a2a'
        '/.well-known/*'
        '/api/signals/*'
        '/tmf-api'
        '/tmf-api/*'
        // Booth visitors (the QR code's page and its form), monitoring tools' alerts and partners' update links, with no
        // sign-in: each proves itself to the app (rate limits, a source's token, a party's link token).
        '/lead'
        '/api/public/*'
        // Where signing out lands: open, or the Microsoft session would sign people straight back in.
        '/signed-out'
      ]
    }
    identityProviders: {
      azureActiveDirectory: {
        enabled: true
        registration: {
          clientId: clientId
          clientSecretSettingName: hasClientSecret ? 'microsoft-provider-authentication-secret' : null
          openIdIssuer: '${environment().authentication.loginEndpoint}${tenantId}/v2.0'
        }
        validation: {
          allowedAudiences: [
            clientId
            'api://${clientId}'
          ]
          // Only the console's own sign-in: an empty or missing list is applied as an empty one, which denies everyone.
          defaultAuthorizationPolicy: {
            allowedApplications: [
              clientId
            ]
          }
        }
      }
    }
    login: {
      tokenStore: {
        enabled: false
      }
    }
  }
}
