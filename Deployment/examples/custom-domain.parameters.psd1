# A fully filled, valid example of Deployment/deployment.parameters.psd1 for a private deployment of Contoso WITH a
# custom domain: one name (workforce.contoso.com) for people and callbacks, with a certificate from a public CA and
# split DNS (Deployment/README.md, A7). Without a custom domain, see test-private.parameters.psd1 (the default).
# Its models come from an existing Azure OpenAI resource with provisioned throughput (AI.ExistingResourceId).
# Every ID is fake: use it to see a filled-in file, and to run the validator and the plan offline:
#   ./Deployment/scripts/Test-DeploymentParameters.ps1 -Path ./Deployment/examples/custom-domain.parameters.psd1
#   ./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Path ./Deployment/examples/custom-domain.parameters.psd1 -Mode Plan
# The comments of every value are in Deployment/deployment.parameters.psd1.
@{
    Customer     = @{
        Name            = 'Contoso Telecom'
        ProductName     = 'Contoso AI Workforce'
        IndustryEdition = 'telecom'
        RepositoryUrl   = 'https://github.com/contoso/ai-workforce'
    }
    Azure        = @{
        TenantId          = '11111111-2222-3333-4444-555555555555'
        SubscriptionId    = '22222222-3333-4444-5555-666666666666'
        ResourceGroupName = 'rg-contoso-ai-workforce'
        Location          = 'westeurope'
        AiLocation        = 'swedencentral'
        SearchLocation    = ''
        SqlLocation       = ''
        FabricLocation    = 'swedencentral'
        EnvironmentName   = 'contoso-aiw'
        Tags              = @{ Owner = 'platform-team'; CostCenter = 'CC-1234'; Environment = 'Test' }
    }
    Names        = @{
        ContainerApp            = 'ai-workforce'
        ContainerAppEnvironment = 'cae-contoso-aiw'
        ManagedIdentity         = 'id-contoso-aiw'
        ContainerRegistry       = 'crcontosoaiworkforce'
        AIServices              = 'ais-contoso-aiw'
        SearchService           = 'srch-contoso-aiw'
        StorageAccount          = 'stcontosoaiworkforce'
        SqlServer               = 'sql-contoso-aiw'
        CommunicationService    = 'acs-contoso-aiw'
        KeyVault                = 'kv-contoso-aiw'
        FileStorageAccount      = 'stfcontosoaiworkforce'
        BackupVault             = 'rsv-contoso-aiw'
        FabricCapacity          = 'fabcontosoaiw'
        FrontDoorProfile        = 'afd-ai-workforce'
        FrontDoorEndpoint       = 'ai-workforce'
        WafPolicy               = 'wafaiworkforce'
        ImageName               = 'ai-workforce'
    }
    Network      = @{
        Mode                            = 'Private'
        Ingress                         = 'Internal'
        VNetResourceGroupName           = 'rg-contoso-network'
        VNetName                        = 'vnet-contoso-weu'
        AppSubnetName                   = 'snet-ai-workforce-app'
        PrivateEndpointSubnetName       = 'snet-ai-workforce-pe'
        PrivateDnsZoneSubscriptionId    = '33333333-4444-5555-6666-777777777777'
        PrivateDnsZoneResourceGroupName = 'rg-contoso-private-dns'
        DnsResolverVNetId               = '/subscriptions/33333333-4444-5555-6666-777777777777/resourceGroups/rg-contoso-hub/providers/Microsoft.Network/virtualNetworks/vnet-contoso-hub-weu'
        LinkPrivateDnsZonesToVNet       = $false
        DisablePublicNetworkAccess      = $true
        PrivateRegistry                 = $true
    }
    AI           = @{
        ExistingResourceId          = '/subscriptions/55555555-6666-7777-8888-999999999999/resourceGroups/rg-contoso-ai/providers/Microsoft.CognitiveServices/accounts/aoai-contoso-ptu-swc'
        ExistingChatDeployment      = 'gpt-5.6-luna-ptu'
        ExistingEmbeddingDeployment = 'text-embedding-3-small'
    }
    SignIn       = @{
        CreateAppRegistration = $true
        AppRegistrationName   = 'Contoso AI Workforce'
        ClientId              = ''
        RequireSignIn         = $true
        GlobalAdmins          = @('first.admin@contoso.com', 'second.admin@contoso.com')
    }
    Publishing   = @{
        PublicHostName     = 'workforce.contoso.com'
        FrontDoor          = $true
        WafMode            = 'Prevention'
        CertificatePfxPath = 'C:\certificates\workforce.contoso.com.pfx'
        InternalDnsZoneId  = '/subscriptions/33333333-4444-5555-6666-777777777777/resourceGroups/rg-contoso-private-dns/providers/Microsoft.Network/privateDnsZones/contoso.com'
        PublishInfobip     = $false
        PublishCopilot     = $false
        PublishSignals     = $false
        PublishTmfApi      = $false
    }
    Monitoring   = @{
        LogAnalyticsWorkspaceId = '/subscriptions/22222222-3333-4444-5555-666666666666/resourceGroups/rg-contoso-monitoring/providers/Microsoft.OperationalInsights/workspaces/log-contoso-central'
        DeployAlerts            = $true
        AlertEmails             = @('noc@contoso.com')
        ServiceHealthAlert      = $true
    }
    Services     = @{
        DeploySql                 = $true
        DeployMaps                = $true
        EnableTeams               = $true
        CreateKeyVault            = $true
        FabricCapacity            = $true
        CommunicationDataLocation = 'Europe'
        AcsCallerId               = ''
        DisableDemoTools          = $true
    }
    Grants       = @{
        DirectoryRead               = $true
        AgentsMailbox               = 'ai-workforce@contoso.com'
        MailboxAdministrativeUnitId = '44444444-5555-6666-7777-888888888888'
    }
    Integrations = @{
        D365ServiceUrl       = 'https://contoso-test.crm4.dynamics.com'
        D365SalesUrl         = ''
        D365ContactCenterUrl = ''
        FabricQueryUri       = ''
        FabricDatabase       = ''
        FabricWorkspaceId    = ''
        M365Mailbox          = 'ai-workforce@contoso.com'
    }
    Image        = @{
        Tag       = ''
        BuildMode = 'Auto'
    }
}
