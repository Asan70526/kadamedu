# Managed Cloudflare quick tunnel for Nest :4000.
# Writes public origin (no path) to C:\project\.data\api-public-url.txt
$ErrorActionPreference = 'Stop'
$ProjectRoot = 'C:\project'
$DataDir = Join-Path $ProjectRoot '.data'
$UrlFile = Join-Path $DataDir 'api-public-url.txt'
$LogFile = Join-Path $DataDir 'api-tunnel.log'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

$cloudflared = $null
foreach ($c in @(
  'cloudflared',
  'C:\Program Files (x86)\cloudflared\cloudflared.exe',
  'C:\Program Files\cloudflared\cloudflared.exe'
)) {
  if ($c -eq 'cloudflared') {
    $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cmd) { $cloudflared = $cmd.Source; break }
  } elseif (Test-Path $c) { $cloudflared = $c; break }
}
if (-not $cloudflared) { throw 'cloudflared not found' }

function Write-Log([string]$msg) {
  $line = '{0:o} {1}' -f (Get-Date).ToUniversalTime(), $msg
  Add-Content -Path $LogFile -Value $line -Encoding utf8
}

Write-Log "Starting tunnel via $cloudflared"
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $cloudflared
$psi.Arguments = 'tunnel --no-autoupdate --url http://127.0.0.1:4000'
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
[void]$proc.Start()

$found = $false
$deadline = (Get-Date).AddMinutes(2)
while (-not $proc.HasExited -and (Get-Date) -lt $deadline) {
  $errLine = $proc.StandardError.ReadLine()
  if ($null -eq $errLine) { Start-Sleep -Milliseconds 200; continue }
  Write-Log $errLine
  if (-not $found -and $errLine -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
    $url = $Matches[0]
    Set-Content -Path $UrlFile -Value $url -Encoding ascii
    Write-Log "Public API origin: $url"
    $found = $true
  }
}

if (-not $found) {
  Write-Log 'Failed to capture trycloudflare URL'
  if (-not $proc.HasExited) { $proc.Kill() }
  exit 1
}

# Keep reading logs until process exits
while (-not $proc.HasExited) {
  $errLine = $proc.StandardError.ReadLine()
  if ($null -ne $errLine) { Write-Log $errLine }
  else { Start-Sleep -Milliseconds 500 }
}
Write-Log "Tunnel exited with code $($proc.ExitCode)"
exit $proc.ExitCode

