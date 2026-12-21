# report-batch 選單
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ps = Join-Path $root 'report-batch.ps1'
Write-Host '============================================'
Write-Host '  報告／資料批次匯出（HIS-only，輸出只留本機）'
Write-Host '============================================'
Write-Host '  1) 自動清單（讀設定裡的清單檔）'
Write-Host '  2) 手動貼上清單（需填用途）'
Write-Host '  3) 離線自我測試'
Write-Host '  4) 院內校正 -Describe'
Write-Host '  5) 列出有哪些研究主題'
Write-Host ''
$c = Read-Host '請選 1-5'
if ($c -eq '5') { & powershell -NoProfile -ExecutionPolicy Bypass -File $ps -ListSources; Read-Host '按 Enter 結束'; return }
if ($c -eq '3') { & powershell -NoProfile -ExecutionPolicy Bypass -File $ps -SelfTest; Read-Host '按 Enter 結束'; return }
$src = Read-Host '研究主題（直接 Enter 用預設 exam-reports）'
$srcArgs = @(); if ($src.Trim()) { $srcArgs = @('-Source', $src.Trim()) }
if ($c -eq '1') { & powershell -NoProfile -ExecutionPolicy Bypass -File $ps -Auto @srcArgs }
elseif ($c -eq '4') { & powershell -NoProfile -ExecutionPolicy Bypass -File $ps -Describe @srcArgs }
elseif ($c -eq '2') {
  $p = Read-Host '用途（照護說明或 IRB 編號）'
  & powershell -NoProfile -ExecutionPolicy Bypass -File $ps -Manual @srcArgs -Purpose $p
} else { Write-Host '沒有這個選項。' }
Read-Host '按 Enter 結束'
