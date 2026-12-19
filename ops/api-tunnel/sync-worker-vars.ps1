# Read .data/api-public-url.txt and patch wrangler.jsonc vars for web + crm (public URLs only).
# Does not deploy; prints next deploy commands if URL changed.
$ErrorActionPreference = 'Stop'
$ProjectRoot = 'C:\project'
$UrlFile = Join-Path $ProjectRoot '.data\api-public-url.txt'
if (-not (Test-Path $UrlFile)) {
  Write-Host 'No api-public-url.txt yet; tunnel not ready'
  exit 0
}
$origin = (Get-Content $UrlFile -Raw).Trim().TrimEnd('/')
if ($origin -notmatch '^https://[a-z0-9.-]+') { throw "Invalid URL file: $origin" }

function Set-WranglerVars([string]$Path, [hashtable]$Vars) {
  if (-not (Test-Path $Path)) { throw "Missing $Path" }
  $text = Get-Content $Path -Raw
  $varsJson = ($Vars.GetEnumerator() | ForEach-Object { '    "{0}": "{1}"' -f $_.Key, $_.Value }) -join ",`n"
  $block = @"
  "vars": {
$varsJson
  },
"@
  if ($text -match '"vars"\s*:\s*\{[\s\S]*?\}\s*,') {
    $text = [regex]::Replace($text, '"vars"\s*:\s*\{[\s\S]*?\}\s*,', ($block.TrimEnd() + "`n"), 1)
  } elseif ($text -match '"vars"\s*:\s*\{[\s\S]*?\}') {
    $text = [regex]::Replace($text, '"vars"\s*:\s*\{[\s\S]*?\}', ($block.Trim().TrimEnd(',')), 1)
  } else {
    $text = $text -replace '("observability"\s*:\s*\{)', ($block + '  $1')
  }
  Set-Content -Path $Path -Value $text -Encoding utf8
}

$webVars = @{
  NEXT_PUBLIC_SITE_URL = 'https://kadamedu.site'
  NEXT_PUBLIC_API_URL  = "$origin/api/v1"
  API_INTERNAL_URL     = "$origin/api/v1"
}
$crmVars = @{
  NEXT_PUBLIC_SITE_URL = 'https://crm.kadamedu.site'
  NEXT_PUBLIC_API_URL  = "$origin/api/v1"
  NEXT_PUBLIC_WS_URL   = $origin
  API_INTERNAL_URL     = $origin
}

Set-WranglerVars (Join-Path $ProjectRoot 'apps\web\wrangler.jsonc') $webVars
Set-WranglerVars (Join-Path $ProjectRoot 'apps\crm\wrangler.jsonc') $crmVars

$stamp = Join-Path $ProjectRoot '.data\last-synced-api-url.txt'
$prev = if (Test-Path $stamp) { (Get-Content $stamp -Raw).Trim() } else { '' }
Set-Content $stamp $origin -Encoding ascii
Write-Host "Synced wrangler vars → $origin"
if ($prev -ne $origin) {
  Write-Host 'URL changed. Redeploy workers:'
  Write-Host '  npm run deploy --workspace=@kadamedu/web'
  Write-Host '  npm run deploy --workspace=@kadamedu/crm'
}
