# Instructions for GitHub Copilot: the unattended deployment

The engineer has filled in [deployment.parameters.psd1](deployment.parameters.psd1), signed in to Azure, and asked you
to deploy the AI Workforce **unattended**. Their request approves every phase below and the changes of section 3: run
the phases in order without asking for confirmation, decide only what this file lets you decide, and stop only where
section 4 says a person must act.

Read [copilot-deployment-instructions.md](copilot-deployment-instructions.md) completely first. Its rules, the phases'
details (its section 4) and the failures table (its section 5) apply, with the four changes below.

## 1. What changes in unattended mode

| Rule of the guided procedure | Unattended |
| --- | --- |
| 2. Ask for a missing value | Never ask during the run, and never invent a value: a missing value stops the run at phase 4.1 (section 4). The only changes you make to the parameter file are those of section 3. |
| 5. Gates | Approved in advance: go on after the what-if and into Front Door without waiting, unless the what-if deletes something (phase 4.4). |
| 6. WARN | Note each warning with its owner and fix, go on, and list it in the hand-over. A FAIL still stops, unless this file says how to go on. |
| 8. Progress | One line per phase, for example `4.2 Preflight: PASS, 2 warnings noted. Next: 4.3 sign-in app.` |

Everything else stands: only the kit's scripts and the read-only `az` commands named here or in the guided procedure
(rule 1), no secrets (rule 3), people act for themselves (rule 4), one thing at a time (rule 7), never edit
`Deployment/state/` (rule 9), and never remove anything (rule 10).

## 2. The run

Use one terminal at the repository's root for the whole run. It must be PowerShell 7.4 or later
(`$PSVersionTable.PSVersion`); if it isn't, run `pwsh` in it first. Then run once, so that no script waits for typed
input (set it again in any other terminal you open):

```powershell
$env:WORKFORCE_KIT_NONINTERACTIVE = '1'
```

