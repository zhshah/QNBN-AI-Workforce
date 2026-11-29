// Incoming calls, texts and WhatsApp messages, and the email delivery reports: Event Grid puts each Communication
// Services event on the app's storage queue for it, delivering with the system topic's own managed identity. No keys,
// and it keeps working when the storage firewall only lets trusted Microsoft services and private endpoints in.

@description('Name of the Event Grid system topic of the Communication Services resource.')
param systemTopicName string

@description('Object ID of the system topic\'s system-assigned managed identity.')
param topicPrincipalId string

@description('Name of the storage account that holds the queues.')
param storageAccountName string

@description('Queue names: calls, sms, whatsapp and email.')
param queues object

// Storage Queue Data Message Sender.
var queueSender = 'c6a89b2d-59bc-44d0-9896-0f6e12d7b80a'
var routes = [
  { name: 'incoming-calls', queue: queues.calls, ttl: 3600, events: ['Microsoft.Communication.IncomingCall'] }
  {
    name: 'sms-events'
    queue: queues.sms
    ttl: 86400
    events: ['Microsoft.Communication.SMSReceived', 'Microsoft.Communication.SMSDeliveryReportReceived']
  }
  {
    name: 'whatsapp-events'
    queue: queues.whatsapp
    ttl: 86400
    events: ['Microsoft.Communication.AdvancedMessageReceived', 'Microsoft.Communication.AdvancedMessageDeliveryStatusUpdated']
  }
  { name: 'email-events', queue: queues.email, ttl: 86400, events: ['Microsoft.Communication.EmailDeliveryReportReceived'] }
]

resource storage 'Microsoft.Storage/storageAccounts@2024-01-01' existing = {
  name: storageAccountName
}

resource topic 'Microsoft.EventGrid/systemTopics@2025-02-15' existing = {
  name: systemTopicName
}

resource sender 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, topicPrincipalId, queueSender)
  scope: storage
  properties: {
    principalId: topicPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', queueSender)
  }
}

resource subscriptions 'Microsoft.EventGrid/systemTopics/eventSubscriptions@2025-02-15' = [
  for route in routes: {
    parent: topic
    name: route.name
    properties: {
      deliveryWithResourceIdentity: {
        identity: {
          type: 'SystemAssigned'
        }
        destination: {
          endpointType: 'StorageQueue'
          properties: {
            resourceId: storage.id
            queueName: route.queue
            queueMessageTimeToLiveInSeconds: route.ttl
          }
        }
      }
      filter: {
        includedEventTypes: route.events
      }
      eventDeliverySchema: 'EventGridSchema'
      retryPolicy: {
        maxDeliveryAttempts: 30
        eventTimeToLiveInMinutes: 1440
      }
    }
    dependsOn: [sender]
  }
]
