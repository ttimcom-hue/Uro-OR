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
  Clipboard    = $true         # 盡量放到剪貼簿（背景排程時會自動略過）
  Notify       = $true         # 有更新時跳氣泡提示
  UploadUrl    = ''            # 自動上傳：調度板的 Apps Script 網址（/exec）
  UploadKey    = ''            # 自動上傳：在調度板「匯入刀表 › 🤖 自動匯入」產生的上傳金鑰；空白＝不上傳
}

function Load-Config {
  $ini = if ($ConfigPath) { $ConfigPath } else { Join-Path $Root 'or-sync-config.ini' }
  if (-not (Test-Path $ini)) { return }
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
          $cells[$c] = $ph; $mrnN++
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
        $lines[$i] = $ph; $mrnN++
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
function Sync-Once([bool]$force, [bool]$quiet) {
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
  $de = Deidentify $res[0]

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
  $up = Upload-Or $de.text $quiet
  # 上傳失敗就先不記這次的指紋，下一輪（約 1 分鐘後）再試
  if ($up -ne $false) { Set-Content -LiteralPath $sigFile -Value $sig -Encoding UTF8 }

  $msg = ("刀表已更新：去識別化病歷號 {0} 筆、姓名 {1} 筆，已存到 out\or-paste.txt" -f $de.mrn, $de.name)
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

# 平常執行（手動或每隔一段時間的排程）：有變才處理
function Invoke-Sync { [void](Sync-Once $Force $false) }

# ================= -Watch：常駐在你自己的登入工作階段，檔案一變就自動去識別化＋複製到剪貼簿 =================
# 跑在你登入的工作階段，所以剪貼簿可用：刀表一更新，程式自動把去識別化後的文字放到剪貼簿，
# 你只要去調度板按 Ctrl+V。每 60 秒輪詢一次（對 Horizon 虛擬桌面比檔案監看穩）。
function Invoke-Watch {
  if (-not (Test-Path $Cfg.OutDir)) { New-Item -ItemType Directory -Path $Cfg.OutDir | Out-Null }
  [void](Sync-Once $false $true)      # 先處理一次目前狀態
  while ($true) {
    Start-Sleep -Seconds 60
    try { [void](Sync-Once $false $true) } catch { }
  }
}

# ---------------- 進入點 ----------------
Load-Config
if ($SelfTest) { Invoke-SelfTest; return }
if ($Describe) { Invoke-Describe; return }
if ($Watch)    { Invoke-Watch; return }
Invoke-Sync
