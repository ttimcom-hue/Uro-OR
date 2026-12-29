<#
  or-sync.ps1  —  刀表被動定時同步（奇美泌尿科刀房調度板）
  ------------------------------------------------------------------
  原理：你在 HIS 內點一次「匯出手術工作表」，HIS 就會更新
        C:\cm\bin\手術工作表.ods（試算表）。這支程式用工作排程器每 20 分鐘跑一次，
        檔案有變就：① 去識別化（拿掉病歷號和姓名）② 產出可「貼上就匯入」
        調度板的文字，存到 out\or-paste.txt，並盡量放到剪貼簿。
        沒有自動登入、不碰 HIS 畫面。
        設定檔填了 UploadKey 才會上傳：只送去識別化後的文字到科內調度板後端，
        調度板（登入的核可帳號）打開就自動匯入；沒填就完全不連網。

  安全不變量：找不到「病歷號」欄就「不輸出」，寧可少一次更新，
              也不會把沒去識別化的刀表吐出來。

  用法（在本資料夾按右鍵「用 PowerShell 執行」，或用 .bat）：
    powershell -ExecutionPolicy Bypass -File or-sync.ps1            # 平常跑（有變才處理）
    powershell -ExecutionPolicy Bypass -File or-sync.ps1 -Force     # 不管有沒有變，強制處理一次
    powershell -ExecutionPolicy Bypass -File or-sync.ps1 -Describe  # 校正用：印出「去識別化」的欄位結構給 Claude
    powershell -ExecutionPolicy Bypass -File or-sync.ps1 -SelfTest  # 離線自我測試（用假資料，不碰真檔）
#>

[CmdletBinding()]
param(
  [switch]$Force,
  [switch]$Describe,
  [switch]$SelfTest,
  [switch]$Watch,
  [switch]$SnapOnly,      # or-auto 用：把現在的匯出檔存成一份快照、列出刀別欄的值，不上傳
  [string]$InFile,        # or-auto 用：改讀這個檔（轉檔開 Excel 的電腦，從 Excel 讀出來存的 Tab 文字）
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

# ---------- 設定（可在 or-sync-config.ini 覆寫）----------
$Cfg = @{
  TempFile     = 'C:\cm\bin\手術工作表.ods'   # HIS 匯出的刀表檔（.ods 試算表；也支援 .txt/.csv）
  OutDir       = (Join-Path $Root 'out')
  Encoding     = 'auto'        # auto / utf8 / big5 / default(系統 ANSI)
  MrnMinDigits = 8             # 病歷號位數下限（奇美樣本為 8 碼）
  MrnMaxDigits = 10            # 病歷號位數上限
  BlankName    = $true         # 連病歷號後面的姓名一起拿掉
  Placeholder  = '—'           # 拿掉後填入的佔位字（非數字，保留列結構）
  MrnCode      = $true         # 病歷號換成 99＋4 位病人代碼（同調度板 ptag，無法回推）；false＝換成佔位字
  Clipboard    = $true         # 盡量放到剪貼簿（背景排程時會自動略過）
  Notify       = $true         # 有更新時跳氣泡提示
  UploadUrl    = ''            # 自動上傳：調度板的 Apps Script 網址（/exec）
  UploadKey    = ''            # 自動上傳：在調度板「匯入刀表 › 🤖 自動匯入」產生的上傳金鑰；空白＝不上傳
  Merge        = $true         # 多份轉檔合併去重（逐日查＋黃主任查，見 Merge-Snaps）
  WindowBefore = 2             # 合併只留今天往前幾天
  WindowAfter  = 3             # 合併只留今天往後幾天
  HuangName    = '黃冠華'      # 另外用「醫師查詢」查的主治（手術師欄的名字）
  SnapHours    = 30            # 本機快照（含病歷號）保留幾小時
  SnapMax      = 60            # 本機快照最多幾份
  MaxRows      = 3000          # 一份刀表最多幾列，超過不處理
  PollSec      = 5             # 背景監看多久看一次檔案（秒）；逐日連續轉檔時才不會漏掉
  DebounceSec  = 60            # 最後一次轉檔後等幾秒沒有新的轉檔才上傳（連續查好幾天只上傳一次）
}

function Load-Config {
  # or-sync-config.ini＝預設（重新下載會被蓋掉）；or-sync-local.ini＝你自己的設定（上傳金鑰放這裡，重新下載不會蓋掉）
  # or-sync-key.ini＝院內小工具下載 ZIP 時附的上傳金鑰；和 or-sync-local.ini 比，較新的那份的 UploadKey 為準
  $inis = if ($ConfigPath) { @($ConfigPath) } else { @((Join-Path $Root 'or-sync-config.ini')) + @(@((Join-Path $Root 'or-sync-local.ini'), (Join-Path $Root 'or-sync-key.ini')) | Where-Object { Test-Path -LiteralPath $_ } | Sort-Object { (Get-Item -LiteralPath $_).LastWriteTimeUtc }) }
  foreach ($ini in $inis) {
  if (-not (Test-Path $ini)) { continue }
  foreach ($line in Get-Content -LiteralPath $ini -Encoding UTF8) {
    $t = $line.Trim()
    if ($t -eq '' -or $t.StartsWith('#') -or $t.StartsWith('[')) { continue }
    $kv = $t -split '=', 2
    if ($kv.Count -ne 2) { continue }
    $k = $kv[0].Trim(); $v = $kv[1].Trim()
    if (-not $Cfg.ContainsKey($k)) { continue }
    switch -regex ($Cfg[$k].GetType().Name) {
      'Boolean' { $Cfg[$k] = @('1','true','yes','on') -contains $v.ToLower() }
      'Int32'   { [int]$n = 0; if ([int]::TryParse($v, [ref]$n)) { $Cfg[$k] = $n } }
      default   { $Cfg[$k] = $v }
    }
  }
  }
}

# ---------- 讀 .ods（OpenDocument 試算表；HIS 匯出手術工作表的格式）----------
# .ods 其實是個 zip，裡面 content.xml 是表格。這裡把它讀成「Tab 分隔」的文字，
# 後面的去識別化、輸出都和讀純文字一樣。用 .NET 內建解壓，不需要 LibreOffice。
function Read-Ods([string]$path) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
  $NST = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0'
  $xmlText = $null
  $zip = [System.IO.Compression.ZipFile]::OpenRead($path)
  try {
    $entry = $zip.Entries | Where-Object { $_.FullName -eq 'content.xml' } | Select-Object -First 1
    if (-not $entry) { throw "這個 .ods 裡沒有 content.xml（檔案可能不是試算表或已損壞）" }
    $sr = New-Object System.IO.StreamReader($entry.Open(), [System.Text.Encoding]::UTF8)
    try { $xmlText = $sr.ReadToEnd() } finally { $sr.Dispose() }
  } finally { $zip.Dispose() }

  [xml]$doc = $xmlText
  $ns = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
  $ns.AddNamespace('table', $NST)
  $ns.AddNamespace('text',  'urn:oasis:names:tc:opendocument:xmlns:text:1.0')

  $tbl = $doc.SelectSingleNode('//table:table[1]', $ns)
  if (-not $tbl) { throw "這個 .ods 找不到表格" }

  $out = New-Object System.Collections.Generic.List[string]
  foreach ($row in $tbl.SelectNodes('table:table-row', $ns)) {
    $rowRep = 1
    $rr = $row.GetAttribute('number-rows-repeated', $NST)
    if ($rr) { $nn = 0; if ([int]::TryParse($rr, [ref]$nn)) { $rowRep = $nn } }
    if ($rowRep -gt 1) { $rowRep = 1 }   # 末尾大量重複的空列只當一列，避免爆量

    $cells = New-Object System.Collections.Generic.List[string]
    foreach ($cell in $row.SelectNodes('table:table-cell | table:covered-table-cell', $ns)) {
      $rep = 1
      $cr = $cell.GetAttribute('number-columns-repeated', $NST)
      if ($cr) { $nn = 0; if ([int]::TryParse($cr, [ref]$nn)) { $rep = $nn } }
      if ($rep -gt 64) { $rep = 1 }        # 末尾大量重複的空欄，避免爆量
      $ps = $cell.SelectNodes('.//text:p', $ns)
      $val = ''
      if ($ps -and $ps.Count -gt 0) {
        $parts = @(); foreach ($p in $ps) { $parts += $p.InnerText }
        $val = (($parts -join ' ').Trim())
      }
      for ($k = 0; $k -lt $rep; $k++) { $cells.Add($val) }
    }
    while ($cells.Count -gt 0 -and $cells[$cells.Count - 1] -eq '') { $cells.RemoveAt($cells.Count - 1) }
    $line = ($cells -join "`t")
    for ($k = 0; $k -lt $rowRep; $k++) { $out.Add($line) }
  }
  while ($out.Count -gt 0 -and $out[$out.Count - 1].Trim() -eq '') { $out.RemoveAt($out.Count - 1) }
  $txt = ($out -join "`r`n")
  return $txt, 'ods'
}

