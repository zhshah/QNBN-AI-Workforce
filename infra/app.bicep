// AI Workforce: every Azure resource the app runs on, in one resource group.
// infra/main.bicep calls it for `azd up`; scripts/deploy-enterprise.ps1 deploys it into an existing resource group with
// private endpoints, an existing virtual network and the hub's private DNS zones. Built from Azure Verified Modules.
//
// One container on Azure Container Apps with its own user-assigned managed identity; Azure AI Services (Voice Live,
// Azure OpenAI, Document Intelligence), Azure AI Search, Azure Communication Services (calls, SMS, WhatsApp, email)
// with Event Grid, Azure SQL, storage for the app's data share and event queues, and an optional Microsoft Teams bot.
// No keys: every service is reached with the managed identity and a role. Optionally a Key Vault for the keys set in
// the app, a private Premium registry, and the Azure Monitor alert rules Admin › Monitoring & alerts lists.
// sizing picks the size: Production (two dedicated D16 nodes across availability zones, Azure SQL Business Critical with
// 8 vCores, zone-redundant, AI Search S1 with three replicas, a 1 TiB Premium SSD data share with vaulted Azure Backup, a
// year of logs, and with fabricCapacity a Microsoft Fabric F16 capacity), or Development for `azd up`. The models can come
// from an existing Azure OpenAI or Foundry resource (existingAiEndpoint), for example one with provisioned throughput.
// infra/front-door.bicep publishes the callback paths through Azure Front Door afterwards (Deployment/README.md).
targetScope = 'resourceGroup'

metadata description = 'AI Workforce: the Azure resources of one deployment, public or behind private endpoints.'

@minLength(1)
@maxLength(64)
@description('Name of the deployment (the azd environment), used in generated resource names.')
param environmentName string

@description('Region of every regional resource. It must offer Azure AI Voice Live and the chat model, for example swedencentral or eastus2, unless aiLocation names another region for Azure AI Services.')
param location string = resourceGroup().location

@description('Region of the Azure AI Services account and its model deployments (Voice Live\'s realtime models, the chat and embeddings models). Empty: the same as location. With private endpoints, the account\'s endpoint stays in the VNet\'s region; for example the app in westeurope and AI Services in swedencentral.')
param aiLocation string = ''

@description('Region of Azure AI Search. Empty: the same as location. With private endpoints, its endpoint stays in the VNet\'s region: for a region whose capacity can\'t provide the service at the time, for example swedencentral next to a westeurope app.')
param searchLocation string = ''

@description('Region of the Azure SQL server and its database. Empty: the same as location. With private endpoints, its endpoint stays in the VNet\'s region: for a subscription the main region doesn\'t let create Azure SQL, for example swedencentral next to a westeurope app.')
param sqlLocation string = ''

@description('Tags of every resource.')
param tags object = {}

@description('Names to use instead of the generated ones, for a naming convention: any of identity, logs, registry, storage (the event queues), files (the data share\'s Premium account), ai, search, sql, communication, email, events, containerEnv, app, bot, maps, keyVault, backupVault, fabric, actionGroup, and alertPrefix (the start of every alert rule\'s name, alr-<environment> by default).')
param resourceNames object = {}

@description('Object ID of the person or pipeline deploying. It gets the app\'s AI and search data roles, so the app can also run on that person\'s machine. Empty: none.')
param principalId string = ''

@allowed(['User', 'ServicePrincipal'])
@description('Kind of principal in principalId.')
param principalType string = 'User'

@description('True once the app has been deployed: provisioning again keeps the image already running.')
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

@description('An existing Azure OpenAI or Azure AI Foundry resource whose model deployments the agents use instead of new ones, for example deployments with provisioned throughput (PTU): its endpoint (https://<name>.openai.azure.com/ or https://<name>.cognitiveservices.azure.com/). The app\'s identity needs Cognitive Services OpenAI User on that resource (scripts/deploy-enterprise.ps1 assigns it), and must reach its endpoint (a private endpoint the network resolves). Voice Live and Document Intelligence stay on this deployment\'s AI Services account. Empty: the models are deployed in that account.')
param existingAiEndpoint string = ''

@description('With existingAiEndpoint: the name of its chat model deployment, which the agents chat and reason with.')
param existingChatDeployment string = ''

@description('With existingAiEndpoint: the name of its embeddings deployment (text-embedding-3-small or text-embedding-ada-002: the knowledge index has 1536 dimensions). Empty: the embeddings model is deployed in this deployment\'s AI Services account.')
param existingEmbeddingDeployment string = ''

@description('Where Communication Services and its email service keep data at rest, for example Europe, United States or UAE.')
param communicationDataLocation string = 'Europe'

@description('The hotel\'s phone number in E.164 format (+...), bought for the Communication Services resource after the first deployment. Empty: calls and texts are off.')
param acsCallerId string = ''

@description('Deploy Azure SQL for the Designer (processes, agents, contacts). Without it the Designer runs from the app\'s data share.')
param deploySql bool = true

@description('Deploy Azure Maps (keyless) for the network twin of the Telecommunications edition.')
param deployMaps bool = true

@description('Where the Azure Maps account lives (westeurope, northeurope, eastus, westus2 or westcentralus).')
param mapsLocation string = 'westeurope'

@description('Deploy an Azure Bot (F0) with the Microsoft Teams channel, run by the app\'s managed identity.')
param enableTeams bool = false

@description('Name people see for the Microsoft Teams bot, for example Contoso AI Workforce. Empty: the bot module\'s default.')
param botDisplayName string = ''

@description('The industry edition a brand-new deployment starts in (INDUSTRY_EDITION): hospitality, telecom, banking, healthcare, retail, oilgas, energy, media, construction, aviation or manufacturing. The app honours it only while its data share is new. Empty: the app\'s default.')
param industryEdition string = ''

@description('Client ID of a Microsoft Entra app registration for sign-in in front of the console. Empty: no sign-in in front of the app.')
param authClientId string = ''

@secure()
@description('Client secret of that app registration. Optional.')
param authClientSecret string = ''

@description('Tenant of that app registration. Empty: the deployment\'s tenant.')
param authTenantId string = ''

@description('With sign-in: true lets anyone with the link in without signing in (sign-in stays available; the booth leads still need it).')
param authOpenAccess bool = false

@description('Settings of the integrations connected after provisioning (Dynamics 365, Fabric, Microsoft 365, Infobip); each is optional.')
param integrations integrationsType = {}

@secure()
@description('Infobip API key, for WhatsApp and for texts to countries the ACS number can\'t reach. Optional.')
param infobipApiKey string = ''

@secure()
@description('Token Infobip adds to its webhook calls, checked before a message is read. Optional.')
param infobipWebhookToken string = ''

@secure()
@description('Microsoft Agent 365: each agent blueprint\'s client secret ({"<blueprint ID>":"<secret>"} JSON, or base64:<JSON>), from scripts/agent365-connect.ps1. Optional.')
param agent365Secrets string = ''

@description('Resource ID of an existing Log Analytics workspace, for example the organisation\'s central one. Empty: one is created.')
param logAnalyticsWorkspaceId string = ''

@description('Private networking. Empty (the default): public endpoints secured by Microsoft Entra ID.')
param network networkType = {}

@description('Host name the app is published on when it is not its Container Apps address, for example concierge.contoso.com behind Application Gateway or Front Door (bound to the app as a custom domain). Communication Services, Infobip and Teams call it back there.')
param publicHostName string = ''

