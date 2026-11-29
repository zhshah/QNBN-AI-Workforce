// Azure Front Door Premium in front of the AI Workforce: it publishes only the paths other services call back (Azure
// Communication Services, Microsoft Teams, monitoring tools, partners; the caller lists them) over Private Link to the
// Container Apps environment, behind a web application firewall. Any other path matches no route and is refused, so the
// console itself is never published.
//
// Deployed into the resource group of infra/app.bicep, after it, by Deployment/scripts/Deploy-FrontDoor.ps1 (or
// az deployment group create). Afterwards approve the private endpoint connection Front Door requests on the
// environment. Without a custom domain (the default) the paths are published on the endpoint's own azurefd.net name,
// with Microsoft's certificate, and the app is told that name (CALLBACK_HOSTNAME). With one, create its DNS records
// (<host> CNAME to FRONT_DOOR_ENDPOINT_HOSTNAME, and _dnsauth.<host> TXT with CUSTOM_DOMAIN_VALIDATION_TOKEN); the
// container app carries the same host name as a custom domain with the organisation's certificate, because Front
// Door sends that Host header to it.
targetScope = 'resourceGroup'

metadata description = 'AI Workforce: Azure Front Door Premium and a WAF policy publishing the callback paths over Private Link.'

@description('Name of the Front Door profile.')
param profileName string

@description('Name of the endpoint; its host name is <name>-<hash>.<zone>.azurefd.net.')
param endpointName string

@minLength(1)
@maxLength(128)
@description('Name of the web application firewall policy: letters and digits only, starting with a letter.')
param wafPolicyName string

@allowed(['Prevention', 'Detection'])
@description('Prevention blocks the requests the rules match; Detection only logs them.')
param wafMode string = 'Prevention'

@description('Resource ID of the Container Apps environment (CONTAINER_ENVIRONMENT_ID of infra/app.bicep), the Private Link target.')
param environmentResourceId string

@description('Region of the Container Apps environment.')
param privateLinkLocation string

@description('The container app\'s own host name, without https:// (SERVICE_WEB_FQDN of infra/app.bicep).')
param originHostName string

@description('The custom domain the paths are published on, for example workforce.contoso.com. Empty (the default): a route on the endpoint\'s own azurefd.net host name, with Microsoft\'s certificate; Front Door sends originHostName as the Host header, and the app is told the endpoint\'s name as CALLBACK_HOSTNAME.')
param publicHostName string = ''

@minLength(1)
@description('Path patterns Front Door forwards, for example ["/api/acs/callbacks", "/ws/acs-media", "/api/public/*"]; nothing else is published.')
param publishedPaths array

@description('Resource ID of a Log Analytics workspace for Front Door\'s access and web application firewall logs. Empty: no diagnostic settings.')
param logAnalyticsWorkspaceId string = ''

@description('Tags of every resource.')
param tags object = {}

var hostName = toLower(publicHostName)
var hasCustomDomain = !empty(hostName)

resource waf 'Microsoft.Network/FrontDoorWebApplicationFirewallPolicies@2024-02-01' = {
  name: wafPolicyName
  location: 'global'
  tags: tags
  sku: {
    name: 'Premium_AzureFrontDoor'
  }
  properties: {
    policySettings: {
      enabledState: 'Enabled'
      mode: wafMode
      requestBodyCheck: 'Enabled'
    }
    managedRules: {
      managedRuleSets: [
        {
          ruleSetType: 'Microsoft_DefaultRuleSet'
          ruleSetVersion: '2.1'
          ruleSetAction: 'Block'
        }
        {
          ruleSetType: 'Microsoft_BotManagerRuleSet'
          ruleSetVersion: '1.1'
        }
      ]
    }
  }
}

resource profile 'Microsoft.Cdn/profiles@2025-06-01' = {
  name: profileName
  location: 'global'
  tags: tags
  sku: {
    name: 'Premium_AzureFrontDoor'
  }
  properties: {
    // Call audio and long callbacks.
    originResponseTimeoutSeconds: 120
  }
}

resource endpoint 'Microsoft.Cdn/profiles/afdEndpoints@2025-06-01' = {
  parent: profile
  name: endpointName
  location: 'global'
  tags: tags
  properties: {
    enabledState: 'Enabled'
  }
}

