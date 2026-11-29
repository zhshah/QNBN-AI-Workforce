// Azure Monitor alert rules of one deployment, the same rules the live app runs with: metric alerts on the container app,
// the data share and the event queues, the Designer database, AI Search and the Event Grid topic, and activity-log alerts
// on Azure Resource Health (this resource group) and Service Health (the subscription). Admin › Monitoring & alerts lists
// them (server/cloud-health.js reads the resource group's metric and activity-log alerts). With email addresses one action
// group notifies them; without, the rules still fire, in Azure Monitor and in the console.

@description('Start of every rule\'s name, for example alr-contoso: alr-contoso-app-cpu.')
param namePrefix string

@description('Name of the action group, created only when alertEmails is not empty.')
param actionGroupName string

@description('Email addresses every rule notifies. Empty: no action group.')
param alertEmails array = []

@description('Resource ID of the container app.')
param containerAppId string

@description('Resource ID of the storage account with the event queues (and the data share when fileStorageAccountId is empty).')
param storageAccountId string

@description('Resource ID of the storage account with the data share, when it has its own (production: Premium SSD). Empty: storageAccountId.')
param fileStorageAccountId string = ''

@description('Resource ID of the Designer database. Empty: no database rule.')
param sqlDatabaseId string = ''

@description('Resource ID of the AI Search service.')
param searchServiceId string

@description('Resource ID of the Event Grid system topic of Communication Services.')
param eventGridTopicId string

@description('Also alert on Azure service incidents in this subscription (Service Health). Creating it needs read access to the subscription.')
param serviceHealthAlert bool = true

@description('Tags of every rule and the action group.')
param tags object = {}

var appRules = [
  {
    suffix: 'app-cpu'
    scope: containerAppId
    namespace: 'Microsoft.App/containerApps'
    metric: 'CpuPercentage'
    aggregation: 'Average'
    operator: 'GreaterThan'
    threshold: 80
    severity: 2
    description: 'AI agents runtime CPU above 80%'
    dimensions: []
  }
  {
    suffix: 'app-memory'
    scope: containerAppId
    namespace: 'Microsoft.App/containerApps'
    metric: 'MemoryPercentage'
    aggregation: 'Average'
    operator: 'GreaterThan'
    threshold: 85
    severity: 2
    description: 'AI agents runtime memory above 85%'
    dimensions: []
  }
  {
    suffix: 'app-restarts'
    scope: containerAppId
    namespace: 'Microsoft.App/containerApps'
    metric: 'RestartCount'
    aggregation: 'Total'
    operator: 'GreaterThan'
    threshold: 0
    severity: 1
    description: 'AI agents runtime container restarted'
    dimensions: []
  }
  {
    suffix: 'app-5xx'
    scope: containerAppId
    namespace: 'Microsoft.App/containerApps'
    metric: 'Requests'
    aggregation: 'Total'
    operator: 'GreaterThan'
    threshold: 20
    severity: 2
    description: 'More than 20 server errors in 5 minutes'
    dimensions: [
      { name: 'statusCodeCategory', operator: 'Include', values: ['5xx'] }
    ]
  }
  {
    suffix: 'files-availability'
    scope: '${empty(fileStorageAccountId) ? storageAccountId : fileStorageAccountId}/fileServices/default'
    namespace: 'Microsoft.Storage/storageAccounts/fileServices'
    metric: 'Availability'
    aggregation: 'Average'
    operator: 'LessThan'
    threshold: 99
    severity: 1
    description: 'Azure Files availability below 99%'
    dimensions: []
  }
  {
    suffix: 'queues-availability'
    scope: '${storageAccountId}/queueServices/default'
    namespace: 'Microsoft.Storage/storageAccounts/queueServices'
    metric: 'Availability'
    aggregation: 'Average'
    operator: 'LessThan'
    threshold: 99
    severity: 1
    description: 'Event queues availability below 99%'
    dimensions: []
  }
]
// The live database is DTU-based (dtu_consumption_percent); this one is vCore-based, so its CPU is watched.
var sqlRules = empty(sqlDatabaseId)
  ? []
  : [
      {
        suffix: 'sql-cpu'
        scope: sqlDatabaseId
        namespace: 'Microsoft.Sql/servers/databases'
        metric: 'cpu_percent'
        aggregation: 'Average'
        operator: 'GreaterThan'
        threshold: 80
        severity: 2
        description: 'Designer database CPU above 80%'
        dimensions: []
      }
    ]