@description('Host name services outside the network call the app back on, when it differs from the one people use: Azure Front Door\'s own address (<endpoint>-<hash>.<zone>.azurefd.net) while the console keeps its private Container Apps address. Communication Services, Microsoft Teams, Infobip, monitoring tools, partners and the parties of a case reach the app there; the Teams bot\'s messaging endpoint uses it. Empty: the same as the public host name.')
param callbackHostName string = ''

@description('An existing Key Vault in this resource group that keeps the keys Global Administrators set in the app (Infobip, Messaging Connect, a Teams bot, connections, webhooks): the app\'s identity gets Key Vault Secrets Officer on it. With createKeyVault, the name of the vault to create. Empty: keys come from the deployment only, until a vault is connected in Admin › Data & storage (or, with createKeyVault, kv-<token>).')
param keyVaultName string = ''

@description('Create that Key Vault here: Standard, RBAC authorization, soft delete and purge protection (90 days), and with private networking a private endpoint and public network access off. False: keyVaultName names an existing vault, or none.')
param createKeyVault bool = false

@description('Create the Azure Monitor alert rules Admin › Monitoring & alerts lists: the container app\'s CPU, memory, restarts and server errors, the data share and queues, the Designer database, AI Search throttling, dropped events, Resource Health and Service Health.')
param deployAlerts bool = true

@description('Email addresses the alert rules notify through one action group. Empty: no action group (the rules still fire, in Azure Monitor and in the console).')
param alertEmails array = []

@description('With deployAlerts: also alert on Azure service incidents in this subscription (Service Health). Creating it needs read access to the subscription.')
param serviceHealthAlert bool = true

@allowed(['Production', 'Development'])
@description('Size of the resources. Production: Container Apps on two dedicated D16 nodes (16 vCPU, 64 GiB each) in a zone-redundant environment (with a VNet), the app at 8 vCPU and 32 GiB; Azure SQL Business Critical (Gen5) with 8 vCores, zone-redundant, its backups on zone-redundant storage, restorable for 35 days and kept weekly for 12 weeks and monthly for 12 months; AI Search S1 with three replicas; the data share on a 1 TiB Premium SSD (ZRS) with daily vaulted Azure Backup; zone-redundant queues; a year of logs; an S1 Teams bot. Development, the small size `azd up` uses: Consumption, Search Basic, serverless SQL, a Standard share, no backup.')
param sizing string = 'Production'

@description('Create a Microsoft Fabric capacity for the app\'s analytics (F16 with Production, F2 with Development), administered by fabricAdmins. False: none (Fabric is connected later in Admin, on a capacity the organisation already has).')
param fabricCapacity bool = false

@description('Region of the Fabric capacity, where its quota is. Empty: the same as location.')
param fabricLocation string = ''

@description('Administrators of the Fabric capacity: sign-in names (name@domain) or service principals\' object IDs. Required with fabricCapacity.')
param fabricAdmins array = []

@description('Settings of the integrations connected after provisioning; each is optional.')
type integrationsType = {
  d365SalesUrl: string?
  d365ServiceUrl: string?
  d365ContactCenterUrl: string?
  fabricQueryUri: string?
  fabricDatabase: string?
  fabricWorkspaceId: string?
  // The Telecommunications edition's own KQL database (NetworkOps) in the same Eventhouse, and its item ID.
  fabricDatabaseTelecom: string?
  fabricDatabaseIdTelecom: string?
  m365Mailbox: string?
  demoInbox: string?
  @description('Where booth visitors\' details (the QR code\'s form) are emailed: never shown in the app.')
  leadNotifyEmail: string?
  demoGuestPhone: string?
  whatsappProvider: string?
  whatsappNumber: string?
  infobipBaseUrl: string?
  infobipWhatsAppSender: string?
  infobipSmsSender: string?
  accessRequireSignIn: string?
  @description('A new deployment\'s first administrators (account names or object IDs, comma-separated): they act as Global Administrators while nobody is assigned the role, so the organisation can set its own roles up.')
  accessAdmins: string?
  @description('\'off\' for a customer\'s own deployment: no booth visitor page, network simulator or autopilot (a Global Administrator can turn them on in Admin › Platform). Empty: on.')
  demoTools: string?
  @description('Microsoft 365 Copilot and Copilot Studio sign people in: the Entra app (client ID) that secures the MCP server.')
  copilotEntraClientId: string?
  @description('More token audiences for it, comma-separated: the Application ID URI of the Teams developer portal\'s Entra SSO registration.')
  copilotEntraAudiences: string?
  @description('The organisations (tenant IDs, comma-separated) whose people may sign in through Microsoft 365 Copilot, when it is licensed in another tenant than the app\'s; default: the app\'s own tenant only.')
  copilotEntraAllowedTenants: string?
  @description('The role people of those other organisations get while Access management gives them none: a role ID or name (e.g. auditor); global-admin gives them full control, for a demonstration only.')
  copilotExternalDefaultRole: string?
  @description('Microsoft Agent 365: the tenant the agents are registered in; they act only while its Microsoft Entra issues their agent identities a token.')
  agent365TenantId: string?
  @description('Microsoft Agent 365: the edition and each agent\'s blueprint and agent identity (JSON, or base64:<JSON>), from scripts/agent365-connect.ps1.')
  agent365Agents: string?
  @description('Where the organisation keeps the app\'s source code, for example https://github.com/contoso/ai-workforce: the console\'s Deployment page links to it.')
  sourceRepositoryUrl: string?
}

@description('Private networking of an enterprise deployment.')
type networkType = {
  @description('Dedicated subnet the Container Apps environment is injected into, delegated to Microsoft.App/environments (/27 or larger).')
  infrastructureSubnetId: string?
  @description('True: the app gets a private IP only. Publish its public routes (ACS, Infobip and Teams callbacks) through Application Gateway or Front Door.')
  internalIngress: bool?
  @description('Subnet for the private endpoints of the AI, search, storage and SQL services.')
  privateEndpointSubnetId: string?
  @description('Private DNS zone resource IDs by zone name, usually in the hub subscription, for example { "privatelink.search.windows.net": "/subscriptions/.../privateDnsZones/privatelink.search.windows.net" }.')
  privateDnsZoneIds: object?
  @description('Turn public network access off on those services once their private endpoints exist (default true).')
  disablePublicNetworkAccess: bool?
  @description('With private endpoints: a Premium registry with its own private endpoint (privatelink.azurecr.io), its public network access off with disablePublicNetworkAccess; images are then built and pushed from inside the network. Default false: a Basic registry, public.')
  privateRegistry: bool?
}

