# Creates a remotely-managed Cloudflare Tunnel (account-level) for future DNS hostname.
# Public hostname still requires a zone/domain in the Cloudflare account.
$ErrorActionPreference = 'Stop'
$ProjectRoot = 'C:\project'
$DataDir = Join-Path $ProjectRoot '.data'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

$toml = Get-Content "$env:USERPROFILE\AppData\Roaming\xdg.config\.wrangler\config\default.toml" -Raw
if ($toml -notmatch 'oauth_token\s*=\s*"([^"]+)"') { throw 'Wrangler OAuth token not found; run wrangler login' }
$token = $Matches[1]
$accountId = '53f3d21462018807b05eb2846eee1710'
$headers = @{ Authorization = "Bearer $token"; 'Content-Type' = 'application/json' }

$existing = Invoke-RestMethod -Uri "https://api.cloudflare.com/client/v4/accounts/$accountId/cfd_tunnel?name=kadamedu-api&is_deleted=false" -Headers $headers
$tunnel = $existing.result | Select-Object -First 1
if (-not $tunnel) {
  $body = @{ name = 'kadamedu-api'; config_src = 'cloudflare' } | ConvertTo-Json
  $created = Invoke-RestMethod -Method Post -Uri "https://api.cloudflare.com/client/v4/accounts/$accountId/cfd_tunnel" -Headers $headers -Body $body
  if (-not $created.success) { throw ($created.errors | ConvertTo-Json) }
  $tunnel = $created.result
  Write-Host "Created tunnel $($tunnel.id)"
} else {
  Write-Host "Tunnel already exists $($tunnel.id)"
}

$tokenRes = Invoke-RestMethod -Uri "https://api.cloudflare.com/client/v4/accounts/$accountId/cfd_tunnel/$($tunnel.id)/token" -Headers $headers
if (-not $tokenRes.success) { throw 'Failed to fetch tunnel token' }
$tunnelToken = $tokenRes.result
Set-Content (Join-Path $DataDir 'kadamedu-api-tunnel-id.txt') $tunnel.id -Encoding ascii
# Token is secret — store outside git (.data is gitignored)
Set-Content (Join-Path $DataDir 'kadamedu-api-tunnel-token.txt') $tunnelToken -Encoding ascii

# Push ingress config (localhost only). Public hostname can be added after a zone exists.
$cfg = @{
  config_src = 'cloudflare'
  tunnel_id  = $tunnel.id
  config     = @{
    ingress = @(
      @{ service = 'http://127.0.0.1:4000' }
      @{ service = 'http_status:404' }
    )
  }
} | ConvertTo-Json -Depth 6
Invoke-RestMethod -Method Put -Uri "https://api.cloudflare.com/client/v4/accounts/$accountId/cfd_tunnel/$($tunnel.id)/configurations" -Headers $headers -Body $cfg | Out-Null
Write-Host 'Named tunnel ready (token in .data/). Add a Cloudflare zone + public hostname to replace trycloudflare.'