# ---------- 讀檔（處理 Big5 / UTF-8；.ods 轉交 Read-Ods）----------
function Read-Text([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { throw "找不到刀表檔：$path" }
  if ($path -match '\.ods$') { return (Read-Ods $path) }
  $bytes = [System.IO.File]::ReadAllBytes($path)
  $enc = $Cfg.Encoding.ToLower()
  if ($enc -eq 'auto') {
    # 有 UTF-8 BOM 就 UTF-8；否則先試 UTF-8 嚴格解碼，失敗就當 Big5(950)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
      return [System.Text.Encoding]::UTF8.GetString($bytes, 3, $bytes.Length - 3), 'utf8(BOM)'
    }
    try {
      $u8 = New-Object System.Text.UTF8Encoding($false, $true)
      return $u8.GetString($bytes), 'utf8'
    } catch {
      try { return [System.Text.Encoding]::GetEncoding(950).GetString($bytes), 'big5(950)' }
      catch { return [System.Text.Encoding]::Default.GetString($bytes), 'ansi' }
    }
  }
  switch ($enc) {
    'utf8'    { return [System.Text.Encoding]::UTF8.GetString($bytes), 'utf8' }
    'big5'    { return [System.Text.Encoding]::GetEncoding(950).GetString($bytes), 'big5(950)' }
    'default' { return [System.Text.Encoding]::Default.GetString($bytes), 'ansi' }
    default   { return [System.Text.Encoding]::UTF8.GetString($bytes), 'utf8' }
  }
}

# ---------- 判斷一個字串像不像「可以當姓名拿掉」的欄位 ----------
# 姓名欄永遠緊接在病歷號後面。只有在「下一格不是日期/時間/數字/已知欄位」時才當成姓名拿掉，
# 避免誤刪手術日或手術師。
function Looks-Like-Field([string]$s) {
  $t = $s.Trim()
  if ($t -eq '') { return $true }                          # 空的，當作欄位
  if ($t -match '^\d{7}$') { return $true }                # 民國日期 1151208
  if ($t -match '^\d{1,2}:\d{2}$') { return $true }         # 時間 08:30
  if ($t -match '^(TF\s*:?\s*\d+|[小大]夜:?)$') { return $true } # TF:1 / 小夜
  if ($t -match '^\d+$') { return $true }                   # 任何純數字
  if ($t -match '^[YN]$') { return $true }                  # 癌註記
  if ($t -match '^(住|門|徑|急|急診|常規|GA|IVGA|LA|Sed|Spinal|EA|SA|MAC|II|III|IV|泌尿外科)$') { return $true }
  return $false   # 其餘（像中文姓名）→ 不是結構欄位，視為可拿掉的姓名
}

function Is-Mrn([string]$s) {
  $t = $s.Trim()
  return ($t -match "^\d{$($Cfg.MrnMinDigits),$($Cfg.MrnMaxDigits)}$")
}

# 病人代碼：和調度板 index.html 的 ptag 同一個算法（FNV-1a 取 12 bits，約 4 千種，無法回推病歷號）。
# 病歷號換成 99xxxx（xxxx＝代碼），調度板才分得出不同病人（不然所有列會被當成同一位合併），
# 也能和手動貼上的刀表對到同一台。使用者同意的 3 字元病人代碼，見 開發說明.md「隱私原則」。
function Mrn-Code([string]$mrn) {
  [uint64]$h = 2166136261
  foreach ($ch in $mrn.Trim().ToCharArray()) { $h = $h -bxor [uint64][int]$ch; $h = ($h * 16777619) % 4294967296 }
  return ('99{0:D4}' -f [int]($h % 4096))
}

# ---------- 去識別化：就地把病歷號與其後的姓名換成佔位字，其餘原封不動 ----------
# 回傳：@{ text=...; mrn=masked病歷號數; name=masked姓名數; format='tab'|'line' }
function Deidentify([string]$text) {
  $hasTab = ($text -match "`t")
  $lines = ($text -replace "`r", '') -split "`n"
  $mrnN = 0; $nameN = 0
  $ph = $Cfg.Placeholder

  if ($hasTab) {
    $format = 'tab'
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -notmatch "`t") { continue }
      $cells = $lines[$i] -split "`t"
      for ($c = 0; $c -lt $cells.Count; $c++) {
        if (Is-Mrn $cells[$c]) {
          $cells[$c] = $(if ($Cfg.MrnCode) { Mrn-Code $cells[$c] } else { $ph }); $mrnN++
          if ($Cfg.BlankName -and ($c + 1) -lt $cells.Count -and -not (Looks-Like-Field $cells[$c + 1])) {
            $cells[$c + 1] = $ph; $nameN++
          }
        }
      }
      $lines[$i] = ($cells -join "`t")
    }
  } else {
    $format = 'line'
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if (Is-Mrn $lines[$i]) {
        $lines[$i] = $(if ($Cfg.MrnCode) { Mrn-Code $lines[$i] } else { $ph }); $mrnN++
        if ($Cfg.BlankName) {
          # 找下一個非空白列當姓名；不是結構欄位才拿掉
          $j = $i + 1
          while ($j -lt $lines.Count -and $lines[$j].Trim() -eq '') { $j++ }
          if ($j -lt $lines.Count -and -not (Looks-Like-Field $lines[$j])) {
            $lines[$j] = $ph; $nameN++
          }
        }
      }
    }
  }
  return @{ text = ($lines -join "`r`n"); mrn = $mrnN; name = $nameN; format = $format }
}

