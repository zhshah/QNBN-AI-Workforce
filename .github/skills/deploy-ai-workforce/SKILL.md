---
name: deploy-ai-workforce
description: Deploy, update, verify or remove the AI Workforce privately in the organisation's own Azure subscription with the deployment kit in Deployment/, phase by phase, from the jump host. Use only when the engineer asks to deploy, redeploy, update, verify or remove the AI Workforce deployment.
disable-model-invocation: true
---

# Deploy the AI Workforce

Deploy the AI Workforce with the kit in `Deployment/`, with the engineer, from the jump host inside the organisation's
network.

1. Read [the deployment instructions](../../../Deployment/copilot-deployment-instructions.md) completely before running
   anything, and follow them exactly: their rules (section 1), the checks before you start (section 3), then the phases
   4.1 to 4.10 in order, and section 5 when something fails.
2. The values come only from [the parameter file](../../../Deployment/deployment.parameters.psd1). Never invent one:
   ask the engineer, show the exact change to the file and wait for a yes.
3. Run only the kit's scripts in `Deployment/scripts/`, from the repository's root, in PowerShell 7. Read the `RESULT:`
   and `NEXT:` lines at the end of each one: PASS goes on, WARN is read to the engineer first, FAIL stops.
4. Stop at each gate (before deploying, before Front Door, before any rerun after a failure) and whenever a person must
   sign in, type a password, approve, or act in another portal. Never ask for a secret in the chat.
5. After each phase, say what ran, its result and what comes next. At the end, hand over as phase 4.10 says, with part C
   of [the guide](../../../Deployment/README.md) for what the administrators set up in the app.

If the engineer only asks to verify an existing deployment, run phase 4.9
(`./Deployment/scripts/Test-WorkforceDeployment.ps1`) and report its findings. If they ask to remove a test deployment,
follow rule 10: `./Deployment/scripts/Remove-WorkforceDeployment.ps1 -WhatIf` first, then they run it themselves.