var resourceToken = toLower(uniqueString(subscription().id, environmentName, location))
// Azure SQL and AI Search in another region get names of their own there: a name a region refused (a subscription limit,
// its capacity) can stay reserved in that region for a while, so moving to another one never reuses it.
var searchRegion = empty(searchLocation) ? location : searchLocation
var sqlRegion = empty(sqlLocation) ? location : sqlLocation
var searchToken = toLower(searchRegion) == toLower(location) ? resourceToken : toLower(uniqueString(subscription().id, environmentName, searchRegion))
var sqlToken = toLower(sqlRegion) == toLower(location) ? resourceToken : toLower(uniqueString(subscription().id, environmentName, sqlRegion))
// Alert rules are named alr-<environment>-<rule>, as in the live deployment.
var alertEnvironment = toLower(replace(replace(replace(environmentName, ' ', '-'), '_', '-'), '.', '-'))
var names = union(
  {
    identity: 'id-${resourceToken}'
    logs: 'log-${resourceToken}'
    registry: 'cr${resourceToken}'
    storage: 'st${resourceToken}'
    ai: 'ais-${resourceToken}'
    search: 'srch-${searchToken}'
    sql: 'sql-${sqlToken}'
    communication: 'acs-${resourceToken}'
    email: 'ecs-${resourceToken}'
    events: 'evgt-${resourceToken}'
    containerEnv: 'cae-${resourceToken}'
    app: 'ca-web-${resourceToken}'
    bot: 'bot-${resourceToken}'
    maps: 'map-${resourceToken}'
    keyVault: 'kv-${resourceToken}'
    actionGroup: 'ag-${resourceToken}'
    alertPrefix: 'alr-${alertEnvironment}'
    files: 'stf${resourceToken}'
    backupVault: 'rsv-${resourceToken}'
    fabric: 'fab${resourceToken}'
  },
  resourceNames
)

// What each size deploys. Production is the size agreed for go-live; Development the small size of `azd up`. The app is
// one Node.js process with its state on the data share, so it runs as one replica: the second D16 node, in another zone,
// takes it over when a node or a zone fails, and hosts a new revision while it starts.
var sizes = {
  Production: {
    workloadProfile: 'D16'
    workloadNodes: 2
    zoneRedundant: true
    cpu: '8.0'
    memory: '32.0Gi'
    searchSku: 'standard'
    searchReplicas: 3
    sqlSku: { name: 'BC_Gen5', tier: 'BusinessCritical', family: 'Gen5', capacity: 8 }
    sqlZoneRedundant: true
    premiumFiles: true
    shareGiB: 1024
    backup: true
    queueSku: 'Standard_ZRS'
    logRetentionDays: 365
    fabricSku: 'F16'
    botSku: 'S1'
  }
  Development: {
    workloadProfile: 'Consumption'
    workloadNodes: 0
    zoneRedundant: false
    cpu: '1.0'
    memory: '2.0Gi'
    searchSku: 'basic'
    searchReplicas: 1
    sqlSku: { name: 'GP_S_Gen5', tier: 'GeneralPurpose', family: 'Gen5', capacity: 1 }
    sqlZoneRedundant: false
    premiumFiles: false
    shareGiB: 100
    backup: false
    queueSku: 'Standard_LRS'
    logRetentionDays: 30
    fabricSku: 'F2'
    botSku: 'F0'
  }
}
var size = sizes[sizing]
var dataShare = 'app-data'
var designerDatabase = 'designer'
var searchIndex = 'hotel-concierge'
var queues = {
  calls: 'incoming-calls'
  sms: 'sms-events'
  whatsapp: 'whatsapp-events'
  email: 'email-events'
}
// Built-in roles, by ID.
var roles = {
  cognitiveServicesUser: 'a97b65f3-24c7-4388-baec-2e87135dc908'
  cognitiveServicesOpenAIUser: '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
  searchIndexDataContributor: '8ebe5a00-799e-43f5-93ac-243d3dce84a7'
  searchServiceContributor: '7ca78c08-252a-4471-8644-bb5ff32d4ba0'
  storageQueueDataMessageProcessor: '8a0f0c08-91a1-4084-bc3d-661d67233fed'
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
  monitoringReader: '43d0d8ad-25c7-4714-9337-8ba259a9fe05'
  costManagementReader: '72fafb9e-0641-4937-9268-a91bfd8191a3'
  keyVaultSecretsOfficer: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
}

// ---- private networking (enterprise deployments) ----

var peSubnetId = network.?privateEndpointSubnetId ?? ''
var usePrivateEndpoints = !empty(peSubnetId)
var lockDown = usePrivateEndpoints && (network.?disablePublicNetworkAccess ?? true)
var infrastructureSubnetId = network.?infrastructureSubnetId ?? ''
var internalIngress = !empty(infrastructureSubnetId) && (network.?internalIngress ?? false)
// A Premium registry on a private endpoint (only with private endpoints); otherwise the Basic, public registry.
var privateRegistry = usePrivateEndpoints && (network.?privateRegistry ?? false)
var zoneIds = any(network.?privateDnsZoneIds ?? {})
var zone = {
  cognitiveServices: 'privatelink.cognitiveservices.azure.com'
  openai: 'privatelink.openai.azure.com'
  aiServices: 'privatelink.services.ai.azure.com'
  search: 'privatelink.search.windows.net'
  file: 'privatelink.file.${environment().suffixes.storage}'
  queue: 'privatelink.queue.${environment().suffixes.storage}'
  sql: 'privatelink${environment().suffixes.sqlServerHostname}'
  vault: 'privatelink.vaultcore.azure.net'
  registry: 'privatelink${environment().suffixes.acrLoginServer}'
}
// The zones each private endpoint registers in (only those the deployment was given).
var zoneConfigs = {
  ai: map(filter([zone.cognitiveServices, zone.openai, zone.aiServices], z => contains(zoneIds, z)), z => { privateDnsZoneResourceId: zoneIds[z] })
  search: map(filter([zone.search], z => contains(zoneIds, z)), z => { privateDnsZoneResourceId: zoneIds[z] })
  file: map(filter([zone.file], z => contains(zoneIds, z)), z => { privateDnsZoneResourceId: zoneIds[z] })
  queue: map(filter([zone.queue], z => contains(zoneIds, z)), z => { privateDnsZoneResourceId: zoneIds[z] })
  sql: map(filter([zone.sql], z => contains(zoneIds, z)), z => { privateDnsZoneResourceId: zoneIds[z] })
  vault: map(filter([zone.vault], z => contains(zoneIds, z)), z => { privateDnsZoneResourceId: zoneIds[z] })
  registry: map(filter([zone.registry], z => contains(zoneIds, z)), z => { privateDnsZoneResourceId: zoneIds[z] })
}
var dnsGroup = {
  ai: empty(zoneConfigs.ai) ? null : { privateDnsZoneGroupConfigs: zoneConfigs.ai }
  search: empty(zoneConfigs.search) ? null : { privateDnsZoneGroupConfigs: zoneConfigs.search }
  file: empty(zoneConfigs.file) ? null : { privateDnsZoneGroupConfigs: zoneConfigs.file }
  queue: empty(zoneConfigs.queue) ? null : { privateDnsZoneGroupConfigs: zoneConfigs.queue }
  sql: empty(zoneConfigs.sql) ? null : { privateDnsZoneGroupConfigs: zoneConfigs.sql }
  vault: empty(zoneConfigs.vault) ? null : { privateDnsZoneGroupConfigs: zoneConfigs.vault }
  registry: empty(zoneConfigs.registry) ? null : { privateDnsZoneGroupConfigs: zoneConfigs.registry }
}

// ---- identity and monitoring ----

module identity 'br/public:avm/res/managed-identity/user-assigned-identity:0.6.0' = {
  params: {
    name: names.identity
    location: location
    tags: tags
  }
}

// Admin › Monitoring & alerts (server/system-health.js): the app finds its own resources (Azure Resource Graph) and
// reads their health and metrics. Monitoring Reader on this resource group only: it reads, it never changes anything.
resource monitoringReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, names.identity, roles.monitoringReader)
  properties: {
    principalId: identity.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.monitoringReader)
  }
}