function Write-Utf8([string]$path, [string]$content) {
  $enc = New-Object System.Text.UTF8Encoding($true)   # 含 BOM，Notepad/貼上都正常
  [System.IO.File]::WriteAllText($path, $content, $enc)
}

function Toast([string]$msg) {
  if (-not $Cfg.Notify) { return }
  try {
    Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
    $n = New-Object System.Windows.Forms.NotifyIcon
    $n.Icon = [System.Drawing.SystemIcons]::Information
    $n.Visible = $true
    $n.ShowBalloonTip(4000, '刀表同步', $msg, [System.Windows.Forms.ToolTipIcon]::Info)
    Start-Sleep -Milliseconds 200
    $n.Dispose()
  } catch { }
}

# ================= -SelfTest（離線，假資料）=================
function Invoke-SelfTest {
  Write-Host '=== 離線自我測試（全部假資料）===' -ForegroundColor Cyan
  $fakeLine = @'
病歷號
姓名
床號
手術日
時
手術師
癌
手術位置
手術名稱
來源
90000001
測試甲


1151208
08:30
黃冠華
Y
3F 達文西1
Davinci Radical Prostatectomy
住
90000002
測試乙
1270B
1151208
TF:1
李四
N
3F R53
Sp Davinci Partial nephrectomy
住
'@
  $fakeTab = "病歷號`t姓名`t床號`t手術日`t時`t手術師`t癌`t手術位置`t手術名稱`t來源`r`n" +
             "90000001`t測試甲`t`t1151208`t08:30`t黃冠華`tY`t3F 達文西1`tDavinci Radical Prostatectomy`t住`r`n" +
             "90000002`t測試乙`t1270B`t1151208`tTF:1`t李四`tN`t3F R53`tSp Davinci Partial nephrectomy`t住"

  $fail = 0
  foreach ($case in @(@{n='一欄一列';t=$fakeLine}, @{n='Tab 分隔';t=$fakeTab})) {
    $r = Deidentify $case.t
    $out = $r.text
    Write-Host ("[{0}] 格式={1}  去識別化病歷號={2} 姓名={3}" -f $case.n, $r.format, $r.mrn, $r.name)
    $checks = @(
      @{d='病歷號 90000001 已移除'; ok=($out -notmatch '90000001')},
      @{d='病歷號 90000002 已移除'; ok=($out -notmatch '90000002')},
      @{d='姓名 測試甲 已移除';   ok=($out -notmatch '測試甲')},
      @{d='姓名 測試乙 已移除';   ok=($out -notmatch '測試乙')},
      @{d='手術師 黃冠華 保留';   ok=($out -match '黃冠華')},
      @{d='手術師 李四 保留';     ok=($out -match '李四')},
      @{d='手術日 1151208 保留';  ok=($out -match '1151208')},
      @{d='時間 08:30 保留';      ok=($out -match '08:30')},
      @{d='術式 Prostatectomy 保留'; ok=($out -match 'Prostatectomy')}
    )
    foreach ($ck in $checks) {
      if ($ck.ok) { Write-Host ("   OK  " + $ck.d) -ForegroundColor Green }
      else        { Write-Host ("  FAIL " + $ck.d) -ForegroundColor Red; $fail++ }
    }
  }

  # 第三個案例：真的做一個 .ods（zip + content.xml），測 .ods 讀取與去識別化
  try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
    Add-Type -AssemblyName System.IO.Compression -ErrorAction SilentlyContinue
    $tmpOds = Join-Path ([IO.Path]::GetTempPath()) ('ortest-' + [Guid]::NewGuid().ToString('N') + '.ods')
    $cx = '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="s"><table:table-row><table:table-cell><text:p>病歷號</text:p></table:table-cell><table:table-cell><text:p>姓名</text:p></table:table-cell><table:table-cell><text:p>手術日</text:p></table:table-cell><table:table-cell><text:p>手術師</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell><text:p>90000001</text:p></table:table-cell><table:table-cell><text:p>測試甲</text:p></table:table-cell><table:table-cell><text:p>1151208</text:p></table:table-cell><table:table-cell><text:p>黃冠華</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>'
    $fs = [System.IO.File]::Open($tmpOds, [System.IO.FileMode]::Create)
    $za = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
    $en = $za.CreateEntry('content.xml')
    $sw = New-Object System.IO.StreamWriter($en.Open(), (New-Object System.Text.UTF8Encoding($false)))
    $sw.Write($cx); $sw.Dispose(); $za.Dispose(); $fs.Dispose()

    $ro = Read-Ods $tmpOds
    $odsTsv = $ro[0]
    $rd = Deidentify $odsTsv
    Write-Host ("[.ods 讀取] 格式={0}  去識別化病歷號={1} 姓名={2}" -f $ro[1], $rd.mrn, $rd.name)
    $odsChecks = @(
      @{d='.ods 讀到表頭 病歷號'; ok=($odsTsv -match '病歷號')},
      @{d='.ods 病歷號 90000001 已移除'; ok=($rd.text -notmatch '90000001')},
      @{d='.ods 姓名 測試甲 已移除'; ok=($rd.text -notmatch '測試甲')},
      @{d='.ods 手術師 黃冠華 保留'; ok=($rd.text -match '黃冠華')},
      @{d='.ods 手術日 1151208 保留'; ok=($rd.text -match '1151208')}
    )
    foreach ($ck in $odsChecks) {
      if ($ck.ok) { Write-Host ("   OK  " + $ck.d) -ForegroundColor Green }
      else        { Write-Host ("  FAIL " + $ck.d) -ForegroundColor Red; $fail++ }
    }
    Remove-Item -LiteralPath $tmpOds -Force -ErrorAction SilentlyContinue
  } catch {
    Write-Host ("  FAIL .ods 讀取測試出錯：{0}" -f $_.Exception.Message) -ForegroundColor Red; $fail++
  }

  # 第四個案例：多份轉檔合併去重（全部假資料，暫存資料夾，測完刪掉）
  $oldOut = $Cfg.OutDir
  try {
    $Cfg.OutDir = Join-Path ([IO.Path]::GetTempPath()) ('ortest-' + [Guid]::NewGuid().ToString('N'))
    $H = "病歷號`t姓名`t床號`t手術日`t時`t手術師`t癌`t手術位置`t手術名稱"
    $row = { param($m, $d, $t, $s, $op) "$m`t測試`t`t$d`t$t`t$s`tN`tR5`t$op" }
    $today = Get-Date -Year 2026 -Month 12 -Day 26
    $t0 = $today.Date.AddHours(7)
    # 1. 科別查 12/26：A、B 兩台
    [void](Save-Snap ($H + "`n" + (& $row 90000011 1151226 '08:30' '假主治' 'OP-A') + "`n" + (& $row 90000012 1151226 'TF:1' '假主治' 'OP-B')) $t0)
    # 2. 科別查 12/27：C，加上剛好有黃主任的 H2
    [void](Save-Snap ($H + "`n" + (& $row 90000013 1151227 '08:30' '假主治' 'OP-C') + "`n" + (& $row 90000022 1151227 'TF:1' '黃冠華' 'OP-H2')) $t0.AddMinutes(1))
    # 3. 黃主任查（未來全部）：12/26 H1、12/27 沒有 H2（取消）、12/31 H3（超出 +3 天）
    [void](Save-Snap ($H + "`n" + (& $row 90000021 1151226 '08:30' '黃冠華' 'OP-H1') + "`n" + (& $row 90000023 1151231 '08:30' '黃冠華' 'OP-H3')) $t0.AddMinutes(2))
    # 4. 之後再查一次 12/26：B 取消，A 還在；同一份再轉一次（重複）
    $again = $H + "`n" + (& $row 90000011 1151226 '08:30' '假主治' 'OP-A')
    [void](Save-Snap $again $t0.AddMinutes(3)); [void](Save-Snap $again $t0.AddMinutes(4))
    # 5. 太舊的快照（前天）會被刪
    [void](Save-Snap ($H + "`n" + (& $row 90000099 1151224 '08:30' '假主治' 'OP-OLD')) $t0.AddHours(-48))
    Prune-Snaps $t0.AddMinutes(5)
    $m = Merge-Snaps $today
    $mt = $m.text
    $mChecks = @(
      @{d='合併：12/26 A 保留'; ok=($mt -match 'OP-A')},
      @{d='合併：12/26 B 新的一份沒有＝取消，不殘留'; ok=($mt -notmatch 'OP-B')},
      @{d='合併：12/26 黃主任 H1 保留'; ok=($mt -match 'OP-H1')},
      @{d='合併：12/27 C 保留'; ok=($mt -match 'OP-C')},
      @{d='合併：12/27 黃主任 H2 在較新的黃主任查詢裡沒有＝取消'; ok=($mt -notmatch 'OP-H2')},
      @{d='合併：12/31 超出 +3 天不輸出'; ok=($mt -notmatch 'OP-H3')},
      @{d='合併：同一台只留一筆'; ok=(([regex]::Matches($mt, 'OP-A')).Count -eq 1)},
      @{d='合併：前天的舊快照已刪'; ok=($mt -notmatch 'OP-OLD')},
      @{d='合併：共 3 台、表頭保留'; ok=($m.rows -eq 3 -and $mt -match '^病歷號')}
    )
    $dm = Deidentify $mt
    $mChecks += @{d='合併後去識別化：沒有病歷號'; ok=($dm.text -notmatch '9000001')}
    $mChecks += @{d='病人代碼和調度板 ptag 一致（90000011 → 992498）'; ok=((Mrn-Code '90000011') -eq '992498')}
    # 台數估計：同一位病人同一時段兩個術式算一台；已刪、時間分鐘不是 10 的倍數不算
    $d1 = $Cfg.OutDir; $Cfg.OutDir = $d1 + '-n'
    $HK = $H + "`t刀別"; $rk = { param($m, $t, $op, $k) "$m`t測試`t`t1151227`t$t`t假主治`tN`tR5`t$op`t$k" }
    [void](Save-Snap (($HK, (& $rk 90000031 '08:30' 'OP-1' '常規'), (& $rk 90000031 '08:30' 'OP-2' '常規'), (& $rk 90000032 'TF:1' 'OP-3' '已刪'), (& $rk 90000032 'TF:1' 'OP-4' '已刪'), (& $rk 90000033 'TF:2' 'OP-5' '常規'), (& $rk 90000034 '08:35' 'OP-6' '常規')) -join "`n") $t0)
    $mk = Merge-Snaps $today
    $mChecks += @{d=('台數：6 列＝2 台、已刪 3 列不算（得到 ' + $mk.rows + ' 列 ' + $mk.cases + ' 台 已刪 ' + $mk.del + '）'); ok=($mk.rows -eq 6 -and $mk.cases -eq 2 -and $mk.del -eq 3)}
    Remove-Item -LiteralPath $Cfg.OutDir -Recurse -Force -ErrorAction SilentlyContinue; $Cfg.OutDir = $d1
    foreach ($ck in $mChecks) {
      if ($ck.ok) { Write-Host ("   OK  " + $ck.d) -ForegroundColor Green }
      else        { Write-Host ("  FAIL " + $ck.d) -ForegroundColor Red; $fail++ }
    }
  } catch {
    Write-Host ("  FAIL 合併測試出錯：{0}" -f $_.Exception.Message) -ForegroundColor Red; $fail++
  } finally {
    Remove-Item -LiteralPath $Cfg.OutDir -Recurse -Force -ErrorAction SilentlyContinue
    $Cfg.OutDir = $oldOut
  }

  # 第五個案例：新版 ope1100（2.0.42）的 .ods：第 1 列醫院名稱、第 2 列查詢條件、第 4 列欄名，有工作表1～3（資料在工作表1）；
  # 日期 MM/DD/YYYY、時 0830／TF1／小夜；同一位病人同一時段好幾個術式；刀別「已刪」（全部假資料）
  $oldOut = $Cfg.OutDir
  try {
    $Cfg.OutDir = Join-Path ([IO.Path]::GetTempPath()) ('ortest-' + [Guid]::NewGuid().ToString('N'))
    Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
    Add-Type -AssemblyName System.IO.Compression -ErrorAction SilentlyContinue
    $cell = { param($v) '<table:table-cell><text:p>' + [Security.SecurityElement]::Escape([string]$v) + '</text:p></table:table-cell>' }
    $trow = { param($vals) '<table:table-row>' + (($vals | ForEach-Object { & $cell $_ }) -join '') + '</table:table-row>' }
    $hd = @('病歷號','姓名','床號','手術日','時','手術師','癌','手術位置','手術名稱','特殊器械','來源','送單日','送單時','麻醉','預估失血','ASA','科別','刀別')
    $r = { param($m, $d, $t, $op, $k) @($m, '測試甲', '', $d, $t, '假主治', 'N', '3F R5', $op, '', '住', '12/20/2026', '101010', 'GA', '', '2', '泌尿外科', $k) }
    $rows = @( (& $trow @('*** 假醫院（測試用假資料）***')), (& $trow @('查詢類別：科別查詢 查詢區間：12/28/2026')), '<table:table-row/>', (& $trow $hd),
      (& $trow (& $r 90000031 '12/28/2026' '0830' 'TURP(廠)' '常規')), (& $trow (& $r 90000031 '12/28/2026' '0830' 'Cystoscopy(全)' '常規')),
      (& $trow (& $r 90000032 '12/28/2026' 'TF1' 'URS' '已刪')), (& $trow (& $r 90000033 '12/28/2026' '小夜' 'PCN' '一般急刀')) )
    $cx = '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet>' +
      '<table:table table:name="工作表1">' + ($rows -join '') + '</table:table><table:table table:name="工作表2"><table:table-row>' + (& $cell '90000099') + '</table:table-row></table:table><table:table table:name="工作表3"/></office:spreadsheet></office:body></office:document-content>'
    $tmpOds = Join-Path ([IO.Path]::GetTempPath()) ('ortest-' + [Guid]::NewGuid().ToString('N') + '.ods')
    $fs = [System.IO.File]::Open($tmpOds, [System.IO.FileMode]::Create)
    $za = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
    $sw = New-Object System.IO.StreamWriter(($za.CreateEntry('content.xml')).Open(), (New-Object System.Text.UTF8Encoding($false)))
    $sw.Write($cx); $sw.Dispose(); $za.Dispose(); $fs.Dispose()
    $tx = (Read-Ods $tmpOds)[0]
    Remove-Item -LiteralPath $tmpOds -Force -ErrorAction SilentlyContinue
    $today = Get-Date -Year 2026 -Month 12 -Day 27
    [void](Save-Snap $tx $today.Date.AddHours(7))
    $m = Merge-Snaps $today
    $dm = Deidentify $m.text
    $o = $dm.text
    $nChecks = @(
      @{d='新版：只讀工作表1（工作表2 的數字沒進來）'; ok=($m.text -notmatch '90000099')},
      @{d='新版：欄名在第 4 列也找得到，4 列都在'; ok=($m.rows -eq 4)},
      @{d='新版：日期 12/28/2026 → 1151228'; ok=($o -match "`t1151228`t" -and $o -notmatch '12/28/2026')},
      @{d='新版：送單日 12/20/2026 → 1151220'; ok=($o -match "`t1151220`t")},
      @{d='新版：時 0830 → 08:30、TF1 → TF:1、小夜不變'; ok=($o -match "`t08:30`t" -and $o -match "`tTF:1`t" -and $o -match "`t小夜`t")},
      @{d='新版：同一時段兩個術式都保留（去重鍵含手術名稱）'; ok=($o -match 'TURP\(廠\)' -and $o -match 'Cystoscopy\(全\)')},
      @{d='新版：已刪的列照樣輸出（調度板會認出來移除）'; ok=($o -match "`t已刪")},
      @{d='新版：病歷號、姓名都去掉'; ok=($o -notmatch '9000003' -and $o -notmatch '測試甲')},
      @{d='刀別統計：常規 2、已刪 1、一般急刀 1'; ok=((Kinds-Of $tx) -match '已刪 1' -and (Kinds-Of $tx) -match '常規 2' -and (Kinds-Of $tx) -notmatch '9000')}
    )
    foreach ($ck in $nChecks) {
      if ($ck.ok) { Write-Host ("   OK  " + $ck.d) -ForegroundColor Green }
      else        { Write-Host ("  FAIL " + $ck.d) -ForegroundColor Red; $fail++ }
    }
    if ($env:ORSYNC_DUMP) { [IO.File]::WriteAllText($env:ORSYNC_DUMP, $o, (New-Object Text.UTF8Encoding($false))) }
  } catch {
    Write-Host ("  FAIL 新版格式測試出錯：{0}" -f $_.Exception.Message) -ForegroundColor Red; $fail++
  } finally {
    Remove-Item -LiteralPath $Cfg.OutDir -Recurse -Force -ErrorAction SilentlyContinue
    $Cfg.OutDir = $oldOut
  }

  Write-Host ''
  if ($fail -eq 0) { Write-Host '全部通過 PASS' -ForegroundColor Green }
  else { Write-Host ("有 $fail 項失敗 FAIL") -ForegroundColor Red }
  return
}

