<#
.SYNOPSIS
    Sets up the machine that deploys the AI Workforce (the jump host): installs the tools the deployment needs, and only
    those, then checks them.

.DESCRIPTION
    Run it once on a new jump host, before the deployment, as the engineer who deploys, in a normal Windows PowerShell
    window (PowerShell 7 works too). It checks each tool, lists what it will install, asks once, installs from each
    vendor's official download (it checks the installer's digital signature before running it), then checks again.

      PowerShell 7.4 or later      PowerShell 7 LTS, the MSI from github.com/PowerShell/PowerShell
      Azure CLI 2.60 or later      the MSI from aka.ms/installazurecliwindowsx64, then Bicep and the containerapp
                                   extension
      Git                          github.com/git-for-windows/git
      WSL 2.1.5 or later           Virtual Machine Platform and the WSL package (the MSI from github.com/microsoft/WSL):
                                   Docker Desktop runs on it
      Docker Desktop               desktop.docker.com, for all users; then started, and its engine checked
      VS Code with GitHub Copilot  only if VS Code is missing (update.code.visualstudio.com); VS Code 1.116 and later
                                   have GitHub Copilot built in, an older one gets the GitHub Copilot Chat extension

    Nothing else is installed (Node.js isn't needed to deploy), and what is already there is kept. Windows asks for
    administrator rights once, only when something must be installed; the Azure CLI's extension, Bicep and Docker
    Desktop then run as you. After WSL or Docker Desktop is installed, restart Windows and run it again: it starts
    Docker Desktop (the first time, accept Docker's Subscription Service Agreement in its window) and waits for its
    engine.

    The last lines are "RESULT: PASS|WARN|FAIL - <summary>" and "NEXT: <what to do>". Exit code 0: ready; 3010: restart
    Windows, then run it again; 1: not ready. The log: %TEMP%\ai-workforce-setup\setup-<date>.log.

.PARAMETER CheckOnly
    Checks and reports only: installs and starts nothing.

.PARAMETER Force
    Installs without asking first.

.EXAMPLE
    # In Windows PowerShell, from the repository's root (or the folder this file was saved in)
    powershell -ExecutionPolicy Bypass -File .\Deployment\Setup-DevMachine.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\Deployment\Setup-DevMachine.ps1 -CheckOnly
#>
[CmdletBinding()]
param(
    [switch] $CheckOnly,
    [switch] $Force,
    # Set by this script for the copy it starts with administrator rights: what that copy installs, and its results.
    [Parameter(DontShow)] [string] $InstallList = '',
    [Parameter(DontShow)] [string] $ResultPath = ''
)

# Windows PowerShell 5.1 runs this file (PowerShell 7 may be what it installs): keep it ASCII, without PowerShell 7
# syntax (Deployment/scripts/Test-Kit.ps1 checks both).
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# Windows PowerShell may offer only TLS 1.0, which the download sites refuse; a proxy that asks gets your Windows sign-in.
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
try { [Net.WebRequest]::DefaultWebProxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } catch { }

$MinimumPowerShell = [version]'7.4.0'
$MinimumAzureCli = [version]'2.60.0'
$MinimumWsl = [version]'2.1.5'
$CopilotBuiltIn = [version]'1.116.0'
$DockerWaitSeconds = 300
$WorkFolder = Join-Path ([IO.Path]::GetTempPath()) 'ai-workforce-setup'
$Downloads = Join-Path $WorkFolder 'downloads'
$InstallOrder = @('Wsl', 'PowerShell', 'AzureCli', 'Git', 'VSCode', 'Docker')
$Titles = @{ Wsl = 'WSL'; PowerShell = 'PowerShell 7 (LTS)'; AzureCli = 'Azure CLI'; Git = 'Git'; VSCode = 'VS Code'; Docker = 'Docker Desktop' }
$script:LogPath = ''

function Write-Step([string] $Message) { Write-Host "==> $Message" -ForegroundColor Cyan }
function Write-Ok([string] $Message) { Write-Host "  [OK]   $Message" -ForegroundColor Green }
function Write-Info([string] $Message) { Write-Host "  [INFO] $Message" -ForegroundColor Gray }
function Write-Warn([string] $Message) { Write-Host "  [WARN] $Message" -ForegroundColor Yellow }
function Write-Fail([string] $Message) { Write-Host "  [FAIL] $Message" -ForegroundColor Red }

function Start-Log([string] $Path) {
    try {
        Start-Transcript -LiteralPath $Path -Append | Out-Null
        $script:LogPath = $Path
    } catch { $script:LogPath = '' }
}

function Stop-Log { if ($script:LogPath) { try { Stop-Transcript | Out-Null } catch { } } }

function Invoke-Program {
    # Runs a program and returns its exit code, its output and its error output; neither stops the script.
    param([Parameter(Mandatory)] [string] $FilePath, [string[]] $Arguments = @())
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $items = @(& $FilePath @Arguments 2>&1)
        $code = $LASTEXITCODE
    } catch {
        return [pscustomobject]@{ ExitCode = -1; Output = ''; Errors = $_.Exception.Message }
    } finally {
        $ErrorActionPreference = $previous
    }
    $output = @($items | Where-Object { $_ -isnot [Management.Automation.ErrorRecord] } | ForEach-Object { [string]$_ })
    $errors = @($items | Where-Object { $_ -is [Management.Automation.ErrorRecord] } | ForEach-Object { [string]$_ })
    return [pscustomobject]@{ ExitCode = $code; Output = ($output -join "`n").Trim(); Errors = ($errors -join "`n").Trim() }
}

function Invoke-Quiet {
    # Runs a program with no input and no window, so it can never wait for a key or a password (pip asks for one behind
    # some package feeds). After TimeoutSeconds its process tree is stopped.
    param([Parameter(Mandatory)] [string] $FilePath, [string[]] $Arguments = @(), [int] $TimeoutSeconds = 0)
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = $FilePath
    $info.Arguments = $Arguments -join ' '
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = [Text.Encoding]::UTF8
    $info.StandardErrorEncoding = [Text.Encoding]::UTF8
    $process = [Diagnostics.Process]::Start($info)
    $process.StandardInput.Close()
    $output = $process.StandardOutput.ReadToEndAsync()
    $errors = $process.StandardError.ReadToEndAsync()
    if ($TimeoutSeconds -gt 0 -and -not $process.WaitForExit($TimeoutSeconds * 1000)) {
        $null = Invoke-Program (Join-Path $env:SystemRoot 'System32\taskkill.exe') @('/PID', [string]$process.Id, '/T', '/F')
        return [pscustomobject]@{ ExitCode = -2; Output = "stopped after $([int]($TimeoutSeconds / 60)) minutes without an answer" }
    }
    $process.WaitForExit()
    $text = (($output.Result + "`n" + $errors.Result) -replace "`0", '').Trim()
    return [pscustomobject]@{ ExitCode = $process.ExitCode; Output = $text }
}

function Update-SessionPath {
    # This window's PATH, with what the installers just added to the machine's and the user's.
    $entries = New-Object Collections.Generic.List[string]
    $seen = New-Object 'Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    foreach ($part in @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), $env:Path)) {
        foreach ($entry in ([string]$part -split ';')) {
            $entry = $entry.Trim()
            if ($entry -and $seen.Add($entry)) { $entries.Add($entry) }
        }
    }
    $env:Path = $entries -join ';'
}