// Admin › AI control center (server/ai-azure.js): what Azure billed for the AI resources this month, beside the app's
// own estimate. Cost Management Reader on this resource group only: it reads costs, it changes nothing.
resource costManagementReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, names.identity, roles.costManagementReader)
  properties: {
    principalId: identity.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.costManagementReader)
  }
}

module logs 'br/public:avm/res/operational-insights/workspace:0.16.1' = if (empty(logAnalyticsWorkspaceId)) {
  params: {
    name: names.logs
    location: location
    tags: tags
    dataRetention: size.logRetentionDays
  }
}

var workspaceId = empty(logAnalyticsWorkspaceId) ? logs!.outputs.resourceId : logAnalyticsWorkspaceId

// ---- data: the app's file share, event queues and the Designer database ----

// The event queues (and, with the Development size only, the data share). Zone-redundant in production.
module storage 'br/public:avm/res/storage/storage-account:0.33.1' = {
  params: {
    name: names.storage
    location: location
    tags: tags
    kind: 'StorageV2'
    skuName: size.queueSku
    // Azure Files mounts in Container Apps use the account key (SMB); every other access is through Microsoft Entra ID.
    allowSharedKeyAccess: true
    allowBlobPublicAccess: false
    minimumTlsVersion: 'TLS1_2'
    // Event Grid delivers to the queues as a trusted Microsoft service with its own identity, so the firewall stays on
    // in private deployments (default action Deny) while the app reaches the share and queues over private endpoints.
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      bypass: 'AzureServices'
      defaultAction: lockDown ? 'Deny' : 'Allow'
    }
    privateEndpoints: usePrivateEndpoints
      ? concat(
          size.premiumFiles ? [] : [{ name: 'pe-${names.storage}-file', service: 'file', subnetResourceId: peSubnetId, privateDnsZoneGroup: dnsGroup.?file }],
          [{ name: 'pe-${names.storage}-queue', service: 'queue', subnetResourceId: peSubnetId, privateDnsZoneGroup: dnsGroup.?queue }]
        )
      : []
    fileServices: size.premiumFiles
      ? {}
      : {
          shares: [
            { name: dataShare, shareQuota: size.shareGiB }
          ]
        }
    queueServices: {
      queues: [
        { name: queues.calls }
        { name: queues.sms }
        { name: queues.whatsapp }
        { name: queues.email }
      ]
    }
    roleAssignments: [
      {
        principalId: identity.outputs.principalId
        principalType: 'ServicePrincipal'
        roleDefinitionIdOrName: roles.storageQueueDataMessageProcessor
      }
    ]
  }
}

// Production: the data share on Premium SSD (zone-redundant) in a file storage account of its own. Azure Backup reaches it
// as a trusted Microsoft service, so the firewall stays on (default action Deny) with the app on its private endpoint.
module files 'br/public:avm/res/storage/storage-account:0.33.1' = if (size.premiumFiles) {
  params: {
    name: names.files
    location: location
    tags: tags
    kind: 'FileStorage'
    skuName: 'Premium_ZRS'
    allowSharedKeyAccess: true
    allowBlobPublicAccess: false
    minimumTlsVersion: 'TLS1_2'
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      bypass: 'AzureServices'
      defaultAction: lockDown ? 'Deny' : 'Allow'
    }
    privateEndpoints: usePrivateEndpoints
      ? [{ name: 'pe-${names.files}-file', service: 'file', subnetResourceId: peSubnetId, privateDnsZoneGroup: dnsGroup.?file }]
      : []
    fileServices: {
      shares: [
        { name: dataShare, shareQuota: size.shareGiB, enabledProtocols: 'SMB' }
      ]
    }
  }
}

// The account that holds the data share.
var dataAccountName = size.premiumFiles ? files!.outputs.name : storage.outputs.name
var dataAccountId = size.premiumFiles ? files!.outputs.resourceId : storage.outputs.resourceId