# ================= -Describe（校正用，印出去識別化結構）=================
function Invoke-Describe {
  $res = Read-Text $Cfg.TempFile
  $text = $res[0]; $enc = $res[1]
  $de = Deidentify $text
  Write-Host '=== 刀表檔結構（已去識別化，可以安全貼回來給 Claude 校正）===' -ForegroundColor Cyan
  Write-Host ("檔案：{0}" -f $Cfg.TempFile)
  Write-Host ("編碼：{0}" -f $enc)
  Write-Host ("格式：{0}（tab=一列一筆Tab分隔 / line=一欄一列）" -f $de.format)
  $raw = ($text -replace "`r", '') -split "`n"
  Write-Host ("總列數：{0}  這次去識別化：病歷號 {1} 筆、姓名 {2} 筆" -f $raw.Count, $de.mrn, $de.name)

  # 找表頭列（含『病歷號』與『手術日』的，純欄位名、非病人資料）
  $hdr = $raw | Where-Object { $_ -match '病歷號' -and $_ -match '手術' } | Select-Object -First 1
  if (-not $hdr) { $hdr = ($raw | Where-Object { $_ -match '病歷號' } | Select-Object -First 1) }
  Write-Host ''
  Write-Host '— 表頭（欄位名稱，非病人資料）—' -ForegroundColor Yellow
  if ($hdr) { Write-Host $hdr } else { Write-Host '（找不到含「病歷號」的表頭列，請整段貼回來給我看）' }

  # 去識別化後再額外把所有 2-4 個中文字遮成 ○○，連手術師都遮，確保結構示意不含任何人名
  Write-Host ''
  Write-Host '— 前 24 列結構示意（數字→#、中文→○，只看排列，不含內容）—' -ForegroundColor Yellow
  $deLines = ($de.text -replace "`r", '') -split "`n"
  $shown = 0
  foreach ($ln in $deLines) {
    if ($shown -ge 24) { break }
    $mask = [regex]::Replace($ln, '[\u4e00-\u9fff]{1,6}', { param($m) ('○' * $m.Value.Length) })
    $mask = [regex]::Replace($mask, '\d', '#')
    Write-Host ("  {0,2}: {1}" -f $shown, $mask)
    $shown++
  }

  # 數字串長度分布（看病歷號幾碼，不印數字本身）
  $lens = @{}
  foreach ($mm in [regex]::Matches($text, '\d{4,}')) {
    $L = $mm.Value.Length
    if ($lens.ContainsKey($L)) { $lens[$L]++ } else { $lens[$L] = 1 }
  }
  Write-Host ''
  Write-Host '— 長數字串的位數分布（判斷病歷號幾碼用；只印位數不印數字）—' -ForegroundColor Yellow
  foreach ($k in ($lens.Keys | Sort-Object)) { Write-Host ("  {0} 碼 × {1} 個" -f $k, $lens[$k]) }

  $sp = Join-Path $Cfg.OutDir 'or-structure.txt'
  if (-not (Test-Path $Cfg.OutDir)) { New-Item -ItemType Directory -Path $Cfg.OutDir | Out-Null }
  $dump = @("檔案:$($Cfg.TempFile)", "編碼:$enc", "格式:$($de.format)", "總列數:$($raw.Count)", '表頭:', ($hdr), '', '結構示意:')
  foreach ($ln in ($deLines | Select-Object -First 24)) {
    $mask = [regex]::Replace($ln, '[\u4e00-\u9fff]{1,6}', { param($m) ('○' * $m.Value.Length) })
    $mask = [regex]::Replace($mask, '\d', '#')
    $dump += ('  ' + $mask)
  }
  $dump += ''; $dump += '位數分布:'
  foreach ($k in ($lens.Keys | Sort-Object)) { $dump += ("  $k 碼 x $($lens[$k])") }
  Write-Utf8 $sp (($dump -join "`r`n"))
  Write-Host ''
  Write-Host ("已另存一份到：{0}（可直接貼這份檔的內容回來）" -f $sp) -ForegroundColor Green
  return
}

