// AcrPull for the app's identity on its registry: the same assignment, with the same name, that Azure Developer CLI's
// container app module made, so a deployment made with that module updates in place.

@description('Name of the container registry, in this resource group.')
param registryName string

@description('Object ID of the identity that pulls the images.')
param principalId string

var acrPullRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
}

resource acrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, principalId, acrPullRole)
  scope: registry
  properties: {
    principalId: principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: acrPullRole
  }
}
