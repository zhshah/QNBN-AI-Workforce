// The image a container app runs now, so that provisioning again keeps it. It is read in its own deployment because
// the app can't depend on a reference to itself.
param name string
param exists bool
param placeholder string = 'mcr.microsoft.com/azuredocs/containerapps-helloworld:latest'

resource app 'Microsoft.App/containerApps@2025-01-01' existing = if (exists) {
  name: name
}

output image string = exists ? app!.properties.template.containers[0].image : placeholder
