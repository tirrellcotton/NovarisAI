Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function New-NovarisPaths {
    param([string]$LocalRoot, [string]$Desktop, [string]$Repository)

    $homeDir = Join-Path $LocalRoot 'NovarisAI'
    $programs = Join-Path $LocalRoot 'Programs'
    $stamp = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)
    [pscustomobject]@{
        Repository = $Repository
        App = Join-Path $programs 'NovarisAI'
        Stage = Join-Path $programs "NovarisAI-stage-$stamp"
        DeploymentLock = Join-Path $LocalRoot 'NovarisAI.deployment.lock'
        Backup = Join-Path $homeDir "Backups\$stamp"
        Data = Join-Path $homeDir 'Data'
        Config = Join-Path $homeDir 'Config'
        Logs = Join-Path $homeDir 'Logs'
        DesktopLink = Join-Path $Desktop 'Novaris AI.lnk'
        Legacy = Join-Path $Repository '.artifacts\desktop'
        LegacyDb = Join-Path $Repository 'NovarisAI.Web\Data\novaris.db'
    }
}

function Assert-NovarisFolder {
    param([string]$Path)

    if (!(Test-Path -LiteralPath $Path)) { return }
    $item = Get-Item -LiteralPath $Path -Force

    if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Expected an ordinary directory at $Path."
    }
}

function Assert-NovarisInstallation {
    param($Paths, [string]$Action)

    foreach ($folder in @($Paths.App, $Paths.Data, $Paths.Config, $Paths.Logs, (Split-Path $Paths.Backup),
            (Split-Path $Paths.App), (Split-Path $Paths.Data))) {
        Assert-NovarisFolder $folder
    }

    if (!(Test-Path -LiteralPath $Paths.App)) {
        if ($Action -ne 'Install') { throw 'No standalone Novaris AI installation found.' }
        return
    }

    if ($Action -eq 'Install') { throw 'Already installed. Run Update-NovarisAI.ps1.' }

    foreach ($file in @('NovarisAI.Launcher.exe','NovarisAI.Web.exe','novaris-install.txt')) {
        if (!(Test-Path -LiteralPath (Join-Path $Paths.App $file) -PathType Leaf)) {
            throw 'Unrecognized installation. Nothing was replaced.'
        }
    }
}

function Publish-NovarisPackage {
    param([string]$Repository, [string]$Output)
    $web = Join-Path $Repository 'NovarisAI.Web\NovarisAI.Web.csproj'
    $launcher = Join-Path $Repository 'NovarisAI.Launcher\NovarisAI.Launcher.csproj'
    $launcherOutput = Join-Path $Repository '.artifacts\launcher-publish'
    & dotnet publish $web -c Release -r win-x64 --self-contained true -o $Output

    if ($LASTEXITCODE) { throw 'Web publish failed.' }
    & dotnet publish $launcher -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o $launcherOutput

    if ($LASTEXITCODE) { throw 'Launcher publish failed.' }
    Copy-Item -LiteralPath (Join-Path $launcherOutput 'NovarisAI.Launcher.exe') -Destination $Output
    Set-Content -LiteralPath (Join-Path $Output 'novaris-install.txt') -Value 'Novaris AI Windows x64'
}

function Wait-NovarisLauncher {
    param([Diagnostics.Process]$Process, [string]$Operation, [int]$Timeout = 120000)

    if ($Process.WaitForExit($Timeout)) {
        if ($Process.ExitCode -ne 0) { throw "Launcher failed during $Operation. Check NovarisAI\Logs." }
        return
    }

    # Kill(true) waits for neither the launcher nor its children to exit.
    $children = @()

    try {
        $children = @(Get-Process | Where-Object { ($_.Parent)?.Id -eq $Process.Id })

        if (!$Process.HasExited) { $Process.Kill($true) }

        foreach ($item in @($Process) + $children) {
            if (!$item.WaitForExit(10000)) { throw 'Process still running.' }
        }
    } catch {
        throw [TimeoutException]::new("Cannot confirm launcher cleanup during $Operation. Check running processes before manual recovery.", $_.Exception)
    } finally {
        foreach ($child in $children) { $child.Dispose() }
    }
    throw "Launcher timed out during $Operation."
}