module sql 'br/public:avm/res/sql/server:0.22.1' = if (deploySql) {
  params: {
    name: names.sql
    location: sqlRegion
    tags: tags
    // Microsoft Entra authentication only: the app's managed identity administers its database (it creates its tables).
    // For an application (a managed identity is one), Azure SQL identifies the admin by its client ID, not its object ID.
    administrators: {
      administratorType: 'ActiveDirectory'
      azureADOnlyAuthentication: true
      login: names.identity
      principalType: 'Application'
      sid: identity.outputs.clientId
      tenantId: tenant().tenantId
    }
    minimalTlsVersion: '1.2'
    publicNetworkAccess: lockDown ? 'Disabled' : 'Enabled'
    firewallRules: lockDown ? [] : [{ name: 'AllowAllWindowsAzureIps', startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0' }]
    privateEndpoints: usePrivateEndpoints
      ? [{ name: 'pe-${names.sql}', service: 'sqlServer', subnetResourceId: peSubnetId, privateDnsZoneGroup: dnsGroup.?sql }]
      : []
    databases: [
      size.sqlSku.name == 'GP_S_Gen5'
        ? {
            name: designerDatabase
            availabilityZone: -1
            sku: size.sqlSku
            autoPauseDelay: 60
            minCapacity: '0.5'
            maxSizeBytes: 34359738368
            zoneRedundant: false
          }
        : {
            // Business Critical: always on, on local SSDs with three built-in replicas (one of them readable), spread across
            // availability zones at no extra cost. Backups on zone-redundant storage: restorable to any point of the last
            // 35 days, and weekly and monthly copies kept 12 weeks and 12 months (the audit log's history).
            name: designerDatabase
            availabilityZone: -1
            sku: size.sqlSku
            maxSizeBytes: 34359738368
            zoneRedundant: size.sqlZoneRedundant
            licenseType: 'LicenseIncluded'
            requestedBackupStorageRedundancy: 'Zone'
            backupShortTermRetentionPolicy: { retentionDays: 35, diffBackupIntervalInHours: 12 }
            backupLongTermRetentionPolicy: { weeklyRetention: 'P12W', monthlyRetention: 'P12M' }
          }
    ]
  }
}

// ---- AI: Voice Live, Azure OpenAI and Document Intelligence in one AI Services account; AI Search for knowledge ----

var developerAiRoles = empty(principalId)
  ? []
  : [
      { principalId: principalId, principalType: principalType, roleDefinitionIdOrName: roles.cognitiveServicesUser }
      { principalId: principalId, principalType: principalType, roleDefinitionIdOrName: roles.cognitiveServicesOpenAIUser }
    ]

// The models can come from an existing Azure OpenAI or Foundry resource (for example provisioned throughput bought
// apart): then only what it doesn't serve is deployed here. Voice Live and Document Intelligence always use this account.
var useExistingAi = !empty(existingAiEndpoint)
var useExistingEmbeddings = useExistingAi && !empty(existingEmbeddingDeployment)
var modelDeployments = concat(
  useExistingAi
    ? []
    : [
        {
          name: chatModelName
          model: union({ format: 'OpenAI', name: chatModelName }, empty(chatModelVersion) ? {} : { version: chatModelVersion })
          sku: { name: modelDeploymentType, capacity: chatModelCapacity }
        }
      ],
  useExistingEmbeddings
    ? []
    : [
        {
          name: embeddingModelName
          model: union({ format: 'OpenAI', name: embeddingModelName }, empty(embeddingModelVersion) ? {} : { version: embeddingModelVersion })
          sku: { name: modelDeploymentType, capacity: embeddingModelCapacity }
        }
      ]
)

module ai 'br/public:avm/res/cognitive-services/account:0.19.1' = {
  params: {
    name: names.ai
    location: empty(aiLocation) ? location : aiLocation
    tags: tags
    kind: 'AIServices'
    sku: 'S0'
    customSubDomainName: names.ai
    disableLocalAuth: true
    publicNetworkAccess: lockDown ? 'Disabled' : 'Enabled'
    restrictOutboundNetworkAccess: false
    privateEndpoints: usePrivateEndpoints
      ? [{ name: 'pe-${names.ai}', service: 'account', subnetResourceId: peSubnetId, privateDnsZoneGroup: dnsGroup.?ai }]
      : []
    deployments: modelDeployments
    roleAssignments: concat(
      [
        { principalId: identity.outputs.principalId, principalType: 'ServicePrincipal', roleDefinitionIdOrName: roles.cognitiveServicesUser }
        { principalId: identity.outputs.principalId, principalType: 'ServicePrincipal', roleDefinitionIdOrName: roles.cognitiveServicesOpenAIUser }
      ],
      developerAiRoles
    )
  }
}

var chatEndpoint = useExistingAi ? existingAiEndpoint : ai.outputs.endpoint
var chatDeploymentName = useExistingAi ? existingChatDeployment : chatModelName
var embeddingEndpoint = useExistingEmbeddings ? existingAiEndpoint : ai.outputs.endpoint
var embeddingDeploymentName = useExistingEmbeddings ? existingEmbeddingDeployment : embeddingModelName

var developerSearchRoles = empty(principalId)
  ? []
  : [
      { principalId: principalId, principalType: principalType, roleDefinitionIdOrName: roles.searchIndexDataContributor }
      { principalId: principalId, principalType: principalType, roleDefinitionIdOrName: roles.searchServiceContributor }
    ]

module search 'br/public:avm/res/search/search-service:0.13.0' = {
  params: {
    name: names.search
    location: searchRegion
    tags: tags
    sku: size.searchSku
    // Three replicas: the 99.9% availability SLA for queries and for indexing.
    replicaCount: size.searchReplicas
    partitionCount: 1
    disableLocalAuth: true
    semanticSearch: 'disabled'
    publicNetworkAccess: lockDown ? 'Disabled' : 'Enabled'
    privateEndpoints: usePrivateEndpoints
      ? [{ name: 'pe-${names.search}', service: 'searchService', subnetResourceId: peSubnetId, privateDnsZoneGroup: dnsGroup.?search }]
      : []
    roleAssignments: concat(
      [
        { principalId: identity.outputs.principalId, principalType: 'ServicePrincipal', roleDefinitionIdOrName: roles.searchIndexDataContributor }
        { principalId: identity.outputs.principalId, principalType: 'ServicePrincipal', roleDefinitionIdOrName: roles.searchServiceContributor }
      ],
      developerSearchRoles
    )
  }
}

// ---- communications: calls, SMS, WhatsApp and email; incoming events reach the app through Event Grid queues ----

module email 'br/public:avm/res/communication/email-service:0.4.5' = {
  params: {
    name: names.email
    location: 'global'
    tags: tags
    dataLocation: communicationDataLocation
    domains: [
      { name: 'AzureManagedDomain', domainManagement: 'AzureManaged', userEngagementTracking: 'Disabled' }
    ]
  }
}

module communication 'br/public:avm/res/communication/communication-service:0.6.0' = {
  params: {
    name: names.communication
    location: 'global'
    tags: tags
    dataLocation: communicationDataLocation
    linkedDomains: [email.outputs.domainResourceIds[0]]
    roleAssignments: [
      // Call Automation, SMS, email and Advanced Messaging; a custom role with only these data actions is the production target.
      { principalId: identity.outputs.principalId, principalType: 'ServicePrincipal', roleDefinitionIdOrName: roles.contributor }
    ]
  }
}

// The resource's immutable ID is the audience of the tokens ACS signs its callbacks and media streams with.
resource communicationService 'Microsoft.Communication/communicationServices@2025-05-01' existing = {
  name: names.communication
  dependsOn: [communication]
}

// The Key Vault Global Administrators keep the integrations' keys in, from Admin (write-only; the app reads them back):
// created here with createKeyVault, or an existing vault in this resource group named keyVaultName.
var keyVaultResourceName = !empty(keyVaultName) ? keyVaultName : (createKeyVault ? names.keyVault : '')
var keyVaultUrl = empty(keyVaultResourceName) ? '' : 'https://${keyVaultResourceName}${environment().suffixes.keyvaultDns}'

module vault 'br/public:avm/res/key-vault/vault:0.15.0' = if (createKeyVault) {
  params: {
    name: keyVaultResourceName
    location: location
    tags: tags
    sku: 'standard'
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    // A deleted vault and its keys stay recoverable for 90 days, and nobody can purge them sooner.
    enablePurgeProtection: true
    // Only the app reads it, with its role: no access for virtual machines, templates or disk encryption.
    enableVaultForDeployment: false
    enableVaultForTemplateDeployment: false
    enableVaultForDiskEncryption: false
    publicNetworkAccess: lockDown ? 'Disabled' : 'Enabled'
    networkAcls: {
      bypass: 'AzureServices'
      defaultAction: lockDown ? 'Deny' : 'Allow'
    }
    privateEndpoints: usePrivateEndpoints
      ? [{ name: 'pe-${keyVaultResourceName}', service: 'vault', subnetResourceId: peSubnetId, privateDnsZoneGroup: dnsGroup.?vault }]
      : []
  }
}

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' existing = if (!empty(keyVaultResourceName)) {
  name: keyVaultResourceName
}

// The same assignment whether the vault is created here or already existed, so switching between the two is idempotent.
resource keyVaultSecretsRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(keyVaultResourceName)) {
  name: guid(resourceGroup().id, keyVaultResourceName, names.identity, roles.keyVaultSecretsOfficer)
  scope: keyVault
  properties: {
    principalId: identity.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsOfficer)
  }
  dependsOn: [vault]
}

module events 'br/public:avm/res/event-grid/system-topic:0.7.0' = {
  params: {
    name: names.events
    location: 'global'
    tags: tags
    source: communication.outputs.resourceId
    topicType: 'Microsoft.Communication.CommunicationServices'
    managedIdentities: { systemAssigned: true }
  }
}

module eventRouting 'modules/event-routing.bicep' = {
  params: {
    systemTopicName: events.outputs.name
    topicPrincipalId: events.outputs.systemAssignedMIPrincipalId!
    storageAccountName: storage.outputs.name
    queues: queues
  }
}

// ---- the app: Container Apps environment with the data share, and the container itself ----

module registry 'br/public:avm/res/container-registry/registry:0.13.1' = {
  params: {
    name: names.registry
    location: location
    tags: tags
    acrSku: privateRegistry ? 'Premium' : 'Basic'
    acrAdminUserEnabled: false
    // Private registry: images are pushed from inside the network and pulled over its private endpoint. The Basic registry
    // gets exactly what it had (the module applies the network rules, export policy and zone redundancy to Premium only).
    publicNetworkAccess: privateRegistry ? (lockDown ? 'Disabled' : 'Enabled') : null
    networkRuleSetDefaultAction: 'Allow'
    // Exporting images to another registry is blocked once the registry is private (Azure allows it only then).
    exportPolicyStatus: privateRegistry && lockDown ? 'disabled' : 'enabled'
    // Registries in regions with availability zones are zone-redundant anyway; Disabled keeps other regions deployable.
    zoneRedundancy: 'Disabled'
    privateEndpoints: privateRegistry
      ? [{ name: 'pe-${names.registry}', service: 'registry', subnetResourceId: peSubnetId, privateDnsZoneGroup: dnsGroup.?registry }]
      : []
  }
}