var serviceRules = [
  {
    suffix: 'search-throttled'
    scope: searchServiceId
    namespace: 'Microsoft.Search/searchServices'
    metric: 'ThrottledSearchQueriesPercentage'
    aggregation: 'Average'
    operator: 'GreaterThan'
    threshold: 10
    severity: 2
    description: 'More than 10% of knowledge searches throttled'
    dimensions: []
  }
  {
    suffix: 'events-dropped'
    scope: eventGridTopicId
    namespace: 'Microsoft.EventGrid/systemTopics'
    metric: 'DroppedEventCount'
    aggregation: 'Total'
    operator: 'GreaterThan'
    threshold: 0
    severity: 1
    description: 'Event Grid dropped call or message events'
    dimensions: []
  }
]
var metricRules = concat(appRules, sqlRules, serviceRules)
var metricRuleNames = [for rule in metricRules: '${namePrefix}-${rule.suffix}']
var activityRuleNames = concat(['${namePrefix}-resource-health'], serviceHealthAlert ? ['${namePrefix}-service-health'] : [])

resource actionGroup 'Microsoft.Insights/actionGroups@2023-01-01' = if (!empty(alertEmails)) {
  name: actionGroupName
  location: 'global'
  tags: tags
  properties: {
    // Up to 12 characters: the sender name of the action group's texts and the start of its emails' subject.
    groupShortName: 'AIWorkforce'
    enabled: true
    emailReceivers: [
      for (email, i) in alertEmails: {
        name: 'email-${i + 1}'
        emailAddress: email
        useCommonAlertSchema: true
      }
    ]
  }
}

var actions = empty(alertEmails) ? [] : [{ actionGroupId: actionGroup.id }]

resource metricAlerts 'Microsoft.Insights/metricAlerts@2018-03-01' = [
  for (rule, i) in metricRules: {
    name: metricRuleNames[i]
    location: 'global'
    tags: tags
    properties: {
      description: rule.description
      severity: rule.severity
      enabled: true
      scopes: [rule.scope]
      evaluationFrequency: 'PT1M'
      windowSize: 'PT5M'
      autoMitigate: true
      criteria: {
        'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
        allOf: [
          {
            criterionType: 'StaticThresholdCriterion'
            name: 'cond0'
            metricNamespace: rule.namespace
            metricName: rule.metric
            timeAggregation: rule.aggregation
            operator: rule.operator
            threshold: rule.threshold
            dimensions: rule.dimensions
          }
        ]
      }
      actions: actions
    }
  }
]

resource resourceHealth 'Microsoft.Insights/activityLogAlerts@2020-10-01' = {
  name: '${namePrefix}-resource-health'
  location: 'global'
  tags: tags
  properties: {
    enabled: true
    description: 'A resource of the AI Workforce becomes unavailable or degraded (Azure Resource Health)'
    scopes: [resourceGroup().id]
    condition: {
      allOf: [
        { field: 'category', equals: 'ResourceHealth' }
      ]
    }
    actions: {
      actionGroups: actions
    }
  }
}

resource serviceHealth 'Microsoft.Insights/activityLogAlerts@2020-10-01' = if (serviceHealthAlert) {
  name: '${namePrefix}-service-health'
  location: 'global'
  tags: tags
  properties: {
    enabled: true
    description: 'Azure service incidents affecting the AI Workforce\'s subscription'
    scopes: [subscription().id]
    condition: {
      allOf: [
        { field: 'category', equals: 'ServiceHealth' }
      ]
    }
    actions: {
      actionGroups: actions
    }
  }
}

@description('Names of the metric alert rules.')
output metricAlertNames array = metricRuleNames

@description('Names of the activity-log alert rules (Resource Health, and Service Health when created).')
output activityLogAlertNames array = activityRuleNames

@description('Names of every rule.')
output ruleNames array = concat(metricRuleNames, activityRuleNames)

@description('Name of the action group; empty when none was created.')
output actionGroupName string = empty(alertEmails) ? '' : actionGroup.name

@description('Resource ID of the action group; empty when none was created.')
output actionGroupId string = empty(alertEmails) ? '' : actionGroup.id
