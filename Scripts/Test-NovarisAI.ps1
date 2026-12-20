[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'NovarisAI.Common.ps1')
$repo = Split-Path $PSScriptRoot
$testRoot = Join-Path $repo ('.artifacts\install-test-' + [guid]::NewGuid().ToString('N'))
$desktop = Join-Path $testRoot 'Desktop'
$package = Join-Path $testRoot 'package'
$oldLocal = $env:LOCALAPPDATA
$oldPort = $env:NOVARIS_LAUNCHER_PORT

function New-TestDeployment {
    $paths = New-NovarisPaths $testRoot $desktop $testRoot
    Copy-Item -LiteralPath $package -Destination $paths.Stage -Recurse
    return $paths
}

function Assert-TestInstall {
    param($Paths)
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Paths.DesktopLink)
    if ($link.TargetPath -ne (Join-Path $Paths.App 'NovarisAI.Launcher.exe')) { throw 'Wrong launcher.' }
    $database = Join-Path $Paths.Data 'novaris.db'
    & node --no-warnings -e "const db = new (require('node:sqlite').DatabaseSync)(process.argv[1],{readOnly:true}); if(db.prepare('SELECT Content FROM ConversationMessages').get()?.Content !== 'Test conversation') process.exit(1)" $database
    if ($LASTEXITCODE) { throw 'Conversation was lost.' }
}

function Test-NovarisRollback {
    $paths = New-TestDeployment
    Rename-Item -LiteralPath (Join-Path $paths.Stage 'NovarisAI.Launcher.exe') -NewName 'missing.exe'
    try { Invoke-NovarisDeployment $paths Update }
    catch {
        if (!(Test-Path -LiteralPath (Join-Path $paths.Backup 'failed\missing.exe'))) { throw }
        Assert-TestInstall $paths
        Invoke-NovarisLauncher $paths.App '--check'
        Write-Host 'Rollback passed.'
        return
    }
    throw 'Broken package was accepted.'
}

[void][IO.Directory]::CreateDirectory($desktop)
[void][IO.Directory]::CreateDirectory((Join-Path $testRoot 'Programs'))
Publish-NovarisPackage $repo $package
try {
    $env:LOCALAPPDATA = $testRoot
    $env:NOVARIS_LAUNCHER_PORT = '58318'
    $first = New-TestDeployment
    [void][IO.Directory]::CreateDirectory((Split-Path $first.LegacyDb))
    Invoke-NovarisLauncher $package '--check'
    [IO.Directory]::Move($first.Data, (Join-Path $testRoot 'seed'))
    $seed = Join-Path $testRoot 'seed\novaris.db'
    & (Join-Path $package 'NovarisAI.Web.exe') --backup-db $seed $first.LegacyDb
    if ($LASTEXITCODE) { throw 'Could not seed test profile.' }
    $fixture = @'
const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
db.exec("INSERT INTO Conversations VALUES (1,datetime('now'),datetime('now'))");
db.exec("INSERT INTO ConversationMessages(Id,ConversationId,Role,Content,CreatedUtc) VALUES (1,1,'user','Test conversation',datetime('now'))");
db.close();
'@
    & node --no-warnings -e $fixture $first.LegacyDb
    if ($LASTEXITCODE) { throw 'Could not create test conversation.' }
    $original = (Get-FileHash $first.LegacyDb).Hash
    Invoke-NovarisDeployment $first Install
    Assert-TestInstall $first
    if ((Get-FileHash $first.LegacyDb).Hash -ne $original) { throw 'Source database changed.' }
    Set-Content -LiteralPath $first.LegacyDb -Value 'Invalid database'
    Invoke-NovarisDeployment (New-TestDeployment) Update
    Test-NovarisRollback
    $last = New-NovarisPaths $testRoot $desktop $testRoot
    Assert-TestInstall $last
    Invoke-NovarisDeployment $last Uninstall
    if ((Test-Path $last.App) -or (Test-Path $last.DesktopLink)) { throw 'Uninstall incomplete.' }
    if (!(Test-Path (Join-Path $last.Data 'novaris.db'))) { throw 'Uninstall removed user data.' }
    Write-Host 'Install, migration, update and uninstall checks passed.'
} finally {
    $env:LOCALAPPDATA = $oldLocal
    $env:NOVARIS_LAUNCHER_PORT = $oldPort
}
