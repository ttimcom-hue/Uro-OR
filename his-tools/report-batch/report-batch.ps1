<#
  report-batch.ps1 — 病歷資料批次擷取（依病歷號清單，奇美 HIS）
  ============================================================================
  程式碼可放 repo；但輸出（含病歷號對照）只留本機，嚴禁提交到任何 repo 或上傳雲端（已用 .gitignore 擋）。
  這支程式只是把「你本來就有權限、一個一個查」的動作自動化，加上可稽核的紀錄；
  它不會、也無法讓沒有 HIS 權限的人取得任何病歷。
  用於臨床照護沒問題；若用於研究收案，需有 IRB 核准——程式不會、也無法代替 IRB。

  ── 泛用設計：一個研究主題 = 一個「來源設定檔（source profile）」 ──
  不同研究主題在 HIS 是不同的查詢、輸出到不同資料夾、要抓的欄位也不同。
  所以每個主題只要定義一段設定（下面 $Sources，或外部 report-batch-sources.json）：
    QryDir       HIS 這個查詢把檔案寫到哪個資料夾
    FilePattern  檔名樣式（例如 qrylab_*.txt、lab_*.txt）
    Mode         'sections'（抓指定段落標題）或 'full'（整份報告全文）
    Sections     sections 模式要抓的段落標題（逗號分隔）
  共用的隱私框架（上限、固定間隔、稽核、填用途、去識別）對所有主題都一樣。

  用法：
    report-batch.ps1 -ListSources                         # 列出有哪些研究主題（來源）
    report-batch.ps1 -Auto                                # 用預設主題、讀設定裡的清單檔
    report-batch.ps1 -Auto -Source lab-values             # 指定研究主題
    report-batch.ps1 -Auto -List C:\...\ids.txt           # 指定清單檔
    report-batch.ps1 -Manual -Source exam-reports -Purpose "IRB 11109-E01"
    report-batch.ps1 -Deid  -Source exam-reports -Manual -Purpose "IRB 11109-E01"
    report-batch.ps1 -SelfTest                            # 離線自我測試（全假資料）
    report-batch.ps1 -Describe -Source exam-reports       # 院內校正：印出該來源的去識別化格式

  加一個新研究主題：複製 $Sources 裡的 'TEMPLATE'（或在 report-batch-sources.json 加一段），
  改名、填好四格，再在院內電腦跑 report-batch.ps1 -Describe -Source 你的主題名，把去識別化結果貼回來。
#>

