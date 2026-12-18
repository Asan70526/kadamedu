# KADAMEDU ig-bridge: start the Instagram bridge automatically with Windows (next to wa-bridge).
# Run once:  powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1
# Remove:    powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1 -Remove
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$taskName = 'KADAMEDU ig-bridge'
$folder = Split-Path -Parent $MyInvocation.MyCommand.Path
$launcher = Join-Path $folder 'start-hidden.vbs'

if ($Remove) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name = 'cmd.exe' OR Name = 'python.exe'" |
    Where-Object { $_.CommandLine -like '*ig-bridge*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Write-Host "Removed '$taskName'."
  exit 0
}

if (-not (Test-Path (Join-Path $folder '.env'))) { throw "Create $folder\.env first (see .env.example)." }
if (-not (Test-Path (Join-Path $folder '.venv\Scripts\python.exe'))) {
  throw "Install first: python -m venv .venv; .\.venv\Scripts\pip install -r requirements.txt"
}

$user = "$env:USERDOMAIN\$env:USERNAME"
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$launcher`"" -WorkingDirectory $folder
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
  -Principal $principal -Description 'Instagram bridge for the KADAMEDU CRM (apps/ig-bridge)' -Force | Out-Null
Write-Host "Autostart installed: '$taskName' starts at Windows sign-in of $user."
