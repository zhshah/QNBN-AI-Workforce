// AI Workforce for `azd up`: creates the resource group, then deploys every
// resource the app needs into it (infra/app.bicep). Enterprise deployments into an existing resource group, with
// private endpoints and hub DNS zones, use scripts/deploy-enterprise.ps1, which deploys infra/app.bicep directly.
targetScope = 'subscription'

metadata description = 'AI Workforce: a multi-agent AI workforce on Azure Container Apps, Azure AI Services, Communication Services, AI Search and Azure SQL.'

@minLength(1)
@maxLength(64)
@description('Name of the azd environment, used in resource names and tags.')
param environmentName string

@minLength(1)
@description('Region of every regional resource. It must offer Azure AI Voice Live and the chat model, for example swedencentral or eastus2, unless aiLocation names another region for Azure AI Services.')
param location string

@description('Region of the Azure AI Services account and its model deployments. Empty: the same as location.')
param aiLocation string = ''

@description('An existing Key Vault in the resource group for the keys Global Administrators set in the app. Empty: none yet.')
param keyVaultName string = ''

@description('Name of the resource group. Empty: rg-<environment name>.')
param resourceGroupName string = ''

@description('Object ID of the person or pipeline deploying (azd sets AZURE_PRINCIPAL_ID). It gets the same AI and search data roles as the app, so the app can also run on that person\'s machine.')
param principalId string = ''

@allowed(['User', 'ServicePrincipal'])
@description('Kind of principal in principalId: a person (User) or a pipeline identity (ServicePrincipal).')
param principalType string = 'User'

@description('True once azd has deployed the app (SERVICE_WEB_RESOURCE_EXISTS): provisioning again keeps the image already running.')
param webExists bool = false

@description('The model the agents chat and reason with (Azure OpenAI in the AI Services account); its deployment has the same name.')
param chatModelName string = 'gpt-5.6-luna'

@description('Version of the chat model; empty for the model\'s default version.')
param chatModelVersion string = ''

@minValue(1)
@description('Capacity of the chat deployment, in thousands of tokens per minute.')
param chatModelCapacity int = 100

@description('The embeddings model that indexes the knowledge base for retrieval; its deployment has the same name.')
param embeddingModelName string = 'text-embedding-3-small'

@description('Version of the embeddings model; empty for the model\'s default version.')
param embeddingModelVersion string = '1'

@minValue(1)
@description('Capacity of the embeddings deployment, in thousands of tokens per minute.')
param embeddingModelCapacity int = 120

@description('Deployment type of both models, for example GlobalStandard, DataZoneStandard or Standard.')
param modelDeploymentType string = 'GlobalStandard'

@description('The Voice Live realtime model behind phone calls and the lobby avatar (hosted by Voice Live, no deployment needed).')
param voiceModel string = 'gpt-realtime-1.5'

@description('Where Communication Services and its email service keep data at rest, for example Europe, United States or UAE.')
param communicationDataLocation string = 'Europe'

@description('The hotel\'s phone number in E.164 format (+...). Buy it for the Communication Services resource after the first deployment, then set ACS_CALLER_ID and provision again. Until then calls and texts are off.')
param acsCallerId string = ''

@description('Deploy Azure SQL for the Designer (processes, agents, contacts). Without it the Designer runs from the app\'s data share.')
param deploySql bool = true

@description('Deploy an Azure Bot (F0) with a Microsoft Teams channel, run by the app\'s managed identity.')
param enableTeams bool = false

@description('Client ID of a Microsoft Entra app registration for sign-in in front of the console (Container Apps authentication). Empty: no sign-in in front of the app.')
param authClientId string = ''

@secure()
@description('Client secret of that app registration. Optional: without it, sign-in uses ID tokens only.')
param authClientSecret string = ''

@description('Tenant of that app registration. Empty: the deployment\'s tenant.')
param authTenantId string = ''

@description('With sign-in in front of the console: true lets anyone with the link in without signing in (a demo shared with colleagues; keep ACCESS_REQUIRE_SIGN_IN off). Sign-in stays available, and the booth leads still need it.')
param authOpenAccess bool = false

@description('Settings of the integrations connected after provisioning (Dynamics 365, Fabric, Microsoft 365, Infobip): set them with azd env set and provision again.')
param integrations object = {}

@secure()
@description('Infobip API key, for WhatsApp and for texts to countries the ACS number can\'t reach. Optional.')
param infobipApiKey string = ''

@secure()
@description('Token Infobip adds to its webhook calls, checked before a message is read. Optional.')
param infobipWebhookToken string = ''

