# Novaris AI for Windows

The per-user installation runs independently of the source checkout. Open **Novaris AI** on the desktop to start the local server and open [the chat workspace](http://localhost:5118) in your default browser. Reopening the shortcut reuses the running server. Closing the tab leaves the server running.

## Install from source

Use a Windows x64 PC, PowerShell 7 and an SDK that builds .NET 11. The first publish may download Microsoft runtime packs. The installed app includes its .NET runtime. Install [Ollama](https://ollama.com/) separately and download the [models for the assistants you use](../README.md#supported-models). The installer leaves Ollama and its models in place.

1. Check out the version you want to install. The scripts publish the current working tree, including local edits and the JavaScript in `NovarisAI.Web/wwwroot/js`. If you edited TypeScript, run `npm run build:client` in `NovarisAI.Web` first.
2. Finish any active replies and stop the previous repository-based Novaris AI server. If necessary, identify `NovarisAI.Web.exe` in Task Manager by its file location under `.artifacts\desktop`. Leave Ollama running. Keep port 5118 available.
3. Open PowerShell as your regular Windows user at the repository root and run the installer.

```powershell
.\Scripts\Install-NovarisAI.ps1
```

The installer publishes a self-contained Release build to a staging folder. It saves the existing desktop shortcut and any legacy launcher and published desktop files in a timestamped backup. It refuses to replace an unrecognized shortcut or an existing standalone installation. After the new server passes its startup check, the script creates or updates **Novaris AI.lnk** on your Windows desktop, including a desktop redirected to OneDrive.

### Saved conversations

On the first installation, the script takes a consistent SQLite snapshot of `NovarisAI.Web\Data\novaris.db` when that database exists. The backup includes committed write-ahead log records. The tool checks database integrity and compares conversation and message counts before copying the snapshot into the installed data folder. It never overwrites an existing installed database. If neither database exists, the application creates an empty one on startup.

The development and installed databases are independent after this copy. Changes in one do not sync to the other. Favorites, recent assistants and theme preferences remain in browser storage for the same browser profile and URL.

### Pin and verify

1. Open **Novaris AI** from the desktop. Verify that the workspace opens at `http://localhost:5118` and that your saved chats appear.
2. Right-click the desktop shortcut and select **Pin to taskbar**. If necessary, select **Show more options** first. On Windows builds that hide it, enable **Settings → Personalization → Context menu → Show more options** temporarily, then restore your previous preference.
3. Open the pinned shortcut and verify that the app reuses the server. The browser displays the workspace. The taskbar icon launches the app.
4. Send a short, non-sensitive prompt with an installed model to verify inference.

## File locations

| Purpose | Location |
| --- | --- |
| Application and bundled runtime | `%LOCALAPPDATA%\Programs\NovarisAI` |
| Launcher | `%LOCALAPPDATA%\Programs\NovarisAI\NovarisAI.Launcher.exe` |
| Conversations | `%LOCALAPPDATA%\NovarisAI\Data\novaris.db` |
| Launcher configuration | `%LOCALAPPDATA%\NovarisAI\Config\appsettings.json` |
| Startup status | `%LOCALAPPDATA%\NovarisAI\Logs\launcher.log` |
| Deployment lock | `%LOCALAPPDATA%\NovarisAI.deployment.lock` |
| Launcher lock | `%LOCALAPPDATA%\NovarisAI\launcher.lock` |
| Previous installations and chat snapshots | `%LOCALAPPDATA%\NovarisAI\Backups\<timestamp-id>` |

Treat backups as private chat data. Each update can retain a complete application copy and database snapshot. Review old backups for disk usage. The original development files also remain on disk.

The first launch after upgrading adds a table for [file attachments](../README.md#attach-files) to existing databases. It preserves existing messages. Database snapshots include filenames, sizes and extracted text. Deleting a chat leaves earlier backups intact. Original uploaded files are outside the backup. Builds predating attachments cannot display or send the saved file context.

## Update

Finish active requests and save drafts. From the repository root at the desired revision, run the update script.

```powershell
.\Scripts\Update-NovarisAI.ps1
```

The script publishes before stopping the installed server. It backs up the current shortcut and database, moves the installed program folder into the backup as `previous`, activates the staged build and checks the new launcher. The data and configuration folders stay in place. Reopen your shortcut when the script finishes. Relaunch the previous version yourself if setup stopped the server before failing.

Only one install, update or uninstall can run per Windows profile. If setup cannot acquire the deployment lock, wait for the current launch or deployment to finish and retry. Desktop launches during deployment are blocked. Windows releases these file locks automatically when the process exits. Leave the lock files in place.

## Startup checks and troubleshooting

Run these commands in PowerShell. The launcher is a Windows executable, so wait for it to exit before checking its result.

```powershell
$launcher = Join-Path $env:LOCALAPPDATA 'Programs\NovarisAI\NovarisAI.Launcher.exe'
$check = Start-Process -FilePath $launcher -ArgumentList '--check' -WindowStyle Hidden -Wait -PassThru
$check.ExitCode
Get-Content "$env:LOCALAPPDATA\NovarisAI\Logs\launcher.log" -Tail 8
Invoke-RestMethod 'http://127.0.0.1:11434/api/version'
ollama list
```

- Exit code 0 means the web page passed its startup check. The check stops a server it started and leaves an already-running instance alone.
- Opening the shortcut, checking startup and stopping the server run one at a time. A second launcher waits up to 75 seconds for the first to finish. If it times out, check the startup log and retry.
- If port 5118 is occupied, check which program is using it. The launcher reuses the server only when the listeners on that port belong to a single installed Novaris AI process. Use a different port for development.
- The default Ollama endpoint is `http://127.0.0.1:11434`. The launcher tries to start the per-user Ollama executable if needed. If Ollama is unavailable, the workspace can still open. Start Ollama and verify the assigned model is installed.
- To use another local Ollama endpoint, set `Ollama.BaseUrl` in the launcher configuration to an HTTP or HTTPS loopback URL without credentials, query or fragment. Stop and reopen the installed app for the change to take effect.
- Include a trailing slash on a path prefix, such as `http://localhost:11434/ollama/`, so the version check and chat requests both use that prefix.

To stop the installed server, finish active requests first. This command terminates the process matching the installed web executable path and leaves Ollama alone.

```powershell
Start-Process -FilePath $launcher -ArgumentList '--stop' -WindowStyle Hidden -Wait
```

## Recovery

If activation or the startup check fails, the script attempts to restore the previous application directory and desktop shortcut. A failed activated build is retained under `failed`. The automatic rollback covers program files and the shortcut. The database is kept separately.

If the launcher times out after two minutes, setup terminates its process tree before rollback. If setup cannot confirm cleanup, it skips automatic rollback. Check for running launcher and server processes from the installation directory before recovering the previous build from the printed backup location.

For a manual rollback, stop the installed server, retain a copy of the current program folder and move the chosen backup's `previous` folder back to the application path. Restore the matching shortcut from that backup and run the startup check. The first migration backup uses `legacy` and contains the original PowerShell launcher when present. The legacy shortcut depends on the original repository paths.

For database recovery, stop the server and preserve the entire current `Data` folder, including any SQLite sidecars. Create an empty `Data` folder and copy the chosen backup's standalone `novaris.db` into it. Check the restored file before reopening the app.

```powershell
& "$env:LOCALAPPDATA\Programs\NovarisAI\NovarisAI.Web.exe" --verify-db "$env:LOCALAPPDATA\NovarisAI\Data\novaris.db"
```

## Uninstall

Unpin the shortcut from the taskbar, finish active replies and run the following from the repository root.

```powershell
.\Scripts\Uninstall-NovarisAI.ps1
```

The uninstaller stops the installed server and archives the application and desktop shortcut in a timestamped backup. It preserves conversations, settings, logs, backups, the repository and Ollama. Reinstalling reuses the existing installed data.

## Test changes to the installer

Run `pwsh -NoProfile -File .\Scripts\Test-NovarisAI.ps1` from the repository root with Node.js 24 available and port 58318 free. The suite publishes a Windows package and uses a temporary desktop, an isolated profile and a synthetic conversation. It checks the following behaviors.

- Install, migration, update, rollback after a deliberately broken package, and uninstall preserve the test conversation. The test starts with a database without attachments and verifies an attachment survives backup, update, rollback and uninstall.
- A competing deployment stops before creating a backup. Parallel startup checks finish without leaving a server running.
- The launcher preserves the Ollama URL prefix, reuses the installed server and rejects another listener serving the same page title.
- Timeout cleanup stops a test process and its child.

Test files remain under `.artifacts\install-test-*` for inspection. Run the [normal build, client and Playwright checks](../README.md#development) as well. Changes to installation and data handling require senior review before merging.