# ================= 核心：處理一次（有變才處理），回傳是否有更新 =================
function Sync-Once([bool]$force, [bool]$quiet, [bool]$doUpload = $true) {
  if (-not (Test-Path -LiteralPath $Cfg.TempFile)) {
    if (-not $quiet) {
      Write-Host ("找不到刀表檔：{0}" -f $Cfg.TempFile) -ForegroundColor Yellow
      Write-Host '請先在 HIS 點一次「匯出手術工作表」，或到 or-sync-config.ini 改 TempFile 路徑。'
    }
    return $false
  }
  if (-not (Test-Path $Cfg.OutDir)) { New-Item -ItemType Directory -Path $Cfg.OutDir | Out-Null }

  $fi = Get-Item -LiteralPath $Cfg.TempFile
  $hash = (Get-FileHash -LiteralPath $Cfg.TempFile -Algorithm SHA256).Hash
  $sig  = "$($fi.LastWriteTimeUtc.Ticks)|$($fi.Length)|$hash"
  $sigFile = Join-Path $Cfg.OutDir 'or-last.sig'
  $prev = if (Test-Path $sigFile) { Get-Content -LiteralPath $sigFile -Raw } else { '' }

  if (-not $force -and $prev.Trim() -eq $sig) {
    if (-not $quiet) { Write-Host '刀表沒有變動，略過。' -ForegroundColor DarkGray }
    return $false
  }

  $res = Read-Text $Cfg.TempFile
  $src = $res[0]; $note = ''
  if ($Cfg.Merge) {
    $now = Get-Date
    $n = Save-Snap $src $now
    $m = Merge-Snaps $now
    if ($m.rows -gt 0) {
      $src = $m.text
      $note = ("合併後 {0} 列（約 {1} 台{2}），日期 {3}" -f $m.rows, $m.cases, $(if ($m.del) { '，已刪 ' + $m.del + ' 列不算' } else { '' }), (($m.dates | ForEach-Object { $_.ToString().Substring(3, 2) + '/' + $_.ToString().Substring(5, 2) }) -join '、'))
    }
    Write-Audit ("轉檔 {0} 列；{1}" -f $n, $(if ($note) { $note } else { '沒有可合併的列，用這份原檔' }))
  }
  $de = Deidentify $src

  # 安全不變量：找不到任何病歷號 → 不輸出（格式可能和預設不同）
  if ($de.mrn -eq 0) {
    if (-not $quiet) {
      Write-Host '⚠ 這個檔裡找不到可辨識的病歷號欄，為了安全不輸出。' -ForegroundColor Red
      Write-Host '   請先跑一次：or-sync.ps1 -Describe  把結構貼回來給 Claude 校正欄位設定。'
    }
    return $false
  }

  $pasteFile = Join-Path $Cfg.OutDir 'or-paste.txt'
  Write-Utf8 $pasteFile $de.text
  $up = if ($doUpload) { Upload-Or $de.text $quiet } else { $null }
  if ($up -ne $null) { Write-Audit ('上傳' + $(if ($up) { '成功' } else { '失敗' })) }
  # 上傳失敗就先不記這次的指紋，下一輪（約 1 分鐘後）再試
  if ($up -ne $false) { Set-Content -LiteralPath $sigFile -Value $sig -Encoding UTF8 }

  $msg = ("刀表已更新：去識別化病歷號 {0} 筆、姓名 {1} 筆，已存到 out\or-paste.txt" -f $de.mrn, $de.name)
  if ($note) { $msg += '（' + $note + '）' }
  if (-not $quiet) {
    Write-Host $msg -ForegroundColor Green
    Write-Host ("編碼 {0}、格式 {1}。更新調度板：開調度板 → 貼上區 → Ctrl+V。" -f $res[1], $de.format)
  }
  if ($Cfg.Clipboard) {
    try { Set-Clipboard -Value $de.text; if (-not $quiet) { Write-Host '（已複製到剪貼簿）' -ForegroundColor Green } }
    catch { if (-not $quiet) { Write-Host '（背景無法用剪貼簿，改用 out\or-paste.txt 或 copy-or.bat）' -ForegroundColor DarkGray } }
  }
  Toast $msg
  return $true
}

