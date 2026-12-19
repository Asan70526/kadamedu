# Start Nest API if not already listening on :4000
$ErrorActionPreference = 'Stop'
$ProjectRoot = 'C:\project'
$DataDir = Join-Path $ProjectRoot '.data'
$LogFile = Join-Path $DataDir 'api-process.log'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

function Write-Log([string]$msg) {
  Add-Content -Path $LogFile -Value (('{0:o} {1}' -f (Get-Date).ToUniversalTime(), $msg)) -Encoding utf8
}

$listening = Get-NetTCPConnection -LocalPort 4000 -State Listen -ErrorAction SilentlyContinue
if ($listening) {
  Write-Log 'API already listening on :4000'
  exit 0
}

Write-Log 'Starting Nest API (start:prod fallback start:dev)'
Set-Location $ProjectRoot
$npm = (Get-Command npm).Source
# Prefer compiled prod if dist exists; else watch mode for reliability on this machine
$apiPkg = Join-Path $ProjectRoot 'apps\api\package.json'
$useProd = Test-Path (Join-Path $ProjectRoot 'apps\api\dist\main.js')
$args = if ($useProd) {
  @('run', 'start:prod', '--workspace=@kadamedu/api')
} else {
  @('run', 'start:dev', '--workspace=@kadamedu/api')
}

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $npm
$psi.Arguments = ($args -join ' ')
$psi.WorkingDirectory = $ProjectRoot
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$p = [System.Diagnostics.Process]::Start($psi)
Write-Log "Spawned PID $($p.Id) ($($args -join ' '))"

$deadline = (Get-Date).AddMinutes(3)
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 2
  try {
    $r = Invoke-WebRequest 'http://127.0.0.1:4000/api/v1/health' -UseBasicParsing -TimeoutSec 3
    if ($r.StatusCode -eq 200) {
      Write-Log "API healthy: $($r.Content)"
      # Keep this wrapper alive while child runs
      Wait-Process -Id $p.Id
      Write-Log "API process exited $($p.ExitCode)"
      exit $p.ExitCode
    }
  } catch {
    if ($p.HasExited) {
      Write-Log "API exited early code=$($p.ExitCode)"
      exit 1
    }
  }
}
Write-Log 'API health timeout'
exit 1
