# QNBN AI Workforce

**An AI workforce for Qatar National Broadband Network (QNBN):** 12 AI agents that work with QNBN's people, partners,
suppliers and clients on the phone, WhatsApp, SMS, email and Microsoft Teams, and with partners' own AI agents, to
deliver QNBN's services end to end on the Microsoft Cloud.

> **Private and confidential.** This repository is shared with QNBN and its deployment partner to deploy and customise
> the solution. Do not redistribute it outside these organisations.

![The QNBN AI Workforce in Azure: private network, services and integrations](docs/images/architecture.png)

**Contents:** [What it is](#what-it-is) · [Features](#features) · [What makes it different](#what-makes-it-different) ·
[Architecture](#architecture) · [Deploy it](#deploy-it) · [Develop and customise](#develop-and-customise) ·
[Repository layout](#repository-layout) · [Security](#security)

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

## Features

| Area | What it does |
| --- | --- |
| **AI workforce and missions** | Every piece of work is a mission with its cast (agents, QNBN's people, partners' agents and clients), its live steps, what waits for a person and the value it delivers. **Services** runs the 7 service lines end to end, the **AI Orchestrator** builds with the workforce, and **Cases** carry one job across clients, partners and suppliers until the outcome is verified. |
| **Network operations** | The **NOC**: war room, alarm console and an **Alert centre** fed by QNBN's monitoring tools, escalation to the people on shift with the AI's triage, **Shifts & on-call**, OTDR fibre monitoring, the change calendar, the AI shift handover, the video wall and **NOC reports**. |
| **Foresight and the network twin** | Predictions, goals, forecasts, anomalies and client health. The network twin and its sandbox let the agents repair a degrading fibre, or stop digging next to a cable, before a client notices. |
| **Service delivery and planning** | Orders from Dynamics 365 run end to end through a Designer process, every order against R5 and every repair against R6. **Network planning** goes from a route on the map to an accepted connection, with capacity, shared-route risk and rollout. |
| **Human in the loop** | Approvals in Microsoft Teams, escalation rules (who is alerted, on which channel, after how long) and designated approvers. |
| **Integrations** | Dynamics 365 (Customer Service, Sales, Contact Center), Microsoft Fabric, Microsoft 365 Copilot, Copilot Studio and Agent 365 (MCP), partners' AI agents (A2A), TM Forum Open APIs, inbound webhooks and signals, outbound webhooks (Power Automate, Logic Apps, ServiceNow) and connections to QNBN's other systems. Everything the platform can do is a governed catalog of **platform actions**, and everything that happens is a stream of **platform events**. |
| **Governance** | Microsoft Entra ID sign-in; roles for people or Entra security groups, permanent or time-bound; guardrails, and one switch that pauses every agent. **Audit & logs** keeps everything people, agents, partners and the platform do in Azure SQL, sealed against tampering, with search, filters and saved searches. **Reports** cover security, access, administration, the agents, AI usage and cost, approvals, communications, integrations, system health and compliance: exported, emailed or scheduled. |
| **Administered in the app** | **Admin**: the brand, agents, processes, messages, integrations, channels, data and storage, monitoring and alerts, and the **AI control center** (every AI call metered by feature, each feature's model and limits, a monthly budget with alerts, Voice Live tuning, a playground). The **Designer** builds processes with platform actions, agent jobs, schedules, event triggers and versions. |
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
- **Governed and audited.** Every action is checked against the person's roles, the agent's permissions and the
  guardrails, and everything is in the sealed audit trail.
- **Private by design.** It runs in QNBN's own subscription and network: the console has a private address only, every
  data and AI service is reached through a private endpoint, and only the signed callback paths are published, through
  Azure Front Door Premium with a web application firewall.
- **Set up without code.** The brand, agents, processes, messages, integrations, channels and monitoring are configured
  in **Admin**: no code change and no redeployment.

## Architecture

One container on **Azure Container Apps** (an internal environment on a dedicated D4 workload profile) runs the console
and the agents (Node.js 24; the console is React, built with Vite). It has its own user-assigned managed identity: no
passwords or keys between the app and Azure.

| Azure service | Used for |
| --- | --- |
| Azure AI Services (Sweden Central) | Azure OpenAI (`gpt-5.6-luna`, `text-embedding-3-small`, Data Zone Standard), Azure AI Voice Live and Document Intelligence |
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
   the outbound firewall rules, the people and their rights, the agents' mailbox, and a jump host inside the network.
2. **Bring the code into QNBN's GitHub organisation** as a private repository, then clone it on the jump host:

   ```powershell
   git clone --mirror https://github.com/zhshah/QNBN-AI-Workforce.git
   cd QNBN-AI-Workforce.git
   git push --mirror https://github.com/<qnbn-organisation>/<repository>.git
   ```

3. **Fill in one file**, [Deployment/deployment.parameters.psd1](Deployment/deployment.parameters.psd1), and check it
   offline: `./Deployment/scripts/Test-DeploymentParameters.ps1`.
4. **Deploy with GitHub Copilot.** In VS Code, open Copilot Chat in Agent mode and type `/deploy-ai-workforce`. Copilot
   runs the kit's scripts phase by phase (preflight, the sign-in app registration, plan and what-if, deployment, Front
   Door, grants and verification), explains each result and stops whenever a person must act. Without Copilot, run the
   same scripts in the same order.
5. **Set it up in the app.** The first Global Administrators sign in and follow
   [part C](Deployment/README.md#c-after-the-deployment-set-it-up-in-the-app): roles, AI, communications, Teams,
   Dynamics 365, Fabric, monitoring and QNBN's own rules.

The kit deploys the agreed production size, **Launch**: Container Apps on a dedicated D4 profile, AI Search S1 with two
replicas, Azure SQL General Purpose with 2 vCores, a 256 GiB Premium data share with daily backup and a Fabric F8
capacity. **Full** (a 768 GiB share and Fabric F16) is one setting away (`Sizing.Profile`). Upgrades, rollbacks and
removal are in [part D](Deployment/README.md#d-operate-and-update).

For a test environment, [scripts/deploy-enterprise.ps1](scripts/deploy-enterprise.ps1)
(`Get-Help ./scripts/deploy-enterprise.ps1 -Full`) deploys the same template with the Azure CLI, and the Azure
Developer CLI (`azd up`, [azure.yaml](azure.yaml)) deploys a public one.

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

| Folder | Contents |
| --- | --- |
| `Deployment/` | The deployment kit: the parameter file, the scripts, Copilot's instructions and the kit's guide |
| `docs/` | The deployment guide (Word and PDF) and the architecture diagram |
| `infra/` | Bicep for every Azure resource, built from Azure Verified Modules: `app.bicep`, `front-door.bicep` and `modules/` (`main.bicep` for `azd`) |
| `server/` | The Node.js server: the agents, missions, channels, integrations and API |
| `src/` | The console (React), with the in-app guide and documentation |
| `public/` | Brand assets, the agents' portraits and icons |
| `scripts/` | The enterprise deployment, the grants, Agent 365, and the Dynamics 365 and Fabric setup |
| `test/` | The unit tests |
| `.github/` | The validation workflow, a manual `azd` workflow and the `/deploy-ai-workforce` Copilot skill |

## Security

- No secret is kept in this repository. The app reaches Azure with its managed identity; the keys of outside systems
  are kept in Key Vault and set in **Admin**, write-only. `.env` files are ignored by git.
- The deployment is private: no data or AI service has public network access, and the console has a private address
  only.
- Please report a security concern to the solution owner below rather than in an issue.

---

Solution designed and developed by **Zahir Hussain Shah**, Microsoft.
