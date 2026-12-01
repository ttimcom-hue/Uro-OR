# A+ handoff helper - auto update (run by Windows Task Scheduler, see install-auto-update.bat)
# Downloads the latest extension files from GitHub into this folder when manifest.json has a newer version.
# Chrome then notices the new version on disk and reloads the extension by itself (background.js selfcheck).
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads UTF-8 files without a BOM.
$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
$dir = $PSScriptRoot
$log = Join-Path $dir 'update.log'
function Log($m) { Add-Content -Path $log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $m) }
$bases = @(
  'https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/aplus-ext/',
  'https://cdn.jsdelivr.net/gh/ttimcom-hue/Uro-OR@main/aplus-ext/'
)
# extra files that are not listed in manifest.json (URL-encoded names; the first one is the Chinese install guide)
$extras = @('%E5%AE%89%E8%A3%9D%E8%AA%AA%E6%98%8E.md', 'update.ps1', 'install-auto-update.bat')

$local = $null
try { $local = (Get-Content -Raw -Encoding UTF8 (Join-Path $dir 'manifest.json') | ConvertFrom-Json).version } catch {}

foreach ($b in $bases) {
  try {
    $tmp = Join-Path $env:TEMP ('aplus-ext-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    Invoke-WebRequest -UseBasicParsing -Uri ($b + 'manifest.json?t=' + [DateTime]::Now.Ticks) -OutFile (Join-Path $tmp 'manifest.json')
    $m = Get-Content -Raw -Encoding UTF8 (Join-Path $tmp 'manifest.json') | ConvertFrom-Json
    if (-not $m.version) { throw 'bad manifest' }
    if ($m.version -eq $local) { Remove-Item -Recurse -Force $tmp; Log ('up to date ' + $local); exit 0 }

    $files = @()
    if ($m.background.service_worker) { $files += $m.background.service_worker }
    foreach ($c in $m.content_scripts) { foreach ($j in $c.js) { $files += $j } }
    foreach ($p in $m.icons.PSObject.Properties) { $files += $p.Value }
    $files += $extras
    $files = $files | Select-Object -Unique
    foreach ($f in $files) {
      $name = [Uri]::UnescapeDataString($f)
      Invoke-WebRequest -UseBasicParsing -Uri ($b + $f) -OutFile (Join-Path $tmp $name)
    }
    # all downloaded: copy into the extension folder, manifest.json last
    foreach ($f in $files) {
      $name = [Uri]::UnescapeDataString($f)
      Copy-Item -Force (Join-Path $tmp $name) (Join-Path $dir $name)
    }
    Copy-Item -Force (Join-Path $tmp 'manifest.json') (Join-Path $dir 'manifest.json')
    Remove-Item -Recurse -Force $tmp
    Log ('updated ' + $local + ' -> ' + $m.version + ' from ' + $b)
    exit 0
  } catch {
    Log ('failed from ' + $b + ': ' + $_.Exception.Message)
    try { if ($tmp -and (Test-Path $tmp)) { Remove-Item -Recurse -Force $tmp } } catch {}
  }
}
exit 1