resource originGroup 'Microsoft.Cdn/profiles/originGroups@2025-06-01' = {
  parent: profile
  name: 'app'
  properties: {
    loadBalancingSettings: {
      sampleSize: 4
      successfulSamplesRequired: 3
      additionalLatencyInMilliseconds: 50
    }
    healthProbeSettings: {
      probePath: '/robots.txt'
      probeRequestType: 'GET'
      probeProtocol: 'Https'
      probeIntervalInSeconds: 100
    }
    sessionAffinityState: 'Disabled'
  }
}

resource origin 'Microsoft.Cdn/profiles/originGroups/origins@2025-06-01' = {
  parent: originGroup
  name: 'app'
  properties: {
    hostName: originHostName
    // The app answers only its own host name (PUBLIC_HOSTNAME): with a custom domain, Front Door sends that one.
    originHostHeader: hasCustomDomain ? hostName : originHostName
    httpPort: 80
    httpsPort: 443
    priority: 1
    weight: 1000
    enabledState: 'Enabled'
    enforceCertificateNameCheck: true
    // A private endpoint connection on the environment, pending until it is approved there.
    sharedPrivateLinkResource: {
      privateLink: {
        id: environmentResourceId
      }
      groupId: 'managedEnvironments'
      privateLinkLocation: privateLinkLocation
      requestMessage: 'AI Workforce callbacks through Azure Front Door'
    }
  }
}

resource customDomain 'Microsoft.Cdn/profiles/customDomains@2025-06-01' = if (hasCustomDomain) {
  parent: profile
  name: replace(hostName, '.', '-')
  properties: {
    hostName: hostName
    tlsSettings: {
      certificateType: 'ManagedCertificate'
      minimumTlsVersion: 'TLS12'
    }
  }
}

resource route 'Microsoft.Cdn/profiles/afdEndpoints/routes@2025-06-01' = {
  parent: endpoint
  name: 'callbacks'
  properties: {
    originGroup: {
      id: originGroup.id
    }
    customDomains: hasCustomDomain ? [{ id: customDomain.id }] : []
    patternsToMatch: publishedPaths
    supportedProtocols: ['Https']
    httpsRedirect: 'Disabled'
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: hasCustomDomain ? 'Disabled' : 'Enabled'
    // No cacheConfiguration: nothing is cached.
    enabledState: 'Enabled'
  }
  // A route needs an origin in its origin group.
  dependsOn: [origin]
}

resource securityPolicy 'Microsoft.Cdn/profiles/securityPolicies@2025-06-01' = {
  parent: profile
  name: 'waf'
  properties: {
    parameters: {
      type: 'WebApplicationFirewall'
      wafPolicy: {
        id: waf.id
      }
      associations: [
        {
          domains: [
            { id: hasCustomDomain ? customDomain.id : endpoint.id }
          ]
          patternsToMatch: ['/*']
        }
      ]
    }
  }
}

resource diagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (!empty(logAnalyticsWorkspaceId)) {
  name: 'log-analytics'
  scope: profile
  properties: {
    workspaceId: logAnalyticsWorkspaceId
    logs: [
      { category: 'FrontDoorAccessLog', enabled: true }
      { category: 'FrontDoorWebApplicationFirewallLog', enabled: true }
    ]
  }
}

@description('Resource ID of the Front Door profile.')
output FRONT_DOOR_ID string = profile.id

@description('Host name of the endpoint: the target of the custom domain\'s public CNAME record.')
output FRONT_DOOR_ENDPOINT_HOSTNAME string = endpoint.properties.hostName

@description('Resource ID of the web application firewall policy.')
output WAF_POLICY_ID string = waf.id

@description('Resource ID of the custom domain; empty without one.')
output CUSTOM_DOMAIN_ID string = hasCustomDomain ? customDomain.id : ''

@description('Value of the _dnsauth.<host> TXT record that proves the domain to Front Door; empty without a custom domain or while Azure has not issued it yet.')
output CUSTOM_DOMAIN_VALIDATION_TOKEN string = hasCustomDomain ? (customDomain!.properties.?validationProperties.?validationToken ?? '') : ''

@description('Validation state of the custom domain (Pending until the TXT record is found, then Approved); empty without one.')
output CUSTOM_DOMAIN_VALIDATION_STATE string = hasCustomDomain ? (customDomain!.properties.?domainValidationState ?? '') : ''

@description('Resource ID of the endpoint.')
output FRONT_DOOR_ENDPOINT_ID string = endpoint.id

@description('Resource ID of the route (its patterns are the published paths).')
output FRONT_DOOR_ROUTE_ID string = route.id

@description('Resource ID of the origin (its private link status shows whether the connection was approved).')
output FRONT_DOOR_ORIGIN_ID string = origin.id