@secure()
@description('Microsoft Agent 365: each agent blueprint\'s client secret (JSON, or base64:<JSON>), from scripts/agent365-connect.ps1. Optional.')
param agent365Secrets string = ''

@allowed(['Development', 'Launch', 'Full'])
@description('Size of the resources: Development (the default for azd: Consumption, Search Basic, serverless SQL, no backup), or the production sizes Launch and Full that the deployment kit uses (infra/app.bicep describes them).')
param sizing string = 'Development'

var tags = { 'azd-env-name': environmentName, solution: 'qnbn-ai-workforce' }

resource rg 'Microsoft.Resources/resourceGroups@2024-11-01' = {
  name: empty(resourceGroupName) ? 'rg-${environmentName}' : resourceGroupName
  location: location
  tags: tags
}

module app 'app.bicep' = {
  name: take('frontier-workforce-${environmentName}', 64)
  scope: rg
  params: {
    environmentName: environmentName
    location: location
    aiLocation: aiLocation
    keyVaultName: keyVaultName
    tags: tags
    principalId: principalId
    principalType: principalType
    webExists: webExists
    chatModelName: chatModelName
    chatModelVersion: chatModelVersion
    chatModelCapacity: chatModelCapacity
    embeddingModelName: embeddingModelName
    embeddingModelVersion: embeddingModelVersion
    embeddingModelCapacity: embeddingModelCapacity
    modelDeploymentType: modelDeploymentType
    voiceModel: voiceModel
    communicationDataLocation: communicationDataLocation
    acsCallerId: acsCallerId
    deploySql: deploySql
    enableTeams: enableTeams
    authClientId: authClientId
    authClientSecret: authClientSecret
    authTenantId: authTenantId
    authOpenAccess: authOpenAccess
    integrations: integrations
    infobipApiKey: infobipApiKey
    infobipWebhookToken: infobipWebhookToken
    agent365Secrets: agent365Secrets
    sizing: sizing
  }
}

// Upper-case outputs become azd environment values: `azd env get-values` gives a .env for the setup scripts.
output AZURE_RESOURCE_GROUP string = rg.name
output AZURE_LOCATION string = location
output AZURE_TENANT_ID string = tenant().tenantId
output AZURE_CONTAINER_REGISTRY_ENDPOINT string = app.outputs.AZURE_CONTAINER_REGISTRY_ENDPOINT
output AZURE_CONTAINER_REGISTRY_NAME string = app.outputs.AZURE_CONTAINER_REGISTRY_NAME
output AZURE_CONTAINER_ENVIRONMENT_NAME string = app.outputs.AZURE_CONTAINER_ENVIRONMENT_NAME
output SERVICE_WEB_NAME string = app.outputs.SERVICE_WEB_NAME
output SERVICE_WEB_URI string = app.outputs.SERVICE_WEB_URI
output WEB_URL string = app.outputs.SERVICE_WEB_URI
output MANAGED_IDENTITY_NAME string = app.outputs.MANAGED_IDENTITY_NAME
output MANAGED_IDENTITY_CLIENT_ID string = app.outputs.MANAGED_IDENTITY_CLIENT_ID
output ACS_ENDPOINT string = app.outputs.ACS_ENDPOINT
output ACS_RESOURCE_NAME string = app.outputs.ACS_RESOURCE_NAME
output EMAIL_SENDER string = app.outputs.EMAIL_SENDER
output VOICELIVE_ENDPOINT string = app.outputs.VOICELIVE_ENDPOINT
output VOICELIVE_MODEL string = app.outputs.VOICELIVE_MODEL
output CHAT_DEPLOYMENT string = app.outputs.CHAT_DEPLOYMENT
output EMBEDDING_ENDPOINT string = app.outputs.EMBEDDING_ENDPOINT
output EMBEDDING_DEPLOYMENT string = app.outputs.EMBEDDING_DEPLOYMENT
output DOCINTEL_ENDPOINT string = app.outputs.DOCINTEL_ENDPOINT
output SEARCH_ENDPOINT string = app.outputs.SEARCH_ENDPOINT
output SEARCH_INDEX string = app.outputs.SEARCH_INDEX
output SQL_SERVER string = app.outputs.SQL_SERVER
output SQL_DATABASE string = app.outputs.SQL_DATABASE
output TEAMS_BOT_NAME string = app.outputs.TEAMS_BOT_NAME
output AZURE_MAPS_CLIENT_ID string = app.outputs.AZURE_MAPS_CLIENT_ID