Run each command in the foreground and wait until it ends: its last two lines, `RESULT:` and `NEXT:`, are its result (a
script that runs another one prints that one's `RESULT:` line first). Phases 4.5 and 4.6 run for up to 50 and 35
minutes: if your terminal tool returns before the end, keep reading the same terminal's output until the command ends.
Never start a command again while it runs, and never stop it.

| Phase | Run | Then |
| --- | --- | --- |
| 4.1 | `./Deployment/scripts/Test-DeploymentParameters.ps1` | Offline. FAIL: stop with the list of values to fill in. |
| 4.2 | The sign-in and the tools (below), then `./Deployment/scripts/Test-AzurePrerequisites.ps1` | FAILs listed in section 3: make their changes, then run 4.1 and 4.2 again. Any other FAIL: stop. |
| 4.3 | `./Deployment/scripts/New-SignInAppRegistration.ps1` | A WARN about consent: go on (an Entra administrator grants it; it goes to the hand-over). |
| 4.4 | `./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Plan`, then `-Mode WhatIf` | Count the Create, Modify and Delete lines and say them in the phase's line. A Delete: stop. Otherwise go on. |
| 4.5 | `./Deployment/scripts/Invoke-WorkforceDeployment.ps1 -Mode Deploy` | 30 to 50 minutes. A failure listed in section 3: make its change, then run 4.1 and 4.5 again. |
| 4.6 | `./Deployment/scripts/Deploy-FrontDoor.ps1` | 15 to 35 minutes. A WARN that says to run it again in a few or 10 minutes (Front Door still propagating, or its private endpoint connection not approved yet): `Start-Sleep -Seconds 600`, then run it again, at most twice; a WARN left after that goes to the hand-over. With `Publishing.PublicHostName`, until the engineer has confirmed phase 4.7: stop for phase 4.7. |
| 4.7 | Only with `Publishing.PublicHostName` | The engineer runs it (section 4); never run it yourself. When they confirm it is done, run 4.6 again: while it WARNs that the domain's validation is pending, `Start-Sleep -Seconds 900` and run it again, up to 4 times. Still pending after that: stop at phase 4.6. |
| 4.8 | `./Deployment/scripts/Grant-WorkforceAccess.ps1`, never with `-RunMailboxGrant` | The commands it prints for administrators go to the hand-over. Go on. |
| 4.9 | `./Deployment/scripts/Test-WorkforceDeployment.ps1` | A FAIL in the area *In the container* (the app's roles take up to 10 minutes to apply): `Start-Sleep -Seconds 600`, then run it again, at most twice. A FAIL left after that, or any other FAIL: stop at phase 4.9. |
| 4.10 | The hand-over (section 5) | |

The sign-in and the tools, once phase 4.1 has passed (its values are then real):

1. `az account show --query "{tenant:tenantId, user:user.name, subscription:id}" -o json`: the tenant must be
   `Azure.TenantId`; if the subscription isn't `Azure.SubscriptionId`, run
   `az account set --subscription <Azure.SubscriptionId>`. Not signed in, or another tenant: stop.
2. `pwsh --version`, `az version`, `git --version` and `docker info`. If Docker Desktop is installed but `docker info`
   doesn't answer, start it (`Start-Process "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"`) and wait until
   `docker info` answers, up to 3 minutes. A tool missing, or Docker not answering: stop.

The `-WhatIf` previews of phases 4.3, 4.6 and 4.8 are for an engineer who reads along: skip them.

## 3. What you may change without asking

The engineer approved Sweden Central for Azure SQL, Azure AI Search and the Microsoft Fabric capacity when West Europe
can't provide them. For each FAIL below (the preflight's line starts with these words, then gives the size and the
region), make its next change: edit that one line of the parameter file and say so in the phase's line. With several
such FAILs at once, make all their changes, then run phase 4.1 and the phase that failed again. A check that still
fails after its last change stops the run.

| What failed | First change | If it fails again |
| --- | --- | --- |
| Preflight `Azure SQL in` (the region restricts the subscription) or `Azure SQL Business Critical: 8 vCores` (quota); in phase 4.5, `ProvisioningDisabled` or "Provisioning is restricted in this region" for Azure SQL | `Azure.SqlLocation = 'swedencentral'` | Stop |
| Preflight `Azure AI Search: one S1 service` (quota); in phase 4.5, `ResourcesForSkuUnavailable` or a quota error for Azure AI Search | `Azure.SearchLocation = 'swedencentral'` | Stop |
| Preflight `Microsoft Fabric: 16 capacity units` (quota); in phase 4.5, a quota error for the Fabric capacity | `Azure.FabricLocation = 'swedencentral'` | `Services.FabricCapacity = $false`: the app runs without it, and the hand-over says how to add it |

Make a change only when that resource doesn't exist yet: never move an existing server, service or capacity. Check it
first, read-only, with the type `Microsoft.Sql/servers`, `Microsoft.Search/searchServices` or
`Microsoft.Fabric/capacities`:

```powershell
az group exists --name <Azure.ResourceGroupName>
az resource list --resource-group <Azure.ResourceGroupName> --resource-type <type> --query "[].name" --output tsv
```

`false` from the first, or nothing from the second: it doesn't exist, so make the change. A name: it exists, so stop. An
error: you can't tell, so stop.

A preflight WARN that a quota can't be read until a provider is registered needs nothing: phase 4.5 registers it.

## 4. When to stop

Stop when:

- Phase 4.1 fails: list each value with its key, what it needs and who provides it (the file's comments say).
- The sign-in is missing, expired or in another tenant (the engineer runs `az login --tenant <Azure.TenantId>` in their
  own terminal), a tool is missing, or Docker doesn't start ([README.md, A6](README.md#a6-jump-host)).
- A FAIL that section 3 doesn't fix, or that still fails after its last change: name the check, its owner and its fix
  (the preflight's report has them), and give the exact command the person runs.
- The what-if would delete a resource.
- A phase you ran again fails again with the same error, unless section 3 or the phase's row in section 2 says what
  to do next (Fabric's second change, and the waits of phases 4.6, 4.7 and 4.9 within their limits).
- Phase 4.6 still says the custom domain's validation is pending after the waits of phase 4.7: the DNS team checks the
  TXT record `_dnsauth.<name>` in public DNS (`Deployment/state/<resource group>/dns-records.md`); when the engineer
  replies, run 4.6 again.
- Phase 4.7 (only with a custom domain): give the engineer the command to run in their own terminal,
  `./Deployment/scripts/Set-WorkforceCustomDomain.ps1 -PfxPassword (Read-Host -AsSecureString 'Certificate password')`,
  and the DNS records in `Deployment/state/<resource group>/dns-records.md` for the DNS team.
- Anything that this file and section 5 of the guided instructions don't cover: show the failing lines, say what you
  think happened and propose the fix. Never work around a failure by deploying another way.

**Stopping ends your turn.** Write the hand-over (section 5) with `RESULT: Stopped at phase <n>: <why>`, and end your
response: the request is complete until the engineer writes again. If you are continued without a new message from the
engineer (for example in Autopilot mode), run nothing: answer in one line that you are waiting for the engineer, and for
what. When the engineer replies that it is fixed (for example "continue"), run the phase that stopped again and go on
unattended from there.

## 5. The hand-over

End the run with this, filled in from the scripts' output and `Deployment/state/<resource group>/` (read it, never edit
it):

```text
RESULT: Deployed | Deployed, with actions for people | Stopped at phase <n>: <why>
Console:    https://<PUBLIC_HOSTNAME>   (from inside the network; the first sign-in: <SignIn.GlobalAdmins>)
Callbacks:  https://<CALLBACK_HOSTNAME>   (the custom domain, or else Front Door's endpoint)
Front Door: <its endpoint's host name>
Identity:   client ID <id>, principal ID <id>
Reports:    Deployment/state/<rg>/preflight-<time>.md, verification-<time>.md
Changed in the parameter file: <nothing, or each key: old -> new, and why>
For people:
  1. <owner>: <what to do, with the exact command the script printed>
Then: part C of Deployment/README.md, set it up in the app.
```

`Deployed` needs phase 4.9 without a FAIL and nothing left for people; without a FAIL but with warnings or
administrators' commands left, it is `Deployed, with actions for people`. The usual actions: the sign-in app's admin
consent (an Entra administrator), the Microsoft Graph and mailbox grants of phase 4.8 (a Privileged Role Administrator
and an Exchange administrator), every remaining WARN with its owner, and, when section 3 set
`Services.FabricCapacity = $false`, the Fabric quota request, after which the engineer sets it back to `$true` (with
`Azure.FabricLocation` where the quota was granted) and runs phases 4.4 and 4.5 again.
