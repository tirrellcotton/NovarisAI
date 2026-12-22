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
    $check = @'
const db = new (require('node:sqlite').DatabaseSync)(process.argv[1], { readOnly: true });

if (db.prepare('SELECT Content FROM ConversationMessages').get()?.Content !== 'Test conversation') process.exit(1);
'@
    & node --no-warnings -e $check $database

    if ($LASTEXITCODE) { throw 'Conversation was lost.' }
}

function Assert-TestAttachment {
    param([string]$Database)
    $check = @'
const db = new (require('node:sqlite').DatabaseSync)(process.argv[1], { readOnly: true });
const attachment = db.prepare('SELECT * FROM MessageAttachments WHERE ConversationMessageId=1').get();

if (attachment?.FileName !== 'example.py' || attachment.SizeBytes !== 8 || attachment.ExtractedText !== 'print(1)') {
    process.exit(1);
}
db.close();
'@
    & node --no-warnings -e $check $Database

    if ($LASTEXITCODE) { throw 'Test attachment was lost or modified.' }
}

function Test-DeploymentConflict {
    $paths = New-NovarisPaths $testRoot $desktop $testRoot
    $lock = [IO.File]::Open($paths.DeploymentLock, 'OpenOrCreate', 'ReadWrite', 'None')

    try {
        Invoke-NovarisDeployment $paths Update
        throw 'Concurrent deployment accepted.'
    } catch {
        if ($_.Exception.Message -notlike 'Cannot acquire the deployment lock*') { throw }

        if (Test-Path $paths.Backup) { throw 'Contended update modified backups.' }
    } finally { $lock.Dispose() }
}

function Test-ParallelChecks {
    param($Paths)
    $exe = Join-Path $Paths.App 'NovarisAI.Launcher.exe'
    $checks = 1..2 | ForEach-Object {
        Start-Process $exe -ArgumentList '--check' -PassThru -WindowStyle Hidden
    }

    foreach ($check in $checks) { Wait-NovarisLauncher $check '--check' }
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()

    if ($listeners.Port -contains 58318) { throw 'Check left a running server.' }
}

function Test-LauncherEndpoints {
    param($Paths)
    $fixture = Join-Path $testRoot 'fixture.cjs'
    Set-Content -LiteralPath $fixture -Value @'
const fs = require('node:fs');
const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)']);
const server = require('node:http').createServer((req, res) => {
    fs.appendFileSync('requests.txt', req.url + '\n');
    res.end(req.url === '/ollama/api/version' ? '{"version":"test"}' : '<title>Chat workspace · Novaris AI</title>');
});
server.listen(0, '127.0.0.1', () => fs.writeFileSync('fixture.json',
    JSON.stringify({ port: server.address().port, child: child.pid })));
'@
    $mock = Start-Process node -WorkingDirectory $testRoot -ArgumentList 'fixture.cjs' -WindowStyle Hidden -PassThru
    $config = Join-Path $Paths.Config 'appsettings.json'
    $originalConfig = [IO.File]::ReadAllText($config)
    $port = $env:NOVARIS_LAUNCHER_PORT

    try {
        $info = Join-Path $testRoot 'fixture.json'

        for ($i = 0; $i -lt 100 -and !(Test-Path $info); $i++) { Start-Sleep -Milliseconds 100 }
        $settings = Get-Content $info -Raw | ConvertFrom-Json
        $child = Get-Process -Id $settings.child
        $url = "http://127.0.0.1:$($settings.port)/ollama/"
        Set-Content $config (@{ Ollama = @{ BaseUrl = $url } } | ConvertTo-Json)
        Invoke-NovarisLauncher $Paths.App '--check'

        if ((Get-Content (Join-Path $testRoot 'requests.txt') -First 1) -ne '/ollama/api/version') {
            throw 'Launcher discarded the Ollama base path.'
        }
        Test-ListenerOwnership $Paths $settings.port

        try { Wait-NovarisLauncher $mock '--check' 1 }
        catch {
            if ($_.Exception.Message -notlike 'Launcher timed out*') { throw }

            if (!$mock.HasExited -or !$child.HasExited) { throw 'Timed out process tree survived.' }
            return
        }
        throw 'Missing launcher timeout.'
    } finally {
        if (!$mock.HasExited) { $mock.Kill($true) }
        $env:NOVARIS_LAUNCHER_PORT = $port
        [IO.File]::WriteAllText($config, $originalConfig)
    }
}