# ---------- 自動上傳（選用）：去識別化後的刀表 → 調度板後端（Code.gs orUp_）----------
# 回傳 $null＝沒設定不上傳、$true＝成功、$false＝失敗。再檢查一次沒有病歷號才送。
function Upload-Or([string]$text, [bool]$quiet) {
  if (-not $Cfg.UploadKey -or -not $Cfg.UploadUrl) { return $null }
  foreach ($cell in ($text -split "[`t`r`n]+")) { if (Is-Mrn $cell) { if (-not $quiet) { Write-Host '⚠ 還有疑似病歷號，不上傳。' -ForegroundColor Red }; return $false } }
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $json = @{ token = ''; action = 'orUp'; key = $Cfg.UploadKey; text = $text } | ConvertTo-Json -Compress
    $r = Invoke-RestMethod -Uri $Cfg.UploadUrl -Method Post -ContentType 'text/plain; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 60
    if ($r.ok) { if (-not $quiet) { Write-Host '（已自動上傳，調度板打開就會匯入）' -ForegroundColor Green }; return $true }
    $why = switch ($r.err) { 'auth' { '上傳金鑰失效，請到調度板重新產生' } 'mrn' { '後端發現疑似病歷號，拒收' } default { [string]$r.err } }
    if (-not $quiet) { Write-Host ('⚠ 上傳失敗：' + $why) -ForegroundColor Yellow }
    Toast ('刀表上傳失敗：' + $why)
    return $false
  } catch {
    if (-not $quiet) { Write-Host ('⚠ 上傳失敗（連不到網路？）：' + $_.Exception.Message) -ForegroundColor Yellow }
    return $false
  }
}

# ================= 多份轉檔合併去重 =================
# HIS 每次「轉檔」都覆蓋同一個 .ods（逐日查科別、另外查黃主任），所以每次檔案一變就先存一份本機快照
# （out\snap，含病歷號，只留本機、最多 SnapMax 份、超過 SnapHours 小時自動刪），再把所有快照合併成一份刀表：
#  - 每一天、每一類（科別查詢／黃主任查詢）只採用「涵蓋這一天的最新那份」快照的列：
#    新的一份上沒有的刀＝取消或改期，不會因為合併一直留著。快照涵蓋範圍＝它裡面最早到最晚的手術日。
#  - 黃主任的刀：採用涵蓋這天、且有查到黃主任的最新快照（黃主任查詢，或剛好含黃主任的科別查詢）。
#  - 同一列（病歷號＋手術日＋時＋手術名稱）只留一筆；「已刪」的列照樣輸出，由調度板認出來移除；只留今天 −WindowBefore ～ +WindowAfter 天。
#  - 沒有任何快照涵蓋的天數不輸出（調度板那幾天保持原樣）。
#  合併完才去識別化；快照、合併結果都不上傳，只上傳去識別化後的文字。

