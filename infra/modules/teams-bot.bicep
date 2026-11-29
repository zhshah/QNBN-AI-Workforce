// The Microsoft Teams bot: an Azure Bot that runs as the app's user-assigned managed identity, so it needs no app
// secret, with the Microsoft Teams channel on. Teams sends each message to the app's /api/teams/messages, which
// checks the Bot Framework's signed token before reading it.

@description('Name of the Azure Bot resource.')
param name string

@description('Tags of the bot.')
param tags object = {}

@allowed(['F0', 'S1'])
@description('Pricing tier: S1 for production (an SLA; Microsoft Teams messages are free on both), F0 for development.')
param sku string = 'S1'

@description('Name people see for the bot. Empty: Al Thuraya AI Workforce.')
param displayName string = ''

@description('HTTPS address Teams sends messages to: the app\'s /api/teams/messages.')
param endpoint string

@description('Client ID of the user-assigned managed identity the bot runs as (its Microsoft app ID).')
param identityClientId string

@description('Resource ID of that managed identity.')
param identityResourceId string

resource bot 'Microsoft.BotService/botServices@2022-09-15' = {
  name: name
  location: 'global'
  tags: tags
  kind: 'azurebot'
  sku: {
    name: sku
  }
  properties: {
    displayName: empty(displayName) ? 'Al Thuraya AI Workforce' : displayName
    endpoint: endpoint
    msaAppId: identityClientId
    msaAppType: 'UserAssignedMSI'
    msaAppTenantId: tenant().tenantId
    msaAppMSIResourceId: identityResourceId
    publicNetworkAccess: 'Enabled'
  }
}

resource teams 'Microsoft.BotService/botServices/channels@2022-09-15' = {
  parent: bot
  name: 'MsTeamsChannel'
  location: 'global'
  properties: {
    channelName: 'MsTeamsChannel'
    properties: {
      isEnabled: true
      enableCalling: false
    }
  }
}

@description('Name of the bot.')
output name string = bot.name
