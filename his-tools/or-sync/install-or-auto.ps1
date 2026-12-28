# or-auto 排程（一天幾次自動查刀表、轉檔、上傳）。請先跑過 or-auto-dryrun.bat 和 or-auto-once.bat、確認沒問題再裝。
# 排程只在你登入 Windows 時執行（UI 自動化需要你的桌面）；螢幕鎖定、ope1100 沒開或主畫面不是空的，那一輪就自動跳過。
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$tn = 'UroORAuto'
if ($Remove) {
  try { Unregister-ScheduledTask -TaskName $tn -Confirm:$false; Write-Host '已移除 or-auto 排程。' } catch { Write-Host '沒有 or-auto 排程（或已移除）。' }
  return
}
$times = '07:30,12:30,16:30'
foreach ($ini in @((Join-Path $root 'or-sync-config.ini'), (Join-Path $root 'or-sync-local.ini'))) {
  if (Test-Path -LiteralPath $ini) { foreach ($l in Get-Content -LiteralPath $ini -Encoding UTF8) { if ($l -match '^\s*AutoTimes\s*=\s*(.+)$') { $times = $Matches[1].Trim() } } }
}
$ps = Join-Path $root 'or-auto.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $ps + '" -Run')
$trig = @(); foreach ($t in ($times -split ',')) { $t = $t.Trim(); if ($t -match '^\d{1,2}:\d{2}$') { $trig += New-ScheduledTaskTrigger -Daily -At $t } }
if (-not $trig.Count) { Write-Host ('AutoTimes 寫法不對：' + $times); return }
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name   # 網域或電腦名稱\帳號（帳號和電腦同名時只給帳號會「參數錯誤」）
$principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
$set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 60) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $tn -Action $action -Trigger $trig -Principal $principal -Settings $set -Force | Out-Null
Write-Host ('已設定 or-auto 排程：每天 ' + $times + '。紀錄在 out\or-auto.log。要移除：uninstall-or-auto.bat')
if (-not (Test-Path -LiteralPath (Join-Path $root 'out\or-auto-ok.txt'))) { Write-Host '注意：這台電腦還沒有成功跑完一次 or-auto-once.bat（含上傳），排程到時間會先跳過；跑成功一次後就會自動開始。' -ForegroundColor Yellow }