module containerEnv 'br/public:avm/res/app/managed-environment:0.16.0' = {
  params: {
    name: names.containerEnv
    location: location
    tags: tags
    infrastructureSubnetResourceId: empty(infrastructureSubnetId) ? null : infrastructureSubnetId
    internal: internalIngress
    publicNetworkAccess: internalIngress ? 'Disabled' : 'Enabled'
    // Production: across availability zones (only in a VNet, and only when the environment is created).
    zoneRedundant: size.zoneRedundant && !empty(infrastructureSubnetId)
    // Production: two dedicated D16 nodes (16 vCPU, 64 GiB each), always on, in different zones.
    workloadProfiles: concat(
      [{ name: 'Consumption', workloadProfileType: 'Consumption' }],
      size.workloadProfile == 'Consumption'
        ? []
        : [{ name: size.workloadProfile, workloadProfileType: size.workloadProfile, minimumCount: size.workloadNodes, maximumCount: size.workloadNodes }]
    )
    appLogsConfiguration: { destination: 'azure-monitor' }
    diagnosticSettings: [
      { workspaceResourceId: workspaceId }
    ]
    storages: [
      { name: dataShare, kind: 'SMB', accessMode: 'ReadWrite', storageAccountName: dataAccountName }
    ]
  }
}

var publicHost = empty(publicHostName) ? '${names.app}.${containerEnv.outputs.defaultDomain}' : toLower(publicHostName)
// Where services outside the network call the app back (Front Door's address); people use publicHost.
var callbackHost = empty(callbackHostName) ? publicHost : toLower(callbackHostName)
var queueEndpoint = 'https://${names.storage}.queue.${environment().suffixes.storage}'

// ---- Azure Maps for the network twin (keyless: the app's identity reads the account, the browser gets a token) ----

module maps 'modules/maps.bicep' = if (deployMaps) {
  params: {
    name: names.maps
    location: mapsLocation
    tags: tags
    principalId: identity.outputs.principalId
  }
}

var settings = [
  { name: 'PORT', value: '3000' }
  { name: 'LISTEN_HOST', value: '0.0.0.0' }
  { name: 'AZURE_CLIENT_ID', value: identity.outputs.clientId }
  { name: 'AZURE_TENANT_ID', value: tenant().tenantId }
  { name: 'PUBLIC_HOSTNAME', value: publicHost }
  // Only when services call back on another host than the one people use (empty: PUBLIC_HOSTNAME).
  { name: 'CALLBACK_HOSTNAME', value: empty(callbackHostName) ? '' : toLower(callbackHostName) }
  { name: 'ACS_ENDPOINT', value: 'https://${communication.outputs.endpoint}' }
  { name: 'ACS_IMMUTABLE_ID', value: communicationService.properties.immutableResourceId }
  // Admin › Communications reads the resource's numbers, email domains and events through Azure with it.
  { name: 'ACS_RESOURCE_ID', value: communication.outputs.resourceId }
  { name: 'ACS_CALLER_ID', value: acsCallerId }
  { name: 'INCOMING_CALLS_QUEUE', value: '${queueEndpoint}/${queues.calls}' }
  { name: 'SMS_EVENTS_QUEUE', value: '${queueEndpoint}/${queues.sms}' }
  { name: 'WHATSAPP_EVENTS_QUEUE', value: '${queueEndpoint}/${queues.whatsapp}' }
  { name: 'EMAIL_EVENTS_QUEUE', value: '${queueEndpoint}/${queues.email}' }
  { name: 'EMAIL_SENDER', value: 'DoNotReply@${email.outputs.domainFromSenderDomains[0]}' }
  { name: 'VOICELIVE_ENDPOINT', value: ai.outputs.endpoint }
  { name: 'VOICELIVE_RESOURCE_ID', value: ai.outputs.resourceId }
  { name: 'VOICELIVE_MODEL', value: voiceModel }
  // Only with an existing resource for the models (empty: the chat model is on Voice Live's account).
  { name: 'CHAT_ENDPOINT', value: useExistingAi ? chatEndpoint : '' }
  { name: 'CHAT_DEPLOYMENT', value: chatDeploymentName }
  { name: 'EMBEDDING_ENDPOINT', value: embeddingEndpoint }
  { name: 'EMBEDDING_DEPLOYMENT', value: embeddingDeploymentName }
  { name: 'DOCINTEL_ENDPOINT', value: ai.outputs.endpoint }
  { name: 'SEARCH_ENDPOINT', value: search.outputs.endpoint }
  { name: 'SEARCH_INDEX', value: searchIndex }
  { name: 'SQL_SERVER', value: deploySql ? sql!.outputs.fullyQualifiedDomainName : '' }
  { name: 'SQL_DATABASE', value: deploySql ? designerDatabase : '' }
  { name: 'TEAMS_BOT_NAME', value: enableTeams ? names.bot : '' }
  // Admin › Microsoft Teams checks this Azure Bot (its endpoint, app ID and Teams channel) without anyone typing it in.
  { name: 'TEAMS_BOT_RESOURCE_ID', value: enableTeams ? resourceId('Microsoft.BotService/botServices', names.bot) : '' }
  { name: 'D365_SALES_URL', value: integrations.?d365SalesUrl ?? '' }
  { name: 'D365_SERVICE_URL', value: integrations.?d365ServiceUrl ?? '' }
  { name: 'D365_CONTACT_CENTER_URL', value: integrations.?d365ContactCenterUrl ?? '' }
  { name: 'FABRIC_QUERY_URI', value: integrations.?fabricQueryUri ?? '' }
  { name: 'FABRIC_DATABASE', value: integrations.?fabricDatabase ?? '' }
  { name: 'FABRIC_WORKSPACE_ID', value: integrations.?fabricWorkspaceId ?? '' }
  { name: 'FABRIC_DATABASE_TELECOM', value: integrations.?fabricDatabaseTelecom ?? '' }
  { name: 'FABRIC_DATABASE_ID_TELECOM', value: integrations.?fabricDatabaseIdTelecom ?? '' }
  { name: 'M365_MAILBOX', value: integrations.?m365Mailbox ?? '' }
  { name: 'DEMO_INBOX', value: integrations.?demoInbox ?? '' }
  { name: 'LEAD_NOTIFY_EMAIL', value: integrations.?leadNotifyEmail ?? '' }
  { name: 'DEMO_GUEST_PHONE', value: integrations.?demoGuestPhone ?? '' }
  { name: 'WHATSAPP_PROVIDER', value: integrations.?whatsappProvider ?? '' }
  { name: 'WHATSAPP_NUMBER', value: integrations.?whatsappNumber ?? '' }
  { name: 'INFOBIP_BASE_URL', value: integrations.?infobipBaseUrl ?? '' }
  { name: 'INFOBIP_WHATSAPP_SENDER', value: integrations.?infobipWhatsAppSender ?? '' }
  { name: 'INFOBIP_SMS_SENDER', value: integrations.?infobipSmsSender ?? '' }
  { name: 'ACCESS_REQUIRE_SIGN_IN', value: integrations.?accessRequireSignIn ?? '' }
  // The first administrators: Global Administrators only while nobody is assigned the role in Access management.
  { name: 'ACCESS_ADMINS', value: integrations.?accessAdmins ?? '' }
  // 'off' for a customer's own deployment: no demo reset, booth, simulator or autopilot (Admin › Platform can turn them on).
  { name: 'DEMO_TOOLS', value: integrations.?demoTools ?? '' }
  // The Key Vault the keys set in Admin are kept in (Admin › Data & storage can connect another).
  { name: 'KEY_VAULT_URL', value: keyVaultUrl }
  // Container Apps authentication in front of the console, and whether it lets people in without signing in.
  { name: 'AUTH_SIGN_IN', value: empty(authClientId) ? '' : (authOpenAccess ? 'open' : 'required') }
  { name: 'AZURE_MAPS_CLIENT_ID', value: deployMaps ? maps!.outputs.clientId : '' }
  { name: 'COPILOT_ENTRA_CLIENT_ID', value: integrations.?copilotEntraClientId ?? '' }
  { name: 'COPILOT_ENTRA_AUDIENCES', value: integrations.?copilotEntraAudiences ?? '' }
  { name: 'COPILOT_ENTRA_ALLOWED_TENANTS', value: integrations.?copilotEntraAllowedTenants ?? '' }
  { name: 'COPILOT_EXTERNAL_DEFAULT_ROLE', value: integrations.?copilotExternalDefaultRole ?? '' }
  { name: 'AGENT365_TENANT_ID', value: integrations.?agent365TenantId ?? '' }
  { name: 'AGENT365_AGENTS', value: integrations.?agent365Agents ?? '' }
  // The edition a brand-new deployment starts in; the app ignores it once its data share has one.
  { name: 'INDUSTRY_EDITION', value: industryEdition }
  // The organisation's copy of the source code, linked from the console's Deployment page.
  { name: 'SOURCE_REPOSITORY_URL', value: integrations.?sourceRepositoryUrl ?? '' }
]
var secrets = concat(
  empty(infobipApiKey) ? [] : [{ name: 'infobip-api-key', value: infobipApiKey }],
  empty(infobipWebhookToken) ? [] : [{ name: 'infobip-webhook-token', value: infobipWebhookToken }],
  empty(authClientSecret) ? [] : [{ name: 'microsoft-provider-authentication-secret', value: authClientSecret }],
  empty(agent365Secrets) ? [] : [{ name: 'agent365-blueprint-secrets', value: agent365Secrets }]
)
var secretSettings = concat(
  empty(infobipApiKey) ? [] : [{ name: 'INFOBIP_API_KEY', secretRef: 'infobip-api-key' }],
  empty(infobipWebhookToken) ? [] : [{ name: 'INFOBIP_WEBHOOK_TOKEN', secretRef: 'infobip-webhook-token' }],
  empty(agent365Secrets) ? [] : [{ name: 'AGENT365_SECRETS', secretRef: 'agent365-blueprint-secrets' }]
)

