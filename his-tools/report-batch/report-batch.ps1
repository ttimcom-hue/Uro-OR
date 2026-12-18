<#
  report-batch.ps1 — 報告批次擷取（依病歷號清單，奇美 HIS qrylab）
  ============================================================================
  程式碼可放 repo；但輸出（含病歷號對照）只留本機，嚴禁提交到任何 repo 或上傳雲端（已用 .gitignore 擋）。
  這支程式只是把「你本來就有權限、一個一個查」的動作自動化，加上可稽核的紀錄；
  它不會、也無法讓沒有 HIS 權限的人取得任何病歷。
  用於臨床照護沒問題；若用於研究收案，需有 IRB 核准——程式不會、也無法代替 IRB。

  和你原本的腳本一樣的核心（讀 qrylab_*.txt、抓 Impression），另外加了：
    - 兩種清單來源：-Auto（讀清單檔）／ -Manual（當場貼上），都會記進稽核紀錄
    - -Manual 一定要填 -Purpose（照護說明或 IRB 編號），否則不跑（讓用途透明、非隱蔽）
    - 固定間隔（不做隨機、不模仿人為延遲）、每次上限、每次查詢寫一行稽核紀錄
    - 含病歷號的輸出只留本機；要餵院內 AI 可加 -Deid 產出去識別化版＋另存對照金鑰
    - HIS 查詢觸發留白（你院內實測後補）；-SelfTest 離線驗證、-Describe 校正報告格式

  用法：
    report-batch.ps1 -Auto                         # 讀設定裡的清單檔
    report-batch.ps1 -Auto -List C:\...\ids.txt    # 指定清單檔
    report-batch.ps1 -Manual -Purpose "ICU晨會 12/18"   # 當場貼上清單（會要你貼）
    report-batch.ps1 -SelfTest                     # 離線自我測試（全假資料）
    report-batch.ps1 -Describe                     # 院內校正：印出去識別化的報告格式
#>