function Test-ListenerOwnership {
    param($Paths, $MockPort)
    $web = Join-Path $Paths.App 'NovarisAI.Web.exe'
    $server = Start-Process $web -WorkingDirectory $Paths.App -WindowStyle Hidden -PassThru `
        -ArgumentList "--urls http://localhost:58318 --Novaris:DataDirectory `"$($Paths.Data)`""

    try {
        for ($i = 0; $i -lt 100; $i++) {
            try { Invoke-WebRequest 'http://localhost:58318/' -TimeoutSec 2 | Out-Null; break }
            catch { if ($server.HasExited) { throw }; Start-Sleep -Milliseconds 100 }
        }

        if ($i -eq 100) { throw 'Test server did not start.' }
        Invoke-NovarisLauncher $Paths.App '--check'

        if ($server.HasExited) { throw 'Reused server was stopped.' }
        $env:NOVARIS_LAUNCHER_PORT = $MockPort

        try { Invoke-NovarisLauncher $Paths.App '--check' }
        catch {
            if ($_.Exception.Message -notlike 'Launcher failed during*') { throw }
            return
        }
        throw 'Launcher accepted an unrelated listener with the same title.'
    } finally {
        if (!$server.HasExited) { $server.Kill(); $server.WaitForExit() }
    }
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
// Recreate the pre-attachment schema before migration.
db.exec('DROP TABLE MessageAttachments');
db.exec("INSERT INTO Conversations VALUES (1,datetime('now'),datetime('now'))");
db.exec("INSERT INTO ConversationMessages(Id,ConversationId,Role,Content,CreatedUtc) VALUES (1,1,'user','Test conversation',datetime('now'))");
db.close();
'@
    & node --no-warnings -e $fixture $first.LegacyDb

    if ($LASTEXITCODE) { throw 'Could not create test conversation.' }
    $original = (Get-FileHash $first.LegacyDb).Hash
    Invoke-NovarisDeployment $first Install
    Assert-TestInstall $first
    $installedDb = Join-Path $first.Data 'novaris.db'
    $attachment = @'
const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
db.exec("INSERT INTO MessageAttachments(ConversationMessageId,FileName,SizeBytes,ExtractedText) VALUES (1,'example.py',8,'print(1)')");
db.close();
'@
    & node --no-warnings -e $attachment $installedDb

    if ($LASTEXITCODE) { throw 'Legacy database did not support attachments after installation.' }
    Test-DeploymentConflict
    Test-ParallelChecks $first
    Test-LauncherEndpoints $first

    if ((Get-FileHash $first.LegacyDb).Hash -ne $original) { throw 'Source database changed.' }
    Set-Content -LiteralPath $first.LegacyDb -Value 'Invalid database'
    $update = New-TestDeployment
    Invoke-NovarisDeployment $update Update
    Assert-TestAttachment (Join-Path $update.Backup 'novaris.db')
    Assert-TestAttachment $installedDb
    Test-NovarisRollback
    Assert-TestAttachment $installedDb
    $last = New-NovarisPaths $testRoot $desktop $testRoot
    Assert-TestInstall $last
    Invoke-NovarisDeployment $last Uninstall

    if ((Test-Path $last.App) -or (Test-Path $last.DesktopLink)) { throw 'Uninstall incomplete.' }

    if (!(Test-Path (Join-Path $last.Data 'novaris.db'))) { throw 'Uninstall removed user data.' }
    Assert-TestAttachment $installedDb
    Write-Host 'Install, migration, update and uninstall checks passed.'
} finally {
    $env:LOCALAPPDATA = $oldLocal
    $env:NOVARIS_LAUNCHER_PORT = $oldPort
}