function Roc-ToDate([string]$s) {
  if ($s -notmatch '^(\d{3})(\d{2})(\d{2})$') { return $null }
  try { return (Get-Date -Year ([int]$Matches[1] + 1911) -Month ([int]$Matches[2]) -Day ([int]$Matches[3])).Date } catch { return $null }
}
function Date-ToRoc([datetime]$d) { return ('{0:000}{1:00}{2:00}' -f ($d.Year - 1911), $d.Month, $d.Day) }

# 新版 ope1100（2.0.42）匯出的寫法換成調度板認得的寫法：日期 12/28/2026 → 1151228（民國 7 碼），
# 時 0830 → 08:30、TF1 → TF:1；小夜、已經是舊寫法的不變。
function Norm-Date([string]$s) {
  $t = $s.Trim()
  if ($t -match '^(\d{1,2})/(\d{1,2})/(\d{4})$') { return ('{0:000}{1:00}{2:00}' -f ([int]$Matches[3] - 1911), [int]$Matches[1], [int]$Matches[2]) }
  if ($t -match '^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$') { return ('{0:000}{1:00}{2:00}' -f ([int]$Matches[1] - 1911), [int]$Matches[2], [int]$Matches[3]) }
  return $s
}
function Norm-Time([string]$s) {
  $t = $s.Trim()
  if ($t -match '^([01]\d|2[0-3])([0-5]\d)$') { return ($Matches[1] + ':' + $Matches[2]) }
  if ($t -match '^TF\s*:?\s*(\d+)$') { return ('TF:' + $Matches[1]) }
  return $s
}

# 讀 Tab 分隔的刀表 → @{ hdr=表頭列; rows=@(string[]); iM; iD; iT; iS }。找不到表頭就用 HIS 預設欄位順序。
function Parse-Rows([string]$text) {
  $lines = ($text -replace "`r", '') -split "`n" | Where-Object { $_ -match "`t" }
  $hdr = $null; $iM = 0; $iD = 3; $iT = 4; $iS = 5; $iN = 8
  foreach ($l in $lines) {
    $c = $l -split "`t"
    $m = [array]::IndexOf($c, '病歷號'); $d = [array]::IndexOf($c, '手術日')
    if ($m -ge 0 -and $d -ge 0) {
      $hdr = $l; $iM = $m; $iD = $d
      $t = [array]::IndexOf($c, '時'); if ($t -ge 0) { $iT = $t }
      $s = [array]::IndexOf($c, '手術師'); if ($s -ge 0) { $iS = $s }
      $n = [array]::IndexOf($c, '手術名稱'); if ($n -ge 0) { $iN = $n }
      break
    }
  }
  $iDs = @($iD); if ($hdr) { $j = [array]::IndexOf(($hdr -split "`t"), '送單日'); if ($j -ge 0) { $iDs += $j } }
  $rows = New-Object System.Collections.Generic.List[object]
  foreach ($l in $lines) {
    $c = $l -split "`t"
    if ($c.Count -le [Math]::Max($iD, $iT)) { continue }
    if (-not (Is-Mrn $c[$iM])) { continue }
    foreach ($j in $iDs) { if ($j -lt $c.Count) { $c[$j] = Norm-Date $c[$j] } }
    $c[$iT] = Norm-Time $c[$iT]
    if ($c[$iD].Trim() -notmatch '^\d{7}$') { continue }
    $rows.Add([string[]]$c)
  }
  return @{ hdr = $hdr; rows = $rows; iM = $iM; iD = $iD; iT = $iT; iS = $iS; iN = $iN }
}

function Snap-Dir { return (Join-Path $Cfg.OutDir 'snap') }

# 刪掉太舊、太多的快照（含病歷號，只留本機）
function Prune-Snaps([datetime]$now) {
  $dir = Snap-Dir; if (-not (Test-Path $dir)) { return }
  $fs = @(Get-ChildItem -LiteralPath $dir -Filter '*.tsv' | Sort-Object Name)
  foreach ($f in $fs) { if ($f.LastWriteTime -lt $now.AddHours(-$Cfg.SnapHours)) { Remove-Item -LiteralPath $f.FullName -Force -ErrorAction SilentlyContinue } }
  $fs = @(Get-ChildItem -LiteralPath $dir -Filter '*.tsv' | Sort-Object Name)
  $extra = $fs.Count - $Cfg.SnapMax
  for ($i = 0; $i -lt $extra; $i++) { Remove-Item -LiteralPath $fs[$i].FullName -Force -ErrorAction SilentlyContinue }
}

# 這次轉檔存成一份快照；回傳列數（0＝沒有可用的列，不存）
function Save-Snap([string]$text, [datetime]$now) {
  $p = Parse-Rows $text
  if ($p.rows.Count -eq 0) { return 0 }
  if ($p.rows.Count -gt $Cfg.MaxRows) { throw ("這份刀表有 {0} 列，超過上限 MaxRows={1}，不處理" -f $p.rows.Count, $Cfg.MaxRows) }
  $dir = Snap-Dir; if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  $body = @(); if ($p.hdr) { $body += $p.hdr }
  foreach ($r in $p.rows) { $body += ($r -join "`t") }
  $name = $now.ToString('yyyyMMdd-HHmmss-fff') + '.tsv'
  Write-Utf8 (Join-Path $dir $name) ($body -join "`r`n")
  (Get-Item -LiteralPath (Join-Path $dir $name)).LastWriteTime = $now
  Prune-Snaps $now
  return $p.rows.Count
}