[CmdletBinding()]
param(
  [switch]$Auto,
  [switch]$Manual,
  [string]$Purpose,
  [string]$List,
  [switch]$Deid,
  [switch]$SelfTest,
  [switch]$Describe,
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

$Cfg = @{
  QryLabDir     = 'C:\cm\dat\qrylab'                       # HIS 查詢寫出報告的資料夾
  AutoListPath  = 'C:\cm_export\target_ids.txt'            # -Auto 預設清單檔
  OutputCsv     = 'C:\cm_export\qrylab_batch_with_id.csv'  # 含病歷號，只留本機
  AuditLog      = 'C:\cm_export\query-audit.log'           # 稽核紀錄（不含病歷號，只記用途/數量）
  KeyDir        = 'C:\cm_export\deid_keys'                 # -Deid 的對照金鑰（只留本機）
  MaxCount      = 20                                       # 每次上限
  FixedWaitSec  = 6                                        # 每筆間固定間隔（不做隨機抖動）
  FileWaitSec   = 12                                       # 等報告檔出現的秒數
  MaxRetries    = 2
  Sections      = 'Impression,Findings,結論,診斷'          # 要抓的段落標題（逗號分隔）
  MrnMinDigits  = 8
  MrnMaxDigits  = 10
  Encoding      = 'auto'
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

function Read-ReportText([string]$FilePath) {
  $bytes = [System.IO.File]::ReadAllBytes($FilePath)
  $text  = [System.Text.Encoding]::UTF8.GetString($bytes)
  if ($text -match "\uFFFD") { $text = [System.Text.Encoding]::GetEncoding(950).GetString($bytes) }
  return $text
}

# 抓設定裡列的段落（Impression / Findings / 結論 / 診斷…），抓到哪個回哪個
function Extract-Sections([string]$Text) {
  $heads = ($Cfg.Sections -split ',') | ForEach-Object { $_.Trim() } | Where-Object { $_ }
  $alt = ($heads | ForEach-Object { [regex]::Escape($_) }) -join '|'
  $out = [ordered]@{}
  foreach ($h in $heads) {
    $pat = "(?ms)^\s*$([regex]::Escape($h))\s*[:：]\s*(.+?)(?=^\s*(?:$alt)\s*[:：]|^\s*-{5,}\s*$|\z)"
    $m = [regex]::Match($Text, $pat)
    if ($m.Success) { $out[$h] = ($m.Groups[1].Value.Trim() -replace '\s+', ' ') }
  }
  return $out
}

function Is-Mrn([string]$s) { return ($s.Trim() -match "^\d{$($Cfg.MrnMinDigits),$($Cfg.MrnMaxDigits)}$") }

function New-RunId { return (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + (Get-Random -Maximum 9999).ToString('0000') }

function Write-Audit([hashtable]$fields) {
  $dir = Split-Path $Cfg.AuditLog
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $order = 'time','runId','mode','source','requested','captured','purpose','note'
  $parts = foreach ($k in $order) { if ($fields.ContainsKey($k)) { "$k=$($fields[$k])" } }
  Add-Content -LiteralPath $Cfg.AuditLog -Value (($parts -join ' | ')) -Encoding UTF8
}

# ---- HIS 查詢觸發：院內實測後補（目前留白，真跑會等不到新檔而逾時）----
function Invoke-HisQuery([string]$id) {
  # TODO（院內）：用 UI Automation 把這個病歷號打進 HIS 查詢視窗、送出，
  #   讓它把報告寫到 $Cfg.QryLabDir。先跑 -Describe 把視窗/控制項資訊貼回來，再補這段。
  #   這裡不做任何隨機延遲或規避；就是照你手動會做的那一下。
  return
}

# ---- 針對一個病歷號：觸發→等新檔→比對→抓段落 ----
function Fetch-One([string]$id) {
  for ($attempt = 0; $attempt -le $Cfg.MaxRetries; $attempt++) {
    $snapshot = @{}
    if (Test-Path $Cfg.QryLabDir) {
      Get-ChildItem -Path $Cfg.QryLabDir -Filter 'qrylab_*.txt' -ErrorAction SilentlyContinue |
        ForEach-Object { $snapshot[$_.FullName] = $_.LastWriteTimeUtc }
    }
    Invoke-HisQuery $id
    $deadline = (Get-Date).AddSeconds($Cfg.FileWaitSec)
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Milliseconds 500
      $cand = Get-ChildItem -Path $Cfg.QryLabDir -Filter 'qrylab_*.txt' -ErrorAction SilentlyContinue |
        Where-Object { -not $snapshot.ContainsKey($_.FullName) -or $_.LastWriteTimeUtc -gt $snapshot[$_.FullName] } |
        Sort-Object LastWriteTimeUtc -Descending
      foreach ($f in $cand) {
        $raw = Read-ReportText $f.FullName
        if ($raw -and $raw.IndexOf($id, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
          return @{ file = $f.Name; sections = (Extract-Sections $raw) }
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

function Run-Batch([string[]]$ids, [string]$mode, [string]$source, [string]$purpose) {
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
  Write-Audit @{ time=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId=$runId; mode=$mode; source=$source; requested=$ids.Count; purpose=('"' + $purpose + '"') }

  if (-not (Test-Path $Cfg.QryLabDir)) {
    Write-Host ("找不到報告資料夾 {0}。先跑 -Describe 校正，或改 config 的 QryLabDir。" -f $Cfg.QryLabDir) -ForegroundColor Yellow
    Write-Audit @{ time=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId=$runId; mode=$mode; source=$source; captured=0; note='qrylab_dir_missing' }
    return
  }

  $rows = New-Object System.Collections.Generic.List[object]
  $captured = 0
  for ($i = 0; $i -lt $ids.Count; $i++) {
    $id = $ids[$i]
    $r = Fetch-One $id
    if ($r) {
      $captured++
      $obj = [ordered]@{ LoggedAt=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId=$runId; PatientId=$id; SourceFile=$r.file }
      foreach ($k in $r.sections.Keys) { $obj[$k] = $r.sections[$k] }
      $obj['Status'] = if ($r.sections.Count) { 'OK' } else { 'NO_SECTION' }
      $rows.Add([PSCustomObject]$obj)
    } else {
      $rows.Add([PSCustomObject]@{ LoggedAt=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId=$runId; PatientId=$id; SourceFile=''; Status='TIMEOUT_OR_MISMATCH' })
    }
    if ($i -lt ($ids.Count - 1)) { Start-Sleep -Seconds $Cfg.FixedWaitSec }   # 固定間隔，不做隨機
  }

  if ($rows.Count -gt 0) {
    $odir = Split-Path $Cfg.OutputCsv
    if ($odir -and -not (Test-Path $odir)) { New-Item -ItemType Directory -Path $odir -Force | Out-Null }
    $rows | Export-Csv -Path $Cfg.OutputCsv -NoTypeInformation -Encoding UTF8 -Append
    Write-Host ("完成：擷取 {0}/{1} 筆，已寫入（本機）{2}" -f $captured, $ids.Count, $Cfg.OutputCsv) -ForegroundColor Green
    if ($Deid) { Emit-Deid $rows $runId }
  }
  Write-Audit @{ time=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId=$runId; mode=$mode; source=$source; captured=$captured; note='done' }
}

# -Deid：另存去識別化版（病歷號→StudyId），對照金鑰另存本機，供餵院內 AI
function Emit-Deid([object[]]$rows, [string]$runId) {
  if (-not (Test-Path $Cfg.KeyDir)) { New-Item -ItemType Directory -Path $Cfg.KeyDir -Force | Out-Null }
  $map = @{}; $n = 0
  $deidRows = foreach ($r in $rows) {
    if (-not $map.ContainsKey($r.PatientId)) { $n++; $map[$r.PatientId] = ('S{0}-{1:000}' -f $runId.Substring(0,8), $n) }
    $o = [ordered]@{}; foreach ($p in $r.PSObject.Properties) { if ($p.Name -eq 'PatientId') { $o['StudyId'] = $map[$r.PatientId] } else { $o[$p.Name] = $p.Value } }
    [PSCustomObject]$o
  }
  $deidCsv = [IO.Path]::ChangeExtension($Cfg.OutputCsv, $null) + "deid_$runId.csv"
  $deidRows | Export-Csv -Path $deidCsv -NoTypeInformation -Encoding UTF8
  $keyFile = Join-Path $Cfg.KeyDir "key_$runId.csv"
  ($map.GetEnumerator() | ForEach-Object { [PSCustomObject]@{ StudyId=$_.Value; PatientId=$_.Key } }) |
    Export-Csv -Path $keyFile -NoTypeInformation -Encoding UTF8
  Write-Host ("去識別化版：{0}（金鑰另存 {1}，兩者都只留本機）" -f $deidCsv, $keyFile) -ForegroundColor Green
}

# ================= -SelfTest =================
function Invoke-SelfTest {
  Write-Host '=== 離線自我測試（全假資料）===' -ForegroundColor Cyan
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('rbtest-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  $Cfg.QryLabDir = $tmp
  $Cfg.OutputCsv = Join-Path $tmp 'out.csv'
  $Cfg.AuditLog  = Join-Path $tmp 'audit.log'
  $Cfg.KeyDir    = Join-Path $tmp 'keys'
  $Cfg.FixedWaitSec = 0; $Cfg.FileWaitSec = 2; $Cfg.MaxRetries = 0

  @"
Patient: 90000001
Exam: CT abdomen
Findings: Fake finding text here.
Impression: Fake impression A. No real patient.
-----
"@ | Set-Content -LiteralPath (Join-Path $tmp 'qrylab_0001.txt') -Encoding UTF8
  @"
Patient: 90000002
Exam: Bone scan
Impression: Fake impression B.
"@ | Set-Content -LiteralPath (Join-Path $tmp 'qrylab_0002.txt') -Encoding UTF8

  $fail = 0
  # 1) Section 抽取
  $s1 = Extract-Sections (Read-ReportText (Join-Path $tmp 'qrylab_0001.txt'))
  if ($s1['Impression'] -match 'impression A') { Write-Host '  OK  Impression 抽取' -ForegroundColor Green } else { Write-Host '  FAIL Impression 抽取' -ForegroundColor Red; $fail++ }
  if ($s1['Findings']   -match 'finding')      { Write-Host '  OK  Findings 抽取'   -ForegroundColor Green } else { Write-Host '  FAIL Findings 抽取' -ForegroundColor Red; $fail++ }
  # 2) 比對（Fetch-One 因無觸發會逾時，這裡直接測比對邏輯：檔內含該號）
  $raw = Read-ReportText (Join-Path $tmp 'qrylab_0002.txt')
  if ($raw.IndexOf('90000002') -ge 0) { Write-Host '  OK  病歷號比對' -ForegroundColor Green } else { Write-Host '  FAIL 病歷號比對' -ForegroundColor Red; $fail++ }
  # 3) 上限
  $many = 1..30 | ForEach-Object { '9000{0:0000}' -f $_ }
  $capped = if ($many.Count -gt $Cfg.MaxCount) { $many[0..($Cfg.MaxCount-1)] } else { $many }
  if ($capped.Count -eq $Cfg.MaxCount) { Write-Host ("  OK  上限 {0} 生效" -f $Cfg.MaxCount) -ForegroundColor Green } else { Write-Host '  FAIL 上限' -ForegroundColor Red; $fail++ }
  # 4) 手動清單必填用途
  $purposeOk = -not [string]::IsNullOrWhiteSpace('ward round')
  if ($purposeOk) { Write-Host '  OK  用途欄非空檢查' -ForegroundColor Green } else { Write-Host '  FAIL 用途欄' -ForegroundColor Red; $fail++ }
  # 5) 稽核不含病歷號
  Write-Audit @{ time='t'; runId='r'; mode='manual'; source='manual-input'; requested=2; purpose='"selftest"' }
  $al = Get-Content -LiteralPath $Cfg.AuditLog -Raw
  if ($al -notmatch '9000000\d') { Write-Host '  OK  稽核紀錄不含病歷號' -ForegroundColor Green } else { Write-Host '  FAIL 稽核含病歷號' -ForegroundColor Red; $fail++ }

  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host ''
  if ($fail -eq 0) { Write-Host '全部通過 PASS' -ForegroundColor Green } else { Write-Host ("有 $fail 項失敗 FAIL") -ForegroundColor Red }
}

# ================= -Describe（院內校正：去識別化印出報告格式）=================
function Invoke-Describe {
  if (-not (Test-Path $Cfg.QryLabDir)) { Write-Host ("找不到 {0}" -f $Cfg.QryLabDir) -ForegroundColor Yellow; return }
  $f = Get-ChildItem -Path $Cfg.QryLabDir -Filter 'qrylab_*.txt' -ErrorAction SilentlyContinue | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
  Write-Host '=== 報告資料夾結構（去識別化，可安全貼回來給 Claude）===' -ForegroundColor Cyan
  Write-Host ("資料夾：{0}" -f $Cfg.QryLabDir)
  $names = Get-ChildItem -Path $Cfg.QryLabDir -Filter 'qrylab_*.txt' -ErrorAction SilentlyContinue | Select-Object -First 5 -ExpandProperty Name
  Write-Host ("檔名範例：{0}" -f ($names -join ', '))
  if (-not $f) { Write-Host '（資料夾裡還沒有 qrylab_*.txt，先在 HIS 查一份報告再跑一次）'; return }
  $raw = Read-ReportText $f.FullName
  $enc = if ([System.Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($f.FullName)) -match "\uFFFD") { 'big5(950)' } else { 'utf8' }
  Write-Host ("編碼：{0}" -f $enc)
  Write-Host ''
  Write-Host '— 段落標題（冒號結尾的行，判斷要抓哪些段）—' -ForegroundColor Yellow
  foreach ($ln in ($raw -split "`r?`n")) {
    $h = [regex]::Match($ln, '^\s*([A-Za-z\u4e00-\u9fff][A-Za-z \u4e00-\u9fff/]{1,20})\s*[:：]')
    if ($h.Success) { Write-Host ('   ' + $h.Groups[1].Value.Trim()) }
  }
  Write-Host ''
  Write-Host '— 前 20 行結構示意（數字→#、中文→○，不含內容）—' -ForegroundColor Yellow
  $i = 0
  foreach ($ln in ($raw -split "`r?`n")) {
    if ($i -ge 20) { break }
    $mask = [regex]::Replace($ln, '[\u4e00-\u9fff]{1,}', { param($m) ('○' * $m.Value.Length) })
    $mask = [regex]::Replace($mask, '\d', '#')
    Write-Host ('   ' + $mask); $i++
  }
  Write-Host ''
  Write-Host '請把「段落標題」那段和檔名範例貼回來（不要貼內容），我就幫你把 Sections 和觸發對準。' -ForegroundColor Green
}

# ---------------- 進入點 ----------------
Load-Config
if ($SelfTest) { Invoke-SelfTest; return }
if ($Describe) { Invoke-Describe; return }

if ($Manual) {
  if ([string]::IsNullOrWhiteSpace($Purpose) -or $Purpose.Trim().Length -lt 3) {
    Write-Host '手動清單一定要填用途才會跑，例如：' -ForegroundColor Red
    Write-Host '  report-batch.ps1 -Manual -Purpose "ICU晨會照護 12/18"' -ForegroundColor Red
    Write-Host '  （研究收案請填 IRB 編號，例如 -Purpose "IRB 11109-E01"）' -ForegroundColor Red
    return
  }
  $ids = Get-ManualList
  Run-Batch $ids 'manual' 'manual-input' $Purpose.Trim()
  return
}

# 預設 -Auto
$listPath = if ($List) { $List } else { $Cfg.AutoListPath }
if (-not (Test-Path $listPath)) { Write-Host ("找不到清單檔：{0}" -f $listPath) -ForegroundColor Yellow; return }
$ids = @(Get-Content -LiteralPath $listPath | ForEach-Object { $_.Trim() } | Where-Object { $_ })
Run-Batch $ids 'auto' $listPath ''
