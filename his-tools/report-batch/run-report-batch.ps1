# report-batch 選單（檢查報告批量匯出；院內電腦、院外連線都能用）
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ps = Join-Path $root 'report-batch.ps1'
function Run([string[]]$a) { & powershell -NoProfile -ExecutionPolicy Bypass -File $ps @a }
Write-Host '============================================'
Write-Host '  檢查報告批量匯出（HIS-only，輸出只留本機）'
Write-Host '============================================'
Write-Host '  先從 HIS 打開 inh8470 病人清單，選一位病人按一次「檢驗檢查」。'
Write-Host ''
Write-Host '  1) 全自動小測試（1～2 位，先核對結果）'
Write-Host '  2) 全自動（貼病歷號清單，每次上限 20 位）'
Write-Host '  3) 全自動（讀清單檔）'
Write-Host '  4) 跟隨模式（你自己一位一位點病人，它自動收）'
Write-Host '  5) 檢查 qrylab 視窗（只讀，不點）'
Write-Host '  6) 離線自我測試'
Write-Host '  7) 列出有哪些研究主題'
Write-Host ''
Write-Host '  院內「病歷彙總」（Edge IE 模式打開病歷彙總）：'
Write-Host '  8) 病歷彙總小測試（1～2 位；開始時選一次用途和調閱理由）'
Write-Host '  9) 病歷彙總（貼病歷號清單，每次上限 20 位）'
Write-Host '  0) 檢查病歷彙總畫面（只讀，不點）'
Write-Host '  S) 病歷彙總跟隨（你自己查詢、選理由、按檢驗，它自動收 qrylab）'
Write-Host ''
$c = (Read-Host '請選 0-9 或 S').Trim().ToUpper()
if ($c -eq '6') { Run @('-SelfTest'); Read-Host '按 Enter 結束'; return }
if ($c -eq '0') { Run @('-SumCheck'); Read-Host '按 Enter 結束'; return }
if ($c -eq '7') { Run @('-ListSources'); Read-Host '按 Enter 結束'; return }
$src = Read-Host '研究主題（直接 Enter 用預設 exam-reports）'
$srcArgs = @(); if ($src.Trim()) { $srcArgs = @('-Source', $src.Trim()) }
switch ($c) {
  '1' { Run (@('-Drive', '-Max', '2') + $srcArgs) }
  '2' { Run (@('-Drive') + $srcArgs) }
  '3' { $l = Read-Host '清單檔路徑（一行一個病歷號）'; Run (@('-Drive', '-List', $l) + $srcArgs) }
  '4' { Run (@('-Follow') + $srcArgs) }
  '5' { Run (@('-HisCheck') + $srcArgs) }
  '8' { Run (@('-Summary', '-Max', '2') + $srcArgs) }
  '9' { Run (@('-Summary') + $srcArgs) }
  'S' { Run (@('-SumFollow') + $srcArgs) }
  default { Write-Host '沒有這個選項。' }
}
Read-Host '按 Enter 結束'
