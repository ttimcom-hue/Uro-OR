# A+ handoff helper - auto update (run by Windows Task Scheduler, see install-auto-update.bat)
# Downloads the latest extension files from GitHub into this folder when manifest.json has a newer version.
# Chrome then notices the new version on disk and reloads the extension by itself (background.js selfcheck).
# Keep this file ASCII-only: Windows PowerShell misreads UTF-8 files without a BOM.
# Must also run on Windows 7 (PowerShell 2.0): no Invoke-WebRequest, ConvertFrom-Json, Get-Content -Raw or $PSScriptRoot.
$ErrorActionPreference = 'Stop'
# TLS 1.2 (GitHub requires it); 3072 = Tls12, written as a number so it also works on old .NET
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]3072 } catch {}
$dir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$log = Join-Path $dir 'update.log'
function Log($m) { Add-Content -Path $log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $m) }
function ReadText($p) { return [IO.File]::ReadAllText($p, [Text.Encoding]::UTF8) }
function VersionOf($t) { if ($t -match '"version"\s*:\s*"([^"]+)"') { return $matches[1] } return $null }
$bases = @(
  'https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/aplus-ext/',
  'https://cdn.jsdelivr.net/gh/ttimcom-hue/Uro-OR@main/aplus-ext/'
)
# extra files that are not listed in manifest.json (URL-encoded names; the first one is the Chinese install guide)
$extras = @('%E5%AE%89%E8%A3%9D%E8%AA%AA%E6%98%8E.md', 'update.ps1', 'install-auto-update.bat')

$local = $null
try { $local = VersionOf (ReadText (Join-Path $dir 'manifest.json')) } catch {}

foreach ($b in $bases) {
  $tmp = $null
  try {
    $tmp = Join-Path $env:TEMP ('aplus-ext-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    $wc = New-Object Net.WebClient
    $wc.DownloadFile($b + 'manifest.json?t=' + [DateTime]::Now.Ticks, (Join-Path $tmp 'manifest.json'))
    $mt = ReadText (Join-Path $tmp 'manifest.json')
    $ver = VersionOf $mt
    if (-not $ver) { throw 'bad manifest' }
    if ($ver -eq $local) { Remove-Item -Recurse -Force $tmp; Log ('up to date ' + $local); exit 0 }

    # every file the manifest names (scripts, icons): plain file names ending in .js / .png
    $files = @()
    foreach ($x in [regex]::Matches($mt, '"([A-Za-z0-9_.-]+\.(js|png))"')) { $files += $x.Groups[1].Value }
    if ($files.Count -lt 3) { throw 'manifest lists too few files' }
    $files += $extras
    $files = $files | Select-Object -Unique
    foreach ($f in $files) {
      $name = [Uri]::UnescapeDataString($f)
      $wc.DownloadFile($b + $f, (Join-Path $tmp $name))
    }
    # all downloaded: copy into the extension folder, manifest.json last
    foreach ($f in $files) {
      $name = [Uri]::UnescapeDataString($f)
      Copy-Item -Force (Join-Path $tmp $name) (Join-Path $dir $name)
    }
    Copy-Item -Force (Join-Path $tmp 'manifest.json') (Join-Path $dir 'manifest.json')
    Remove-Item -Recurse -Force $tmp
    Log ('updated ' + $local + ' -> ' + $ver + ' from ' + $b)
    exit 0
  } catch {
    Log ('failed from ' + $b + ': ' + $_.Exception.Message)
    try { if ($tmp -and (Test-Path $tmp)) { Remove-Item -Recurse -Force $tmp } } catch {}
  }
}
exit 1