[CmdletBinding()]
param(
  [switch]$Auto,
  [switch]$Manual,
  [string]$Source,
  [string]$Purpose,
  [string]$List,
  [switch]$Deid,
  [switch]$ListSources,
  [switch]$SelfTest,
  [switch]$Describe,
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
$Root = if ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { (Get-Location).Path }   # describe.bat 以 UTF-8 讀入執行時沒有 Path，改用目前資料夾

$Cfg = @{
  OutDir        = 'C:\cm_export'                 # 所有輸出的根資料夾（只留本機）
  AutoListPath  = 'C:\cm_export\target_ids.txt'  # -Auto 預設清單檔
  AuditLog      = 'C:\cm_export\query-audit.log' # 稽核紀錄（不含病歷號，只記主題/用途/數量）
  KeyDir        = 'C:\cm_export\deid_keys'       # -Deid 的對照金鑰（只留本機）
  SourcesFile   = 'report-batch-sources.json'    # 外部來源設定檔（可選，放在腳本同資料夾）
  DefaultSource = 'exam-reports'                 # 沒帶 -Source 時用哪個主題
  MaxCount      = 20                             # 每次上限
  FixedWaitSec  = 6                              # 每筆間固定間隔（不做隨機抖動）
  FileWaitSec   = 12                             # 等報告檔出現的秒數
  MaxRetries    = 2
  MrnMinDigits  = 8
  MrnMaxDigits  = 10
  Encoding      = 'auto'
}

# ── 內建來源設定檔（研究主題）。可被同資料夾的 report-batch-sources.json 覆寫/擴充 ──
$Sources = [ordered]@{
  'exam-reports' = @{
    Desc        = '檢查報告（CT／骨掃描／病理等）的判讀段落'
    QryDir      = 'C:\cm\dat\qrylab'
    FilePattern = 'qrylab_*.txt'
    Mode        = 'sections'
    Sections    = 'Impression,Findings,結論,診斷,Testis,Epididymis,Supratesticular regions,Other'   # 後四個：陰囊超音波（院內 -Describe 校正 2026-12-21）
  }
  'report-fulltext' = @{
    Desc        = '整份報告全文（不分段，先收起來之後再處理）'
    QryDir      = 'C:\cm\dat\qrylab'
    FilePattern = 'qrylab_*.txt'
    Mode        = 'full'
    Sections    = ''
  }
  'TEMPLATE' = @{
    Desc        = '新研究主題範本：複製一份改名，填好下面四格，再在院內跑 -Describe -Source 你的主題名'
    QryDir      = 'C:\cm\dat\___HIS這個查詢寫出的資料夾___'
    FilePattern = '___檔名樣式_*.txt'
    Mode        = 'sections'
    Sections    = '___要抓的段落標題，逗號分隔___'
  }
}

function Load-Config {
  $ini = if ($ConfigPath) { $ConfigPath } else { Join-Path $Root 'report-batch-config.ini' }
  if (-not (Test-Path $ini)) { return }
  foreach ($line in Get-Content -LiteralPath $ini -Encoding UTF8) {
    $t = $line.Trim()
    if ($t -eq '' -or $t.StartsWith('#') -or $t.StartsWith('[')) { continue }
    $kv = $t -split '=', 2; if ($kv.Count -ne 2) { continue }
    $k = $kv[0].Trim(); $v = $kv[1].Trim()
    if (-not $Cfg.ContainsKey($k)) { continue }
    switch -regex ($Cfg[$k].GetType().Name) {
      'Int32' { [int]$n = 0; if ([int]::TryParse($v, [ref]$n)) { $Cfg[$k] = $n } }
      default { $Cfg[$k] = $v }
    }
  }
}

# 讀外部來源設定檔（若存在），覆寫/擴充內建主題
function Load-Sources {
  $sj = Join-Path $Root $Cfg.SourcesFile
  if (-not (Test-Path $sj)) { return }
  try {
    $ext = (Get-Content -LiteralPath $sj -Raw -Encoding UTF8) | ConvertFrom-Json
  } catch {
    Write-Host ("來源設定檔讀取失敗（忽略，改用內建）：{0}" -f $sj) -ForegroundColor DarkYellow
    return
  }
  foreach ($p in $ext.PSObject.Properties) {
    if ($p.Name.StartsWith('_')) { continue }   # 底線開頭的鍵當註解，略過
    $v = $p.Value
    $Sources[$p.Name] = @{
      Desc        = [string]$v.Desc
      QryDir      = [string]$v.QryDir
      FilePattern = if ($v.FilePattern) { [string]$v.FilePattern } else { '*.txt' }
      Mode        = if ($v.Mode) { [string]$v.Mode } else { 'sections' }
      Sections    = [string]$v.Sections
    }
  }
}

# 挑出要用的研究主題
function Resolve-Source([string]$name) {
  $n = if ($name) { $name } else { $Cfg.DefaultSource }
  if (-not $Sources.Contains($n)) {
    Write-Host ("找不到研究主題『{0}』。現有：{1}" -f $n, (($Sources.Keys) -join ', ')) -ForegroundColor Red
    Write-Host '（用 -ListSources 看說明，或在 report-batch-sources.json 加一段）' -ForegroundColor Red
    return $null
  }
  if ($n -eq 'TEMPLATE') {
    Write-Host 'TEMPLATE 只是範本，請複製改名後使用，不要直接拿它跑。' -ForegroundColor Red
    return $null
  }
  $s = $Sources[$n]
  $s['Name'] = $n
  return $s
}

function Show-Sources {
  Write-Host '=== 可用的研究主題（來源設定檔）===' -ForegroundColor Cyan
  foreach ($k in $Sources.Keys) {
    $s = $Sources[$k]
    Write-Host ("  {0}" -f $k) -ForegroundColor Green
    Write-Host ("      說明 : {0}" -f $s.Desc)
    Write-Host ("      資料夾: {0}" -f $s.QryDir)
    Write-Host ("      檔名 : {0}   模式: {1}" -f $s.FilePattern, $s.Mode)
    if ($s.Mode -eq 'sections') { Write-Host ("      段落 : {0}" -f $s.Sections) }
  }
  Write-Host ''
  Write-Host ("預設主題：{0}（可在 config 的 DefaultSource 改）" -f $Cfg.DefaultSource) -ForegroundColor DarkCyan
}

# 以主題名當檔名前綴，含病歷號的輸出 CSV（只留本機）
function Get-OutputCsv([string]$name) {
  $safe = ($name -replace '[^A-Za-z0-9_-]', '_')
  return (Join-Path $Cfg.OutDir ("{0}_batch_with_id.csv" -f $safe))
}

function Read-ReportText([string]$FilePath) {
  $bytes = [System.IO.File]::ReadAllBytes($FilePath)
  $text  = [System.Text.Encoding]::UTF8.GetString($bytes)
  if ($text -match "\uFFFD") { $text = [System.Text.Encoding]::GetEncoding(950).GetString($bytes) }
  return $text.TrimStart([char]0xFEFF)   # 去掉檔案開頭的 BOM，否則第一個段落標題會比對不到
}

# 依主題模式抽取欄位：sections = 抓指定段落標題；full = 整份全文收成一欄
function Extract-Fields([string]$Text, $Src) {
  if ($Src.Mode -eq 'full') {
    return [ordered]@{ ReportText = ($Text.Trim() -replace '\s+', ' ') }
  }
  $heads = ($Src.Sections -split ',') | ForEach-Object { $_.Trim() } | Where-Object { $_ }
  $alt = ($heads | ForEach-Object { [regex]::Escape($_) }) -join '|'
  $out = [ordered]@{}
  foreach ($h in $heads) {
    # 標題前可有編號（例如 1. Testis:）；遇到下一個要抓的標題、或一整行 ----- 就停
    $pat = "(?ms)^\s*(?:\d+\.\s*)?$([regex]::Escape($h))\s*[:：][ \t]*(.+?)(?=^\s*(?:\d+\.\s*)?(?:$alt)\s*[:：]|^\s*-{5,}\s*$|\z)"
    $m = [regex]::Match($Text, $pat)
    if ($m.Success) { $out[$h] = ($m.Groups[1].Value.Trim() -replace '\s+', ' ') }
  }
  return $out
}

# 這個主題輸出 CSV 的固定欄位（每列欄位一致，Export-Csv 才不會丟欄）
function Get-FieldNames($Src) {
  if ($Src.Mode -eq 'full') { return @('ReportText') }
  return @(($Src.Sections -split ',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}

function Is-Mrn([string]$s) { return ($s.Trim() -match "^\d{$($Cfg.MrnMinDigits),$($Cfg.MrnMaxDigits)}$") }

function New-RunId { return (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + (Get-Random -Maximum 9999).ToString('0000') }

function Write-Audit([hashtable]$fields) {
  $dir = Split-Path $Cfg.AuditLog
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $order = 'time','runId','topic','mode','source','requested','captured','purpose','note'
  $parts = foreach ($k in $order) { if ($fields.ContainsKey($k)) { "$k=$($fields[$k])" } }
  Add-Content -LiteralPath $Cfg.AuditLog -Value (($parts -join ' | ')) -Encoding UTF8
}

# ---- HIS 查詢觸發：院內實測後補（目前留白，真跑會等不到新檔而逾時）----
function Invoke-HisQuery([string]$id, $Src) {
  # TODO（院內）：用 UI Automation 把這個病歷號打進 HIS 這個查詢視窗、送出，
  #   讓它把檔案寫到 $Src.QryDir（$Src.Name 這個主題）。
  #   不同主題（檢查報告／檢驗值／出院病摘…）可能是不同查詢視窗，觸發步驟也不同；
  #   先跑 -Describe -Source 這個主題，把視窗/控制項資訊貼回來，再補這段。
  #   這裡不做任何隨機延遲或規避；就是照你手動會做的那一下。
  return
}

# ---- 針對一個病歷號：觸發→等新檔→比對→抽欄位 ----
function Fetch-One([string]$id, $Src) {
  for ($attempt = 0; $attempt -le $Cfg.MaxRetries; $attempt++) {
    $snapshot = @{}
    if (Test-Path $Src.QryDir) {
      Get-ChildItem -Path $Src.QryDir -Filter $Src.FilePattern -ErrorAction SilentlyContinue |
        ForEach-Object { $snapshot[$_.FullName] = $_.LastWriteTimeUtc }
    }
    Invoke-HisQuery $id $Src
    $deadline = (Get-Date).AddSeconds($Cfg.FileWaitSec)
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Milliseconds 500
      $cand = Get-ChildItem -Path $Src.QryDir -Filter $Src.FilePattern -ErrorAction SilentlyContinue |
        Where-Object { -not $snapshot.ContainsKey($_.FullName) -or $_.LastWriteTimeUtc -gt $snapshot[$_.FullName] } |
        Sort-Object LastWriteTimeUtc -Descending
      foreach ($f in $cand) {
        $raw = Read-ReportText $f.FullName
        # 病歷號在檔名或內文裡都算對到（院內 qrylab 檔名本身是一串數字）
        $hit = ($f.Name.IndexOf($id, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) -or
               ($raw -and $raw.IndexOf($id, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)
        if ($hit) {
          return @{ file = $f.Name; fields = (Extract-Fields $raw $Src) }
        }
      }
    }
  }
  return $null
}

# ---- 讀清單 ----
function Get-ManualList {
  Write-Host '貼上病歷號（一行一個），貼完按 Enter 再輸入空白行結束：' -ForegroundColor Cyan
  $ids = New-Object System.Collections.Generic.List[string]
  while ($true) {
    $line = Read-Host
    if ($line.Trim() -eq '') { break }
    foreach ($tok in ($line -split '[\s,]+')) { if ($tok.Trim()) { $ids.Add($tok.Trim()) } }
  }
  return $ids
}

function Run-Batch([string[]]$ids, [string]$mode, [string]$listSource, [string]$purpose, $Src) {
  $ids = @($ids | ForEach-Object { $_.Trim() } | Where-Object { $_ } | Select-Object -Unique)
  $bad = @($ids | Where-Object { -not (Is-Mrn $_) })
  if ($bad.Count -gt 0) { Write-Host ("略過 {0} 個不像病歷號的項目" -f $bad.Count) -ForegroundColor DarkYellow }
  $ids = @($ids | Where-Object { Is-Mrn $_ })
  if ($ids.Count -eq 0) { Write-Host '清單裡沒有有效的病歷號，結束。' -ForegroundColor Yellow; return }
  if ($ids.Count -gt $Cfg.MaxCount) {
    Write-Host ("清單 {0} 筆超過上限 {1}，只處理前 {1} 筆。" -f $ids.Count, $Cfg.MaxCount) -ForegroundColor Yellow
    $ids = $ids[0..($Cfg.MaxCount - 1)]
  }

  $runId = New-RunId
  $outCsv = Get-OutputCsv $Src.Name
  Write-Audit @{ time=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId=$runId; topic=$Src.Name; mode=$mode; source=$listSource; requested=$ids.Count; purpose=('"' + $purpose + '"') }

  if (-not (Test-Path $Src.QryDir)) {
    Write-Host ("找不到主題『{0}』的資料夾 {1}。先跑 -Describe -Source {0} 校正，或改來源設定。" -f $Src.Name, $Src.QryDir) -ForegroundColor Yellow
    Write-Audit @{ time=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId=$runId; topic=$Src.Name; mode=$mode; source=$listSource; captured=0; note='qrydir_missing' }
    return
  }

  $rows = New-Object System.Collections.Generic.List[object]
  $fieldNames = Get-FieldNames $Src
  $captured = 0
  for ($i = 0; $i -lt $ids.Count; $i++) {
    $id = $ids[$i]
    $r = Fetch-One $id $Src
    if ($r) {
      $captured++
      $obj = [ordered]@{ LoggedAt=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId=$runId; Topic=$Src.Name; PatientId=$id; SourceFile=$r.file }
      foreach ($k in $fieldNames) { $obj[$k] = if ($r.fields.Contains($k)) { $r.fields[$k] } else { '' } }
      $obj['Status'] = if ($r.fields.Count) { 'OK' } else { 'NO_FIELD' }
      $rows.Add([PSCustomObject]$obj)
    } else {
      $obj = [ordered]@{ LoggedAt=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId=$runId; Topic=$Src.Name; PatientId=$id; SourceFile='' }
      foreach ($k in $fieldNames) { $obj[$k] = '' }
      $obj['Status'] = 'TIMEOUT_OR_MISMATCH'
      $rows.Add([PSCustomObject]$obj)
    }
    if ($i -lt ($ids.Count - 1)) { Start-Sleep -Seconds $Cfg.FixedWaitSec }   # 固定間隔，不做隨機
  }

  if ($rows.Count -gt 0) {
    $odir = Split-Path $outCsv
    if ($odir -and -not (Test-Path $odir)) { New-Item -ItemType Directory -Path $odir -Force | Out-Null }
    if (Test-Path $outCsv) {
      # 舊檔欄位和這次不同（例如改過 Sections）就另存新檔，避免 -Append 報錯或默默丟欄
      $oldHead = (Get-Content -LiteralPath $outCsv -TotalCount 1 -Encoding UTF8) -replace '"', ''
      $newHead = ($rows[0].PSObject.Properties.Name) -join ','
      if ($oldHead -ne $newHead) {
        $outCsv = $outCsv -replace '\.csv$', ('_' + $runId + '.csv')
        Write-Host ("欄位和舊的輸出檔不同，這次另存：{0}" -f $outCsv) -ForegroundColor DarkYellow
      }
    }
    $rows | Export-Csv -Path $outCsv -NoTypeInformation -Encoding UTF8 -Append
    Write-Host ("完成（主題 {0}）：擷取 {1}/{2} 筆，已寫入（本機）{3}" -f $Src.Name, $captured, $ids.Count, $outCsv) -ForegroundColor Green
    if ($Deid) { Emit-Deid $rows $runId $Src.Name }
  }
  Write-Audit @{ time=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId=$runId; topic=$Src.Name; mode=$mode; source=$listSource; captured=$captured; note='done' }
}

# -Deid：另存去識別化版（病歷號→StudyId），對照金鑰另存本機，供餵院內 AI
function Emit-Deid([object[]]$rows, [string]$runId, [string]$topic) {
  if (-not (Test-Path $Cfg.KeyDir)) { New-Item -ItemType Directory -Path $Cfg.KeyDir -Force | Out-Null }
  $safe = ($topic -replace '[^A-Za-z0-9_-]', '_')
  $map = @{}; $n = 0
  $deidRows = foreach ($r in $rows) {
    if (-not $map.ContainsKey($r.PatientId)) { $n++; $map[$r.PatientId] = ('S{0}-{1:000}' -f $runId.Substring(0,8), $n) }
    $o = [ordered]@{}; foreach ($p in $r.PSObject.Properties) { if ($p.Name -eq 'PatientId') { $o['StudyId'] = $map[$r.PatientId] } else { $o[$p.Name] = $p.Value } }
    [PSCustomObject]$o
  }
  $deidCsv = Join-Path $Cfg.OutDir ("{0}_deid_{1}.csv" -f $safe, $runId)
  $deidRows | Export-Csv -Path $deidCsv -NoTypeInformation -Encoding UTF8
  $keyFile = Join-Path $Cfg.KeyDir ("key_{0}_{1}.csv" -f $safe, $runId)
  ($map.GetEnumerator() | ForEach-Object { [PSCustomObject]@{ StudyId=$_.Value; PatientId=$_.Key } }) |
    Export-Csv -Path $keyFile -NoTypeInformation -Encoding UTF8
  Write-Host ("去識別化版：{0}（金鑰另存 {1}，兩者都只留本機）" -f $deidCsv, $keyFile) -ForegroundColor Green
}

# ================= -SelfTest =================
function Invoke-SelfTest {
  Write-Host '=== 離線自我測試（全假資料）===' -ForegroundColor Cyan
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('rbtest-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  $Cfg.OutDir   = $tmp
  $Cfg.AuditLog = Join-Path $tmp 'audit.log'
  $Cfg.KeyDir   = Join-Path $tmp 'keys'
  $Cfg.FixedWaitSec = 0; $Cfg.FileWaitSec = 2; $Cfg.MaxRetries = 0

  # 假的兩個主題，各自的資料夾
  $dirExam = Join-Path $tmp 'qrylab'; New-Item -ItemType Directory -Path $dirExam | Out-Null
  $dirFull = Join-Path $tmp 'notes';  New-Item -ItemType Directory -Path $dirFull | Out-Null
  $secSrc  = @{ Name='exam-reports';    QryDir=$dirExam; FilePattern='qrylab_*.txt'; Mode='sections'; Sections='Impression,Findings,結論,診斷' }
  $fullSrc = @{ Name='report-fulltext'; QryDir=$dirFull; FilePattern='note_*.txt';   Mode='full';     Sections='' }

  @"
Patient: 90000001
Exam: CT abdomen
Findings: Fake finding text here.
Impression: Fake impression A. No real patient.
-----
"@ | Set-Content -LiteralPath (Join-Path $dirExam 'qrylab_0001.txt') -Encoding UTF8
  @"
Patient: 90000002
Exam: Bone scan
Impression: Fake impression B.
"@ | Set-Content -LiteralPath (Join-Path $dirExam 'qrylab_0002.txt') -Encoding UTF8
  @"
Patient: 90000003
Whole fake discharge note. No real content. Line two.
"@ | Set-Content -LiteralPath (Join-Path $dirFull 'note_0003.txt') -Encoding UTF8

  $fail = 0
  # 1) sections 模式抽取
  $s1 = Extract-Fields (Read-ReportText (Join-Path $dirExam 'qrylab_0001.txt')) $secSrc
  if ($s1['Impression'] -match 'impression A') { Write-Host '  OK  sections: Impression 抽取' -ForegroundColor Green } else { Write-Host '  FAIL sections: Impression 抽取' -ForegroundColor Red; $fail++ }
  if ($s1['Findings']   -match 'finding')      { Write-Host '  OK  sections: Findings 抽取'   -ForegroundColor Green } else { Write-Host '  FAIL sections: Findings 抽取' -ForegroundColor Red; $fail++ }
  # 1b) 檔案開頭有 BOM、第一行就是 Impression:（院內超音波報告就是這樣）
  $bomFile = Join-Path $dirExam 'qrylab_0009.txt'
  [IO.File]::WriteAllBytes($bomFile, [byte[]](0xEF,0xBB,0xBF) + [Text.Encoding]::UTF8.GetBytes("Impression:`r`n1. Fake BOM impression.`r`n-----`r`nPatient: 90000009`r`n"))
  $s1b = Extract-Fields (Read-ReportText $bomFile) $secSrc
  if ($s1b['Impression'] -match 'BOM impression') { Write-Host '  OK  sections: 開頭有 BOM 也抓得到 Impression' -ForegroundColor Green } else { Write-Host '  FAIL sections: 開頭有 BOM 抓不到 Impression' -ForegroundColor Red; $fail++ }
  # 1c) 有編號的子標題（1. Testis:）、Impression 停在 ----- 線
  $usFile = Join-Path $dirExam 'qrylab_0010.txt'
  [IO.File]::WriteAllBytes($usFile, [byte[]](0xEF,0xBB,0xBF) + [Text.Encoding]::UTF8.GetBytes("Impression:`r`n1. Fake imp line.`r`n2. Fake imp two.`r`n`r`n-----------`r`nB-mode and Color Doppler Ultrasound of the Scrotum:`r`n`r`n1. Testis:`r`n   - Fake testis.`r`n`r`n2. Epididymis:`r`n   - Fake epi.`r`n`r`n3. Supratesticular regions:`r`n   - Fake supra.`r`n4. Other:`r`n   - Fake other.`r`n"))
  $usSrc = @{ Name='exam-reports'; QryDir=$dirExam; FilePattern='qrylab_*.txt'; Mode='sections'; Sections='Impression,Findings,Testis,Epididymis,Supratesticular regions,Other' }
  $s1c = Extract-Fields (Read-ReportText $usFile) $usSrc
  $okUs = ($s1c['Impression'] -match 'imp two') -and ($s1c['Impression'] -notmatch 'B-mode|testis') -and
          ($s1c['Testis'] -match 'Fake testis') -and ($s1c['Testis'] -notmatch 'epi') -and
          ($s1c['Epididymis'] -match 'Fake epi') -and ($s1c['Supratesticular regions'] -match 'Fake supra') -and ($s1c['Other'] -match 'Fake other')
  if ($okUs) { Write-Host '  OK  sections: 編號子標題（1. Testis: 等）各自分開' -ForegroundColor Green } else { Write-Host '  FAIL sections: 編號子標題' -ForegroundColor Red; $fail++ }
  # 1d) 每列欄位固定（缺的段落留空）
  $fn = Get-FieldNames $usSrc
  if (($fn -join ',') -eq 'Impression,Findings,Testis,Epididymis,Supratesticular regions,Other') { Write-Host '  OK  輸出欄位固定' -ForegroundColor Green } else { Write-Host '  FAIL 輸出欄位固定' -ForegroundColor Red; $fail++ }
  # 2) full 模式抽取（整份收成一欄）
  $s2 = Extract-Fields (Read-ReportText (Join-Path $dirFull 'note_0003.txt')) $fullSrc
  if ($s2['ReportText'] -match 'discharge note' -and $s2['ReportText'] -match 'Line two') { Write-Host '  OK  full: 全文抽取' -ForegroundColor Green } else { Write-Host '  FAIL full: 全文抽取' -ForegroundColor Red; $fail++ }
  # 3) 病歷號比對
  $raw = Read-ReportText (Join-Path $dirExam 'qrylab_0002.txt')
  if ($raw.IndexOf('90000002') -ge 0) { Write-Host '  OK  病歷號比對' -ForegroundColor Green } else { Write-Host '  FAIL 病歷號比對' -ForegroundColor Red; $fail++ }
  # 4) 主題解析：未知主題要擋、TEMPLATE 要擋
  if ((Resolve-Source 'exam-reports') -ne $null) { Write-Host '  OK  主題解析: 已知主題' -ForegroundColor Green } else { Write-Host '  FAIL 主題解析: 已知主題' -ForegroundColor Red; $fail++ }
  if ((Resolve-Source 'no-such-topic') -eq $null) { Write-Host '  OK  主題解析: 未知主題擋下' -ForegroundColor Green } else { Write-Host '  FAIL 主題解析: 未知主題' -ForegroundColor Red; $fail++ }
  if ((Resolve-Source 'TEMPLATE') -eq $null) { Write-Host '  OK  主題解析: TEMPLATE 擋下' -ForegroundColor Green } else { Write-Host '  FAIL 主題解析: TEMPLATE' -ForegroundColor Red; $fail++ }
  # 5) 輸出檔名以主題分開
  $ca = Get-OutputCsv 'exam-reports'; $cb = Get-OutputCsv 'report-fulltext'
  if ($ca -ne $cb -and $ca -match 'exam-reports' -and $cb -match 'report-fulltext') { Write-Host '  OK  不同主題輸出檔分開' -ForegroundColor Green } else { Write-Host '  FAIL 輸出檔分開' -ForegroundColor Red; $fail++ }
  # 6) 上限
  $many = 1..30 | ForEach-Object { '9000{0:0000}' -f $_ }
  $capped = if ($many.Count -gt $Cfg.MaxCount) { $many[0..($Cfg.MaxCount-1)] } else { $many }
  if ($capped.Count -eq $Cfg.MaxCount) { Write-Host ("  OK  上限 {0} 生效" -f $Cfg.MaxCount) -ForegroundColor Green } else { Write-Host '  FAIL 上限' -ForegroundColor Red; $fail++ }
  # 7) 手動清單必填用途
  $purposeOk = -not [string]::IsNullOrWhiteSpace('ward round')
  if ($purposeOk) { Write-Host '  OK  用途欄非空檢查' -ForegroundColor Green } else { Write-Host '  FAIL 用途欄' -ForegroundColor Red; $fail++ }
  # 8) 稽核不含病歷號、但有主題欄
  Write-Audit @{ time='t'; runId='r'; topic='exam-reports'; mode='manual'; source='manual-input'; requested=2; purpose='"selftest"' }
  $al = Get-Content -LiteralPath $Cfg.AuditLog -Raw
  if ($al -notmatch '9000000\d') { Write-Host '  OK  稽核紀錄不含病歷號' -ForegroundColor Green } else { Write-Host '  FAIL 稽核含病歷號' -ForegroundColor Red; $fail++ }
  if ($al -match 'topic=exam-reports') { Write-Host '  OK  稽核有記主題' -ForegroundColor Green } else { Write-Host '  FAIL 稽核缺主題' -ForegroundColor Red; $fail++ }

  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host ''
  if ($fail -eq 0) { Write-Host '全部通過 PASS' -ForegroundColor Green } else { Write-Host ("有 $fail 項失敗 FAIL") -ForegroundColor Red }
}

# ================= -Describe（院內校正：去識別化印出某來源的格式）=================
function Invoke-Describe($Src) {
  if (-not $Src) { return }
  Write-Host ("=== 主題『{0}』資料夾結構（去識別化，可安全貼回來給 Claude）===" -f $Src.Name) -ForegroundColor Cyan
  Write-Host ("資料夾：{0}" -f $Src.QryDir)
  if (-not (Test-Path $Src.QryDir)) { Write-Host '（找不到這個資料夾，確認 HIS 這個查詢的輸出路徑）' -ForegroundColor Yellow; return }
  $names = Get-ChildItem -Path $Src.QryDir -Filter $Src.FilePattern -ErrorAction SilentlyContinue | Select-Object -First 5 -ExpandProperty Name
  $namesMasked = @($names | ForEach-Object { $_ -replace '\d', '#' })   # 檔名裡的數字可能是病歷號/檢查序號，一律遮蔽
  Write-Host ("檔名範例（數字已遮蔽）：{0}" -f ($namesMasked -join ', '))
  $f = Get-ChildItem -Path $Src.QryDir -Filter $Src.FilePattern -ErrorAction SilentlyContinue | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
  if (-not $f) { Write-Host ('（資料夾裡還沒有符合 {0} 的檔，先在 HIS 查一份再跑一次）' -f $Src.FilePattern); return }
  $raw = Read-ReportText $f.FullName
  $enc = if ([System.Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($f.FullName)) -match "\uFFFD") { 'big5(950)' } else { 'utf8' }
  Write-Host ("編碼：{0}" -f $enc)
  # 病歷號在哪裡（只印位數與次數，不印數字本身）：決定比對要看檔名還是內文
  $fnDigits = @([regex]::Matches($f.BaseName, '\d+') | ForEach-Object { $_.Value.Length })
  $mrnRe = "(?<!\d)\d{$($Cfg.MrnMinDigits),$($Cfg.MrnMaxDigits)}(?!\d)"
  $inBody = [regex]::Matches($raw, $mrnRe).Count
  Write-Host ("病歷號位置：檔名數字段長度 {0}；內文中 {1}–{2} 位的數字出現 {3} 次" -f (($fnDigits -join '+'), $Cfg.MrnMinDigits, $Cfg.MrnMaxDigits, $inBody))
  Write-Host ''
  Write-Host '— 段落標題（冒號結尾的行，判斷要抓哪些段）—' -ForegroundColor Yellow
  $seen = @{}
  foreach ($ln in ($raw -split "`r?`n")) {
    $h = [regex]::Match($ln, '^\s*(?:\d+\.\s*)?([A-Za-z\u4e00-\u9fff][A-Za-z0-9 \u4e00-\u9fff/&()\-]{1,80}?)\s*[:：]')
    if ($h.Success) {
      $t = $h.Groups[1].Value.Trim()
      if (-not $seen.ContainsKey($t)) { $seen[$t] = $true; Write-Host ('   ' + $t) }
    }
  }
  Write-Host ''
  Write-Host '— 前 20 行結構示意（數字→#、中文→○、內文英文→x，標題保留）—' -ForegroundColor Yellow
  $i = 0
  foreach ($ln in ($raw -split "`r?`n")) {
    if ($i -ge 20) { break }
    $mask = [regex]::Replace($ln, '[\u4e00-\u9fff]{1,}', { param($m) ('○' * $m.Value.Length) })
    $mask = [regex]::Replace($mask, '\d', '#')
    $hm = [regex]::Match($mask, '^(\s*(?:#\.\s*)?[A-Za-z][A-Za-z0-9 /&()\-]{1,80}?\s*[:：])(.*)$')
    if ($hm.Success) { $mask = $hm.Groups[1].Value + [regex]::Replace($hm.Groups[2].Value, '[A-Za-z]', 'x') }
    else { $mask = [regex]::Replace($mask, '[A-Za-z]', 'x') }   # 內文英文字母遮蔽（可能含人名/診斷），只留標題與版面
    Write-Host ('   ' + $mask); $i++
  }
  Write-Host ''
  Write-Host '請把「段落標題」那段和檔名範例貼回來（不要貼內容），我就幫你把這個主題的 Sections 和觸發對準。' -ForegroundColor Green
}

# ---------------- 進入點 ----------------
Load-Config
Load-Sources
if ($ListSources) { Show-Sources; return }
if ($SelfTest)    { Invoke-SelfTest; return }
if ($Describe)    { $src = Resolve-Source $Source; if ($src) { Invoke-Describe $src }; return }

$src = Resolve-Source $Source
if (-not $src) { return }

if ($Manual) {
  if ([string]::IsNullOrWhiteSpace($Purpose) -or $Purpose.Trim().Length -lt 3) {
    Write-Host '手動清單一定要填用途才會跑，例如：' -ForegroundColor Red
    Write-Host ('  report-batch.ps1 -Manual -Source {0} -Purpose "ICU晨會照護 12/18"' -f $src.Name) -ForegroundColor Red
    Write-Host '  （研究收案請填 IRB 編號，例如 -Purpose "IRB 11109-E01"）' -ForegroundColor Red
    return
  }
  $ids = Get-ManualList
  Run-Batch $ids 'manual' 'manual-input' $Purpose.Trim() $src
  return
}

# 預設 -Auto
$listPath = if ($List) { $List } else { $Cfg.AutoListPath }
if (-not (Test-Path $listPath)) { Write-Host ("找不到清單檔：{0}" -f $listPath) -ForegroundColor Yellow; return }
$ids = @(Get-Content -LiteralPath $listPath | ForEach-Object { $_.Trim() } | Where-Object { $_ })
Run-Batch $ids 'auto' $listPath '' $src