function Invoke-NovarisLauncher {
    param([string]$App, [string]$Operation)
    $exe = Join-Path $App 'NovarisAI.Launcher.exe'
    $process = Start-Process -FilePath $exe -WorkingDirectory $App -ArgumentList $Operation -PassThru -WindowStyle Hidden

    try { Wait-NovarisLauncher $process $Operation }
    finally { $process.Dispose() }
}

function Backup-NovarisData {
    param($Paths, [string]$ToolRoot)
    $database = Join-Path $Paths.Data 'novaris.db'
    $source = $database

    if (!(Test-Path -LiteralPath $database)) {
        if (Get-ChildItem -LiteralPath $Paths.Data -Filter 'novaris.db-*') { throw 'Database recovery files need review.' }

        if (Test-Path -LiteralPath $Paths.App) { throw 'Installed database missing. Restore it before continuing.' }

        if (!(Test-Path -LiteralPath $Paths.LegacyDb)) { return }
        $source = $Paths.LegacyDb
    }
    $snapshot = Join-Path $Paths.Backup 'novaris.db'
    $tool = Join-Path $ToolRoot 'NovarisAI.Web.exe'
    & $tool --backup-db $source $snapshot

    if ($LASTEXITCODE) { throw 'Database backup failed.' }

    if ($source -ne $database) {
        [IO.File]::Copy($snapshot, $database, $false)
        & $tool --verify-db $database

        if ($LASTEXITCODE) { throw 'Database verification failed.' }
    }
}

function Save-NovarisShortcut {
    param($Paths)

    if (!(Test-Path -LiteralPath $Paths.DesktopLink)) { return }
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Paths.DesktopLink)
    $oldScript = Join-Path $Paths.Repository '.artifacts\NovarisAI.ps1'
    $expected = Join-Path $Paths.App 'NovarisAI.Launcher.exe'

    if ($link.TargetPath -ne $expected -and !$link.Arguments.Contains($oldScript)) {
        throw 'The existing Novaris AI desktop shortcut has an unfamiliar target.'
    }
    Copy-Item -LiteralPath $Paths.DesktopLink -Destination $Paths.Backup
}

function Set-NovarisShortcut {
    param($Paths)
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Paths.DesktopLink)
    $link.TargetPath = Join-Path $Paths.App 'NovarisAI.Launcher.exe'
    $link.Arguments = ''
    $link.IconLocation = $link.TargetPath + ',0'
    $link.WorkingDirectory = $Paths.App
    $link.Description = 'Open Novaris AI'
    $link.Save()
}

function Initialize-NovarisFolders {
    param($Paths)

    foreach ($folder in @($Paths.Data, $Paths.Config, $Paths.Logs, $Paths.Backup)) {
        [void][IO.Directory]::CreateDirectory($folder)
    }
    $config = Join-Path $Paths.Config 'appsettings.json'

    if (!(Test-Path -LiteralPath $config)) {
        Set-Content -LiteralPath $config -Value '{"Ollama":{"BaseUrl":"http://127.0.0.1:11434"}}' -Encoding Ascii
    }
}

function Backup-NovarisLegacy {
    param($Paths)
    $script = Join-Path $Paths.Repository '.artifacts\NovarisAI.ps1'

    if (Test-Path -LiteralPath $script) { Copy-Item -LiteralPath $script -Destination $Paths.Backup }

    if (!(Test-Path -LiteralPath $Paths.Legacy)) { return }
    Assert-NovarisFolder $Paths.Legacy
    $legacyExe = Join-Path $Paths.Legacy 'NovarisAI.Web.exe'

    if (Get-Process -Name NovarisAI.Web -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $legacyExe }) {
        throw 'Close the repository-based web server before installation.'
    }
    Copy-Item -LiteralPath $Paths.Legacy -Destination (Join-Path $Paths.Backup 'legacy') -Recurse
}

