---
name: deploy-ai-workforce-unattended
description: Deploy the AI Workforce unattended from a filled-in Deployment/deployment.parameters.psd1, every phase in order without asking for confirmation, stopping only where a person must act. Use only when the engineer asks for the unattended deployment.
disable-model-invocation: true
---

# Deploy the AI Workforce, unattended

The engineer has filled in the parameter file, is signed in to Azure, and approves every phase of the deployment now.

1. Before running anything, read completely, in this order:
   [the unattended procedure](../../../Deployment/copilot-unattended-deployment.md),
   [the deployment instructions](../../../Deployment/copilot-deployment-instructions.md) and
   [the guide](../../../Deployment/README.md). Follow them exactly.
2. Run phases 4.1 to 4.10 in order with the kit's scripts in `Deployment/scripts/`, from the repository's root, in
   PowerShell 7, without asking for confirmation.
3. Take every value from [the parameter file](../../../Deployment/deployment.parameters.psd1) and never invent one.
   Change it only as section 3 of the unattended procedure allows (Sweden Central when West Europe can't provide a
   service).
4. Stop only where section 4 of the unattended procedure says a person must act, and then end your turn with the
   hand-over: run nothing more until the engineer writes again. Never ask for a secret, and never remove anything.
5. Write one line per phase, and end with the hand-over of section 5.
