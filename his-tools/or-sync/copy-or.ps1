# 把最新一次去識別化的刀表複製到剪貼簿（桌面捷徑會跑這個）
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$f = Join-Path $root 'out\or-paste.txt'
if (-not (Test-Path $f)) {
  Write-Host '還沒有 out\or-paste.txt。先在 HIS 匯出手術工作表，或手動跑一次：' -ForegroundColor Yellow
  Write-Host ('  powershell -ExecutionPolicy Bypass -File "' + (Join-Path $root 'or-sync.ps1') + '" -Force')
  Start-Sleep -Seconds 4
  return
}
Get-Content -LiteralPath $f -Raw -Encoding UTF8 | Set-Clipboard
Write-Host '已複製最新刀表到剪貼簿。開調度板 → 按 Ctrl+V 貼上。' -ForegroundColor Green
Start-Sleep -Seconds 2
