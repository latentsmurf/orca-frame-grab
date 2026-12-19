# probe:flags:vk releases immediately. listen:flags:vk lasts until stdin closes.
param([Parameter(Mandatory=$true)][string] $Spec)
$ErrorActionPreference = 'Stop'
if ($Spec -notmatch '^(?:(?:listen|probe):\d+:\d+,)*(?:listen|probe):\d+:\d+$') { throw 'Invalid shortcut request' }
Add-Type -Path (Join-Path $PSScriptRoot 'Hotkey.cs')
[FrameHotkey]::Run($Spec)
