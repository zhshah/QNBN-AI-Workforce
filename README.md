# QNBN AI Workforce

**An AI workforce for Qatar National Broadband Network (QNBN):** 12 AI agents that work with QNBN's people, partners,
suppliers and clients on the phone, WhatsApp, SMS, email and Microsoft Teams, and with partners' own AI agents, to
deliver QNBN's services end to end on the Microsoft Cloud.

> **Private and confidential.** This repository is shared with QNBN and its deployment partner to deploy and customise
> the solution. Do not redistribute it outside these organisations.

![The QNBN AI Workforce in Azure: private network, services and integrations](docs/images/architecture.png)

**Contents:** [What it is](#what-it-is) · [Enterprise application](#enterprise-application) · [Features](#features) ·
[What makes it different](#what-makes-it-different) · [Architecture](#architecture) · [Deploy it](#deploy-it) ·
[Deployment machine prerequisites](#deployment-machine-prerequisites) · [Documentation](#documentation) ·
[Develop and customise](#develop-and-customise) · [Repository layout](#repository-layout) · [Security](#security)

## What it is

A production platform that QNBN runs in its own Azure subscription and administers itself. People sign in with
Microsoft Entra ID; Global Administrators give them roles in **Access management** and set everything up in **Admin**,
without code. The agents answer clients, run the NOC's runbooks, deliver orders, plan the network and prepare the
leaders' decisions. They work in the records QNBN's people use (Dynamics 365, Microsoft Fabric and the network twin),
within the permissions and guardrails QNBN sets, and a named person decides wherever a decision matters.

| | |
| --- | --- |
| AI agents | 12, each with its own skills, permissions, autonomy and tools |
| Service lines | 7, run end to end |
| Channels | Phone (Azure AI Voice Live), WhatsApp, SMS, email, Microsoft Teams, partners' AI agents (A2A) |
| Languages | English and Arabic |
| Microsoft Cloud | Azure, Microsoft 365, Dynamics 365, Microsoft Fabric, Microsoft 365 Copilot and Agent 365 |

## Enterprise application

The QNBN AI Workforce is engineered, tested and documented as an enterprise application. Identity, access control,
network isolation, audit, operations and integration are part of the product and its deployment kit from the first
deployment: none of the items below is left for a later phase, and none needs development work before go-live.

| Requirement | How the platform meets it |
| --- | --- |
| **Identity and sign-in** | Microsoft Entra ID single sign-on in front of the console (Azure Container Apps authentication) with the organisation's own sign-in page. People act as themselves everywhere: in the console, in Microsoft Teams, and from Microsoft 365 Copilot and Agent 365. Anyone not signed in reaches only the sign-in page and the callback paths, each of which verifies its caller. |
| **Role-based access control** | Built-in and custom roles, given to people or Entra security groups (membership read live from Microsoft Graph), permanent or time-bound with a justification. Every request is checked against the person's roles on the server, so someone without a role sees no data. Every setting is the Global Administrator's alone, people of other organisations can never hold that role, and nobody approves their own request. |
| **AI agents under control** | Each agent has its own permissions, autonomy level and spending limit; work above a limit waits for the designated approver, in the console or in Microsoft Teams. Guardrails screen or block actions and show their impact before they apply, one switch pauses every agent, and the agents say they are AI. With Agent 365 each agent also has its own Microsoft Entra agent identity that IT can disable. |
| **Network isolation** | The console has a private IP only (an internal Container Apps environment). Azure AI Services, AI Search, Azure SQL, Storage, the Container Registry and Key Vault are reached through private endpoints with public network access disabled. Only the paths Communication Services, Teams and outside parties call are published, through Azure Front Door Premium with a web application firewall over Private Link; any other path is refused. |
| **Identity-based access to Azure, keys in Key Vault** | One user-assigned managed identity with Azure RBAC reaches every Azure service: local authentication is off on AI Services and AI Search, Azure SQL accepts Microsoft Entra ID only, and the registry has no admin user. The keys of outside systems are set in **Admin**, write-only, and kept in Key Vault (RBAC, purge protection). No key or password is in the code, the container image or this repository. |
| **Verified traffic** | Communication Services callbacks and media streams are verified as tokens signed for the resource, Teams messages by Bot Framework tokens, and monitoring tools and connected systems by their own tokens or connector keys (kept only as hashes). Outbound webhooks are signed (HMAC-SHA256). Changes from other web origins are refused, and the public interfaces are rate-limited. |
| **Audit and compliance** | Everything people, agents, partners and the platform do is recorded in Azure SQL, each entry sealed with a hash of the one before and verifiable in **Audit & logs**, kept 365 days by default (up to 10 years) and copied to Log Analytics for Microsoft Sentinel. **Reports** cover security, access and privileges, administration changes, AI usage and cost, approvals, data access and compliance, exported, emailed or scheduled. |
| **Responsible AI and cost** | Answers are grounded in Azure AI Search and the systems' own records, with sources; Microsoft Foundry's content filters apply to every model. The **AI control center** meters every AI call (model, tokens, cost and time, never the prompt or the answer) against a monthly budget with alerts. |
| **Data residency** | Everything in West Europe; Azure AI Services in Sweden Central with Data Zone Standard deployments, so processing stays in the EU data zone; Communication Services data at rest in Europe. |
| **Resilience and monitoring** | The data share is backed up daily to a Recovery Services vault (copies kept 30 days, 12 weeks and 12 months) and Azure SQL restores to a point in time. Azure Monitor alerts, and in the app **Monitoring & alerts** (a tile per service, alert rules, quiet hours, a daily summary) and a system health view. Upgrades and roll-backs change only the image, never the data. |
| **Infrastructure as code** | Every Azure resource in Bicep, built from Azure Verified Modules. The deployment kit runs preflight, plan and what-if, deployment, verification and removal; each step is safe to repeat and ends with PASS, WARN or FAIL and the next step. One fixed production size, zone-redundant, and the organisation's Azure Policy tags on every resource. |
| **Tested and validated** | More than 1,200 automated tests. Every change is validated by the CI workflow (every Bicep file, the deployment kit, a planned private deployment, the tests and the container image), and the deployment was tested end to end in Azure at the production size. |
| **Integration without code** | Integrations are configured and tested in the app, never coded: Dynamics 365 (environments, modules, readiness check and setup), Microsoft Fabric, Microsoft Teams, Communication Services, Microsoft 365 Copilot, Copilot Studio and Agent 365 (MCP), partners' AI agents (A2A), TM Forum Open APIs, monitoring tools (Azure Monitor, Prometheus, Grafana, Zabbix, SolarWinds, Nagios, Splunk, ServiceNow, Datadog), any REST API (**Admin › Connections**, its key in Key Vault), and inbound and outbound webhooks. Everything the platform can do is a governed **platform action** and everything that happens a **platform event**, so new processes are composed in the **Designer**: no refactoring, no rebuild and no redeployment. |
| **Configuration without code** | The brand, the agents and their instructions, processes, messages, business rules, roles, dashboards, pages, channels and monitoring are set in **Admin** by Global Administrators: applied at once, audited, and kept across upgrades. |

## Features

| Area | What it does |
| --- | --- |
| **AI workforce and missions** | Every piece of work is a mission with its cast (agents, QNBN's people, partners' agents and clients), its live steps, what waits for a person and the value it delivers. **Services** runs the 7 service lines end to end, the **AI Orchestrator** builds with the workforce, and **Cases** carry one job across clients, partners and suppliers until the outcome is verified. |
| **Network operations** | The **NOC**: war room, alarm console and an **Alert centre** fed by QNBN's monitoring tools, escalation to the people on shift with the AI's triage, **Shifts & on-call**, OTDR fibre monitoring, the change calendar, the AI shift handover, the video wall and **NOC reports**. |
| **Foresight and the network twin** | Predictions, goals, forecasts, anomalies and client health. The network twin and its sandbox let the agents repair a degrading fibre, or stop digging next to a cable, before a client notices. |
| **Service delivery and planning** | Orders from Dynamics 365 run end to end through a Designer process, every order against R5 and every repair against R6. **Network planning** goes from a route on the map to an accepted connection, with capacity, shared-route risk and rollout. |
| **Human in the loop** | Approvals in Microsoft Teams, escalation rules (who is alerted, on which channel, after how long) and designated approvers. |
| **Integrations** | Dynamics 365 (Customer Service, Sales, Contact Center), Microsoft Fabric, Microsoft 365 Copilot, Copilot Studio and Agent 365 (MCP), partners' AI agents (A2A), TM Forum Open APIs, inbound webhooks and signals, outbound webhooks (Power Automate, Logic Apps, ServiceNow) and connections to QNBN's other systems. |
| **Governance** | Access management, guardrails, **Audit & logs** with search, filters and saved searches, and **Reports** on security, access, administration, the agents, AI usage and cost, approvals, communications, integrations, system health and compliance. |
| **Administered in the app** | **Admin**: the brand, agents, processes, messages, integrations, channels, data and storage, monitoring and alerts, and the **AI control center** (each feature's model and limits, the monthly budget, Voice Live tuning, a playground). The **Designer** builds processes with platform actions, agent jobs, schedules, event triggers and versions. |
| **Built-in documentation** | **About** explains every page, agent and integration; **Documentation** is the full manual with tutorials; **Deployment** is the deployment guide, in the app. |

## What makes it different

- **A workforce, not a chatbot.** The agents take work end to end as missions, with people, partners and clients in
  the loop, instead of only answering questions.
- **Built on QNBN's rules.** The CRA-approved tariffs, the Service Levels & Service Credits annex with R5 and R6, the
  working week, public holidays and the framework agreements: the agents quote, promise and account by them
  (**Admin › Processes**).
- **Real channels, real records.** Calls ring real phones, messages are delivered, and every step lands in Dynamics 365
  and Microsoft Fabric once they are connected.
- **Ahead of the fault.** Foresight, the network twin and its sandbox act before a client notices.
- **An enterprise application from day one.** Security, access control, audit, operations and integration come with
  the product and its deployment kit, set up in the app rather than coded ([Enterprise application](#enterprise-application)).

## Architecture

One container on **Azure Container Apps** (an internal, zone-redundant environment on two dedicated D16 nodes) runs the
console and the agents (Node.js 24; the console is React, built with Vite). It has its own user-assigned managed
identity: no passwords or keys between the app and Azure.

| Azure service | Used for |
| --- | --- |
| Azure AI Services (Sweden Central) | Azure OpenAI (`gpt-5.6-luna`, `text-embedding-3-small`, Data Zone Standard, or QNBN's own provisioned throughput), Azure AI Voice Live and Document Intelligence |
| Azure AI Search | The agents' knowledge |
| Azure SQL Database | The Designer's processes and the audit log |
| Azure Storage | The app's data share (Azure Files, backed up daily to a Recovery Services vault) and its event queues |
| Azure Communication Services and Email, Event Grid | Calls, SMS, WhatsApp and email, and their incoming events |
| Azure Front Door Premium with WAF, Azure Bot Service | The callback addresses, over Private Link; the Microsoft Teams bot |
| Azure Container Registry (Premium), Azure Key Vault | The image, built inside the network; the keys of outside systems |
| Microsoft Fabric capacity, Azure Maps | Analytics (Eventhouse) and maps |
| Log Analytics, Azure Monitor alerts | Logs, metrics and alerts |

Everything is deployed in **West Europe**, except Azure AI Services in **Sweden Central**, where Voice Live's realtime
models are offered (processed inside the EU data zone), with its private endpoint in West Europe. Azure SQL and AI
Search can also run in Sweden Central if West Europe lacks capacity.

## Deploy it

The deployment is scripted and documented end to end. Start with the deployment guide:

- [QNBN-AI-Workforce-Deployment-Guide.pdf](docs/deployment-guide/QNBN-AI-Workforce-Deployment-Guide.pdf) (also in
  [Word](docs/deployment-guide/QNBN-AI-Workforce-Deployment-Guide.docx)): prerequisites, the step-by-step deployment
  at the production size, acceptance, operations, removal and troubleshooting.
- [Deployment/](Deployment/): the deployment kit, with its own guide, [Deployment/README.md](Deployment/README.md).

In short:

1. **Before the deployment day**, the owners arrange what [part A](Deployment/README.md#a-before-the-deployment) of the
   kit's guide lists: GitHub Copilot Enterprise (or higher) for the engineer, the Azure subscription and its quota, two
   subnets in a West Europe VNet (a /27 for Container Apps and a /26 for the private endpoints), the private DNS zones,
   the outbound firewall rules, the people and their rights, the agents' mailbox, and a jump host inside the network
   with the tools in [Deployment machine prerequisites](#deployment-machine-prerequisites), **Docker Desktop** included.
2. **Bring the code into QNBN's GitHub organisation** as a private repository, then clone it on the jump host:

   ```powershell
   git clone --mirror https://github.com/zhshah/QNBN-AI-Workforce.git
   cd QNBN-AI-Workforce.git
   git push --mirror https://github.com/<qnbn-organisation>/<repository>.git
   ```

3. **Fill in one file**, [Deployment/deployment.parameters.psd1](Deployment/deployment.parameters.psd1), and check it
   offline: `./Deployment/scripts/Test-DeploymentParameters.ps1`.
4. **Deploy with GitHub Copilot.** The simple way: in VS Code, choose the **Autopilot** mode and **Allow all**
   permissions in Copilot Chat, then paste the prompt of [Simple deployment](Deployment/README.md#simple-deployment)
   (or type `/deploy-ai-workforce-unattended`). Copilot runs every phase on its own (preflight, the sign-in app
   registration, plan and what-if, deployment, Front Door, grants and verification) and stops only where a person must
   act. The guided way, `/deploy-ai-workforce`, explains each result and waits for a go at each gate. Without Copilot,
   run the same scripts in the same order.
5. **Set it up in the app.** The first Global Administrators sign in and follow
   [part C](Deployment/README.md#c-after-the-deployment-set-it-up-in-the-app): roles, AI, communications, Teams,
   Dynamics 365, Fabric, monitoring and QNBN's own rules.

The kit deploys the agreed production size, with nothing to choose: Container Apps on **2 × D16** nodes across
availability zones, **Azure SQL Business Critical 8 vCores** (zone-redundant, zone-redundant backups kept 35 days, 12
weeks and 12 months), **AI Search S1 with three replicas**, a **1 TiB** Premium data share with daily backup, a year of
logs and a **Fabric F16** capacity ([What is deployed](Deployment/README.md#what-is-deployed)). The models can come from
QNBN's own Azure OpenAI resource with provisioned throughput (PTU) in Sweden Central (`AI.ExistingResourceId`;
[part E](Deployment/README.md#e-provisioned-throughput-50-ptus-in-sweden-central) sets up 50 PTUs step by step, with
the prices); until it exists, the kit creates them. Upgrades, rollbacks and removal are in
[part D](Deployment/README.md#d-operate-and-update).

For a test environment, [scripts/deploy-enterprise.ps1](scripts/deploy-enterprise.ps1)
(`Get-Help ./scripts/deploy-enterprise.ps1 -Full`) deploys the same template with the Azure CLI, and the Azure
Developer CLI (`azd up`, [azure.yaml](azure.yaml)) deploys a public one.

## Deployment machine prerequisites

The deployment runs from one machine inside QNBN's network, the **jump host**: a virtual machine in the VNet (or a
peered one) that resolves the private DNS zones, reached through Azure Bastion or VPN, with local administrator rights
and the outbound access in [A3](Deployment/README.md#a3-firewall-outbound). Its operating system: **Windows 10 or 11,
Pro or Enterprise**.

> [!IMPORTANT]
> **Docker Desktop must be installed and running on the jump host.** The container registry is private and closed to
> the internet, so the deployment kit builds the app's image with Docker on the jump host and pushes it through the
> registry's private endpoint, for the first deployment and for every upgrade. The preflight stops if Docker isn't
> running.

| Tool | Version | Required | What it is for |
| --- | --- | --- | --- |
| **Docker Desktop** | Current, Linux containers (WSL 2) | **Yes, installed and running** | Builds the app's image and pushes it to the private registry |
| Visual Studio Code with GitHub Copilot (built in from VS Code 1.116) | Current | Yes | Runs the deployment (`/deploy-ai-workforce-unattended` or `/deploy-ai-workforce`), signed in with the GitHub Copilot Enterprise licence |
| PowerShell | 7.4 or later | Yes | Runs the deployment kit's scripts |
| Azure CLI | 2.60 or later, with the `containerapp` extension and Bicep | Yes | Deploys and checks the Azure resources |
| Git | Current | Yes | Clones and updates QNBN's private copy of this repository |
| Node.js | 24 or later | Optional | Runs the app's scripts and tests on the jump host |

- **Windows Server is not supported by Docker Desktop.** On an Azure virtual machine, choose a size that supports
  nested virtualization (Docker Desktop runs on WSL 2).
- **Docker licence:** Docker Desktop is free only for small businesses (fewer than 250 employees and less than USD 10
  million in annual revenue). Larger organisations and government entities need a paid Docker subscription (Pro, Team
  or Business) for the engineer who deploys.
- A **Linux** jump host works too: Docker Engine (free) takes Docker Desktop's place, with PowerShell 7 and the Azure CLI.

**Set up the jump host with one script.** In Windows PowerShell (a normal window, not *Run as administrator*), from the
repository's root:

```powershell
powershell -ExecutionPolicy Bypass -File .\Deployment\Setup-DevMachine.ps1
```

[Deployment/Setup-DevMachine.ps1](Deployment/Setup-DevMachine.ps1) checks every tool above and installs only what is
missing, from each vendor's official download after checking the installer's digital signature: PowerShell 7 (LTS),
the Azure CLI with Bicep and the `containerapp` extension, Git, WSL, Docker Desktop, and VS Code if it is missing.
Windows asks for administrator rights once; Node.js isn't installed, as the deployment doesn't need it. After WSL or
Docker Desktop is installed, restart Windows and run it again: it starts Docker Desktop (accept Docker's agreement the
first time) and ends with `RESULT: PASS`. Without Git yet, download the repository as a ZIP from GitHub to run it, then
clone the repository. The kit's preflight (`./Deployment/scripts/Test-AzurePrerequisites.ps1`) checks every tool again
before anything is deployed.

## Documentation

| Document | What it covers |
| --- | --- |
| [Deployment guide](docs/deployment-guide/QNBN-AI-Workforce-Deployment-Guide.pdf) (PDF, also [Word](docs/deployment-guide/QNBN-AI-Workforce-Deployment-Guide.docx)) | For the engineers and administrators who deploy: prerequisites, every step with its commands, acceptance checks, operations, removal and troubleshooting |
| [Deployment/README.md](Deployment/README.md) | The deployment kit: what to arrange, the parameter file, the Copilot prompt, the phases, what to set up in the app, operating and updating |
| [TECHNICAL-REFERENCE.md](TECHNICAL-REFERENCE.md) | Every deployment option and what it creates, the settings and keys, sign-in and the first administrators, upgrades and roll-backs, the integrations (Microsoft 365 Copilot, Agent 365, MCP, A2A, webhooks), reuse across industries, security and governance |
| **About** and **Documentation**, in the console | Every page, agent and integration in QNBN's words; the full manual with tutorials; **Set up in the app** |
| The scripts' own help | `Get-Help ./scripts/deploy-enterprise.ps1 -Full`, and each script's header |

## Develop and customise

You need Node.js 24 and, for the scripts, PowerShell 7.4 and the Azure CLI.

```powershell
npm ci
Copy-Item .env.example .env   # then set the three endpoints below; every setting is explained in the file
az login                      # the app signs in to Azure with your login: no keys
npm start                     # builds the console and starts the app on http://localhost:3000
npm test                      # the unit tests
```

A local copy needs an Azure AI Services resource and an Azure AI Search service (`VOICELIVE_ENDPOINT`,
`EMBEDDING_ENDPOINT` and `SEARCH_ENDPOINT` in `.env`); everything else is optional. It is for building and testing: it
rehearses calls with AI stand-ins and never places or answers live calls. In a deployment, most settings are made in
**Admin**. The validation workflow ([.github/workflows/validate.yml](.github/workflows/validate.yml)) builds every Bicep
file, checks the deployment kit, runs the tests and builds the container for every push to `main` and every pull
request.

## Repository layout

| Path | Contents |
| --- | --- |
| `Deployment/` | The deployment kit: the parameter file, the scripts, Copilot's instructions and the kit's guide |
| `docs/` | The deployment guide (Word and PDF) and the architecture diagram |
| `infra/` | Bicep for every Azure resource, built from Azure Verified Modules: `app.bicep`, `front-door.bicep` and `modules/` (`main.bicep` for `azd`) |
| `server/` | The Node.js server: the agents, missions, channels, integrations and API |
| `src/` | The console (React), with the in-app guide and documentation |
| `public/` | Brand assets, the agents' portraits and icons |
| `scripts/` | The enterprise deployment, the grants, Agent 365, and the Dynamics 365 and Fabric setup |
| `test/` | The unit tests |
| `.github/` | The validation workflow, a manual `azd` workflow and the Copilot skills `/deploy-ai-workforce` (guided) and `/deploy-ai-workforce-unattended` (simple) |
| `.open-design/` | The console's design system (Aurora Prism) and its prototype |
| `TECHNICAL-REFERENCE.md` | The technical reference (see [Documentation](#documentation)) |

## Security

- No secret, password or personal data is kept in this repository, and `.env` files are ignored by git.
- How the platform protects identity, the network, data and access: [Enterprise application](#enterprise-application).
- Please report a security concern to the solution owner below rather than in an issue.

---

**Solution Accelerator Developed by:**<br>
Zahir Hussain Shah<br>
Sr. Cloud & AI Solution Engineer<br>
Microsoft Qatar
