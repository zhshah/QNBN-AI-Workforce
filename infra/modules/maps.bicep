// Azure Maps for the network twin (Telecommunications edition), keyless: local (key) authentication is disabled, and the
// app's managed identity holds Azure Maps Data Reader on this account only. The browser asks the app for a short-lived
// Microsoft Entra token (GET /api/maps/token) and sends it with the account's client ID; no key exists to leak.

@description('Name of the Azure Maps account.')
param name string

@description('Where the account lives (Gen2: westeurope, northeurope, eastus, westus2 or westcentralus).')
param location string = 'westeurope'

param tags object = {}

@description('Principal ID of the app\'s managed identity.')
param principalId string

// Azure Maps Data Reader.
var dataReader = '423170ca-a8f6-4b0f-8487-9e4eb8f49bfa'

resource maps 'Microsoft.Maps/accounts@2023-06-01' = {
  name: name
  location: location
  tags: tags
  sku: {
    name: 'G2'
  }
  kind: 'Gen2'
  properties: {
    disableLocalAuth: true
  }
}

resource reader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(maps.id, principalId, dataReader)
  scope: maps
  properties: {
    principalId: principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', dataReader)
  }
}

output name string = maps.name
output clientId string = maps.properties.uniqueId
