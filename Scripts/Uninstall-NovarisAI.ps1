[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'NovarisAI.Common.ps1')
Invoke-NovarisSetup -Action Uninstall
