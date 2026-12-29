# report-batch 選單（檢查報告批量匯出；院內電腦、院外連線都能用）
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ps = Join-Path $root 'report-batch.ps1'
function Run([string[]]$a) { & powershell -NoProfile -ExecutionPolicy Bypass -File $ps @a }

# ================= 視窗介面（滑鼠點選；Tim 2026-12-28 要求）=================
# 只是幫你組好參數，再開一個 PowerShell 視窗跑 report-batch.ps1（進度、按 Q 停止都在那個視窗）。安全規則都在 report-batch.ps1 裡，不變。
$Reasons = @('臨床業務', '教學研究', '病歷審查', '統計分析', '電子病歷查閱')
function Q([string]$x) { return '"' + ($x -replace '"', '') + '"' }
function Start-Rb([string[]]$a) {
  $argv = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-File', (Q $ps)) + @($a | ForEach-Object { if ($_ -like '-*') { $_ } else { Q $_ } })
  Start-Process -FilePath 'powershell.exe' -ArgumentList ($argv -join ' ') -WorkingDirectory $root
}
function Get-Mrns([string]$t) { return @(($t -split '[\s,;]+') | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^\d{8,10}$' } | Select-Object -Unique) }
function Save-TempList($ids) {
  $f = Join-Path ([IO.Path]::GetTempPath()) ('rb-list-' + [Guid]::NewGuid().ToString('N') + '.txt')
  [IO.File]::WriteAllLines($f, [string[]]$ids, (New-Object Text.UTF8Encoding($false)))
  return $f
}
function Show-Gui {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $font = New-Object System.Drawing.Font('Microsoft JhengHei UI', 10)
  $f = New-Object System.Windows.Forms.Form
  $f.Text = '檢查報告批量匯出（輸出只留本機）'; $f.Font = $font; $f.StartPosition = 'CenterScreen'
  $f.ClientSize = New-Object System.Drawing.Size(640, 680); $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false
  $y = 10
  function Add-Ctl($c, [int]$x, [int]$yy, [int]$w, [int]$h) { $c.Location = New-Object System.Drawing.Point($x, $yy); $c.Size = New-Object System.Drawing.Size($w, $h); $f.Controls.Add($c); return $c }

  $g1 = Add-Ctl (New-Object System.Windows.Forms.GroupBox) 10 $y 620 150; $g1.Text = '1. 用哪種方式'
  $modes = @(
    @('summary', '病歷彙總（院內）：自動查詢、套用你選的調閱理由、按檢驗'),
    @('sumfollow', '病歷彙總跟隨：你自己查詢、選理由、按檢驗，它自動收報告'),
    @('drive', '病人清單全自動（inh8470；院外連線也可以）'),
    @('follow', '跟隨模式：你在醫囑系統點病人，它自動收'))
  $rb = @{}; $yy = 22
  foreach ($m in $modes) { $r = New-Object System.Windows.Forms.RadioButton; $r.Text = $m[1]; $r.Location = New-Object System.Drawing.Point(12, $yy); $r.Size = New-Object System.Drawing.Size(600, 28); $g1.Controls.Add($r); $rb[$m[0]] = $r; $yy += 30 }
  $rb['summary'].Checked = $true
  $y += 158

  $l = Add-Ctl (New-Object System.Windows.Forms.Label) 10 ($y + 4) 120 24; $l.Text = '研究主題'
  $cbSrc = Add-Ctl (New-Object System.Windows.Forms.ComboBox) 130 $y 220 28; [void]$cbSrc.Items.AddRange(@('exam-reports', 'scrotal-us', 'report-fulltext')); $cbSrc.Text = 'exam-reports'
  $y += 36

  $g2 = Add-Ctl (New-Object System.Windows.Forms.GroupBox) 10 $y 620 92; $g2.Text = '2. 用途（一份名單只能一種）'
  $rClin = New-Object System.Windows.Forms.RadioButton; $rClin.Text = '臨床'; $rClin.Location = New-Object System.Drawing.Point(12, 24); $rClin.Size = New-Object System.Drawing.Size(80, 26); $g2.Controls.Add($rClin)
  $rRes = New-Object System.Windows.Forms.RadioButton; $rRes.Text = '研究'; $rRes.Location = New-Object System.Drawing.Point(100, 24); $rRes.Size = New-Object System.Drawing.Size(80, 26); $g2.Controls.Add($rRes)
  $lp = New-Object System.Windows.Forms.Label; $lp.Text = '說明（臨床可不填；研究填 IRB 編號）'; $lp.Location = New-Object System.Drawing.Point(12, 58); $lp.Size = New-Object System.Drawing.Size(270, 24); $g2.Controls.Add($lp)
  $tbPurpose = New-Object System.Windows.Forms.TextBox; $tbPurpose.Location = New-Object System.Drawing.Point(285, 55); $tbPurpose.Size = New-Object System.Drawing.Size(320, 28); $g2.Controls.Add($tbPurpose)
  $y += 100

  $l = Add-Ctl (New-Object System.Windows.Forms.Label) 10 ($y + 4) 120 24; $l.Text = '3. 調閱理由'
  $cbReason = Add-Ctl (New-Object System.Windows.Forms.ComboBox) 130 $y 300 28; $cbReason.DropDownStyle = 'DropDownList'
  [void]$cbReason.Items.Add('（請選，沒有預設）'); [void]$cbReason.Items.AddRange($Reasons); [void]$cbReason.Items.Add('每位自己在網頁上選'); $cbReason.SelectedIndex = 0
  $l2 = Add-Ctl (New-Object System.Windows.Forms.Label) 440 ($y + 4) 190 24; $l2.Text = '只有「病歷彙總」用'; $l2.ForeColor = [System.Drawing.Color]::Gray
  $y += 38
  $l = Add-Ctl (New-Object System.Windows.Forms.Label) 10 ($y + 4) 120 24; $l.Text = '   檢查種類'
  $tbCats = Add-Ctl (New-Object System.Windows.Forms.TextBox) 130 $y 300 28
  $l3 = Add-Ctl (New-Object System.Windows.Forms.Label) 440 ($y - 2) 195 34; $l3.Text = '空白＝全部類別；只要某幾類用逗號，例如 病理,CT'; $l3.ForeColor = [System.Drawing.Color]::Gray
  $y += 38

  $l = Add-Ctl (New-Object System.Windows.Forms.Label) 10 $y 620 24; $l.Text = '4. 病歷號清單（一行一個，可直接貼上；跟隨模式可不填，填了就只收清單上的人）'
  $y += 26
  $tbList = Add-Ctl (New-Object System.Windows.Forms.TextBox) 10 $y 420 150; $tbList.Multiline = $true; $tbList.ScrollBars = 'Vertical'
  $lc = Add-Ctl (New-Object System.Windows.Forms.Label) 440 $y 190 24; $lc.Text = '有效病歷號：0 個'
  $lm = Add-Ctl (New-Object System.Windows.Forms.Label) 440 ($y + 34) 110 24; $lm.Text = '這次最多'
  $nMax = Add-Ctl (New-Object System.Windows.Forms.NumericUpDown) 550 ($y + 30) 70 28; $nMax.Minimum = 1; $nMax.Maximum = 50; $nMax.Value = 2
  $lm2 = Add-Ctl (New-Object System.Windows.Forms.Label) 440 ($y + 64) 190 60; $lm2.Text = '先用 1～2 位試，核對 CSV 正確再加到 50。重跑同一份名單會從沒做完的接著跑。'; $lm2.ForeColor = [System.Drawing.Color]::Gray
  $tbList.Add_TextChanged({ $lc.Text = '有效病歷號：' + (Get-Mrns $tbList.Text).Count + ' 個' })
  $y += 160

  $bStart = Add-Ctl (New-Object System.Windows.Forms.Button) 10 $y 200 40; $bStart.Text = '▶ 開始'; $bStart.Font = New-Object System.Drawing.Font('Microsoft JhengHei UI', 11, [System.Drawing.FontStyle]::Bold)
  $bSum = Add-Ctl (New-Object System.Windows.Forms.Button) 220 $y 200 40; $bSum.Text = '檢查病歷彙總畫面（只讀）'
  $bHis = Add-Ctl (New-Object System.Windows.Forms.Button) 430 $y 200 40; $bHis.Text = '檢查 qrylab（只讀）'
  $y += 48
  $bSelf = Add-Ctl (New-Object System.Windows.Forms.Button) 10 $y 200 34; $bSelf.Text = '離線自我測試'
  $bOut = Add-Ctl (New-Object System.Windows.Forms.Button) 220 $y 200 34; $bOut.Text = '打開輸出資料夾'
  $bText = Add-Ctl (New-Object System.Windows.Forms.Button) 430 $y 200 34; $bText.Text = '改用文字選單'
  $y += 42
  $note = Add-Ctl (New-Object System.Windows.Forms.Label) 10 $y 620 40; $note.ForeColor = [System.Drawing.Color]::DarkRed
  $note.Text = '輸出含病歷號，只留在這台電腦（C:\cm_export），不要上傳或帶出。按「開始」後會開一個新視窗顯示進度，在那個視窗按 Q 停止。'

  $warn = { param($m) [void][System.Windows.Forms.MessageBox]::Show($f, $m, '還不能開始', 'OK', 'Warning') }
  $bStart.Add_Click({
    $mode = ($rb.Keys | Where-Object { $rb[$_].Checked })
    $src = $cbSrc.Text.Trim(); $a = @()
    if ($src) { $a += @('-Source', $src) }
    $ids = Get-Mrns $tbList.Text
    $max = [int]$nMax.Value
    $purpose = $tbPurpose.Text.Trim()
    if ($mode -eq 'summary' -or $mode -eq 'sumfollow') {
      if (-not $rClin.Checked -and -not $rRes.Checked) { & $warn '請選用途：臨床或研究。'; return }
      if ($rRes.Checked -and -not $purpose) { & $warn '研究一定要填 IRB 編號。'; return }
      $a += @('-Use', $(if ($rRes.Checked) { 'research' } else { 'clinical' }))
      $a += @('-Purpose', $(if ($purpose) { $purpose } else { '臨床（未填說明）' }))
    } elseif ($purpose.Length -ge 3) { $a += @('-Purpose', $purpose) }
    if ($mode -eq 'summary') {
      if ($cbReason.SelectedIndex -le 0) { & $warn '請選調閱理由（沒有預設）。'; return }
      if (-not $ids.Count) { & $warn '請貼上病歷號清單。'; return }
      $rs = [string]$cbReason.SelectedItem; $pick = $(if ($Reasons -contains $rs) { $rs } else { 'manual' })
      $n = [Math]::Min($ids.Count, $max)
      $msg = "用途：{0}（{1}）`n調閱理由：{2}（套用到每一位）`n檢查種類：{4}`n人數：{3} 位`n`n確定開始？" -f $(if ($rRes.Checked) { '研究' } else { '臨床' }), $(if ($purpose) { $purpose } else { '未填說明' }), $rs, $n, $(if ($tbCats.Text.Trim()) { $tbCats.Text.Trim() } else { '全部類別' })
      if ([System.Windows.Forms.MessageBox]::Show($f, $msg, '開始前請確認', 'YesNo', 'Question') -ne 'Yes') { return }
      $a = @('-Summary', '-Max', [string]$max, '-PickReason', $pick, '-Yes', '-ListOnce', '-List', (Save-TempList $ids)) + $a
      $cs = ($tbCats.Text -replace '[，、]', ',').Trim(); if ($cs) { $a += @('-Cats', $cs) }
    } elseif ($mode -eq 'sumfollow') {
      $a = @('-SumFollow') + $a; if ($ids.Count) { $a += @('-ListOnce', '-List', (Save-TempList $ids)) }
    } elseif ($mode -eq 'drive') {
      if (-not $ids.Count) { & $warn '請貼上病歷號清單。'; return }
      $a = @('-Drive', '-Max', [string]$max, '-ListOnce', '-List', (Save-TempList $ids)) + $a
    } else {
      $a = @('-Follow') + $a; if ($ids.Count) { $a += @('-ListOnce', '-List', (Save-TempList $ids)) }
    }
    Start-Rb $a
  })
  $bSum.Add_Click({ Start-Rb @('-SumCheck') })
  $bHis.Add_Click({ $a = @('-HisCheck'); if ($cbSrc.Text.Trim()) { $a += @('-Source', $cbSrc.Text.Trim()) }; Start-Rb $a })
  $bSelf.Add_Click({ Start-Rb @('-SelfTest') })
  $bOut.Add_Click({ if (-not (Test-Path 'C:\cm_export')) { New-Item -ItemType Directory -Path 'C:\cm_export' -Force | Out-Null }; Start-Process explorer.exe 'C:\cm_export' })
  $bText.Add_Click({ $script:UseText = $true; $f.Close() })
  [void]$f.ShowDialog()
}

$script:UseText = $false
if ($args -notcontains '-Text') {
  try { Show-Gui } catch { Write-Host ('視窗介面打不開，改用文字選單：' + $_.Exception.Message) -ForegroundColor Yellow; $script:UseText = $true }
  if (-not $script:UseText) { return }
}

# ================= 文字選單（備案）=================
Write-Host '============================================'
Write-Host '  檢查報告批量匯出（HIS-only，輸出只留本機）'
Write-Host '============================================'
Write-Host '  先從 HIS 打開 inh8470 病人清單，選一位病人按一次「檢驗檢查」。'
Write-Host ''
Write-Host '  1) 全自動小測試（1～2 位，先核對結果）'
Write-Host '  2) 全自動（貼病歷號清單，每次上限 50 位）'
Write-Host '  3) 全自動（讀清單檔）'
Write-Host '  4) 跟隨模式（你自己一位一位點病人，它自動收）'
Write-Host '  5) 檢查 qrylab 視窗（只讀，不點）'
Write-Host '  6) 離線自我測試'
Write-Host '  7) 列出有哪些研究主題'
Write-Host ''
Write-Host '  院內「病歷彙總」（Edge IE 模式打開病歷彙總）：'
Write-Host '  8) 病歷彙總小測試（1～2 位；開始時選一次用途和調閱理由）'
Write-Host '  9) 病歷彙總（貼病歷號清單，每次上限 50 位）'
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
