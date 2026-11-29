# The AI Workforce deployment: every value of this deployment, in one file.
#
# How to fill it in
#   - Replace every value in angle brackets, for example '<subscription-id>'. A value left in angle brackets stops the
#     deployment, so nothing is guessed.
#   - Keep the other values unless you have a reason to change them: they are this deployment's production defaults
#     (private, West Europe, Azure AI Services in Sweden Central, the Launch size, sign-in required, Front Door on).
#   - Text goes in single quotes ('...'); $true and $false and numbers go without quotes; a list is @('a', 'b').
#   - '' (empty) means "not used" or "generated", as each comment says.
#   - Check the file on any machine: ./Deployment/scripts/Test-DeploymentParameters.ps1
#
# This is a PowerShell data file: it is read with Import-PowerShellDataFile, so nothing in it runs. It holds no secret:
# a custom domain's certificate password is typed only when a script asks for it.
@{
    # -------------------------------------------------------------------------------------------------------------
    # Customer: who the deployment is for. Provided by: you (the engineer).
    # -------------------------------------------------------------------------------------------------------------
    Customer     = @{
        # Required. The organisation's name; it becomes the Customer tag and appears in the reports.
        # Example: 'Contoso Telecom'
        Name            = '<Qatar National Broadband Network>'

        # Required. The name people see: the Microsoft Teams bot's display name.
        ProductName     = 'QNBN AI Workforce'

        # Required. The industry edition a new deployment starts in (only on its first start, with a new data share):
        # hospitality, telecom, banking, healthcare, retail, oilgas, energy, media, construction, aviation or manufacturing.
        IndustryEdition = 'telecom'

        # Optional. Your private copy of the source code, linked from the console's Deployment page.
        # Example: 'https://github.com/contoso/ai-workforce'. Empty: no link.
        RepositoryUrl   = ''
    }

    # -------------------------------------------------------------------------------------------------------------
    # Azure: where it is deployed. Provided by: the Azure team.
    # -------------------------------------------------------------------------------------------------------------
    Azure        = @{
        # Required. The Microsoft Entra tenant (a GUID): az account show --query tenantId -o tsv
        TenantId          = '<tenant-id>'

        # Required. The subscription (a GUID), in that tenant.
        SubscriptionId    = '<subscription-id>'

        # Required. The solution's resource group; created when it doesn't exist. Example: 'rg-ai-workforce'
        ResourceGroupName = '<rg-ai-workforce>'

        # Required. The VNet's region: every regional resource goes here. Example: 'westeurope'
        Location          = 'westeurope'

        # Required. The region of Azure AI Services: Voice Live's realtime models are not offered in West Europe.
        # Example: 'swedencentral' (other Voice Live regions: francecentral, eastus2, westus2, centralindia,
        # southeastasia, japaneast). Its private endpoint stays in Location.
        AiLocation        = 'swedencentral'

        # Optional. Another region for Azure AI Search, or for Azure SQL, only when Azure.Location can't provide it at the
        # time (the region's capacity for AI Search, or a subscription the region restricts for Azure SQL: the preflight
        # checks Azure SQL). Its private endpoint stays in Location. Example: 'swedencentral'. Empty: Location. Decide
        # before the first deployment: a later change creates a new server or service there (the old one keeps its data).
        SearchLocation    = ''
        SqlLocation       = ''

        # Optional. A short name used in generated resource names and alert names (letters, digits, hyphens).
        # Empty: derived from the resource group's name.
        EnvironmentName   = ''

        # Optional. Tags on the resource group (when the kit creates it) and every resource. The kit adds Customer (from
        # Customer.Name). Include every tag your Azure Policy requires, or it denies the deployment.
        Tags              = @{ Owner = '<team>'; CostCenter = '<cost-center>'; Environment = 'Production' }
    }

    # -------------------------------------------------------------------------------------------------------------
    # Names: your naming convention. Provided by: the Azure team. All optional: empty means generated (unique per
    # subscription, resource group and region). Names marked "unique in Azure" must not be taken anywhere in Azure.
    # -------------------------------------------------------------------------------------------------------------
    Names        = @{
        ContainerApp            = 'ai-workforce'        # 2-32 lowercase letters, digits or hyphens
        ContainerAppEnvironment = ''                    # 2-60 letters, digits or hyphens
        ManagedIdentity         = ''                    # the app's only identity in Azure
        ContainerRegistry       = ''                    # 5-50 letters and digits only, unique in Azure. Example: 'crcontosoaiworkforce'
        AIServices              = ''                    # also its custom subdomain, unique in Azure. Example: 'ais-contoso-ai-workforce'
        SearchService           = ''                    # 2-60 lowercase letters, digits or hyphens, unique in Azure
        StorageAccount          = ''                    # 3-24 lowercase letters and digits, unique in Azure. Example: 'stcontosoaiworkforce'
        SqlServer               = ''                    # lowercase letters, digits or hyphens, unique in Azure
        CommunicationService    = ''                    # letters, digits or hyphens, unique in Azure
        KeyVault                = ''                    # 3-24 letters, digits or hyphens, starting with a letter, unique in Azure
        FileStorageAccount      = ''                    # the data share's Premium account: 3-24 lowercase letters and digits, unique in Azure
        BackupVault             = ''                    # the Recovery Services vault that backs the data share up
        FabricCapacity          = ''                    # the Microsoft Fabric capacity: 3-63 lowercase letters and digits
        FrontDoorProfile        = 'afd-ai-workforce'    # Azure Front Door Premium (with Publishing.FrontDoor)
        FrontDoorEndpoint       = 'ai-workforce'        # 2-46 letters, digits or hyphens
        WafPolicy               = 'wafaiworkforce'      # letters and digits only, starting with a letter
        ImageName               = 'ai-workforce'        # the container image's name in the registry
    }

    # -------------------------------------------------------------------------------------------------------------
    # Network: the customer's landing zone. Provided by: the network team.
    # -------------------------------------------------------------------------------------------------------------
    Network      = @{
        # Required. 'Private': the app joins your VNet and every data and AI service gets a private endpoint.
        # 'Public': public endpoints secured by Microsoft Entra ID (for an evaluation; the Network values below are then
        # not used, and Ingress must be 'External', PrivateRegistry $false and Publishing.FrontDoor $false).
        Mode                            = 'Private'

        # Required. 'Internal': the app has a private IP only and Front Door publishes the callbacks (needs Private).
        # 'External': the app's own address is public.
        Ingress                         = 'Internal'

        # Required with Private. The existing VNet and its resource group, in Azure.SubscriptionId.
        VNetResourceGroupName           = '<rg-network>'
        VNetName                        = '<vnet>'

        # Required with Private. Subnet A: /27 or larger, dedicated to the Container Apps environment and delegated to
        # Microsoft.App/environments (the deployment delegates it if needed), outbound through your firewall.
        AppSubnetName                   = 'snet-ai-workforce-app'

        # Required with Private. Subnet B: the private endpoints; /26 recommended. Created as a /27 when missing.
        PrivateEndpointSubnetName       = 'snet-ai-workforce-pe'

        # The privatelink DNS zones in your hub: their subscription (a GUID) and resource group. Missing zones are
        # created there if the engineer may. Empty: the deployment's subscription and the VNet's resource group.
        PrivateDnsZoneSubscriptionId    = '<hub-subscription-id>'
        PrivateDnsZoneResourceGroupName = '<rg-private-dns>'

        # Recommended. The VNet your DNS resolver uses (Azure DNS Private Resolver's, or your DNS servers'), as a resource
        # ID: /subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.Network/virtualNetworks/<name>. The deployment
        # links every zone it creates or reuses to it, including the Container Apps environment's own zone, so people
        # reach the console's private address. '': your network team links the environment's zone after the deployment
        # (the deployment's next steps give the command).
        DnsResolverVNetId               = '<dns-resolver-vnet-resource-id>'

        # $false when the hub resolves the privatelink zones for every spoke (Azure DNS Private Resolver or forwarders);
        # $true links each zone to this VNet.
        LinkPrivateDnsZonesToVNet       = $false

        # $true turns public network access off on the services that get private endpoints (recommended).
        DisablePublicNetworkAccess      = $true

        # $true: a Premium registry with a private endpoint; the image is then built with Docker on the jump host.
        # $false: a Basic registry with public access (needs Private mode to be $true).
        PrivateRegistry                 = $true
    }

    # -------------------------------------------------------------------------------------------------------------
    # AI: the models in Azure AI Services. Provided by: the Azure team (quota in Azure.AiLocation).
    # -------------------------------------------------------------------------------------------------------------
    AI           = @{
        ChatModel             = 'gpt-5.6-luna'            # the agents' chat and reasoning model
        ChatModelVersion      = ''                        # empty: the model's default version
        ChatCapacity          = 150                       # thousands of tokens per minute (1-1000); needs that much quota
        EmbeddingModel        = 'text-embedding-3-small'  # the knowledge base's embeddings model
        EmbeddingModelVersion = '1'
        EmbeddingCapacity     = 120                       # thousands of tokens per minute (1-1000)
        DeploymentType        = 'DataZoneStandard'        # GlobalStandard | DataZoneStandard (keeps processing in the EU data zone) | Standard
        VoiceModel            = 'gpt-realtime-1.5'        # Voice Live's realtime model for calls (no deployment needed)
    }

    # -------------------------------------------------------------------------------------------------------------
    # Sizing: the production size of the resources. Provided by: you (the quota: the Azure team).
    # -------------------------------------------------------------------------------------------------------------
    Sizing       = @{
        # 'Launch': go-live (about 50 named users). Container Apps on a dedicated D4 profile (the app 2 vCPU, 8 GiB), AI
        # Search S1 with two replicas, Azure SQL General Purpose 2 vCores, the data share on a 256 GiB Premium SSD (ZRS)
        # with daily vaulted Azure Backup, zone-redundant queues, 90 days of logs, Fabric F8.
        # 'Full': full adoption (about 150 named users): the same, with a 768 GiB data share and Fabric F16.
        Profile        = 'Launch'

        # $true: a Microsoft Fabric capacity (F8, or F16 with Full) for the app's analytics, administered by
        # SignIn.GlobalAdmins. Needs Fabric quota in its region. $false: use a capacity you already have.
        FabricCapacity = $true

        # Optional. The Fabric capacity's region, where the subscription has Fabric quota. Empty: Azure.Location.
        FabricLocation = ''
    }

    # -------------------------------------------------------------------------------------------------------------
    # SignIn: Microsoft Entra ID sign-in in front of the console. Provided by: an Application Administrator.
    # -------------------------------------------------------------------------------------------------------------
    SignIn       = @{
        # $true: the kit creates (or reuses, by name) a single-tenant app registration with ID tokens; this needs an
        # Application Administrator, or a tenant where users may register applications.
        # $false: an Application Administrator creates it and you give its client ID below.
        CreateAppRegistration = $true

        # The app registration's display name (with CreateAppRegistration).
        AppRegistrationName   = 'QNBN AI Workforce'

        # The app registration's client ID (a GUID) when CreateAppRegistration is $false; otherwise ''.
        ClientId              = ''

        # $true: everyone signs in and acts with their own roles (recommended).
        RequireSignIn         = $true

        # Required with RequireSignIn. The first administrators' sign-in names: they act as Global Administrators of the
        # console until someone is given that role in Access management.
        GlobalAdmins          = @('<first-admin@domain>', '<second-admin@domain>')
    }

    # -------------------------------------------------------------------------------------------------------------
    # Publishing: what Azure Front Door publishes to the internet. Provided by: you; with a custom domain, also the
    # DNS team and the certificate's owner.
    # -------------------------------------------------------------------------------------------------------------
    Publishing   = @{
        # Optional. '' (the default): no custom domain, no certificate, no public DNS record. People open the app at its
        # own private address (<app>.<environment>.westeurope.azurecontainerapps.io, resolved only inside your network),
        # and Front Door publishes the callback paths on its own name (<endpoint>-<hash>.<zone>.azurefd.net) with
        # Microsoft's certificate.
        # A host name, for example 'workforce.contoso.com': one name for people and callbacks (inside your network it
        # resolves to the app's private IP, on the internet to Front Door), with a certificate (below) and DNS records
        # (Deployment/README.md, A7).
        PublicHostName     = ''

        # $true: Azure Front Door Premium with a web application firewall publishes only the callback paths, over
        # Private Link (needs Ingress 'Internal').
        FrontDoor          = $true

        # Prevention blocks what the firewall's rules match; Detection only logs it.
        WafMode            = 'Prevention'

        # Only with PublicHostName (required then). A certificate from a public CA for that name (or a wildcard that
        # covers it): a .pfx with its private key and chain, valid for more than 30 days, on the jump host. Its password
        # is asked only when a script needs it. Example: 'C:\certificates\workforce.pfx'. Empty without a custom domain.
        CertificatePfxPath = ''

        # Optional, only with PublicHostName. An Azure private DNS zone for the domain (its resource ID): the kit adds
        # the name's A record (the app's private IP) there. Empty: your DNS team adds it.
        InternalDnsZoneId  = ''

        # Optional paths, published only when used (the callbacks of Communication Services and Microsoft Teams, and
        # /api/public/* for monitoring tools and partners, are always published):
        PublishInfobip     = $false                    # /api/whatsapp/infobip and /api/sms/infobip (Infobip's webhooks)
        PublishCopilot     = $false                    # /mcp, /a2a and /.well-known/* (Microsoft 365 Copilot, Copilot Studio, partners' agents)
        PublishSignals     = $false                    # /api/signals/* (signals from connected systems)
        PublishTmfApi      = $false                    # /tmf-api and /tmf-api/* (TM Forum Open APIs)
    }

    # -------------------------------------------------------------------------------------------------------------
    # Monitoring: logs and alerts. Provided by: operations.
    # -------------------------------------------------------------------------------------------------------------
    Monitoring   = @{
        # Optional. Your central Log Analytics workspace's resource ID
        # (/subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.OperationalInsights/workspaces/<name>).
        # Empty: one is created with 90 days of retention.
        LogAnalyticsWorkspaceId = ''

        # $true: Azure Monitor alert rules (CPU, memory, restarts, server errors, storage, SQL, search, events,
        # resource health).
        DeployAlerts            = $true

        # Who the alerts email. Example: @('noc@contoso.com'). @(): no email, the alerts show in Azure Monitor and in the
        # console only.
        AlertEmails             = @('<noc@domain>')

        # $true: an Azure Service Health alert for the subscription (needs Reader on the subscription).
        ServiceHealthAlert      = $true
    }

    # -------------------------------------------------------------------------------------------------------------
    # Services: what else is deployed. Provided by: you.
    # -------------------------------------------------------------------------------------------------------------
    Services     = @{
        DeploySql                 = $true              # Azure SQL: the Designer's processes and the audit log
        DeployMaps                = $true              # Azure Maps: maps, time zones, weather and drive times
        EnableTeams               = $true              # an Azure Bot with the Microsoft Teams channel
        CreateKeyVault            = $true              # a Key Vault (RBAC, purge protection, private endpoint) for the keys set in the console
        CommunicationDataLocation = 'Europe'           # where Communication Services keeps data at rest
        AcsCallerId               = ''                 # the phone number bought for Communication Services (+E.164), usually later in the console
        DisableDemoTools          = $true              # $true: no showcase tools (booth page, network simulator, autopilot)
    }

    # -------------------------------------------------------------------------------------------------------------
    # Grants: what the app's identity may read in Microsoft 365. Provided by: the Entra and Exchange administrators.
    # The app works without them, with less: Access management can't read groups, and email goes out through
    # Communication Services instead of the mailbox.
    # -------------------------------------------------------------------------------------------------------------
    Grants       = @{
        # $true: Microsoft Graph User.Read.All and GroupMember.Read.All (read-only) for the app's identity. A Privileged
        # Role Administrator (or Global Administrator) runs it.
        DirectoryRead               = $true

        # Optional. The agents' shared mailbox, for example 'ai-workforce@contoso.com': the app may send from and read
        # that mailbox and no other. An Exchange administrator runs it. Empty: no mail grant.
        AgentsMailbox               = ''

        # Required with AgentsMailbox. The ID (a GUID) of the administrative unit whose only member is that mailbox
        # (Deployment/README.md, A5).
        MailboxAdministrativeUnitId = ''
    }

    # -------------------------------------------------------------------------------------------------------------
    # Integrations: optional starting values. Provided by: the business owners. Every one of them can be set later in
    # the console (Admin), with no redeployment. Use non-production environments only.
    # -------------------------------------------------------------------------------------------------------------
    Integrations = @{
        D365ServiceUrl       = ''                      # Dynamics 365 Customer Service, for example 'https://contoso.crm4.dynamics.com'
        D365SalesUrl         = ''                      # Dynamics 365 Sales
        D365ContactCenterUrl = ''                      # Dynamics 365 Contact Center
        FabricQueryUri       = ''                      # the Microsoft Fabric Eventhouse's query URI (https://...kusto.fabric.microsoft.com)
        FabricDatabase       = ''                      # its KQL database
        FabricWorkspaceId    = ''                      # the Fabric workspace's ID (a GUID)
        M365Mailbox          = ''                      # the mailbox the agents send from: usually Grants.AgentsMailbox
    }

    # -------------------------------------------------------------------------------------------------------------
    # Image: the app's container image.
    # -------------------------------------------------------------------------------------------------------------
    Image        = @{
        # Empty: a new image is built from this repository. A tag: roll out that image, already in the registry.
        Tag       = ''

        # Auto: Docker on this machine for a private registry with public access off, else Azure Container Registry
        # Tasks. Acr | Docker force one.
        BuildMode = 'Auto'
    }
}
