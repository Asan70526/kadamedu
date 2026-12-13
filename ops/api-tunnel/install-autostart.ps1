# Register Windows Scheduled Tasks for API + Tunnel (current user, at logon).
# Run in elevated PowerShell if task creation fails without admin (usually not required for current-user tasks).
$ErrorActionPreference = 'Stop'
$ProjectRoot = 'C:\project'
# Named tunnel → api.kadamedu.site (not ephemeral trycloudflare).
$TunnelScript = Join-Path $ProjectRoot 'ops\api-tunnel\start-named-tunnel.ps1'
$ApiScript = Join-Path $ProjectRoot 'ops\api-tunnel\start-api.ps1'
$SyncScript = Join-Path $ProjectRoot 'ops\api-tunnel\sync-worker-vars.ps1'

function Register-KadTask([string]$Name, [string]$ScriptPath, [int]$DelaySeconds = 0) {
  Unregister-ScheduledTask -TaskName $Name -Confirm:$false -ErrorAction SilentlyContinue
  $arg = "-NoProfile -ExecutionPolicy Bypass -File `"$ScriptPath`""
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg -WorkingDirectory $ProjectRoot
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  if ($DelaySeconds -gt 0) {
    $trigger.Delay = "PT${DelaySeconds}S"
  }
  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -RestartCount 10 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Days 0)
  $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $Name -Action $action -Trigger $trigger -Settings $settings -Principal $principal | Out-Null
  Write-Host "Registered task: $Name"
}

Register-KadTask -Name 'KADAMEDU-API' -ScriptPath $ApiScript -DelaySeconds 10
Register-KadTask -Name 'KADAMEDU-Tunnel' -ScriptPath $TunnelScript -DelaySeconds 25
Register-KadTask -Name 'KADAMEDU-SyncWorkers' -ScriptPath $SyncScript -DelaySeconds 45

Write-Host 'Autostart tasks installed. Starting tunnel task now...'
Start-ScheduledTask -TaskName 'KADAMEDU-API' -ErrorAction SilentlyContinue
Start-Sleep -Seconds 5
Start-ScheduledTask -TaskName 'KADAMEDU-Tunnel'
Write-Host 'Done.'