# 合併所有快照 → @{ text=合併後的 Tab 文字（含病歷號，只在記憶體）; rows; dates }
function Merge-Snaps([datetime]$today) {
  $dir = Snap-Dir
  $fs = if (Test-Path $dir) { @(Get-ChildItem -LiteralPath $dir -Filter '*.tsv' | Sort-Object Name) } else { @() }
  $lo = [int](Date-ToRoc $today.Date.AddDays(-$Cfg.WindowBefore)); $hi = [int](Date-ToRoc $today.Date.AddDays($Cfg.WindowAfter))
  $snaps = @(); $hdr = $null
  foreach ($f in $fs) {
    $p = Parse-Rows ([System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8))
    if ($p.rows.Count -eq 0) { continue }
    if ($p.hdr) { $hdr = $p.hdr }
    $ds = @($p.rows | ForEach-Object { [int]$_[$p.iD].Trim() })
    $hu = @($p.rows | Where-Object { $_[$p.iS].Trim() -eq $Cfg.HuangName }).Count
    $snaps += @{ p = $p; min = ($ds | Measure-Object -Minimum).Minimum; max = ($ds | Measure-Object -Maximum).Maximum;
                 huangOnly = ($hu -eq $p.rows.Count); hasHuang = ($hu -gt 0) }
  }
  $keep = [ordered]@{}; $dates = New-Object System.Collections.Generic.SortedSet[int]
  for ($d = $lo; $d -le $hi; $d = [int](Date-ToRoc ((Roc-ToDate ([string]$d)).AddDays(1)))) {
    $cov = @($snaps | Where-Object { $_.min -le $d -and $d -le $_.max })   # 由舊到新
    if ($cov.Count -eq 0) { continue }
    $dept = @($cov | Where-Object { -not $_.huangOnly }); $hus = @($cov | Where-Object { $_.hasHuang })
    $src = @()
    if ($dept.Count) { $s = $dept[-1]; $src += ,@($s, $false) }   # 科別：最新一份，黃主任以外的刀
    if ($hus.Count)  { $s = $hus[-1];  $src += ,@($s, $true) }    # 黃主任：最新一份有查到他的
    foreach ($x in $src) {
      $s = $x[0]; $wantHu = $x[1]; $p = $s.p
      foreach ($r in $p.rows) {
        if ([int]$r[$p.iD].Trim() -ne $d) { continue }
        $isHu = ($r[$p.iS].Trim() -eq $Cfg.HuangName)
        if ($isHu -ne $wantHu) { continue }
        # 同一位病人同一天同一時段常有好幾列不同術式（TF1 三列），所以鍵要含手術名稱
        $k = $r[$p.iM].Trim() + '|' + $d + '|' + ($r[$p.iT] -replace '\s', '') + '|' + $(if ($p.iN -ge 0 -and $p.iN -lt $r.Count) { $r[$p.iN].Trim() } else { '' })
        $keep[$k] = $r; [void]$dates.Add($d)
      }
    }
  }
  $out = @(); if ($hdr) { $out += $hdr }
  foreach ($r in $keep.Values) { $out += ($r -join "`t") }
  # 估計台數（和調度板一樣）：已刪／刪除／取消、時間分鐘不是 10 的倍數不算；同一位病人同一天、同一位主治、同一時段的好幾列（不同術式）算一台
  $iK = -1; $iL = -1; if ($hdr) { $hc = @($hdr -split "`t" | ForEach-Object { $_.Trim() }); $iK = [array]::IndexOf($hc, '刀別'); $iL = [array]::IndexOf($hc, '手術位置') }
  $cases = @{}; $del = 0
  foreach ($r in $keep.Values) {
    $t = ($r[$p.iT] -replace '\s', '')
    $isDel = ($iK -ge 0 -and $iK -lt $r.Count -and $r[$iK] -match '已刪|刪除|取消') -or ($t -match '^\d{1,2}:(\d{2})$' -and ([int]$Matches[1] % 10) -ne 0)
    if ($isDel) { $del++; continue }
    $loc = if ($iL -ge 0 -and $iL -lt $r.Count) { $r[$iL].Trim() } else { '' }
    $cases[($r[$p.iM].Trim() + '|' + $r[$p.iD].Trim() + '|' + $r[$p.iS].Trim() + '|' + $loc + '|' + $t)] = 1
  }
  return @{ text = ($out -join "`r`n"); rows = $keep.Count; cases = $cases.Count; del = $del; dates = @($dates) }
}

# 紀錄（不含病歷號、姓名）：時間、列數、日期、結果；只留最後 500 行
function Write-Audit([string]$msg) {
  try {
    if (-not (Test-Path $Cfg.OutDir)) { New-Item -ItemType Directory -Path $Cfg.OutDir | Out-Null }
    $f = Join-Path $Cfg.OutDir 'or-sync.log'
    Add-Content -LiteralPath $f -Value ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $msg) -Encoding UTF8
    $all = @(Get-Content -LiteralPath $f -Encoding UTF8)
    if ($all.Count -gt 600) { Set-Content -LiteralPath $f -Value $all[-500..-1] -Encoding UTF8 }
  } catch { }
}

# 刀別欄有哪些值、各幾筆（不含病人資料；用來確認取消的刀是不是寫「已刪」）
function Kinds-Of([string]$text) {
  $p = Parse-Rows $text
  if (-not $p.hdr) { return '（找不到欄名，無法列刀別）' }
  $i = [array]::IndexOf(($p.hdr -split "`t"), '刀別')
  if ($i -lt 0) { return '（沒有刀別欄）' }
  $g = @{}; foreach ($r in $p.rows) { $k = if ($i -lt $r.Count) { $r[$i].Trim() } else { '' }; if ($k -eq '') { $k = '（空白）' }; $g[$k] = 1 + [int]$g[$k] }
  ('刀別：' + (($g.GetEnumerator() | Sort-Object Name | ForEach-Object { $_.Name + ' ' + $_.Value }) -join '、') + '（共 ' + $p.rows.Count + ' 列）')
}
function Invoke-SnapOnly {
  if (-not (Test-Path -LiteralPath $Cfg.TempFile)) { Write-Host '找不到匯出檔'; return }
  $txt = (Read-Text $Cfg.TempFile)[0]
  $n = Save-Snap $txt (Get-Date)
  Write-Audit ("or-auto 快照 {0} 列" -f $n)
  Write-Host ("存成快照 {0} 列；{1}" -f $n, (Kinds-Of $txt))
}

# 平常執行（手動或每隔一段時間的排程）：有變才處理
function Invoke-Sync { [void](Sync-Once $Force $false) }

# ================= -Watch：常駐在你自己的登入工作階段，檔案一變就自動去識別化＋複製到剪貼簿 =================
# 跑在你登入的工作階段，所以剪貼簿可用：刀表一更新，程式自動把去識別化後的文字放到剪貼簿，
# 你只要去調度板按 Ctrl+V。每 60 秒輪詢一次（對 Horizon 虛擬桌面比檔案監看穩）。
function Invoke-Watch {
  if (-not (Test-Path $Cfg.OutDir)) { New-Item -ItemType Directory -Path $Cfg.OutDir | Out-Null }
  $pending = $null; $tryAt = [datetime]::MinValue
  while ($true) {
    try { if (Sync-Once $false $true $false) { $pending = Get-Date } } catch { Write-Audit ('讀檔失敗：' + $_.Exception.Message) }
    # 連續轉檔（逐日查）時等最後一次轉檔後 DebounceSec 秒才上傳一次；失敗每分鐘重試
    if ($pending -and (Get-Date) -ge $pending.AddSeconds($Cfg.DebounceSec) -and (Get-Date) -ge $tryAt) {
      $f = Join-Path $Cfg.OutDir 'or-paste.txt'
      $up = if (Test-Path $f) { Upload-Or ([System.IO.File]::ReadAllText($f, [System.Text.Encoding]::UTF8)) $true } else { $null }
      if ($up -ne $null) { Write-Audit ('上傳' + $(if ($up) { '成功' } else { '失敗，1 分鐘後重試' })) }
      if ($up -eq $false) { $tryAt = (Get-Date).AddSeconds(60) } else { $pending = $null }
    }
    Start-Sleep -Seconds ([Math]::Max(1, $Cfg.PollSec))
  }
}

# ---------------- 進入點 ----------------
Load-Config
if ($InFile) { $Cfg.TempFile = $InFile }
if ($SelfTest) { Invoke-SelfTest; return }
if ($Describe) { Invoke-Describe; return }
if ($Watch)    { Invoke-Watch; return }
if ($SnapOnly) { Invoke-SnapOnly; return }
Invoke-Sync