function Restore-NovarisSetup {
    param($Paths, [bool]$Activated)

    if ($Activated) {
        [IO.Directory]::Move($Paths.App, (Join-Path $Paths.Backup 'failed'))
    }
    $previous = Join-Path $Paths.Backup 'previous'

    if (Test-Path -LiteralPath $previous) { [IO.Directory]::Move($previous, $Paths.App) }
    $saved = Join-Path $Paths.Backup 'Novaris AI.lnk'

    if (Test-Path -LiteralPath $saved) {
        Copy-Item -LiteralPath $saved -Destination $Paths.DesktopLink -Force
    } elseif ($Activated -and (Test-Path -LiteralPath $Paths.DesktopLink)) {
        [IO.File]::Move($Paths.DesktopLink, (Join-Path $Paths.Backup 'failed.lnk'))
    }
}

function Switch-NovarisPackage {
    param($Paths, [string]$Action)
    $activated = $false

    try {
        if ($Action -ne 'Install') {
            [IO.Directory]::Move($Paths.App, (Join-Path $Paths.Backup 'previous'))
        }

        if ($Action -eq 'Uninstall') {
            if (Test-Path -LiteralPath $Paths.DesktopLink) {
                [IO.File]::Move($Paths.DesktopLink, (Join-Path $Paths.Backup 'removed.lnk'))
            }
            return
        }
        [IO.Directory]::Move($Paths.Stage, $Paths.App)
        $activated = $true
        Invoke-NovarisLauncher $Paths.App '--check'
        Set-NovarisShortcut $Paths
    } catch [TimeoutException] {
        # Moving a package while its launcher is still running can corrupt recovery.
        throw
    } catch {
        Restore-NovarisSetup $Paths $activated
        throw
    }
}

function Invoke-NovarisDeploymentCore {
    param($Paths, [ValidateSet('Install','Update','Uninstall')][string]$Action)
    Assert-NovarisInstallation $Paths $Action
    Initialize-NovarisFolders $Paths
    Write-Host "Backup location: $($Paths.Backup)"
    Save-NovarisShortcut $Paths

    if ($Action -eq 'Install') { Backup-NovarisLegacy $Paths }

    if ($Action -ne 'Install') { Invoke-NovarisLauncher $Paths.App '--stop' }

    $tools = if ($Action -eq 'Uninstall') { $Paths.App } else { $Paths.Stage }
    Backup-NovarisData $Paths $tools
    Switch-NovarisPackage $Paths $Action
    Write-Host "Novaris AI $Action complete. Data folder: $($Paths.Data)"
}

function Invoke-NovarisDeployment {
    param($Paths, [ValidateSet('Install','Update','Uninstall')][string]$Action, [switch]$Publish)

    try {
        $lock = [IO.File]::Open($Paths.DeploymentLock, 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        throw 'Cannot acquire the deployment lock. Wait for other launches or installations to finish and retry.'
    }

    try {
        if ($Publish -and $Action -ne 'Uninstall') {
            Assert-NovarisInstallation $Paths $Action
            Publish-NovarisPackage $Paths.Repository $Paths.Stage
        }
        Invoke-NovarisDeploymentCore $Paths $Action
    } finally {
        $lock.Dispose()
    }
}

function Invoke-NovarisSetup {
    param([ValidateSet('Install','Update','Uninstall')][string]$Action)
    $desktop = [Environment]::GetFolderPath('DesktopDirectory')
    $paths = New-NovarisPaths $env:LOCALAPPDATA $desktop (Split-Path $PSScriptRoot)
    Invoke-NovarisDeployment $paths $Action -Publish
}
