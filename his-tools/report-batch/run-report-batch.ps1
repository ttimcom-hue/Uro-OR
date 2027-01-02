# report-batch 選單（檢查報告批量匯出；院內電腦用）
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
# 可勾選的檢查類別（和 report-batch.ps1 的 SumCatDefaults「檢查」類對齊；影像類、檢驗類不放這裡）。
$KnownExamCats = @('Ｘ光', '病理', '心電', '內視', 'IVP1', 'ECHO', 'X特', 'CT', '血管', '腦波', '頸動', '心臟', 'MRI', '肺功', '急診', '牙X', '核醫', '超音', '細胞', '乳房', '微生', '泌尿', '婦產', '婦科', '眼科', '耳鼻', '誘發', '病毒', '分生')
$LastCatsFile = Join-Path $root 'last-cats.txt'   # 記住上次勾選（存不了就算了）
# 勾選結果 → -Cats 參數（純邏輯，方便測）：全勾＝空字串（所有檢查，每位讀自己的選單）；勾一部分＝逗號清單（只收那幾類）；都沒勾＝None。
function Get-CatArg([string[]]$checked, [string[]]$all) {
  $c = @($checked | Where-Object { $_ }); $a = @($all | Where-Object { $_ })
  if (-not $c.Count) { return @{ Arg = ''; None = $true; All = $false } }
  $allChecked = ($c.Count -ge $a.Count); foreach ($x in $a) { if ($c -notcontains $x) { $allChecked = $false; break } }
  if ($allChecked) { return @{ Arg = ''; None = $false; All = $true } }
  return @{ Arg = (($c) -join ','); None = $false; All = $false }
}
function Load-LastCats {
  try { if (Test-Path -LiteralPath $LastCatsFile) { return @((Get-Content -LiteralPath $LastCatsFile -Encoding UTF8) | ForEach-Object { $_.Trim() } | Where-Object { $_ }) } } catch {}
  return @($KnownExamCats)   # 沒存過＝預設全勾
}
function Save-LastCats([string[]]$names) { try { Set-Content -LiteralPath $LastCatsFile -Value @($names) -Encoding UTF8 } catch {} }
$LastImagingFile = Join-Path $root 'last-imaging.txt'   # 記住上次有沒有勾「影像類」（預設不勾）
function Load-LastImaging { try { if (Test-Path -LiteralPath $LastImagingFile) { return ((Get-Content -LiteralPath $LastImagingFile -Encoding UTF8 | Select-Object -First 1).Trim() -eq '1') } } catch {}; return $false }
function Save-LastImaging([bool]$on) { try { Set-Content -LiteralPath $LastImagingFile -Value $(if ($on) { '1' } else { '0' }) -Encoding UTF8 } catch {} }
$LastNoTextFile = Join-Path $root 'last-notext.txt'   # 記住「沒有文字、直接跳過」的種類清單（預設牙X）
function Load-LastNoText { try { if (Test-Path -LiteralPath $LastNoTextFile) { return ((Get-Content -LiteralPath $LastNoTextFile -Encoding UTF8 | Select-Object -First 1)).Trim() } } catch {}; return '牙X' }
function Save-LastNoText([string]$s) { try { Set-Content -LiteralPath $LastNoTextFile -Value ([string]$s) -Encoding UTF8 } catch {} }
# 勾選類別的小視窗。-NoShow（CI 冒煙測試用）只建控制項、讀勾選值、算 -Cats，不 ShowDialog。回傳 @{Ok;Arg;Checked} 或 $null（取消）。
function Show-CatPicker([string[]]$preChecked, [switch]$NoShow, [bool]$preImaging = $false) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $pre = if ($preChecked) { @($preChecked) } else { @($KnownExamCats) }
  $d = New-Object System.Windows.Forms.Form
  $d.Text = '要收哪些檢查類別'; $d.StartPosition = 'CenterParent'; $d.FormBorderStyle = 'FixedDialog'; $d.MaximizeBox = $false; $d.MinimizeBox = $false
  $d.ClientSize = New-Object System.Drawing.Size(360, 478)
  $clb = New-Object System.Windows.Forms.CheckedListBox; $clb.Location = New-Object System.Drawing.Point(12, 12); $clb.Size = New-Object System.Drawing.Size(336, 320); $clb.CheckOnClick = $true
  foreach ($k in $KnownExamCats) { [void]$clb.Items.Add($k, ($pre -contains $k)) }
  $d.Controls.Add($clb)
  $mk = { param($txt, $x, $act) $b = New-Object System.Windows.Forms.Button; $b.Text = $txt; $b.Location = New-Object System.Drawing.Point($x, 340); $b.Size = New-Object System.Drawing.Size(84, 30); $b.Add_Click($act); $d.Controls.Add($b); return $b }
  [void](& $mk '全選' 12 { for ($i = 0; $i -lt $clb.Items.Count; $i++) { $clb.SetItemChecked($i, $true) } })
  [void](& $mk '全不選' 100 { for ($i = 0; $i -lt $clb.Items.Count; $i++) { $clb.SetItemChecked($i, $false) } })
  [void](& $mk '回到預設' 188 { for ($i = 0; $i -lt $clb.Items.Count; $i++) { $clb.SetItemChecked($i, $true) } })
  # 影像類：彙總檢視（CT、超音、乳房、核醫、X光…放在一起看），預設不勾；勾了會一起收，和上面單項重複的報告只留單項那份
  $cbImg = New-Object System.Windows.Forms.CheckBox; $cbImg.Text = '也收「影像類」（影像彙總檢視；和單項重複的只留一份）'; $cbImg.Location = New-Object System.Drawing.Point(12, 380); $cbImg.Size = New-Object System.Drawing.Size(336, 24); $cbImg.Checked = $preImaging; $d.Controls.Add($cbImg)
  $lbl = New-Object System.Windows.Forms.Label; $lbl.Text = '檢驗類不在這裡（檢驗之後用另一個模式收）'; $lbl.Location = New-Object System.Drawing.Point(12, 408); $lbl.Size = New-Object System.Drawing.Size(250, 24); $lbl.ForeColor = [System.Drawing.Color]::Gray; $d.Controls.Add($lbl)
  $ok = New-Object System.Windows.Forms.Button; $ok.Text = '確定'; $ok.Location = New-Object System.Drawing.Point(276, 438); $ok.Size = New-Object System.Drawing.Size(72, 30); $ok.DialogResult = 'OK'; $d.Controls.Add($ok); $d.AcceptButton = $ok
  $cancel = New-Object System.Windows.Forms.Button; $cancel.Text = '取消'; $cancel.Location = New-Object System.Drawing.Point(196, 438); $cancel.Size = New-Object System.Drawing.Size(72, 30); $cancel.DialogResult = 'Cancel'; $d.Controls.Add($cancel); $d.CancelButton = $cancel
  $readChecked = { @($clb.CheckedItems | ForEach-Object { [string]$_ }) }
  if ($NoShow) { $chk = & $readChecked; $img = [bool]$cbImg.Checked; $d.Dispose(); return @{ Ok = $true; Checked = $chk; Arg = (Get-CatArg $chk $KnownExamCats).Arg; Imaging = $img } }
  $res = $d.ShowDialog(); $chk = & $readChecked; $img = [bool]$cbImg.Checked; $d.Dispose()
  if ($res -ne 'OK') { return $null }
  return @{ Ok = $true; Checked = $chk; Arg = (Get-CatArg $chk $KnownExamCats).Arg; Imaging = $img }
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

  $g1 = Add-Ctl (New-Object System.Windows.Forms.GroupBox) 10 $y 620 120; $g1.Text = '1. 用哪種方式'
  $modes = @(
    @('summary', '病歷彙總（院內）：自動查詢、套用你選的調閱理由、按檢驗'),
    @('sumfollow', '病歷彙總跟隨：你自己查詢、選理由、按檢驗，它自動收報告'),
    @('follow', '跟隨模式：你在醫囑系統點病人，它自動收'))
  $rb = @{}; $yy = 22
  foreach ($m in $modes) { $r = New-Object System.Windows.Forms.RadioButton; $r.Text = $m[1]; $r.Location = New-Object System.Drawing.Point(12, $yy); $r.Size = New-Object System.Drawing.Size(600, 28); $g1.Controls.Add($r); $rb[$m[0]] = $r; $yy += 30 }
  $rb['summary'].Checked = $true
  $y += 128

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
  $tbCats = Add-Ctl (New-Object System.Windows.Forms.TextBox) 130 $y 226 28
  $last = Load-LastCats; $tbCats.Text = (Get-CatArg $last $KnownExamCats).Arg   # 帶入上次勾選（全勾＝空白＝所有檢查）
  $script:WantImaging = (Load-LastImaging)   # 影像類（彙總檢視），預設不勾
  $bPick = Add-Ctl (New-Object System.Windows.Forms.Button) 362 ($y - 1) 68 30; $bPick.Text = '勾選…'
  $bPick.Add_Click({
      $cur = if ($tbCats.Text.Trim()) { @(($tbCats.Text -replace '[，、]', ',') -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) } else { @($KnownExamCats) }
      $r = Show-CatPicker $cur -preImaging $script:WantImaging
      if ($r) {
        $tbCats.Text = $r.Arg; Save-LastCats $r.Checked; $script:WantImaging = [bool]$r.Imaging; Save-LastImaging $script:WantImaging
        $base = if ($r.Arg) { '只收勾的類別：' + $r.Arg } else { '收所有檢查類別（每位讀自己的選單）' }
        $note.Text = $base + $(if ($script:WantImaging) { '；另收影像類（和單項重複的只留一份）' } else { '' })
      }
    })
  $l3 = Add-Ctl (New-Object System.Windows.Forms.Label) 440 ($y - 2) 195 48; $l3.Text = '按「勾選…」挑要收的檢查類別，或直接打（逗號分隔）。留空白＝所有檢查（不含檢驗類，每位讀自己的選單）。沒分類的會先照收並標「新種類」'; $l3.ForeColor = [System.Drawing.Color]::Gray
  $y += 38
  $l = Add-Ctl (New-Object System.Windows.Forms.Label) 10 ($y + 4) 120 24; $l.Text = '   沒文字跳過'
  $tbNoText = Add-Ctl (New-Object System.Windows.Forms.TextBox) 130 $y 226 28; $tbNoText.Text = (Load-LastNoText)
  $l4 = Add-Ctl (New-Object System.Windows.Forms.Label) 362 ($y - 2) 273 48; $l4.Text = '本來就沒有文字報告的種類（逗號），只查列數、不逐列讀。預設牙X；清空＝都逐列讀；在上面「檢查種類」明確勾某類可蓋過照讀。'; $l4.ForeColor = [System.Drawing.Color]::Gray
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
      $catShow = if ($tbCats.Text.Trim()) { $tbCats.Text.Trim() } else { '所有檢查（不含檢驗類）' }
      if ($script:WantImaging) { $catShow += '＋影像類（重複的只留一份）' }
      $msg = "用途：{0}（{1}）`n調閱理由：{2}（套用到每一位）`n檢查種類：{4}`n人數：{3} 位`n`n確定開始？" -f $(if ($rRes.Checked) { '研究' } else { '臨床' }), $(if ($purpose) { $purpose } else { '未填說明' }), $rs, $n, $catShow
      if ([System.Windows.Forms.MessageBox]::Show($f, $msg, '開始前請確認', 'YesNo', 'Question') -ne 'Yes') { return }
      $a = @('-Summary', '-Max', [string]$max, '-PickReason', $pick, '-Yes', '-ListOnce', '-List', (Save-TempList $ids)) + $a
      $cs = ($tbCats.Text -replace '[，、]', ',').Trim(); if ($cs) { $a += @('-Cats', $cs) }
      if ($script:WantImaging) { $a += '-Imaging' }
      $ntv = $tbNoText.Text.Trim(); Save-LastNoText $ntv; $a += @('-SkipNoText', $ntv)
    } elseif ($mode -eq 'sumfollow') {
      $a = @('-SumFollow') + $a; if ($ids.Count) { $a += @('-ListOnce', '-List', (Save-TempList $ids)) }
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

# CI 冒煙測試：驗證勾選邏輯、並把勾選視窗建起來、讀勾選值、算 -Cats、關掉（不顯示），確認視窗不會打不開。印 SMOKE-OK／SMOKE-FAIL。
if ($args -contains '-SmokeTest') {
  $ok = $true
  $gAll = Get-CatArg $KnownExamCats $KnownExamCats; if ($gAll.Arg -ne '' -or -not $gAll.All) { $ok = $false; Write-Host 'SMOKE Get-CatArg all FAIL' }
  $gSub = Get-CatArg @('CT', '病理') $KnownExamCats; if ($gSub.Arg -ne 'CT,病理' -or $gSub.All) { $ok = $false; Write-Host ('SMOKE Get-CatArg subset FAIL arg=' + $gSub.Arg) }
  $gNone = Get-CatArg @() $KnownExamCats; if (-not $gNone.None) { $ok = $false; Write-Host 'SMOKE Get-CatArg none FAIL' }
  try { $p = Show-CatPicker @('CT', '超音') -NoShow; if (-not $p -or $p.Arg -ne 'CT,超音' -or $p.Imaging) { $ok = $false; Write-Host ('SMOKE picker FAIL arg=' + $(if ($p) { $p.Arg } else { 'null' }) + ' img=' + $(if ($p) { $p.Imaging } else { '?' })) } } catch { $ok = $false; Write-Host ('SMOKE picker threw: ' + $_.Exception.Message) }
  try { $pi = Show-CatPicker @('CT') -NoShow -preImaging $true; if (-not $pi -or -not $pi.Imaging) { $ok = $false; Write-Host 'SMOKE picker 影像類預勾 FAIL' } } catch { $ok = $false; Write-Host ('SMOKE picker img threw: ' + $_.Exception.Message) }
  if ($ok) { Write-Host 'SMOKE-OK' } else { Write-Host 'SMOKE-FAIL' }
  return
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
Write-Host ''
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
$c = (Read-Host '請選 0、4-9 或 S').Trim().ToUpper()
if ($c -eq '6') { Run @('-SelfTest'); Read-Host '按 Enter 結束'; return }
if ($c -eq '0') { Run @('-SumCheck'); Read-Host '按 Enter 結束'; return }
if ($c -eq '7') { Run @('-ListSources'); Read-Host '按 Enter 結束'; return }
$src = Read-Host '研究主題（直接 Enter 用預設 exam-reports）'
$srcArgs = @(); if ($src.Trim()) { $srcArgs = @('-Source', $src.Trim()) }
switch ($c) {
  '4' { Run (@('-Follow') + $srcArgs) }
  '5' { Run (@('-HisCheck') + $srcArgs) }
  '8' { Run (@('-Summary', '-Max', '2') + $srcArgs) }
  '9' { Run (@('-Summary') + $srcArgs) }
  'S' { Run (@('-SumFollow') + $srcArgs) }
  default { Write-Host '沒有這個選項。' }
}
Read-Host '按 Enter 結束'