// The app's identity pulls its image from the registry.
module registryPull 'modules/registry-pull.bicep' = {
  params: {
    registryName: registry.outputs.name
    principalId: identity.outputs.principalId
  }
}

// Provisioning again keeps the image already running; a new app starts from a placeholder until its image is built.
module currentImage 'modules/current-image.bicep' = {
  params: {
    name: names.app
    exists: webExists
  }
}

resource web 'Microsoft.App/containerApps@2025-01-01' = {
  name: names.app
  location: location
  tags: union(tags, { 'azd-service-name': 'web' })
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', names.identity)}': {} }
  }
  properties: {
    environmentId: containerEnv.outputs.resourceId
    workloadProfileName: size.workloadProfile
    configuration: {
      activeRevisionsMode: 'Single'
      // External in an internal environment: reachable from the VNet (Front Door's private link, the jump host) only.
      ingress: {
        external: true
        targetPort: 3000
        transport: 'auto'
        allowInsecure: false
        corsPolicy: { allowedOrigins: ['https://portal.azure.com', 'https://ms.portal.azure.com'] }
      }
      registries: [{ server: registry.outputs.loginServer, identity: identity.outputs.resourceId }]
      secrets: secrets
    }
    template: {
      containers: [
        {
          name: 'main'
          image: currentImage.outputs.image
          env: concat(filter(settings, s => !empty(s.value)), secretSettings)
          resources: { cpu: json(size.cpu), memory: size.memory }
          volumeMounts: [{ volumeName: 'data', mountPath: '/app/data' }]
        }
      ]
      // One replica: the app keeps its state (guests, missions, recordings) on the data share.
      scale: { minReplicas: 1, maxReplicas: 1 }
      volumes: [{ name: 'data', storageName: dataShare, storageType: 'AzureFile' }]
    }
  }
  dependsOn: [registryPull]
}

// ---- optional: sign-in in front of the console, and the Microsoft Teams bot ----

module signIn 'modules/app-auth.bicep' = if (!empty(authClientId)) {
  params: {
    containerAppName: web.name
    clientId: authClientId
    hasClientSecret: !empty(authClientSecret)
    tenantId: empty(authTenantId) ? tenant().tenantId : authTenantId
  }
}

module teams 'modules/teams-bot.bicep' = if (enableTeams) {
  params: {
    name: names.bot
    tags: tags
    sku: size.botSku
    displayName: botDisplayName
    endpoint: 'https://${callbackHost}/api/teams/messages'
    identityClientId: identity.outputs.clientId
    identityResourceId: identity.outputs.resourceId
  }
}

// ---- production: vaulted Azure Backup of the data share, and the Microsoft Fabric capacity ----

// Daily at 22:00 UTC (01:00 in Qatar): seven days of snapshots in the share (instant restores), and copies in the vault
// kept 30 days, 12 weeks and 12 months. The vault keeps deleted backups 14 days (soft delete).
var backupTime = '2026-01-01T22:00:00Z'

resource backupVault 'Microsoft.RecoveryServices/vaults@2025-02-01' = if (size.backup) {
  name: names.backupVault
  location: location
  tags: tags
  sku: { name: 'RS0', tier: 'Standard' }
  properties: {
    publicNetworkAccess: 'Disabled'
    securitySettings: {
      softDeleteSettings: { softDeleteState: 'Enabled', softDeleteRetentionPeriodInDays: 14 }
    }
    redundancySettings: { standardTierStorageRedundancy: 'GeoRedundant', crossRegionRestore: 'Disabled' }
    // The API accepts monitoringSettings only with all five values, Site Recovery's included.
    monitoringSettings: {
      azureMonitorAlertSettings: { alertsForAllJobFailures: 'Enabled', alertsForAllReplicationIssues: 'Enabled', alertsForAllFailoverIssues: 'Enabled' }
      classicAlertSettings: { alertsForCriticalOperations: 'Disabled', emailNotificationsForSiteRecovery: 'Disabled' }
    }
  }
}

