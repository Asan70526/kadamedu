# Named Cloudflare Tunnel → api.kadamedu.site → http://127.0.0.1:4000
$ErrorActionPreference = 'Stop'
$ProjectRoot = 'C:\project'
$DataDir = Join-Path $ProjectRoot '.data'
$TokenFile = Join-Path $DataDir 'kadamedu-api-tunnel-token.txt'
$UrlFile = Join-Path $DataDir 'api-public-url.txt'
$LogFile = Join-Path $DataDir 'api-tunnel.log'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

if (-not (Test-Path $TokenFile)) {
  throw 'Missing tunnel token. Run ops/api-tunnel/create-named-tunnel.ps1 first.'
}
$token = (Get-Content $TokenFile -Raw).Trim()
if (-not $token) { throw 'Empty tunnel token file' }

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

Set-Content -Path $UrlFile -Value 'https://api.kadamedu.site' -Encoding ascii
Write-Log "Starting named tunnel via $cloudflared → api.kadamedu.site"
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $cloudflared
$psi.Arguments = "tunnel --no-autoupdate run --token $token"
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
[void]$proc.Start()

while (-not $proc.HasExited) {
  $errLine = $proc.StandardError.ReadLine()
  if ($null -ne $errLine) { Write-Log $errLine }
  else {
    $outLine = $proc.StandardOutput.ReadLine()
    if ($null -ne $outLine) { Write-Log $outLine }
    else { Start-Sleep -Milliseconds 500 }
  }
}
Write-Log "Named tunnel exited with code $($proc.ExitCode)"
exit $proc.ExitCode
