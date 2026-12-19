# KADAMEDU wa-bridge: start the WhatsApp bridge automatically with Windows.
# Run once:  powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1
# Remove:    powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1 -Remove
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$taskName = 'KADAMEDU wa-bridge'
$folder = Split-Path -Parent $MyInvocation.MyCommand.Path
$launcher = Join-Path $folder 'start-hidden.vbs'

if ($Remove) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name = 'cmd.exe' OR Name = 'node.exe'" |
    Where-Object { $_.CommandLine -like '*run-bridge.cmd*' -or $_.CommandLine -like '*wa-bridge*index.mjs*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Write-Host "Removed '$taskName'."
  exit 0
}

if (-not (Test-Path (Join-Path $folder '.env'))) { throw "Create $folder\.env first (see .env.example)." }

$user = "$env:USERDOMAIN\$env:USERNAME"
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$launcher`"" -WorkingDirectory $folder
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
  -Principal $principal -Description 'WhatsApp bridge for the KADAMEDU CRM (apps/wa-bridge)' -Force | Out-Null
Write-Host "Autostart installed: '$taskName' starts at Windows sign-in of $user."