function Find-Program([string] $Name, [string[]] $Candidates = @()) {
    $command = Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { return $command.Path }
    foreach ($candidate in $Candidates) { if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { return $candidate } }
    return $null
}

function Get-InstallLocations([string] $DisplayName) {
    # Where Windows' list of installed programs says a program is (for one installed outside the usual folder).
    $locations = New-Object Collections.Generic.List[string]
    foreach ($root in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall') {
        if (-not (Test-Path -Path $root)) { continue }
        foreach ($key in @(Get-ChildItem -Path $root -ErrorAction SilentlyContinue)) {
            $values = Get-ItemProperty -Path $key.PSPath -ErrorAction SilentlyContinue
            if (-not $values -or -not $values.PSObject.Properties['DisplayName'] -or -not $values.PSObject.Properties['InstallLocation']) { continue }
            if ([string]$values.DisplayName -like $DisplayName -and $values.InstallLocation) { $locations.Add([string]$values.InstallLocation) }
        }
    }
    return $locations.ToArray()
}

function Get-VersionIn([string] $Text) {
    $match = [regex]::Match([string]$Text, '(\d+)\.(\d+)\.(\d+)')
    if ($match.Success) { return [version]$match.Value }
    return $null
}

function Test-Administrator {
    $principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Test-Interactive {
    # As the kit decides it: no CI, no -NonInteractive, a keyboard.
    if ($env:WORKFORCE_KIT_NONINTERACTIVE -or $env:CI -or $env:GITHUB_ACTIONS -or $env:TF_BUILD) { return $false }
    foreach ($argument in [Environment]::GetCommandLineArgs()) { if ($argument -match '^-noni') { return $false } }
    try { if ([Console]::IsInputRedirected) { return $false } } catch { return $false }
    return [Environment]::UserInteractive
}

function Get-WindowsFacts {
    $facts = [pscustomobject]@{ Caption = 'Windows'; Build = [Environment]::OSVersion.Version.Build; Server = $false; Arm = $false; MemoryGB = [double]0; Virtual = $false }
    try {
        $os = Get-CimInstance -ClassName Win32_OperatingSystem
        $computer = Get-CimInstance -ClassName Win32_ComputerSystem
        $facts.Caption = ([string]$os.Caption).Trim()
        $facts.Build = [int]$os.BuildNumber
        $facts.Server = ([int]$os.ProductType -ne 1)
        $facts.MemoryGB = [math]::Round([double]$computer.TotalPhysicalMemory / 1GB, 1)
        $facts.Virtual = ([string]$computer.Model -match 'Virtual|VMware|KVM|HVM')
    } catch { }
    try { $facts.Arm = ([string][Runtime.InteropServices.RuntimeInformation]::OSArchitecture -eq 'Arm64') } catch { $facts.Arm = ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') }
    return $facts
}

function Get-DockerEngine([string] $Docker) {
    $engine = [pscustomobject]@{ Running = $false; Version = ''; Os = '' }
    if (-not $Docker) { return $engine }
    $run = Invoke-Program $Docker @('version', '--format', '{{.Server.Version}} {{.Server.Os}}')
    if ($run.ExitCode -eq 0 -and $run.Output -match '^(\S+)\s+(\S+)') {
        $engine.Running = $true
        $engine.Version = $Matches[1]
        $engine.Os = $Matches[2]
    }
    return $engine
}

function Get-ToolState {
    $state = @{}

    $path = Find-Program 'pwsh' @((Join-Path $env:ProgramFiles 'PowerShell\7\pwsh.exe'))
    $version = $null
    if ($path) { $version = Get-VersionIn (Invoke-Program $path @('--version')).Output }
    $state.PowerShell = [pscustomobject]@{ Path = $path; Version = $version; Ok = [bool]($version -and $version -ge $MinimumPowerShell) }

    $candidates = @((Join-Path $env:ProgramFiles 'Microsoft SDKs\Azure\CLI2\wbin\az.cmd'))
    if (${env:ProgramFiles(x86)}) { $candidates += Join-Path ${env:ProgramFiles(x86)} 'Microsoft SDKs\Azure\CLI2\wbin\az.cmd' }
    $path = Find-Program 'az' $candidates
    $version = $null
    $containerApp = ''
    $bicep = $null
    if ($path) {
        $run = Invoke-Program $path @('version', '--output', 'json')
        if ($run.ExitCode -eq 0) {
            try {
                $json = $run.Output | ConvertFrom-Json
                $version = Get-VersionIn $json.'azure-cli'
                $extensions = $json.PSObject.Properties['extensions']
                if ($extensions -and $extensions.Value -and $extensions.Value.PSObject.Properties['containerapp']) { $containerApp = [string]$extensions.Value.containerapp }
            } catch { }
        }
        if ($version) {
            $run = Invoke-Program $path @('bicep', 'version')
            if ($run.ExitCode -eq 0) { $bicep = Get-VersionIn $run.Output }
        }
    }
    $state.AzureCli = [pscustomobject]@{ Path = $path; Version = $version; Ok = [bool]($version -and $version -ge $MinimumAzureCli); ContainerApp = $containerApp; Bicep = $bicep }

    $path = Find-Program 'git' @((Join-Path $env:ProgramFiles 'Git\cmd\git.exe'))
    $version = $null
    if ($path) { $version = Get-VersionIn (Invoke-Program $path @('--version')).Output }
    $state.Git = [pscustomobject]@{ Path = $path; Version = $version; Ok = [bool]$version }

    # The WSL package (from GitHub or the Microsoft Store) lives in Program Files; Windows' own wsl.exe is only a stub.
    $path = Join-Path $env:ProgramFiles 'WSL\wsl.exe'
    $version = $null
    if (Test-Path -LiteralPath $path) { $version = Get-VersionIn (Get-Item -LiteralPath $path).VersionInfo.FileVersion }
    $state.Wsl = [pscustomobject]@{ Path = $path; Version = $version; Ok = [bool]($version -and $version -ge $MinimumWsl) }

    $desktop = $null
    foreach ($candidate in (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'), (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe')) {
        if (-not $desktop -and (Test-Path -LiteralPath $candidate)) { $desktop = $candidate }
    }
    $version = $null
    foreach ($key in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Docker Desktop', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Docker Desktop') {
        $values = Get-ItemProperty -Path $key -Name DisplayVersion -ErrorAction SilentlyContinue
        if (-not $version -and $values) { $version = Get-VersionIn $values.DisplayVersion }
    }
    $path = Find-Program 'docker' @((Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe'), (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'))
    $engine = Get-DockerEngine $path
    $state.Docker = [pscustomobject]@{ Desktop = $desktop; Path = $path; Version = $version; Running = $engine.Running; Engine = $engine.Version; Os = $engine.Os; Ok = [bool]($desktop -and $engine.Running -and $engine.Os -eq 'linux') }

    $path = Find-Program 'code' @((Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\bin\code.cmd'), (Join-Path $env:ProgramFiles 'Microsoft VS Code\bin\code.cmd'))
    if (-not $path) {
        foreach ($location in Get-InstallLocations 'Microsoft Visual Studio Code*') {
            $candidate = Join-Path $location 'bin\code.cmd'
            if (-not $path -and (Test-Path -LiteralPath $candidate)) { $path = $candidate }
        }
    }
    $version = $null
    $copilot = ''
    if ($path) {
        $version = Get-VersionIn (Invoke-Program $path @('--version')).Output
        if ($version -and $version -ge $CopilotBuiltIn) { $copilot = 'built in' }
        elseif ($version) {
            $line = @((Invoke-Program $path @('--list-extensions', '--show-versions')).Output -split "`n" | Where-Object { $_ -match '^github\.copilot-chat@' }) | Select-Object -First 1
            if ($line) { $copilot = "extension $(($line -split '@')[1])" }
        }
    }
    $state.VSCode = [pscustomobject]@{ Path = $path; Version = $version; Copilot = $copilot; Ok = [bool]($version -and $copilot) }
    return $state
}

function Show-ToolState($State, [bool] $DockerSupported) {
    $s = $State
    if ($s.PowerShell.Ok) { Write-Ok "PowerShell $($s.PowerShell.Version)" }
    elseif ($s.PowerShell.Version) { Write-Warn "PowerShell $($s.PowerShell.Version): 7.4 or later is needed" }
    else { Write-Warn 'PowerShell 7: not installed' }
    if ($s.AzureCli.Ok) {
        $parts = @()
        $parts += $(if ($s.AzureCli.Bicep) { "Bicep $($s.AzureCli.Bicep)" } else { 'no Bicep yet' })
        $parts += $(if ($s.AzureCli.ContainerApp) { "containerapp $($s.AzureCli.ContainerApp)" } else { 'no containerapp extension yet' })
        Write-Ok "Azure CLI $($s.AzureCli.Version) ($($parts -join ', '))"
    } elseif ($s.AzureCli.Version) { Write-Warn "Azure CLI $($s.AzureCli.Version): 2.60 or later is needed" }
    else { Write-Warn 'Azure CLI: not installed' }
    if ($s.Git.Ok) { Write-Ok "Git $($s.Git.Version)" } else { Write-Warn 'Git: not installed' }
    if (-not $DockerSupported) { Write-Fail 'Docker Desktop and WSL: not supported on Windows Server' }
    else {
        if ($s.Wsl.Ok) { Write-Ok "WSL $($s.Wsl.Version)" }
        elseif ($s.Wsl.Version) { Write-Warn "WSL $($s.Wsl.Version): 2.1.5 or later is needed" }
        else { Write-Warn 'WSL: not installed (Docker Desktop runs on it)' }
        if ($s.Docker.Ok) { Write-Ok "Docker Desktop $($s.Docker.Version), its engine $($s.Docker.Engine) answers (Linux containers)" }
        elseif ($s.Docker.Running) { Write-Warn "Docker Desktop $($s.Docker.Version) runs Windows containers: Linux containers are needed" }
        elseif ($s.Docker.Desktop) { Write-Warn "Docker Desktop $($s.Docker.Version): installed, its engine isn't running" }
        else { Write-Warn 'Docker Desktop: not installed' }
    }
    if ($s.VSCode.Ok) { Write-Ok "VS Code $($s.VSCode.Version) with GitHub Copilot ($($s.VSCode.Copilot))" }
    elseif ($s.VSCode.Path) { Write-Warn "VS Code $($s.VSCode.Version): GitHub Copilot is missing (VS Code 1.116 and later have it built in)" }
    else { Write-Warn 'VS Code: not installed' }
}

function Get-FinalUri($Response) {
    # Where a download link led after its redirects (Windows PowerShell and PowerShell 7 report it differently).
    $base = $Response.BaseResponse
    if ($base.PSObject.Properties['ResponseUri']) { return [string]$base.ResponseUri.AbsoluteUri }
    return [string]$base.RequestMessage.RequestUri.AbsoluteUri
}

function Test-Download([string] $Url) {
    try { $null = Invoke-WebRequest -UseBasicParsing -Method Head -Uri $Url; return $true } catch { return $false }
}

function Get-GitHubAsset([string] $Repository, [string] $Pattern) {
    try {
        $release = (Invoke-WebRequest -UseBasicParsing -Uri "https://api.github.com/repos/$Repository/releases/latest" -Headers @{ 'User-Agent' = 'Setup-DevMachine' }).Content | ConvertFrom-Json
        foreach ($asset in @($release.assets)) { if ([string]$asset.name -match $Pattern) { return [string]$asset.browser_download_url } }
    } catch { }
    # GitHub's API allows 60 calls an hour per address: its release page lists the same files.
    $tag = ((Get-FinalUri (Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$Repository/releases/latest")) -split '/')[-1]
    $page = (Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$Repository/releases/expanded_assets/$tag").Content
    foreach ($match in [regex]::Matches([string]$page, 'href="(/[^"]+/releases/download/[^"]+)"')) {
        if ((($match.Groups[1].Value -split '/')[-1]) -match $Pattern) { return 'https://github.com' + $match.Groups[1].Value }
    }
    throw "no file matching $Pattern in the latest release of github.com/$Repository"
}

function Save-Installer([string] $Url, [string] $FileName, [string] $Publisher) {
    # Downloads an installer and keeps it only if its digital signature is valid and the publisher's.
    if (-not (Test-Path -LiteralPath $Downloads)) { New-Item -ItemType Directory -Path $Downloads -Force | Out-Null }
    $path = Join-Path $Downloads $FileName
    Write-Info "Downloading $FileName"
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $path
    $signature = Get-AuthenticodeSignature -FilePath $path
    $subject = ''
    if ($signature.SignerCertificate) { $subject = $signature.SignerCertificate.Subject }
    if ($signature.Status -ne 'Valid' -or $subject -notmatch ('(^|, )O=' + [regex]::Escape($Publisher) + '(,|$)')) {
        Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
        throw "$FileName isn't signed by $Publisher (signature: $($signature.Status), $subject): it was not run"
    }
    Write-Info "Signed by $Publisher; installing"
    return $path
}

function Install-Msi([string] $Path) {
    # Returns $true when Windows must restart to finish.
    $log = Join-Path $WorkFolder ((Split-Path -Leaf $Path) + '.log')
    $process = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') -ArgumentList ('/i "{0}" /qn /norestart /l*v "{1}"' -f $Path, $log) -Wait -PassThru
    if ($process.ExitCode -eq 3010 -or $process.ExitCode -eq 1641) { return $true }
    if ($process.ExitCode -ne 0) { throw "msiexec ended with exit code $($process.ExitCode) (log: $log)" }
    return $false
}

function Install-Exe([string] $Path, [string] $Arguments) {
    $process = Start-Process -FilePath $Path -ArgumentList $Arguments -Wait -PassThru
    if ($process.ExitCode -eq 3010) { return $true }
    if ($process.ExitCode -ne 0) { throw "$(Split-Path -Leaf $Path) ended with exit code $($process.ExitCode)" }
    return $false
}

function Install-Wsl {
    # The two Windows features WSL 2 needs, then Microsoft's WSL package (the MSI from github.com/microsoft/WSL, which
    # Docker documents for machines without the Microsoft Store). Windows' own wsl.exe can't install without a console.
    $restart = $false
    foreach ($feature in 'VirtualMachinePlatform', 'Microsoft-Windows-Subsystem-Linux') {
        Write-Info "Turning on the Windows feature $feature"
        $run = Invoke-Quiet (Join-Path $env:SystemRoot 'System32\dism.exe') @('/online', '/enable-feature', "/featurename:$feature", '/all', '/norestart', '/quiet') -TimeoutSeconds 1800
        if ($run.ExitCode -eq 3010) { $restart = $true }
        elseif ($run.ExitCode -ne 0) { throw "dism.exe couldn't turn on $feature (exit code $($run.ExitCode)): $(Get-LastLine $run.Output)" }
    }
    $pattern = '^wsl\.[\d.]+\.x64\.msi$'
    if ($script:Arch -eq 'arm64') { $pattern = '^wsl\.[\d.]+\.arm64\.msi$' }
    $url = Get-GitHubAsset 'microsoft/WSL' $pattern
    if (Install-Msi (Save-Installer $url (($url -split '/')[-1]) 'Microsoft Corporation')) { $restart = $true }
    return $restart
}

function Install-PowerShell {
    # The LTS release's MSI (PowerShell 7.7 and later publish none), in C:\Program Files\PowerShell\7 for all users.
    $arch = $script:Arch
    $metadata = (Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/PowerShell/PowerShell/master/tools/metadata.json').Content | ConvertFrom-Json
    foreach ($tag in @($metadata.LTSReleaseTag) + @($metadata.StableReleaseTag)) {
        $version = ([string]$tag).TrimStart('v')
        $url = "https://github.com/PowerShell/PowerShell/releases/download/$tag/PowerShell-$version-win-$arch.msi"
        if (Test-Download $url) { return (Install-Msi (Save-Installer $url "PowerShell-$version-win-$arch.msi" 'Microsoft Corporation')) }
    }
    throw 'no PowerShell MSI in the LTS or the stable release: install PowerShell 7.4 or later (https://aka.ms/powershell)'
}

function Install-AzureCli {
    # One MSI for x64 and Arm64 (Windows on Arm runs it).
    return (Install-Msi (Save-Installer 'https://aka.ms/installazurecliwindowsx64' 'azure-cli-x64.msi' 'Microsoft Corporation'))
}

function Install-Git {
    $pattern = '^Git-[\d.]+-64-bit\.exe$'
    if ($script:Arch -eq 'arm64') { $pattern = '^Git-[\d.]+-arm64\.exe$' }
    $url = Get-GitHubAsset 'git-for-windows/git' $pattern
    return (Install-Exe (Save-Installer $url (($url -split '/')[-1]) 'Johannes Schindelin') '/VERYSILENT /NORESTART /NOCANCEL /SP- /SUPPRESSMSGBOXES')
}

function Install-VSCode {
    # For all users (C:\Program Files\Microsoft VS Code); from 1.116 GitHub Copilot is built in.
    $url = "https://update.code.visualstudio.com/latest/win32-$($script:Arch)/stable"
    return (Install-Exe (Save-Installer $url "VSCodeSetup-$($script:Arch).exe" 'Microsoft Corporation') '/VERYSILENT /NORESTART /MERGETASKS=!runcode')
}

function Install-Docker {
    # For all users, WSL 2 backend. Docker's Subscription Service Agreement is accepted by the engineer at first start.
    $folder = 'amd64'
    if ($script:Arch -eq 'arm64') { $folder = 'arm64' }
    $null = Install-Exe (Save-Installer "https://desktop.docker.com/win/main/$folder/Docker%20Desktop%20Installer.exe" 'DockerDesktopInstaller.exe' 'Docker Inc') 'install --quiet'
    return $true
}

function Install-Tools([string[]] $Names) {
    # Runs with administrator rights. Returns one result per tool: Name, Ok, Restart (Windows must restart), Detail.
    $results = New-Object Collections.Generic.List[object]
    foreach ($name in $InstallOrder) {
        if ($Names -notcontains $name) { continue }
        Write-Step "Install $($Titles[$name])"
        $result = [pscustomobject]@{ Name = $name; Ok = $false; Restart = $false; Detail = '' }
        try {
            $result.Restart = [bool](& "Install-$name")
            $result.Ok = $true
            Write-Info "$($Titles[$name]) installed"
        } catch {
            $result.Detail = $_.Exception.Message
            Write-Warn $result.Detail
        }
        $results.Add($result)
        Remove-Item -LiteralPath $Downloads -Recurse -Force -ErrorAction SilentlyContinue
    }
    return $results.ToArray()
}

function Invoke-Elevated([string[]] $Names) {
    # Starts this script again with administrator rights (one Windows prompt) to install, and reads its results.
    if (-not $PSCommandPath) { throw 'run the saved file (powershell -File ...) so it can ask for administrator rights' }
    $result = Join-Path $WorkFolder ('install-{0}.json' -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -InstallList {1} -ResultPath "{2}"' -f $PSCommandPath, ($Names -join ','), $result
    Write-Info 'Windows asks for administrator rights: the installation runs in a new window, and this one waits for it'
    try {
        $process = Start-Process -FilePath $powershell -ArgumentList $arguments -Verb RunAs -Wait -PassThru
    } catch {
        throw "administrator rights weren't given, so nothing was installed ($($_.Exception.Message))"
    }
    if (-not (Test-Path -LiteralPath $result)) {
        throw "the installation window closed before it finished (exit code $($process.ExitCode)); its log: $([IO.Path]::ChangeExtension($result, '.log'))"
    }
    return @((Get-Content -LiteralPath $result -Raw | ConvertFrom-Json).Results)
}

function Get-LastLine([string] $Text) { return ((([string]$Text) -split "`n") | Where-Object { $_.Trim() } | Select-Object -Last 1) }

function Add-AzureCliParts($AzureCli) {
    # For this user (they live in %USERPROFILE%\.azure): the containerapp extension (its Python packages come from
    # pypi.org) and Bicep. Nothing may prompt: pip is told not to ask, and each step has a time limit.
    $env:PIP_NO_INPUT = '1'
    if (-not $AzureCli.ContainerApp) {
        Write-Info 'az extension add --name containerapp --upgrade (a few minutes)'
        $run = Invoke-Quiet $AzureCli.Path @('extension', 'add', '--name', 'containerapp', '--upgrade', '--only-show-errors') -TimeoutSeconds 900
        if ($run.ExitCode -eq 0) { Write-Ok 'The containerapp extension is added' }
        else { Write-Warn "az extension add ended with exit code $($run.ExitCode): $(Get-LastLine $run.Output) (the deployment adds it too; it needs pypi.org and files.pythonhosted.org)" }
    }
    if (-not $AzureCli.Bicep) {
        Write-Info 'az bicep install'
        $run = Invoke-Quiet $AzureCli.Path @('bicep', 'install') -TimeoutSeconds 600
        if ($run.ExitCode -eq 0) { Write-Ok 'Bicep is installed' }
        else { Write-Warn "az bicep install ended with exit code $($run.ExitCode): $(Get-LastLine $run.Output) (the deployment installs it too)" }
    }
}

function Add-Copilot($VSCode) {
    # Only an older VS Code (before 1.116, which has GitHub Copilot built in).
    Write-Info 'code --install-extension GitHub.copilot-chat'
    $run = Invoke-Quiet $VSCode.Path @('--install-extension', 'GitHub.copilot-chat') -TimeoutSeconds 600
    if ($run.ExitCode -eq 0) { Write-Ok 'GitHub Copilot Chat is added to VS Code' }
    else { Write-Fail "code --install-extension ended with exit code $($run.ExitCode): $(Get-LastLine $run.Output)" }
}

function Start-DockerEngine($Docker) {
    # Starts Docker Desktop as this user (never elevated) and waits for its engine, in Linux containers.
    if (Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue) { Write-Info 'Docker Desktop is running; waiting for its engine' }
    else {
        Write-Info 'Starting Docker Desktop. The first time, accept Docker''s Subscription Service Agreement in its window (and sign in if your organisation asks)'
        # From a window with administrator rights, Explorer starts it as the signed-in user.
        if (Test-Administrator) { Start-Process -FilePath (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList ('"{0}"' -f $Docker.Desktop) }
        else { Start-Process -FilePath $Docker.Desktop }
    }
    $deadline = (Get-Date).AddSeconds($DockerWaitSeconds)
    $note = (Get-Date).AddSeconds(60)
    $engine = Get-DockerEngine $Docker.Path
    while (-not $engine.Running -and (Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 5
        $engine = Get-DockerEngine $Docker.Path
        if ((Get-Date) -gt $note) {
            Write-Info 'Still waiting for Docker''s engine...'
            $note = (Get-Date).AddSeconds(60)
        }
    }
    if ($engine.Running -and $engine.Os -ne 'linux') {
        Write-Info 'Switching Docker to Linux containers'
        $null = Invoke-Program (Join-Path (Split-Path -Parent $Docker.Desktop) 'DockerCli.exe') @('-SwitchLinuxEngine')
        $deadline = (Get-Date).AddSeconds(120)
        do {
            Start-Sleep -Seconds 5
            $engine = Get-DockerEngine $Docker.Path
        } until (($engine.Running -and $engine.Os -eq 'linux') -or (Get-Date) -gt $deadline)
    }
    if ($engine.Running -and $engine.Os -eq 'linux') { Write-Ok "Docker's engine $($engine.Version) answers (Linux containers)" }
    else { Write-Fail "Docker's engine didn't answer within $([int]($DockerWaitSeconds / 60)) minutes" }
}

function Test-RepositoryBlocked {
    # Files from a downloaded ZIP carry the internet's mark, and PowerShell 7 then refuses to run the kit's scripts.
    if (-not $PSScriptRoot) { return $false }
    $module = Join-Path $PSScriptRoot 'scripts\DeploymentKit.psm1'
    if (-not (Test-Path -LiteralPath $module)) { return $false }
    return [bool](Get-Item -LiteralPath $module -Stream 'Zone.Identifier' -ErrorAction SilentlyContinue)
}

function Get-Report($State, [bool] $DockerSupported, [bool] $Restart) {
    $s = $State
    $rows = New-Object Collections.Generic.List[object]
    function Add-Row([string] $Tool, $Version, [string] $Status, [bool] $Ready, [bool] $Required = $true) {
        $shown = '-'
        if ($Version) { $shown = [string]$Version }
        $rows.Add([pscustomobject]@{ Tool = $Tool; Version = $shown; Status = $Status; Ready = $Ready; Required = $Required })
    }
    function Get-Status($Tool) { if ($Tool.Ok) { 'Ready' } elseif ($Tool.Version) { 'Too old' } else { 'Missing' } }
    Add-Row 'PowerShell 7.4 or later' $s.PowerShell.Version (Get-Status $s.PowerShell) $s.PowerShell.Ok
    Add-Row 'Azure CLI 2.60 or later' $s.AzureCli.Version (Get-Status $s.AzureCli) $s.AzureCli.Ok
    Add-Row '  Bicep' $s.AzureCli.Bicep $(if ($s.AzureCli.Bicep) { 'Ready' } else { 'Missing (the deployment installs it)' }) ([bool]$s.AzureCli.Bicep) $false
    Add-Row '  containerapp extension' $s.AzureCli.ContainerApp $(if ($s.AzureCli.ContainerApp) { 'Ready' } else { 'Missing (the deployment adds it)' }) ([bool]$s.AzureCli.ContainerApp) $false
    Add-Row 'Git' $s.Git.Version (Get-Status $s.Git) $s.Git.Ok
    if ($DockerSupported) {
        Add-Row 'WSL 2.1.5 or later' $s.Wsl.Version $(if ($s.Wsl.Ok -and $Restart) { 'Installed: restart Windows' } else { Get-Status $s.Wsl }) $s.Wsl.Ok
        $status = 'Missing'
        if ($s.Docker.Ok) { $status = "Ready (engine $($s.Docker.Engine), Linux containers)" }
        elseif ($s.Docker.Desktop -and $Restart) { $status = 'Installed: restart Windows, then run this again' }
        elseif ($s.Docker.Running) { $status = 'Runs Windows containers: switch to Linux containers' }
        elseif ($s.Docker.Desktop) { $status = 'Installed, its engine is not running' }
        Add-Row 'Docker Desktop' $s.Docker.Version $status ($s.Docker.Ok -or ($s.Docker.Desktop -and $Restart))
    } else {
        Add-Row 'Docker Desktop' $null 'Not supported on Windows Server' $false
    }
    $status = 'Missing'
    if ($s.VSCode.Ok) { $status = "Ready (Copilot $($s.VSCode.Copilot))" } elseif ($s.VSCode.Path) { $status = 'GitHub Copilot is missing' }
    Add-Row 'VS Code with GitHub Copilot' $s.VSCode.Version $status $s.VSCode.Ok
    return $rows.ToArray()
}

function Show-Report($Rows) {
    $table = $Rows | Format-Table -Property Tool, Version, Status -AutoSize | Out-String -Width 160
    foreach ($line in ($table -split "`r?`n")) { if ($line.Trim()) { Write-Host "  $line" } }
}

function Get-SelfCommand {
    # How to run this file again, as the engineer would type it.
    $path = [string]$PSCommandPath
    try {
        $relative = Resolve-Path -LiteralPath $PSCommandPath -Relative
        if ($relative -and $relative -notmatch '^\.\.') { $path = $relative }
    } catch { }
    if ($path -match '\s') { $path = '"' + $path + '"' }
    return "powershell -ExecutionPolicy Bypass -File $path"
}

function Complete-Run([string] $Result, [string] $Summary, [string] $Next, [int] $Code) {
    # The last lines, as every script of the kit ends: RESULT and NEXT.
    if ($script:LogPath) { Write-Info "The log: $($script:LogPath)" }
    $color = 'Red'
    if ($Result -eq 'PASS') { $color = 'Green' } elseif ($Result -eq 'WARN') { $color = 'Yellow' }
    Write-Host ''
    Write-Host "RESULT: $Result - $Summary" -ForegroundColor $color
    if ($Next) { Write-Host "NEXT: $Next" }
    Stop-Log
    return $Code
}

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    Write-Host 'This script sets up a Windows jump host. A Linux jump host needs Docker Engine, PowerShell 7 and the Azure CLI (Deployment/README.md A6).'
    exit 1
}
if ([Environment]::Is64BitOperatingSystem -and -not [Environment]::Is64BitProcess) {
    Write-Host 'Run it in the 64-bit Windows PowerShell, not "Windows PowerShell (x86)".'
    exit 1
}
if (-not (Test-Path -LiteralPath $WorkFolder)) { New-Item -ItemType Directory -Path $WorkFolder -Force | Out-Null }
$Windows = Get-WindowsFacts
$script:Arch = 'x64'
if ($Windows.Arm) { $script:Arch = 'arm64' }

if ($InstallList) {
    # The copy with administrator rights: it installs, leaves its results for the window that started it, and closes.
    Start-Log ([IO.Path]::ChangeExtension($ResultPath, '.log'))
    Write-Host '=== AI Workforce: installing the deployment tools (this window closes when it is done) ===' -ForegroundColor Cyan
    $results = @(Install-Tools ($InstallList -split ','))
    [pscustomobject]@{ Results = $results } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ResultPath -Encoding UTF8
    Stop-Log
    exit 0
}

Start-Log (Join-Path $WorkFolder ('setup-{0}.log' -f (Get-Date -Format 'yyyyMMdd-HHmmss')))
$self = Get-SelfCommand
try {
    Write-Host ''
    Write-Host '=== AI Workforce: set up the deployment machine ===' -ForegroundColor Cyan

    Write-Step 'This machine'
    $dockerSupported = -not $Windows.Server
    $virtual = ''
    if ($Windows.Virtual) { $virtual = ', a virtual machine' }
    Write-Info ('{0} (build {1}, {2}), {3} GB of memory{4}' -f $Windows.Caption, $Windows.Build, $script:Arch, $Windows.MemoryGB, $virtual)
    if (-not $dockerSupported) { Write-Fail 'Windows Server: Docker Desktop does not run on it. Use a Windows 10 or 11 jump host (Deployment/README.md A6)' }
    else {
        if ($Windows.Build -lt 19045 -or ($Windows.Build -ge 22000 -and $Windows.Build -lt 22631)) { Write-Warn 'Docker Desktop needs Windows 10 22H2 or Windows 11 23H2 or later: update Windows first' }
        if ($Windows.MemoryGB -gt 0 -and $Windows.MemoryGB -lt 7.5) { Write-Warn "Docker Desktop needs 8 GB of memory; this machine has $($Windows.MemoryGB) GB" }
        if ($Windows.Virtual) { Write-Info 'Docker Desktop in a virtual machine needs nested virtualization (on Azure, a size that supports it, such as Dsv5)' }
        $service = Get-Service -Name LanmanServer -ErrorAction SilentlyContinue
        if (-not $service -or [string]$service.StartType -ne 'Automatic') { Write-Warn 'Docker Desktop needs the Server service (LanmanServer) to start automatically: an administrator sets it' }
    }

    Update-SessionPath
    $state = Get-ToolState
    Write-Step 'The tools'
    Show-ToolState $state $dockerSupported

    $install = New-Object Collections.Generic.List[string]
    if ($dockerSupported -and -not $state.Wsl.Ok) { $install.Add('Wsl') }
    if (-not $state.PowerShell.Ok) { $install.Add('PowerShell') }
    if (-not $state.AzureCli.Ok) { $install.Add('AzureCli') }
    if (-not $state.Git.Ok) { $install.Add('Git') }
    if (-not $state.VSCode.Path) { $install.Add('VSCode') }
    if ($dockerSupported -and -not $state.Docker.Desktop) { $install.Add('Docker') }
    $azureParts = -not ($state.AzureCli.ContainerApp -and $state.AzureCli.Bicep)
    $copilot = [bool]($state.VSCode.Path -and -not $state.VSCode.Copilot)
    $unblock = Test-RepositoryBlocked
    $restart = $false
    $acted = $false
    $installed = $false

    if (-not $CheckOnly -and ($install.Count -or $azureParts -or $copilot -or $unblock)) {
        Write-Step 'To do'
        if ($install.Count) { Write-Info ('Install, with administrator rights (Windows asks once): {0}' -f (($install | ForEach-Object { $Titles[$_] }) -join ', ')) }
        if ($azureParts) { Write-Info 'Add the Azure CLI''s containerapp extension and Bicep, for you' }
        if ($copilot) { Write-Info "Add GitHub Copilot Chat to VS Code $($state.VSCode.Version), for you" }
        if ($unblock) { Write-Info 'Unblock the repository''s files (downloaded from the internet), so PowerShell 7 runs the kit''s scripts' }
        if ($install.Contains('Docker')) { Write-Info 'Docker Desktop is free only for small businesses: larger organisations and government entities need a paid Docker subscription (Deployment/README.md A1)' }
        if (-not $Force) {
            if (-not (Test-Interactive)) { exit (Complete-Run 'FAIL' 'nothing was installed: it asks first' "Run it in your own terminal, or add -Force: $self -Force" 1) }
            $answer = Read-Host '  Go ahead? [Y/N]'
            if ($answer -notmatch '^\s*(y|yes)\s*$') { exit (Complete-Run 'FAIL' 'nothing was changed' $self 1) }
        }
        $acted = $true
        if ($install.Count) {
            Write-Step 'Install'
            $results = @()
            try {
                if (Test-Administrator) { $results = @(Install-Tools $install.ToArray()) }
                else { $results = @(Invoke-Elevated $install.ToArray()) }
            } catch { Write-Fail $_.Exception.Message }
            foreach ($result in $results) {
                $title = $Titles[[string]$result.Name]
                if ($result.Ok) {
                    Write-Ok "$title installed"
                    $installed = $true
                    if ($result.Restart) { $restart = $true }
                } else { Write-Fail "${title}: $($result.Detail)" }
            }
            Update-SessionPath
            $state = Get-ToolState
        }
        if ($state.AzureCli.Ok -and -not ($state.AzureCli.ContainerApp -and $state.AzureCli.Bicep)) {
            Write-Step 'The Azure CLI''s extension and Bicep, for you'
            Add-AzureCliParts $state.AzureCli
        }
        if ($state.VSCode.Path -and -not $state.VSCode.Copilot) {
            Write-Step 'GitHub Copilot in VS Code, for you'
            Add-Copilot $state.VSCode
        }
        if ($unblock) {
            Write-Step 'The repository''s files'
            Get-ChildItem -LiteralPath (Split-Path -Parent $PSScriptRoot) -Recurse -File | Unblock-File
            Write-Ok 'Unblocked'
        }
    }

    if (-not $CheckOnly -and $dockerSupported -and -not $restart -and $state.Docker.Desktop -and -not $state.Docker.Ok) {
        Write-Step 'Docker Desktop'
        Start-DockerEngine $state.Docker
        $acted = $true
    }

    if ($acted) { $state = Get-ToolState }
    Write-Step 'Summary'
    $rows = @(Get-Report $state $dockerSupported $restart)
    Show-Report $rows
    $notReady = @($rows | Where-Object { $_.Required -and -not $_.Ready })
    $optional = @($rows | Where-Object { -not $_.Required -and -not $_.Ready })
    if ($restart) {
        $summary = 'installed; Windows must restart before Docker Desktop runs'
        if ($notReady.Count) { $summary += '; not installed yet: ' + (($notReady | ForEach-Object { $_.Tool }) -join ', ') }
        exit (Complete-Run 'WARN' $summary "Restart Windows, then run: $self" 3010)
    }
    if ($notReady.Count) {
        $next = "Fix what the [FAIL] lines above say, then run: $self"
        if ($CheckOnly) { $next = "Run it without -CheckOnly: it installs what is missing and starts Docker Desktop: $self" }
        elseif ($notReady.Count -eq 1 -and $notReady[0].Tool -eq 'Docker Desktop' -and $state.Docker.Desktop) {
            $next = "Open Docker Desktop, accept its agreement (sign in if your organisation asks) and wait for 'Engine running', then run: $self -CheckOnly"
            if (Test-Path -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') { $next = "Restart Windows (a restart is pending), then run: $self" }
        }
        exit (Complete-Run 'FAIL' ('not ready: {0}' -f (($notReady | ForEach-Object { $_.Tool }) -join ', ')) $next 1)
    }
    $next = 'Sign in to GitHub in VS Code (the GitHub Copilot Enterprise account), then Deployment/README.md, Simple deployment: clone the repository, fill in the parameter file, az login, /deploy-ai-workforce-unattended'
    if ($installed) { $next = 'Close and reopen VS Code (it then finds the new tools). ' + $next }
    if ($optional.Count) { exit (Complete-Run 'WARN' ('ready to deploy; the deployment adds {0} itself' -f (($optional | ForEach-Object { $_.Tool.Trim() }) -join ' and ')) $next 0) }
    exit (Complete-Run 'PASS' 'this machine is ready to deploy the AI Workforce' $next 0)
} catch {
    Write-Fail ('Stopped: {0} (line {1})' -f $_.Exception.Message, $_.InvocationInfo.ScriptLineNumber)
    exit (Complete-Run 'FAIL' 'the setup stopped' "Fix the problem above, then run: $self" 1)
}