resource backupPolicy 'Microsoft.RecoveryServices/vaults/backupPolicies@2025-02-01' = if (size.backup) {
  parent: backupVault
  name: 'app-data-daily'
  properties: {
    backupManagementType: 'AzureStorage'
    workLoadType: 'AzureFileShare'
    timeZone: 'UTC'
    schedulePolicy: { schedulePolicyType: 'SimpleSchedulePolicy', scheduleRunFrequency: 'Daily', scheduleRunTimes: [backupTime] }
    vaultRetentionPolicy: {
      snapshotRetentionInDays: 7
      vaultRetention: {
        retentionPolicyType: 'LongTermRetentionPolicy'
        dailySchedule: { retentionTimes: [backupTime], retentionDuration: { count: 30, durationType: 'Days' } }
        weeklySchedule: { daysOfTheWeek: ['Sunday'], retentionTimes: [backupTime], retentionDuration: { count: 12, durationType: 'Weeks' } }
        monthlySchedule: {
          retentionScheduleFormatType: 'Weekly'
          retentionScheduleWeekly: { daysOfTheWeek: ['Sunday'], weeksOfTheMonth: ['First'] }
          retentionTimes: [backupTime]
          retentionDuration: { count: 12, durationType: 'Months' }
        }
      }
    }
  }
}

// The vault's storage container for the share's account (Azure is the only backup fabric, which has no resource type).
// No delete lock on the account: the copies are in the vault, and adding a lock needs rights beyond Contributor.
resource backupContainer 'Microsoft.RecoveryServices/vaults/backupFabrics/protectionContainers@2025-02-01' = if (size.backup) {
  name: '${names.backupVault}/Azure/storagecontainer;Storage;${resourceGroup().name};${size.premiumFiles ? names.files : names.storage}'
  properties: {
    backupManagementType: 'AzureStorage'
    containerType: 'StorageContainer'
    sourceResourceId: dataAccountId
    acquireStorageAccountLock: 'NotAcquire'
  }
  dependsOn: [backupVault]
}

resource backupItem 'Microsoft.RecoveryServices/vaults/backupFabrics/protectionContainers/protectedItems@2025-02-01' = if (size.backup) {
  parent: backupContainer
  name: 'AzureFileShare;${dataShare}'
  properties: {
    protectedItemType: 'AzureFileShareProtectedItem'
    sourceResourceId: dataAccountId
    policyId: backupPolicy.id
    // Discovers the share while protecting it, as Azure Backup's own template does (missing from the type definitions).
    #disable-next-line BCP037
    isInlineInquiry: true
  }
  // The share must be mounted first: protecting it locks the account against deletion, not against the mount.
  dependsOn: [containerEnv]
}

// The Fabric capacity the organisation's workspace (Eventhouse, KQL databases) runs on; connected in Admin › Integrations.
resource fabric 'Microsoft.Fabric/capacities@2023-11-01' = if (fabricCapacity) {
  name: names.fabric
  location: empty(fabricLocation) ? location : fabricLocation
  tags: tags
  sku: { name: size.fabricSku, tier: 'Fabric' }
  properties: {
    administration: { members: fabricAdmins }
  }
}

// ---- Azure Monitor alert rules, like the live app's (Admin › Monitoring & alerts lists them) ----

module alerts 'modules/alerts.bicep' = if (deployAlerts) {
  params: {
    namePrefix: names.alertPrefix
    actionGroupName: names.actionGroup
    alertEmails: alertEmails
    containerAppId: web.id
    storageAccountId: storage.outputs.resourceId
    fileStorageAccountId: dataAccountId
    sqlDatabaseId: deploySql ? '${sql!.outputs.resourceId}/databases/${designerDatabase}' : ''
    searchServiceId: search.outputs.resourceId
    eventGridTopicId: events.outputs.resourceId
    serviceHealthAlert: serviceHealthAlert
    tags: tags
  }
}

output AZURE_CONTAINER_REGISTRY_ENDPOINT string = registry.outputs.loginServer
output AZURE_CONTAINER_REGISTRY_NAME string = registry.outputs.name
output AZURE_CONTAINER_ENVIRONMENT_NAME string = containerEnv.outputs.name
output CONTAINER_ENVIRONMENT_DEFAULT_DOMAIN string = containerEnv.outputs.defaultDomain
output CONTAINER_ENVIRONMENT_STATIC_IP string = containerEnv.outputs.?staticIp ?? ''
output SERVICE_WEB_NAME string = web.name
output SERVICE_WEB_URI string = 'https://${web.properties.configuration.ingress.fqdn}'
output PUBLIC_HOSTNAME string = publicHost
output CALLBACK_HOSTNAME string = callbackHost
output MANAGED_IDENTITY_NAME string = identity.outputs.name
output MANAGED_IDENTITY_CLIENT_ID string = identity.outputs.clientId
output MANAGED_IDENTITY_PRINCIPAL_ID string = identity.outputs.principalId
output ACS_ENDPOINT string = 'https://${communication.outputs.endpoint}'
output ACS_RESOURCE_NAME string = communication.outputs.name
output EMAIL_SENDER string = 'DoNotReply@${email.outputs.domainFromSenderDomains[0]}'
output AI_SERVICES_NAME string = ai.outputs.name
output VOICELIVE_ENDPOINT string = ai.outputs.endpoint
output VOICELIVE_MODEL string = voiceModel
// Where the agents' models are: this deployment's AI Services account, or the existing resource (existingAiEndpoint).
output CHAT_ENDPOINT string = chatEndpoint
output CHAT_DEPLOYMENT string = chatDeploymentName
output EMBEDDING_ENDPOINT string = embeddingEndpoint
output EMBEDDING_DEPLOYMENT string = embeddingDeploymentName
output DOCINTEL_ENDPOINT string = ai.outputs.endpoint
output SEARCH_ENDPOINT string = search.outputs.endpoint
output SEARCH_INDEX string = searchIndex
output STORAGE_ACCOUNT_NAME string = storage.outputs.name
output FILE_STORAGE_ACCOUNT_NAME string = dataAccountName
output SQL_SERVER string = deploySql ? sql!.outputs.fullyQualifiedDomainName : ''
output SQL_DATABASE string = deploySql ? designerDatabase : ''
output TEAMS_BOT_NAME string = enableTeams ? names.bot : ''
output AZURE_MAPS_CLIENT_ID string = deployMaps ? maps!.outputs.clientId : ''
output PRIVATE_ENDPOINTS bool = usePrivateEndpoints
// For the steps after this template (Deployment/scripts, infra/front-door.bicep) and the checks of a deployment.
output CONTAINER_ENVIRONMENT_ID string = containerEnv.outputs.resourceId
output SERVICE_WEB_FQDN string = web.properties.configuration.ingress.fqdn
output AZURE_RESOURCE_GROUP string = resourceGroup().name
output AZURE_LOCATION string = location
output LOG_ANALYTICS_WORKSPACE_ID string = workspaceId
output KEY_VAULT_NAME string = keyVaultResourceName
output KEY_VAULT_URI string = keyVaultUrl
output ALERT_RULE_NAMES array = deployAlerts ? alerts!.outputs.ruleNames : []
output ALERT_ACTION_GROUP_NAME string = deployAlerts ? alerts!.outputs.actionGroupName : ''
// The size deployed, and what it added: the share's backup vault and the Fabric capacity.
output SIZING string = sizing
output CONTAINER_WORKLOAD_PROFILE string = size.workloadProfile
output BACKUP_VAULT_NAME string = size.backup ? names.backupVault : ''
output FABRIC_CAPACITY_NAME string = fabricCapacity ? names.fabric : ''
