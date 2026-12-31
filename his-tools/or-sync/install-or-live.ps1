# or-live 背景排程：登入 Windows 就在背景跑 or-live -Loop（沒有視窗），上班時間每幾分鐘讀一次智慧手術室、有變才上傳。
# 不需要系統管理員；不改電腦的自動關機設定。關機後下次登入會自動再開始（24 小時每 15 分鐘也會檢查一次，已經在跑就不重複開）。
# 請先跑過 or-live-probe.bat 和 or-live-once.bat、確認內容正確，並先確認這台電腦可以設自動排程，再裝。被防毒或院內政策擋下就停，不要繞過。
param([switch]$Remove, [switch]$NoStart)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$tn = 'UroORLive'
if ($Remove) {
  try { Stop-ScheduledTask -TaskName $tn -ErrorAction SilentlyContinue } catch {}
  try { Unregister-ScheduledTask -TaskName $tn -Confirm:$false; Write-Host '已移除 or-live 背景排程。' } catch { Write-Host '沒有 or-live 背景排程（或已移除）。' }
  return
}
$ps = Join-Path $root 'or-live.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $ps + '" -Loop')
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name   # 網域或電腦名稱\帳號（帳號和電腦同名時只給帳號會「參數錯誤」）
# 24 小時每 15 分鐘檢查一次（已經在跑就不重複開；程式意外停了、半夜開機後 15 分鐘內會自己再開；2026-12-31 Tim：要 24 小時）
$daily = New-ScheduledTaskTrigger -Daily -At '07:00'
$daily.Repetition = (New-ScheduledTaskTrigger -Once -At '07:00' -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 1)).Repetition
$trig = @((New-ScheduledTaskTrigger -AtLogOn -User $me), $daily)
$principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
$set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Register-ScheduledTask -TaskName $tn -Action $action -Trigger $trig -Principal $principal -Settings $set -Force | Out-Null
if ($NoStart) { return }
Start-ScheduledTask -TaskName $tn
Write-Host '已設定 or-live 背景排程，現在已經開始：登入 Windows 就在背景跑，關機後下次登入會自動接上。'
Write-Host '紀錄在 out\or-live.log。要停：uninstall-or-live.bat'
Write-Host '可以關掉這個視窗，or-live 會在背景繼續跑（每 15 分鐘檢查一次，停了會自己再開）。'
