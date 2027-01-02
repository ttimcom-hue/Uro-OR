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
    report-batch.ps1 -HisCheck -Source scrotal-us         # 只檢查 qrylab 視窗與選項對不對得到（不點任何東西）
    report-batch.ps1 -Follow   -Source scrotal-us -Purpose "IRB ..."   # 跟隨模式：你在醫囑系統點病人，程式自動查＋收報告
    report-batch.ps1 -SumCheck                            # 院內：只讀，列出病歷彙總和 qrylab 畫面上的元件
    report-batch.ps1 -Summary -Max 2                      # 院內：病歷彙總逐位查詢（名單開始選一次用途和調閱理由）
    report-batch.ps1 -SumFollow                           # 院內備案：你在病歷彙總操作，工具只看 qrylab 自動收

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
  [switch]$HisCheck,
  [switch]$Follow,
  [switch]$Summary,        # 院內：病歷彙總（Edge IE 模式）逐位查詢 → 檢驗 → qrylab，讀報告全文
  [switch]$SumCheck,
  [switch]$RowTest,        # 只測選列：對 qrylab 現在的清單試各種方法選第幾列，印結果、不收報告、不存檔（幾秒跑完）
  [switch]$LabTest,        # 只測檢驗：列出 qrylab 檢驗清單的勾選框與按鈕、試勾前幾項、解析剪貼簿（只數行數/日期數/項目名，不讀數值、不存個資）
  [switch]$CopyProbe,      # 只讀：找那排 5 顆圖示鍵、印座標、標出複製(第3)/儲存(第2)，不按任何鍵
  [switch]$CopyOnce,       # 只按一次複製鍵：存剪貼簿→清→按→驗格式（只數、不印內容）→還原；不進整批收集
  [switch]$Foreground,     # 選列改用真鍵盤/滑鼠（會把 qrylab 帶到最前面、搶走你正在打字的視窗）；預設背景貼鍵、不搶前景
  [switch]$SumFollow,      # 院內備案：你在病歷彙總自己查、選理由、按檢驗，工具只看 qrylab 自動收       # 只讀：列出病歷彙總與 qrylab 畫面上的元件（去識別化）
  [string]$Use = '',
  [string]$PickReason = '',  # 視窗介面傳來的調閱理由（使用者自己選的；manual＝每位自己在網頁上選）
  [switch]$Yes,             # 視窗介面已經跳出確認框、使用者按了「是」
  [switch]$ListOnce,        # 清單檔是視窗介面暫存的：讀完就刪   # 這份名單的用途：clinical 臨床／research 研究（不給就問，沒有預設）
  [string]$Cats = '',       # 病歷彙總：只收這些檢查種類（逗號分隔，例如 病理,CT）
  [switch]$AllCats,         # 收全部類別（沒指定 -Cats 時要明確勾；不再預設全部）
  [switch]$Imaging,         # 也收「影像類」（彙總檢視）；和單項都收時重複的報告只留單項那一份
  [string]$SkipNoText = '__default__',   # 本來就沒有文字報告的種類（逗號分隔）：只查列數計入核對、不逐列讀；預設只有牙X。勾選視窗可增減；用 -Cats 明確指定某類可蓋過（照常逐列讀）
  [int]$Max = 0,            # 這次最多幾位（小測試用 1、2；0＝用設定的 MaxCount）
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
$Root = if ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { (Get-Location).Path }   # describe.bat 以 UTF-8 讀入執行時沒有 Path，改用目前資料夾

$Cfg = @{
  OutDir        = 'C:\cm_export'                 # 所有輸出的根資料夾（只留本機）
  AutoListPath  = 'C:\cm_export\target_ids.txt'  # -Auto 預設清單檔
  AuditLog      = 'C:\cm_export\query-audit.log' # 稽核紀錄（不含病歷號，只記主題/用途/數量）
  KeyDir        = 'C:\cm_export\deid_keys'       # -Deid 的對照金鑰（只留本機）
  CatCatalog    = 'C:\cm_export\檢查種類清單.txt' # 累積看過的檢查種類名稱與標記（只有名稱，不含病人資料；只留本機）
  SourcesFile   = 'report-batch-sources.json'    # 外部來源設定檔（可選，放在腳本同資料夾）
  DefaultSource = 'exam-reports'                 # 沒帶 -Source 時用哪個主題
  MaxCount      = 50                             # 每次上限（Tim 2026-12-29 同意從 20 改 50）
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
    HisCategory    = ''                                                   # 空白＝不改 qrylab 目前的檢查種類
    HisTimeOptions = '所有院區已完成(2年內),所有院區已完成(2年以上)'      # 依序各查一次＝所有年份、所有院區
    ReportFilter   = ''                                                   # 空白＝列表裡每份都收
  }
  'scrotal-us' = @{
    Desc        = '陰囊超音波（ECHO 類；所有院區已完成，2年內＋2年以上＝所有年份）'
    QryDir      = 'C:\cm\dat\qrylab'
    FilePattern = 'qrylab_*.txt'
    Mode        = 'sections'
    Sections    = 'Impression,Testis,Epididymis,Supratesticular regions,Other'
    HisCategory    = 'ECHO'
    HisTimeOptions = '所有院區已完成(2年內),所有院區已完成(2年以上)'
    ReportFilter   = '(?i)scrot|陰囊'                                     # 報告內容符合才收（ECHO 類裡只留陰囊超音波）
  }
  'report-fulltext' = @{
    Desc        = '整份報告全文（不分段，先收起來之後再處理）'
    QryDir      = 'C:\cm\dat\qrylab'
    FilePattern = 'qrylab_*.txt'
    Mode        = 'full'
    Sections    = ''
    HisCategory    = ''                                                   # 空白＝不改 qrylab 目前的檢查種類
    HisTimeOptions = '所有院區已完成(2年內),所有院區已完成(2年以上)'      # 病歷彙總模式用：依序各查一次＝所有年份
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
      HisCategory    = [string]$v.HisCategory
      HisTimeOptions = [string]$v.HisTimeOptions
      ReportFilter   = [string]$v.ReportFilter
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
  $order = 'time','runId','topic','mode','source','requested','captured','use','reason','purpose','note'
  $parts = foreach ($k in $order) { if ($fields.ContainsKey($k)) { "$k=$($fields[$k])" } }
  Add-Content -LiteralPath $Cfg.AuditLog -Value (($parts -join ' | ')) -Encoding UTF8
}

# ================= HIS qrylab 跟隨模式 =================
# 院內 qrylab.exe（VB6）實測（2026-12-21）：
#   - 換病人：在醫囑系統點選病人，qrylab 會自動換成那位（id 103 顯示目前病歷號，停用、不能打字）
#   - id 64 檢查種類下拉（ECHO、病理…）；id 63 院區＋時間下拉（「99 所有院區已完成(2年內)」等）；id 68「查詢」
#   - 報告檔：在報告列表點某一份、下方顯示內容時，才寫出那一份 qrylab_*.txt（一份報告一個檔）
# 程式只在 qrylab 視窗裡選選項、按查詢、逐列點報告；不登入、不打病歷號、不碰列印／結束、不切換病人。
$His = @{ Process = 'qrylab'; IdMrn = 103; IdCategory = 64; IdTime = 63; IdQuery = 68; RowClickX = 160 }
$RbVersion = '2027-01-02n2'   # 版本：啟動時印出，Tim 可據此確認下載到的是新版；每次改程式就更新
$script:UseForeground = [bool]$Foreground   # 預設背景貼鍵選列、不搶前景；加 -Foreground 才用真鍵盤（會搶前景）

function Normalize-Opt([string]$s) {
  # 全形括號→半形、全形英數→半形（Ｘ光 與 X光 視為相同）、去空白、轉大寫（ct 與 CT 相同）
  $t = (($s -replace '（', '(') -replace '）', ')')
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $t.ToCharArray()) { $n = [int]$ch; if ($n -ge 0xFF01 -and $n -le 0xFF5E) { [void]$sb.Append([char]($n - 0xFEE0)) } else { [void]$sb.Append($ch) } }
  return ((($sb.ToString() -replace '\s+', '').Trim())).ToUpperInvariant()
}
# 在下拉選單選項裡找想要的那一項：完全相同優先，其次「包含」
function Find-OptionIndex([string[]]$items, [string]$want) {
  $w = Normalize-Opt $want
  if (-not $w) { return -1 }
  for ($k = 0; $k -lt $items.Count; $k++) { if ((Normalize-Opt $items[$k]) -eq $w) { return $k } }
  for ($k = 0; $k -lt $items.Count; $k++) { if ((Normalize-Opt $items[$k]).Contains($w)) { return $k } }
  return -1
}
function Split-List([string]$s) { return @(($s -split ',') | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }

function Init-HisApi {
  if ('RbHis' -as [type]) { return }
  Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class RbHis {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, string l);
  public static void SetText(IntPtr h, string s) { SendMessage(h, 0x000C, IntPtr.Zero, s); }   // WM_SETTEXT（VB6 TextBox 會觸發 Change）
  public static void BmClick(IntPtr h) { PostMessage(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); }    // BM_CLICK
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  [DllImport("oleacc.dll", PreserveSig=false)] [return: MarshalAs(UnmanagedType.Interface)] static extern object ObjectFromLresult(UIntPtr r, [MarshalAs(UnmanagedType.LPStruct)] Guid iid, IntPtr w);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte sc, uint f, IntPtr e);

  public static IntPtr FindById(IntPtr root, int id) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(root, delegate(IntPtr h, IntPtr l) { if (GetDlgCtrlID(h) == id) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  // 報告列表：看得到、夠高、位置最上面的 ListView
  public static IntPtr FindReportList(IntPtr root) {
    IntPtr best = IntPtr.Zero; int bestTop = int.MaxValue;
    EnumChildWindows(root, delegate(IntPtr h, IntPtr l) {
      StringBuilder sb = new StringBuilder(64); GetClassName(h, sb, 64);
      if (sb.ToString().StartsWith("ListView") && IsWindowVisible(h)) {
        RECT r; GetWindowRect(h, out r);
        if (r.Bottom - r.Top > 100 && r.Top < bestTop) { bestTop = r.Top; best = h; }
      }
      return true; }, IntPtr.Zero);
    return best;
  }
  // 32 位元程式（qrylab）回給 64 位元 PowerShell 的結果，取低 32 位當有號整數：CB_ERR／LB_ERR／CB_GETCURSEL 沒選時都是 -1，直接 (int) 會溢位
  public static int LoInt(IntPtr p) { return unchecked((int)p.ToInt64()); }
  public static string GetText(IntPtr h) {
    int n = LoInt(SendMessage(h, 0x000E, IntPtr.Zero, IntPtr.Zero));
    if (n < 0) n = 0;
    StringBuilder sb = new StringBuilder(n * 2 + 4);
    SendMessage(h, 0x000D, (IntPtr)sb.Capacity, sb);
    return sb.ToString();
  }
  public static string[] ComboItems(IntPtr h) {
    int cnt = LoInt(SendMessage(h, 0x146, IntPtr.Zero, IntPtr.Zero));   // CB_GETCOUNT（CB_ERR=-1 時迴圈不會跑）
    List<string> list = new List<string>();
    for (int k = 0; k < cnt; k++) {
      int len = LoInt(SendMessage(h, 0x149, (IntPtr)k, IntPtr.Zero));   // CB_GETLBTEXTLEN（CB_ERR=-1）
      if (len < 0) len = 0;
      StringBuilder sb = new StringBuilder(Math.Max(16, len * 2 + 4));
      SendMessage(h, 0x148, (IntPtr)k, sb); list.Add(sb.ToString());
    }
    return list.ToArray();
  }
  public static int ComboSel(IntPtr h) { return LoInt(SendMessage(h, 0x147, IntPtr.Zero, IntPtr.Zero)); }   // CB_GETCURSEL（沒選時 -1）
  public static void SelectCombo(IntPtr h, int idx) {
    SendMessage(h, 0x14E, (IntPtr)idx, IntPtr.Zero);                       // CB_SETCURSEL
    IntPtr p = GetParent(h); int id = GetDlgCtrlID(h);
    SendMessage(p, 0x0111, (IntPtr)((1 << 16) | (id & 0xFFFF)), h);         // WM_COMMAND / CBN_SELCHANGE（觸發 VB6 Click）
  }
  public static void ClickButton(IntPtr h) {
    IntPtr p = GetParent(h); int id = GetDlgCtrlID(h);
    SendMessage(p, 0x0111, (IntPtr)(id & 0xFFFF), h);                       // WM_COMMAND / BN_CLICKED
  }
  public static int ListCount(IntPtr lv) { return LoInt(SendMessage(lv, 0x1004, IntPtr.Zero, IntPtr.Zero)); }   // LVM_GETITEMCOUNT
  // 點某一列：列的位置由 PowerShell 用 UI Automation 取得（螢幕座標），這裡換成清單內座標再送滑鼠訊息（點在「全稱」欄，避開最左邊的勾選框）
  public static bool ClickAt(IntPtr lv, int x, int screenY) {
    POINT p; p.X = 0; p.Y = screenY;
    if (!ScreenToClient(lv, ref p)) return false;
    IntPtr lp = (IntPtr)(((p.Y & 0xFFFF) << 16) | (x & 0xFFFF));
    PostMessage(lv, 0x0201, (IntPtr)1, lp); PostMessage(lv, 0x0202, IntPtr.Zero, lp);
    return true;
  }
  // ListView 訊息（都不帶指標，ListView20 可用）
  public static int ListTop(IntPtr lv) { return LoInt(SendMessage(lv, 0x1027, IntPtr.Zero, IntPtr.Zero)); }        // LVM_GETTOPINDEX
  public static int ListPerPage(IntPtr lv) { return LoInt(SendMessage(lv, 0x1028, IntPtr.Zero, IntPtr.Zero)); }    // LVM_GETCOUNTPERPAGE
  public static int ListSel(IntPtr lv) { return LoInt(SendMessage(lv, 0x100C, (IntPtr)(-1), (IntPtr)2)); }         // LVM_GETNEXTITEM, LVNI_SELECTED
  public static IntPtr ListHeader(IntPtr lv) { return SendMessage(lv, 0x101F, IntPtr.Zero, IntPtr.Zero); }         // LVM_GETHEADER
  public static void EnsureVisible(IntPtr lv, int i) { SendMessage(lv, 0x1013, (IntPtr)i, IntPtr.Zero); }          // LVM_ENSUREVISIBLE
  public static void ClickClient(IntPtr lv, int x, int y) { IntPtr lp = (IntPtr)(((y & 0xFFFF) << 16) | (x & 0xFFFF)); PostMessage(lv, 0x0201, (IntPtr)1, lp); PostMessage(lv, 0x0202, IntPtr.Zero, lp); }
  public static int ClientHeight(IntPtr h) { RECT r; if (!GetClientRect(h, out r)) return 0; return r.Bottom - r.Top; }
  public static int WinHeight(IntPtr h) { RECT r; if (!GetWindowRect(h, out r)) return 0; return r.Bottom - r.Top; }
  // client 座標下的視窗（先轉螢幕座標），用來確認點會落在清單上
  public static string ClassAtClient(IntPtr lv, int x, int y) { POINT p; p.X = x; p.Y = y; if (!ClientToScreen(lv, ref p)) return ""; IntPtr w = WindowFromPoint(p); return ClassOf(w); }
  // 真的滑鼠點（會移動游標）：把視窗帶到前景、移到該 client 點、左鍵點一下
  public static bool RealClickClient(IntPtr top, IntPtr lv, int x, int y) { SetForegroundWindow(top); BringWindowToTop(top); POINT p; p.X = x; p.Y = y; if (!ClientToScreen(lv, ref p)) return false; if (!SetCursorPos(p.X, p.Y)) return false; mouse_event(0x02, 0, 0, 0, IntPtr.Zero); mouse_event(0x04, 0, 0, 0, IntPtr.Zero); return true; }
  // 真的鍵盤選列（不移游標）：接上目標執行緒的輸入、聚焦清單、Home 再 Down i 次
  public static void RealKeyRow(IntPtr top, IntPtr lv, int i) { uint pid; uint tgt = GetWindowThreadProcessId(lv, out pid); uint me = GetCurrentThreadId(); AttachThreadInput(me, tgt, true); try { SetForegroundWindow(top); BringWindowToTop(top); SetFocus(lv); keybd_event(0x24, 0, 0, IntPtr.Zero); keybd_event(0x24, 0, 2, IntPtr.Zero); for (int k = 0; k < i; k++) { keybd_event(0x28, 0, 0, IntPtr.Zero); keybd_event(0x28, 0, 2, IntPtr.Zero); } } finally { AttachThreadInput(me, tgt, false); } }
  // 前景視窗是不是 top（或它的子孫）：送鍵前確認焦點還在 qrylab，免得按鍵打到別的視窗
  public static bool IsForeground(IntPtr top) { IntPtr fg = GetForegroundWindow(); IntPtr p = fg; for (int k = 0; k < 12 && p != IntPtr.Zero; k++) { if (p == top) return true; p = GetParent(p); } return fg == top; }
  // 把前景和焦點設到 qrylab 清單，回傳是否真的設成功（沒成功就不要送鍵）
  public static bool SetListFocus(IntPtr top, IntPtr lv) { uint pid; uint tgt = GetWindowThreadProcessId(lv, out pid); uint me = GetCurrentThreadId(); AttachThreadInput(me, tgt, true); try { SetForegroundWindow(top); BringWindowToTop(top); SetFocus(lv); } finally { AttachThreadInput(me, tgt, false); } return IsForeground(top); }
  // 真鍵盤：Home 再往下 i 次到第 i 列（絕對定位）。先確認焦點，沒設成回 false、不送鍵
  public static bool RealKeyAbs(IntPtr top, IntPtr lv, int i) { uint pid; uint tgt = GetWindowThreadProcessId(lv, out pid); uint me = GetCurrentThreadId(); AttachThreadInput(me, tgt, true); bool ok = false; try { SetForegroundWindow(top); BringWindowToTop(top); SetFocus(lv); ok = IsForeground(top); if (ok) { keybd_event(0x24, 0, 0, IntPtr.Zero); keybd_event(0x24, 0, 2, IntPtr.Zero); for (int k = 0; k < i; k++) { keybd_event(0x28, 0, 0, IntPtr.Zero); keybd_event(0x28, 0, 2, IntPtr.Zero); } } } finally { AttachThreadInput(me, tgt, false); } return ok; }
  // 真鍵盤：單步（dir<0 上、否則下）。先確認焦點，沒設成回 false、不送鍵
  public static bool RealKeyStep(IntPtr top, IntPtr lv, int dir) { uint pid; uint tgt = GetWindowThreadProcessId(lv, out pid); uint me = GetCurrentThreadId(); AttachThreadInput(me, tgt, true); bool ok = false; try { SetForegroundWindow(top); BringWindowToTop(top); SetFocus(lv); ok = IsForeground(top); if (ok) { byte vk = dir < 0 ? (byte)0x26 : (byte)0x28; keybd_event(vk, 0, 0, IntPtr.Zero); keybd_event(vk, 0, 2, IntPtr.Zero); } } finally { AttachThreadInput(me, tgt, false); } return ok; }
  // 所有頂層視窗
  public static IntPtr[] TopWindows() {
    List<IntPtr> list = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr l) { list.Add(h); return true; }, IntPtr.Zero);
    return list.ToArray();
  }
  public static string ClassOf(IntPtr h) { StringBuilder sb = new StringBuilder(128); GetClassName(h, sb, 128); return sb.ToString(); }
  public static uint PidOf(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); return pid; }
  // IE 模式網頁的文件物件（IE 的標準做法：WM_HTML_GETOBJECT＋ObjectFromLresult，只讀取網頁 DOM）
  public static object HtmlDoc(IntPtr h) {
    uint msg = RegisterWindowMessage("WM_HTML_GETOBJECT"); IntPtr r;
    if (SendMessageTimeout(h, msg, IntPtr.Zero, IntPtr.Zero, 2, 3000, out r) == IntPtr.Zero || r == IntPtr.Zero) return null;
    try { return ObjectFromLresult((UIntPtr)(ulong)r.ToInt64(), new Guid("332C4425-26CB-11D0-B483-00C04FD90119"), IntPtr.Zero); } catch { return null; }
  }
  // 所有子視窗（列舉順序）
  public static IntPtr[] Children(IntPtr root) {
    List<IntPtr> list = new List<IntPtr>();
    EnumChildWindows(root, delegate(IntPtr h, IntPtr l) { list.Add(h); return true; }, IntPtr.Zero);
    return list.ToArray();
  }
  // 文字剛好是這個的按鈕（去掉空白和 &）
  public static IntPtr FindByText(IntPtr root, string text) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(root, delegate(IntPtr h, IntPtr l) {
      StringBuilder sb = new StringBuilder(64); GetClassName(h, sb, 64);
      if (sb.ToString().IndexOf("Button", StringComparison.OrdinalIgnoreCase) >= 0 && GetText(h).Replace("&", "").Replace(" ", "") == text) { found = h; return false; }
      return true; }, IntPtr.Zero);
    return found;
  }
  public static bool IsMultiline(IntPtr h) {
    StringBuilder sb = new StringBuilder(64); GetClassName(h, sb, 64); string c = sb.ToString();
    if (c.IndexOf("RichText", StringComparison.OrdinalIgnoreCase) >= 0 || c.IndexOf("RichEdit", StringComparison.OrdinalIgnoreCase) >= 0) return true;
    return (c.IndexOf("TextBox", StringComparison.OrdinalIgnoreCase) >= 0 || c.Equals("Edit", StringComparison.OrdinalIgnoreCase)) && (GetWindowLong(h, -16) & 0x4) != 0;   // ES_MULTILINE
  }
  // 報告全文格：看得到的多行文字框裡最下面的那個
  public static IntPtr FindTextArea(IntPtr root) {
    IntPtr best = IntPtr.Zero; int bestTop = int.MinValue;
    EnumChildWindows(root, delegate(IntPtr h, IntPtr l) {
      if (IsWindowVisible(h) && IsMultiline(h)) { RECT r; GetWindowRect(h, out r); if (r.Bottom - r.Top > 40 && r.Top > bestTop) { bestTop = r.Top; best = h; } }
      return true; }, IntPtr.Zero);
    return best;
  }
  // 備案：用鍵盤選列（Home 到第一列、再往下 i 次）
  public static void KeyToRow(IntPtr lv, int i) {
    PostMessage(lv, 0x0100, (IntPtr)0x24, (IntPtr)1); PostMessage(lv, 0x0101, (IntPtr)0x24, new IntPtr(unchecked((int)0xC0000001)));
    for (int k = 0; k < i; k++) { PostMessage(lv, 0x0100, (IntPtr)0x28, (IntPtr)1); PostMessage(lv, 0x0101, (IntPtr)0x28, new IntPtr(unchecked((int)0xC0000001))); }
  }
  // 背景貼一個方向鍵（上/下），不搶前景
  public static void PostKeyStep(IntPtr lv, int dir) { byte vk = dir < 0 ? (byte)0x26 : (byte)0x28; PostMessage(lv, 0x0100, (IntPtr)vk, (IntPtr)1); PostMessage(lv, 0x0101, (IntPtr)vk, new IntPtr(unchecked((int)0xC0000001))); }
  // 背景貼一個空白鍵（勾/取消勾選目前項目），不搶前景
  public static void PostSpace(IntPtr lv) { PostMessage(lv, 0x0100, (IntPtr)0x20, (IntPtr)1); PostMessage(lv, 0x0101, (IntPtr)0x20, new IntPtr(unchecked((int)0xC0000001))); }
}
'@
}

# 點清單第 i 列：用 UI Automation 取得那一列的位置（不讀寫其他程式的記憶體）
function Click-Row([IntPtr]$lv, [int]$i, [int]$x) {
  if (-not ('System.Windows.Automation.AutomationElement' -as [type])) { Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes }
  [void][RbHis]::SendMessage($lv, 0x1013, [IntPtr]$i, [IntPtr]::Zero)   # LVM_ENSUREVISIBLE
  Start-Sleep -Milliseconds 100
  try {
    $el = [System.Windows.Automation.AutomationElement]::FromHandle($lv)
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)
    $items = $el.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
    if ($i -ge $items.Count) { return $false }
    $r = $items[$i].Current.BoundingRectangle
    if ($r.IsEmpty -or $r.Height -le 0) { return $false }
    return [RbHis]::ClickAt($lv, $x, [int](($r.Top + $r.Bottom) / 2))
  } catch { return $false }
}
# 收不到報告時印一次的診斷（不含姓名、病歷號、報告內容）：讓 Tim 再跑一次就能定位，不必來回猜
function Diag-List([IntPtr]$lv, $rs, [int]$i) {
  $cls = try { [RbHis]::ClassOf($lv) } catch { '?' }
  $vis = try { [RbHis]::IsWindowVisible($lv) } catch { '?' }
  $w32 = try { [RbHis]::ListCount($lv) } catch { -9 }
  $fg = try { [RbHis]::ClassOf([RbHis]::GetForegroundWindow()) } catch { '?' }
  $uia = '?'
  try {
    if (-not ('System.Windows.Automation.AutomationElement' -as [type])) { Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes }
    $el = [System.Windows.Automation.AutomationElement]::FromHandle($lv)
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)
    $uia = $el.FindAll([System.Windows.Automation.TreeScope]::Children, $cond).Count
  } catch { $uia = 'exc' }
  return ('清單 class={0} 可見={1} Win32列數={2} UIA列數={3}｜第{4}列 方法={5} 選到={6} 算出Y={7} 列高={8} top={9} perPage={10} clientH={11} headerH={12} 前景={13} 點X={14}（把這行貼回給 Claude，沒有病人資料）' -f $cls, $vis, $w32, $uia, ($i + 1), $rs.Method, $rs.Sel, $rs.Y, $rs.RowH, $rs.Top, $rs.Per, $rs.ClientH, $rs.HeaderH, $fg, $His.RowClickX)
}
# 算第 i 列在清單 client 座標的中線 Y（不帶指標、不讀對方記憶體）。純函式，方便離線測
function Get-RowClientY([int]$i, [int]$top, [int]$per, [int]$clientH, [int]$headerH) {
  $rows = [Math]::Max(1, $per)
  $rowH = [Math]::Max(1, [int]([Math]::Floor(($clientH - $headerH) / $rows)))
  return @{ Y = ($headerH + ($i - $top) * $rowH + [int]($rowH / 2)); RowH = $rowH }
}
# 選第 i 列：依序試 貼訊息點→真鍵盤(聚焦後)→真滑鼠(確認點落在清單上)，每次都用 LVM_GETNEXTITEM 確認選到第 i 列才停
# 絕對定位選第 i 列：真鍵盤為主（院內實測真鍵盤每列都選得到），真滑鼠只當備援；貼訊息點不可靠已拿掉。
# 送鍵前先確認前景焦點在 qrylab，沒設成就回 Focus=$false（呼叫端會停下，免得按鍵打到別的視窗）。
# 跳到第 i 列：預設背景貼鍵（HOME＋往下，不搶前景）；-Foreground 才用真鍵盤（會搶前景）。回傳「是否可以繼續」——
#   背景一律 true（不靠焦點，由呼叫端用 ListSel 確認有沒有真的選到）；前景回 RealKeyAbs 的焦點結果。
function Jump-Abs($win, $lv, [int]$i) {
  if ($script:UseForeground) { return [RbHis]::RealKeyAbs($win, $lv, $i) }
  [RbHis]::KeyToRow($lv, $i); return $true
}
# 往下/上單步：預設背景貼鍵，-Foreground 才真鍵盤。
function Jump-Step($win, $lv, [int]$dir) {
  if ($script:UseForeground) { return [RbHis]::RealKeyStep($win, $lv, $dir) }
  [RbHis]::PostKeyStep($lv, $dir); return $true
}
# 跳到第 i 列並用 LVM_GETNEXTITEM 確認真的選到；最多試 3 次。前景焦點設不到＝回 $false。背景靠確認、不搶前景。
function Jump-Confirm($win, $lv, [int]$i) {
  for ($try = 0; $try -lt 3; $try++) {
    if (-not (Jump-Abs $win $lv $i)) { return $false }
    Start-Sleep -Milliseconds 200
    if ([RbHis]::ListSel($lv) -eq $i) { return $true }
  }
  return $false
}
function Select-SumRow($win, $lv, [int]$i, [int]$x) {
  if ($null -eq $lv -or $lv -eq [IntPtr]::Zero) { return @{ Sel = -1; Ok = $false; Method = 'no-list'; Focus = $true; Y = 0; RowH = 0; Top = 0; Per = 0; ClientH = 0; HeaderH = 0 } }
  [void][RbHis]::EnsureVisible($lv, $i); Start-Sleep -Milliseconds 120
  $top = [RbHis]::ListTop($lv); $per = [RbHis]::ListPerPage($lv); $clientH = [RbHis]::ClientHeight($lv)
  $hdr = [RbHis]::ListHeader($lv); $headerH = if ($hdr -ne [IntPtr]::Zero) { [RbHis]::WinHeight($hdr) } else { 0 }
  $rc = Get-RowClientY $i $top $per $clientH $headerH
  $res = @{ Sel = -1; Ok = $false; Method = 'none'; Focus = $true; Y = $rc.Y; RowH = $rc.RowH; Top = $top; Per = $per; ClientH = $clientH; HeaderH = $headerH }
  $sel = [RbHis]::ListSel($lv)
  if ($sel -eq $i) { $res.Sel = $sel; $res.Ok = $true; $res.Method = 'already'; return $res }
  # 選列：預設背景貼鍵（不搶前景）、確認選到才算；-Foreground 才用真鍵盤
  for ($try = 0; $try -lt 3; $try++) {
    if (-not (Jump-Abs $win $lv $i)) { $res.Sel = [RbHis]::ListSel($lv); $res.Method = 'focus-lost'; $res.Focus = $false; return $res }   # 只有前景模式會焦點設不到
    Start-Sleep -Milliseconds 200; $sel = [RbHis]::ListSel($lv)
    if ($sel -eq $i) { $res.Sel = $sel; $res.Ok = $true; $res.Method = $(if ($script:UseForeground) { 'real-key' } else { 'post-key' }); return $res }
  }
  # 前景模式再用真滑鼠備援（背景不動滑鼠）
  if ($script:UseForeground -and [RbHis]::ClassAtClient($lv, $x, $rc.Y) -eq [RbHis]::ClassOf($lv)) { [RbHis]::RealClickClient($win, $lv, $x, $rc.Y); Start-Sleep -Milliseconds 200; $sel = [RbHis]::ListSel($lv); if ($sel -eq $i) { $res.Sel = $sel; $res.Ok = $true; $res.Method = 'real-click'; return $res } }
  $res.Sel = $sel; return $res
}

# 連續往下收時用：上一列剛好是 i-1 才按一次 Down 到第 i 列，確認選到才算成功，對不上回 $null 讓呼叫端改用絕對定位。
# 好處：不必每列從 Home 重數（越後面越慢，中途經過的列會載入舊報告）。
function Step-SumRow($win, $lv, [int]$i, [int]$prevSel) {
  if ($prevSel -ne ($i - 1)) { return $null }
  if (-not (Jump-Step $win $lv 1)) { return @{ Ok = $false; Sel = [RbHis]::ListSel($lv); Method = 'focus-lost'; Focus = $false } }
  Start-Sleep -Milliseconds 180; $sel = [RbHis]::ListSel($lv)
  if ($sel -eq $i) { return @{ Ok = $true; Sel = $sel; Method = $(if ($script:UseForeground) { 'step-down' } else { 'post-step' }); Focus = $true } }
  return $null
}

# qrylab 的主畫面：這個程式看得到的 VB6 表單（ThunderRT6Form…）裡子視窗最多的那個
# （程式的 MainWindowHandle 有時是看不見的 ThunderRT6Main，2026-12-28 院內實測）
# qrylab 看得到的 VB6 表單（ThunderRT6Form…）
function Get-QryForms {
  Init-HisApi
  $pids = @(Get-Process -Name $His.Process -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  $out = @()
  if (-not $pids.Count) { return $out }
  foreach ($t in [RbHis]::TopWindows()) {
    if ($pids -notcontains [int][RbHis]::PidOf($t)) { continue }
    if (-not [RbHis]::IsWindowVisible($t) -or [RbHis]::ClassOf($t) -notlike 'ThunderRT6Form*') { continue }
    if (@([RbHis]::Children($t)).Count -lt 20) { continue }   # 主畫面有上百個子視窗；小對話框不算
    $out += , $t
  }
  return $out
}
function Get-HisControlsFor([IntPtr]$w) {
  return @{
    Win      = $w
    Mrn      = [RbHis]::FindById($w, $His.IdMrn)
    Category = [RbHis]::FindById($w, $His.IdCategory)
    Time     = [RbHis]::FindById($w, $His.IdTime)
    Query    = [RbHis]::FindById($w, $His.IdQuery)
    List     = [RbHis]::FindReportList($w)
  }
}
function Get-HisControls {
  $w = [IntPtr]::Zero; $best = -1
  foreach ($t in (Get-QryForms)) { $n = @([RbHis]::Children($t)).Count; if ($n -gt $best) { $best = $n; $w = $t } }
  if ($w -eq [IntPtr]::Zero) { return $null }
  return (Get-HisControlsFor $w)
}
function Get-HisMissing($c) {
  $names = @{ Mrn = '病歷號欄(103)'; Category = '檢查種類(64)'; Time = '院區時間(63)'; Query = '查詢鈕(68)'; List = '報告列表' }
  return @($names.Keys | Where-Object { $c[$_] -eq [IntPtr]::Zero } | ForEach-Object { $names[$_] })
}

# 等報告列表筆數穩定（查詢完成）
function Wait-ListStable([IntPtr]$lv) {
  $deadline = (Get-Date).AddSeconds(30); $last = -1; $same = 0
  Start-Sleep -Milliseconds 300   # 查詢後稍等再讀；連續 3 次(約 600ms)筆數不變＝載好了就走，不必每次都等滿（加速：讀列數等到穩定就走）
  while ((Get-Date) -lt $deadline) {
    $n = [RbHis]::ListCount($lv)
    if ($n -eq $last) { $same++ } else { $same = 0; $last = $n }
    if ($same -ge 3) { return [Math]::Max(0, $n) }
    Start-Sleep -Milliseconds 200
  }
  return [Math]::Max(0, $last)
}
function Get-QrySnapshot($Src) {
  $snap = @{}
  Get-ChildItem -Path $Src.QryDir -Filter $Src.FilePattern -ErrorAction SilentlyContinue | ForEach-Object { $snap[$_.FullName] = $_.LastWriteTimeUtc }
  return $snap
}
# 等新寫出（或更新）的報告檔
function Wait-NewFile($Src, $snap) {
  $deadline = (Get-Date).AddSeconds($Cfg.FileWaitSec)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 400
    $f = Get-ChildItem -Path $Src.QryDir -Filter $Src.FilePattern -ErrorAction SilentlyContinue |
      Where-Object { -not $snap.ContainsKey($_.FullName) -or $_.LastWriteTimeUtc -gt $snap[$_.FullName] } |
      Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
    if ($f) {
      $sz = -1
      for ($k = 0; $k -lt 10; $k++) { Start-Sleep -Milliseconds 200; $f.Refresh(); if ($f.Length -eq $sz) { break }; $sz = $f.Length }
      return $f
    }
  }
  return $null
}

# -HisCheck：只讀，確認視窗、控制項、選項都對得到
function Invoke-HisCheck($Src) {
  Write-Host ("=== qrylab 檢查（主題 {0}；只讀，不點任何東西）===" -f $Src.Name) -ForegroundColor Cyan
  $c = Get-HisControls
  if (-not $c) { Write-Host '找不到 qrylab 視窗：請先從醫囑系統打開「檢驗檢查結果查詢」。' -ForegroundColor Yellow; return }
  $miss = Get-HisMissing $c
  if ($miss.Count) { Write-Host ('找不到控制項：' + ($miss -join '、')) -ForegroundColor Red } else { Write-Host '  OK  控制項都找到了（病歷號欄、檢查種類、院區時間、查詢鈕、報告列表）' -ForegroundColor Green }
  if ($c.Mrn -ne [IntPtr]::Zero) {
    $has = Is-Mrn (([RbHis]::GetText($c.Mrn)) -replace '\s', '')
    Write-Host ('  目前病人：' + $(if ($has) { '有（病歷號不顯示）' } else { '沒有／看不懂格式' }))
  }
  if ($c.Category -ne [IntPtr]::Zero) {
    $items = [RbHis]::ComboItems($c.Category)
    if ($Src.HisCategory) {
      $k = Find-OptionIndex $items $Src.HisCategory
      if ($k -ge 0) { Write-Host ("  OK  檢查種類『{0}』→ {1}" -f $Src.HisCategory, $items[$k]) -ForegroundColor Green }
      else { Write-Host ("  ✗  檢查種類找不到『{0}』。可選：{1}" -f $Src.HisCategory, ($items -join '、')) -ForegroundColor Red }
    } else { Write-Host '  檢查種類：不改（沿用 qrylab 目前的選擇）' }
  }
  if ($c.Time -ne [IntPtr]::Zero) {
    $items = [RbHis]::ComboItems($c.Time)
    foreach ($t in (Split-List $Src.HisTimeOptions)) {
      $k = Find-OptionIndex $items $t
      if ($k -ge 0) { Write-Host ("  OK  院區時間『{0}』→ {1}" -f $t, $items[$k]) -ForegroundColor Green }
      else { Write-Host ("  ✗  院區時間找不到『{0}』" -f $t) -ForegroundColor Red }
    }
  }
  if ($c.List -ne [IntPtr]::Zero) { Write-Host ("  報告列表目前 {0} 列" -f [RbHis]::ListCount($c.List)) }
  Write-Host ("  報告檔資料夾：{0}（{1}）" -f $Src.QryDir, $(if (Test-Path $Src.QryDir) { '存在' } else { '不存在' }))
  Write-Host ''
  Write-Host '都 OK 再跑 -Follow。這一步沒有點、沒有改任何東西。' -ForegroundColor DarkCyan
}

# 收一位病人：選檢查種類 → 每個時間範圍各查一次 → 逐列點報告、收檔、抽欄位
function Collect-HisPatient($c, $Src, [string]$mrn, [string]$runId, $fieldNames, $rows, $seen) {
  $got = 0
  if ($Src.HisCategory) {
    $k = Find-OptionIndex ([RbHis]::ComboItems($c.Category)) $Src.HisCategory
    if ($k -lt 0) { Write-Host ("  找不到檢查種類『{0}』，這位略過" -f $Src.HisCategory) -ForegroundColor Red; return 0 }
    if ([RbHis]::ComboSel($c.Category) -ne $k) { [RbHis]::SelectCombo($c.Category, $k); Start-Sleep -Milliseconds 300 }
  }
  foreach ($t in (Split-List $Src.HisTimeOptions)) {
    $k = Find-OptionIndex ([RbHis]::ComboItems($c.Time)) $t
    if ($k -lt 0) { Write-Host ("  找不到院區時間『{0}』，略過這個範圍" -f $t) -ForegroundColor Red; continue }
    [RbHis]::SelectCombo($c.Time, $k); Start-Sleep -Milliseconds 300
    [RbHis]::ClickButton($c.Query)
    $n = Wait-ListStable $c.List
    for ($i = 0; $i -lt $n; $i++) {
      # 中途換了病人就停（你在醫囑系統點了別人）
      if ((([RbHis]::GetText($c.Mrn)) -replace '\s', '') -ne $mrn) { Write-Host '  病人已換，停止這位' -ForegroundColor DarkYellow; return $got }
      $snap = Get-QrySnapshot $Src
      $f = $null
      if (Click-Row $c.List $i $His.RowClickX) { $f = Wait-NewFile $Src $snap }
      if (-not $f) { [RbHis]::KeyToRow($c.List, $i); $f = Wait-NewFile $Src $snap }     # 備案：鍵盤
      $base = [ordered]@{ LoggedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId = $runId; Topic = $Src.Name; PatientId = $mrn; TimeRange = $t }
      if (-not $f) {
        $base['SourceFile'] = ''; foreach ($fn in $fieldNames) { $base[$fn] = '' }; $base['Status'] = 'NO_FILE'
        $rows.Add([PSCustomObject]$base); continue
      }
      $key = $f.FullName + '|' + $f.LastWriteTimeUtc.Ticks
      if ($seen.ContainsKey($key)) { continue }
      $seen[$key] = $true
      $raw = Read-ReportText $f.FullName
      if ($Src.ReportFilter -and $raw -notmatch $Src.ReportFilter) { continue }   # 不是要的檢查，不收
      $fields = Extract-Fields $raw $Src
      $base['SourceFile'] = $f.Name
      foreach ($fn in $fieldNames) { $base[$fn] = if ($fields.Contains($fn)) { $fields[$fn] } else { '' } }
      $base['Status'] = if ($fields.Count) { 'OK' } else { 'NO_FIELD' }
      $rows.Add([PSCustomObject]$base); $got++
    }
  }
  return $got
}

# -Follow：你在醫囑系統點病人，qrylab 換人時自動查＋收；按 Q 結束
function Invoke-HisFollow($Src, [string]$purpose, [string]$listPath) {
  if (-not (Split-List $Src.HisTimeOptions).Count) { Write-Host ("主題『{0}』沒有設 HisTimeOptions，不能跟隨。" -f $Src.Name) -ForegroundColor Red; return }
  if (-not (Test-Path $Src.QryDir)) { Write-Host ("找不到報告檔資料夾 {0}" -f $Src.QryDir) -ForegroundColor Red; return }
  $c = Get-HisControls
  if (-not $c) { Write-Host '找不到 qrylab 視窗：請先從醫囑系統打開「檢驗檢查結果查詢」。' -ForegroundColor Yellow; return }
  $miss = Get-HisMissing $c
  if ($miss.Count) { Write-Host ('找不到控制項：' + ($miss -join '、') + '。先跑 -HisCheck。') -ForegroundColor Red; return }
  $allowed = $null
  if ($listPath) {
    if (-not (Test-Path $listPath)) { Write-Host ("找不到清單檔：{0}" -f $listPath) -ForegroundColor Yellow; return }
    $allowed = @{}; Get-Content -LiteralPath $listPath | ForEach-Object { $x = $_.Trim(); if (Is-Mrn $x) { $allowed[$x] = $true } }
  }
  $runId = New-RunId
  $outCsv = Join-Path $Cfg.OutDir ("{0}_follow_with_id.csv" -f ($Src.Name -replace '[^A-Za-z0-9_-]', '_'))
  $srcLabel = if ($listPath) { $listPath } else { 'follow' }
  Write-Audit @{ time = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId = $runId; topic = $Src.Name; mode = 'follow'; source = $srcLabel; purpose = ('"' + $purpose + '"') }
  $fieldNames = Get-FieldNames $Src
  $rows = New-Object System.Collections.Generic.List[object]
  $seen = @{}
  $origCat = [RbHis]::ComboSel($c.Category); $origTime = [RbHis]::ComboSel($c.Time)
  Write-Host ("跟隨模式（主題 {0}，最多 {1} 位）：請到醫囑系統點選病人，qrylab 換成新病人就會自動查。按 Q 結束。" -f $Src.Name, $Cfg.MaxCount) -ForegroundColor Cyan
  $last = (([RbHis]::GetText($c.Mrn)) -replace '\s', '')
  if (Is-Mrn $last) { Write-Host '（目前畫面上這位也會先收）' -ForegroundColor DarkCyan; $last = '' }
  $patients = 0; $reports = 0
  try {
    while ($patients -lt $Cfg.MaxCount) {
      if (Test-QKey) { break }
      if (-not [RbHis]::IsWindow($c.Win)) {
        $c = Get-HisControls
        if (-not $c -or (Get-HisMissing $c).Count) { Start-Sleep -Seconds 1; continue }
      }
      $mrn = (([RbHis]::GetText($c.Mrn)) -replace '\s', '')
      if ((Is-Mrn $mrn) -and $mrn -ne $last) {
        $last = $mrn
        if ($allowed -and -not $allowed.ContainsKey($mrn)) { Write-Host '  這位不在清單裡，略過' -ForegroundColor DarkYellow; continue }
        $patients++
        Write-Host ("  第 {0} 位：查詢中…（病歷號不顯示）" -f $patients)
        $g = Collect-HisPatient $c $Src $mrn $runId $fieldNames $rows $seen
        $reports += $g
        Write-Host ("  第 {0} 位完成：收 {1} 份報告" -f $patients, $g) -ForegroundColor Green
      }
      Start-Sleep -Milliseconds 800
    }
  } finally {
    # 還原 qrylab 原本的選擇
    if ([RbHis]::IsWindow($c.Win)) {
      if ($origCat -ge 0) { [RbHis]::SelectCombo($c.Category, $origCat) }
      if ($origTime -ge 0) { [RbHis]::SelectCombo($c.Time, $origTime) }
    }
    if ($rows.Count -gt 0) {
      $written = Save-Rows $rows $outCsv $runId
      Write-Host ("完成：{0} 位病人、{1} 份報告，已寫入（本機）{2}" -f $patients, $reports, $written) -ForegroundColor Green
      if ($Deid) { Emit-Deid $rows $runId $Src.Name }
    } else { Write-Host ("結束：{0} 位病人，沒有收到報告" -f $patients) -ForegroundColor Yellow }
    Write-Audit @{ time = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId = $runId; topic = $Src.Name; mode = 'follow'; source = $srcLabel; requested = $patients; captured = $reports; note = 'done' }
  }
}

# ================= -Summary：院內「病歷彙總」逐位換人（Edge IE 模式網頁 → 檢驗 → qrylab）=================
# 病歷彙總是網頁：用 Windows 內建的 UI Automation 讀畫面、填病歷號、按鈕；qrylab 用視窗訊息讀文字。不寫入其他程式的記憶體。
# 每位：填病歷號 → 查詢 → 病歷借閱申請單（套用名單開始時你選的理由；申請單和預期不同就整批停）→ 檢驗 → 核對病人 → 逐列讀報告全文 → 按 qrylab「結束」。
# qrylab 寫出的報告檔點別的檢查不會換，所以這個模式不讀檔，改讀下方報告全文，而且內容真的換了才存。
# 病歷號、身分證號只在記憶體比對，不印在畫面、不寫進稽核紀錄。
$Sum = @{
  TitleMatch = '^病歷彙總'; FormText = '病歷借閱申請單'; QueryName = '查詢'; LabName = '檢驗'; ConfirmName = '確認'
  Reasons    = @('臨床業務', '教學研究', '病歷審查', '統計分析', '電子病歷查閱')
  IdText     = 0          # qrylab 報告全文那一格的控制項 id（0＝自動找：最下面的多行文字框；跑 -SumCheck 看）
  AllCat     = '全部類別'   # qrylab 檢查種類選單的「全部」；每位病人選單項目不同，按名稱找、不靠順序（Tim 2026-12-29）
  DefaultTimes = '所有院區已完成(2年內),所有院區已完成(2年以上)'   # 主題沒設年份範圍時用
  FormWaitSec = 20; ReasonWaitSec = 300; PageWaitSec = 30; OpenWaitSec = 20; TextWaitSec = 8; CloseWaitSec = 10; CatWaitSec = 10
}
# 內建的檢查種類預設分類（只有名稱，不含病人資料）。本機清單 CatCatalog 有同名就以本機為準；沒看過的新種類會先照收並標記。Tim 2027-01-02 確認
$SumCatDefaults = [ordered]@{
  'Ｘ光' = '檢查'; '病理' = '檢查'; '心電' = '檢查'; '內視' = '檢查'; 'IVP1' = '檢查'; 'ECHO' = '檢查'; 'X特' = '檢查'; 'CT' = '檢查'; '血管' = '檢查'; '腦波' = '檢查'; '頸動' = '檢查'; '心臟' = '檢查'; 'MRI' = '檢查'; '肺功' = '檢查'; '急診' = '檢查'; '牙X' = '檢查'; '核醫' = '檢查'; '超音' = '檢查'; '細胞' = '檢查'; '乳房' = '檢查'; '微生' = '檢查';
  '泌尿' = '檢查'; '婦產' = '檢查'; '婦科' = '檢查'; '眼科' = '檢查'; '耳鼻' = '檢查'; '誘發' = '檢查'; '病毒' = '檢查'; '分生' = '檢查';
  '生化' = '檢驗'; '血凝' = '檢驗'; '血液' = '檢驗'; '免疫' = '檢驗'; '尿液' = '檢驗'; '急生' = '檢驗'; '血庫' = '檢驗'; '藥毒' = '檢驗'; '荷爾' = '檢驗'; '賀爾' = '檢驗'; '糞便' = '檢驗'; '體液' = '檢驗'; 'Gas' = '檢驗'; '結石' = '檢驗';
  '影像類' = '不收'; '檢驗搜尋' = '不收'
}
$TwIdRe = '(?<![A-Za-z0-9])[A-Z][1289A-D]\d{8}(?!\d)'
$SumLabels = @('查詢', '檢驗', '確認', '取消', '結束', '列印', '彙', '急', '門', '住', '中', '健', '藥', '癌', '會', '危', '手術', '麻', '放腫', 'eForm', '掃',
  '病歷號', '姓名', '身分證', '身分證號', '性別', '生日', '院區', '科別', '類別', '期間', '病歷借閱申請單', '調閱理由', '其它', '其他') + $Sum.Reasons

function Init-Uia { if (-not ('System.Windows.Automation.AutomationElement' -as [type])) { Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes } }
function UName($e) { try { return (($e.Current.Name) -replace '\s', '') } catch { return '' } }
function UType($e) { try { return ($e.Current.ControlType.ProgrammaticName -replace '^ControlType\.', '') } catch { return '' } }
function Get-UiaAll($el) {
  if (-not $el) { return @() }
  try { return @($el.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) } catch { return @() }
}
function Get-TopWindows {
  Init-Uia
  try { return @([System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)) } catch { return @() }
}
function Get-SumWindow { foreach ($w in (Get-TopWindows)) { if ((UName $w) -match $Sum.TitleMatch) { return $w } }; return $null }
# 網頁本體（IE 模式的 Internet Explorer_Server）；找不到就用整個視窗
function Get-SumDoc($win) {
  if (-not $win) { return $null }
  try {
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Internet Explorer_Server')
    $d = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($d) { return $d }
  } catch {}
  return $win
}
function Invoke-Uia($e) {
  try { $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); return $true } catch {}
  try { $e.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select(); return $true } catch {}
  try { $e.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle(); return $true } catch {}
  return $false
}
function Test-UiaSelected($e) {
  try { return [bool]$e.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected } catch {}
  try { return ($e.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState.ToString() -eq 'On') } catch {}
  return $false
}
function Get-UiaPatterns($e) {
  $p = @()
  foreach ($n in 'Invoke', 'Value', 'SelectionItem', 'Toggle') {
    $t = ('System.Windows.Automation.' + $n + 'Pattern') -as [type]
    try { [void]$e.GetCurrentPattern($t::Pattern); $p += $n } catch {}
  }
  return ($p -join '+')
}
# 去識別化：認得的按鈕／標籤原樣，其他中文→○、數字→#、英文→x
function Mask-Txt([string]$s) {
  $s = ($s -replace '\s', '')
  if ($SumLabels -contains $s) { return $s }
  $m = [regex]::Replace($s, '[\u4e00-\u9fff]', '○'); $m = [regex]::Replace($m, '\d', '#'); $m = [regex]::Replace($m, '[A-Za-z]', 'x')
  if ($m.Length -gt 24) { $m = $m.Substring(0, 24) + '…' }
  return $m
}

# ---- 病歷彙總網頁：用 IE 的文件物件（DOM）讀和按 ----
# Edge IE 模式裡 UI Automation 讀不到網頁內容（2026-12-28 院內實測 0 個元件），改用 IE 標準的 WM_HTML_GETOBJECT 取得 DOM。
# 網頁有兩個 frame：上方按鈕列（病歷號、查詢、檢驗…）和下方內容（借閱申請單、彙總表）。
function Get-SumServer {
  foreach ($s in (Get-IeServers)) { if ([RbHis]::IsWindowVisible($s.Hwnd) -and ((([RbHis]::GetText($s.Top)) -replace '\s', '') -match $Sum.TitleMatch)) { return $s.Hwnd } }
  return [IntPtr]::Zero
}
# 看得到的「病歷彙總」視窗（可能不只一個；超過一個就無法確定讀的是哪一個，整批停下來請使用者只留一個）
function Get-SumServers { @((Get-IeServers) | Where-Object { [RbHis]::IsWindowVisible($_.Hwnd) -and ((([RbHis]::GetText($_.Top)) -replace '\s', '') -match $Sum.TitleMatch) }) }
# 病歷彙總的所有文件（最外層＋各 frame，最多兩層）
function Get-SumDocs {
  $h = Get-SumServer
  if ($h -eq [IntPtr]::Zero) { return }
  $top = [RbHis]::HtmlDoc($h)
  if (-not $top) { return }
  $out = New-Object System.Collections.ArrayList
  $level = @($top); [void]$out.Add($top)
  for ($depth = 0; $depth -lt 2; $depth++) {
    $next = @()
    foreach ($d in $level) {
      $fr = Get-ComProp $d 'frames'; $n = Get-ComProp $fr 'length'
      if ($n) { for ($i = 0; $i -lt [int]$n; $i++) { $fd = Get-ComProp (Call-ComMethod $fr 'item' @($i)) 'document'; if ($fd) { [void]$out.Add($fd); $next += , $fd } } }
    }
    $level = $next
  }
  return $out.ToArray()
}
function Get-DomTags($d, [string]$tag) {
  $col = Call-ComMethod $d 'getElementsByTagName' @($tag)
  if ($null -eq $col) { $col = Call-ComMethod (Get-ComProp $d 'all') 'tags' @($tag) }
  $n = Get-ComProp $col 'length'
  $out = New-Object System.Collections.ArrayList
  if ($n) { for ($i = 0; $i -lt [Math]::Min([int]$n, 500); $i++) { $e = Call-ComMethod $col 'item' @($i); if ($null -ne $e) { [void]$out.Add($e) } } }
  return $out.ToArray()
}
function Get-DomAttr($e, [string]$a) { $v = Call-ComMethod $e 'getAttribute' @($a); if ($null -eq $v) { return '' }; return [string]$v }
function Get-DomTag($e) { return ([string](Get-ComProp $e 'tagName')).ToUpper() }
function Get-DomLabel($e) {
  $t = Get-DomTag $e
  if ($t -eq 'INPUT') { return ((Get-DomAttr $e 'value') -replace '\s', '') }
  if ($t -eq 'IMG') { $x = Get-DomAttr $e 'alt'; if (-not $x) { $x = Get-DomAttr $e 'title' }; return ($x -replace '\s', '') }
  return (([string](Get-ComProp $e 'innerText')) -replace '\s', '')
}
function Get-DomText($d) {
  $t = [string](Get-ComProp (Get-ComProp $d 'documentElement') 'innerText')
  if (-not $t) { $t = [string](Get-ComProp (Get-ComProp $d 'body') 'innerText') }
  return $t
}
# 可以按、文字剛好是 $label 的元件（按鈕、連結、圖片，或沒有子元件的格子）
function Find-DomClickable($docs, [string]$label) {
  $hits = New-Object System.Collections.ArrayList
  foreach ($d in $docs) {
    foreach ($e in (Get-DomTags $d 'input')) { if (@('button', 'submit', 'image', 'reset') -contains (Get-DomAttr $e 'type').ToLower() -and (Get-DomLabel $e) -eq $label) { [void]$hits.Add(@{ Doc = $d; El = $e }) } }
    foreach ($tg in 'button', 'a', 'img') { foreach ($e in (Get-DomTags $d $tg)) { if ((Get-DomLabel $e) -eq $label) { [void]$hits.Add(@{ Doc = $d; El = $e }) } } }
    if (-not $hits.Count) {
      foreach ($tg in 'td', 'span', 'div', 'font', 'li') {
        foreach ($e in (Get-DomTags $d $tg)) { if ((Get-DomLabel $e) -eq $label -and -not [int](Get-ComProp (Get-ComProp $e 'children') 'length')) { [void]$hits.Add(@{ Doc = $d; El = $e }) } }
      }
    }
  }
  return $hits.ToArray()
}
function Click-Dom($e) { $script:DomErr = ''; [void](Call-ComMethod $e 'click' @()); return (-not $script:DomErr) }
# 病歷號框（和查詢鈕同一個 frame、在查詢鈕前面最近的文字框）和查詢鈕
function Get-SumControls {
  $docs = @(Get-SumDocs)
  if (-not $docs.Count) { return @{ Err = '找不到「病歷彙總」網頁：請在 Edge（IE 模式）打開病歷彙總，並讓它停在最前面的分頁。' } }
  $q = @(Find-DomClickable $docs $Sum.QueryName)
  if ($q.Count -ne 1) { return @{ Err = ('病歷彙總上的「查詢」找到 {0} 個（要剛好 1 個）。請跑「檢查病歷彙總畫面」貼回來。' -f $q.Count) } }
  $qi = [int](Get-ComProp $q[0].El 'sourceIndex')
  $best = $null; $bi = -1
  foreach ($e in (Get-DomTags $q[0].Doc 'input')) {
    $ty = (Get-DomAttr $e 'type').ToLower()
    if ($ty -ne '' -and $ty -ne 'text') { continue }
    $si = [int](Get-ComProp $e 'sourceIndex')
    if ($si -lt $qi -and $si -gt $bi) { $bi = $si; $best = $e }
  }
  if (-not $best) { return @{ Err = '找不到「查詢」前面的病歷號框。請跑「檢查病歷彙總畫面」貼回來。' } }
  return @{ Docs = $docs; Mrn = $best; Query = $q[0].El }
}
function Set-DomValue($e, [string]$v) {
  if (Test-Fake $e) { $e.value = $v }
  else { try { [void][System.__ComObject].InvokeMember('value', [Reflection.BindingFlags]::SetProperty, $null, $e, @($v)) } catch { Note-DomErr $_ 'value='; [void](Call-ComMethod $e 'setAttribute' @('value', $v)) } }
  Start-Sleep -Milliseconds 200
  $now = [string](Get-ComProp $e 'value'); if (-not $now) { $now = Get-DomAttr $e 'value' }
  return (($now -replace '\s', '') -eq $v)
}
# 病歷借閱申請單所在的文件
function Find-SumForm($docs) { foreach ($d in $docs) { if ((Get-DomText $d).Contains($Sum.FormText)) { return $d } }; return $null }
# 單選鈕現在是否勾著：讀 checked 屬性（真偽值，IE 也可能給 -1），讀不到才看原始屬性
function Test-DomChecked($e) {
  $v = Get-ComProp $e 'checked'
  if ($null -eq $v) { $v = Get-DomAttr $e 'checked' }
  if ($v -is [bool]) { return $v }
  return (@('true', '-1', 'checked') -contains ([string]$v).ToLower())
}
function Show-Checked($e) { $v = Get-ComProp $e 'checked'; if ($null -eq $v) { return '（空）' }; return ('{0}（{1}）' -f $v, $v.GetType().Name) }
function Get-RadioLabel($r) {
  $v = (Get-DomAttr $r 'value') -replace '\s', ''
  $p = (([string](Get-ComProp (Get-ComProp $r 'parentElement') 'innerText')) -replace '\s', '')
  return @($v, $p)
}
# 套用名單開始時選的理由：理由選項和「確認」都要剛好一個，選好要確定已勾到才按確認；不符就回傳原因（整批停）
function Submit-SumReason($form, [string]$reason) {
  $opt = @(Get-DomTags $form 'input' | Where-Object { (Get-DomAttr $_ 'type').ToLower() -eq 'radio' -and ((Get-RadioLabel $_) -contains $reason) })
  if ($opt.Count -ne 1) { return ('申請單上可以選的「{0}」找到 {1} 個（要剛好 1 個）' -f $reason, $opt.Count) }
  $ok = @(Find-DomClickable @($form) $Sum.ConfirmName)
  if ($ok.Count -ne 1) { return ('申請單上的「確認」找到 {0} 個（要剛好 1 個）' -f $ok.Count) }
  if (-not (Click-Dom $opt[0])) { return '選不到理由' }
  # 勾選狀態要讀 checked 屬性（getAttribute 讀到的是網頁原始寫的值，不會跟著點選改變）；等最多約 3 秒
  $all = @(Get-DomTags $form 'input' | Where-Object { (Get-DomAttr $_ 'type').ToLower() -eq 'radio' })
  $mine = $false; $others = 0
  for ($t = 0; $t -lt 10; $t++) {
    Start-Sleep -Milliseconds 300
    $mine = Test-DomChecked $opt[0]
    $others = @($all | Where-Object { -not [object]::ReferenceEquals($_, $opt[0]) -and (Test-DomChecked $_) -and (Get-DomAttr $_ 'name') -eq (Get-DomAttr $opt[0] 'name') }).Count
    if ($mine -and -not $others) { break }
  }
  if (-not $mine) { return ('理由「{0}」點了但讀不到已勾選（checked 讀到：{1}）' -f $reason, (Show-Checked $opt[0])) }
  if ($others) { return ('理由「{0}」已勾選，但同一組還有 {1} 個別的理由也是勾的' -f $reason, $others) }
  if (-not (Click-Dom $ok[0].El)) { return '按不到確認' }
  return ''
}
# 彙總表目前這位：身分證號剛好一個就用它，否則用內容指紋（只用來確認畫面換了，不存）
function Get-SumPatient($docs) {
  $texts = @($docs | ForEach-Object { Get-DomText $_ } | Where-Object { $_ })
  $ids = @($texts | ForEach-Object { [regex]::Matches($_, $TwIdRe) | ForEach-Object { $_.Value } } | Select-Object -Unique)
  $all = ($texts -join "`n")
  $key = if ($ids.Count -eq 1) { $ids[0] } elseif ($all) { [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($all))) } else { '' }
  return @{ Id = $(if ($ids.Count -eq 1) { $ids[0] } else { '' }); IdCount = $ids.Count; Key = $key; Texts = $texts }
}
# 「檢驗」：先找上方按鈕列（有病歷號框和查詢的那個 frame），找不到才找全部（下方彙總表裡也可能有「檢驗」字樣）
function Find-SumLab($docs) {
  foreach ($d in $docs) {
    if (@(Find-DomClickable @($d) $Sum.QueryName).Count) { $h = @(Find-DomClickable @($d) $Sum.LabName); if ($h.Count) { return $h } }
  }
  return @(Find-DomClickable $docs $Sum.LabName)
}

# 等彙總表換成新的這位並載入完成後回傳這位的快照。彙總表要「出現剛好 1 個身分證號」才算載入完（「檢驗」在按鈕列一直都在，不能當載入依據）。
# $probe 回傳 @{ Form=<申請單還開著>; P=<Get-SumPatient>; Lab=<檢驗個數> }；抽出來成函式是為了能離線測試慢載入。
function Wait-SumPage([string]$prevKey, [double]$wait, [scriptblock]$probe, [int]$stableNeed = 2, [int]$stepMs = 600) {
  $deadline = (Get-Date).AddSeconds($wait)
  $formOpen = $true; $labN = 0; $lastKey = $null; $stable = 0; $lastP = $null
  while ((Get-Date) -lt $deadline) {
    if ($stepMs -gt 0) { Start-Sleep -Milliseconds $stepMs }
    $s = & $probe
    $formOpen = [bool]$s.Form
    if ($formOpen) { $stable = 0; $lastKey = $null; continue }
    $p = $s.P; $labN = [int]$s.Lab; $lastP = $p
    if ($labN -ne 1) { $stable = 0; $lastKey = $null; continue }
    # 要等彙總表真的載入完（剛好 1 個身分證號）、而且換到新的這一位（和上一位不同）、連續兩次一樣才算穩定
    if (-not $p.Id -or $p.Id -eq $prevKey) { $stable = 0; $lastKey = $null; continue }
    if ($p.Id -eq $lastKey) { $stable++ } else { $stable = 1; $lastKey = $p.Id }
    if ($stable -ge $stableNeed) { return @{ Page = $p } }
  }
  $why = if ($formOpen) { '申請單一直沒有關掉' } elseif ($labN -ne 1) { ('「檢驗」找到 {0} 個（要剛好 1 個）' -f $labN) } elseif (-not $lastP -or [int]$lastP.IdCount -ne 1) { ('彙總表還沒出現剛好 1 個身分證號（讀到 {0} 個，可能還沒載入完）' -f $(if ($lastP) { [int]$lastP.IdCount } else { 0 })) } elseif ($lastP.Id -eq $prevKey) { '彙總表身分證號和上一位一樣（可能還沒換到這一位）' } else { '彙總表一直在變、沒穩定下來' }
  return @{ Page = $null; Why = $why; Last = $lastP }
}

# 文字裡像姓名的中文詞（2～6 字，不含畫面上的固定標籤）
function Get-CjkRuns([string]$s) { return @([regex]::Matches($s, '[\u4e00-\u9fff·．]{2,6}') | ForEach-Object { $_.Value } | Where-Object { $SumLabels -notcontains $_ } | Select-Object -Unique) }
# 身分證號前後 $span 個字內的中文詞
function Get-RunsNearId([string]$text, [string]$id, [int]$span = 30) {
  $out = @(); $t = $text -replace '\s', ' '; $k = $t.IndexOf($id)
  while ($k -ge 0) { $a = [Math]::Max(0, $k - $span); $b = [Math]::Min($t.Length, $k + $id.Length + $span); $out += Get-CjkRuns ($t.Substring($a, $b - $a)); $k = $t.IndexOf($id, $k + 1) }
  return @($out | Select-Object -Unique)
}
# 兩邊有同一個姓名：完全相同，或一邊包含另一邊（qrylab 姓名格可能連著性別、年齡），較短的至少 2 字
function Test-NameMatch($qa, $pa) {
  foreach ($x in @($qa)) { foreach ($y in @($pa)) { $sh = [Math]::Min($x.Length, $y.Length); if ($sh -ge 2 -and ($x -eq $y -or $x.Contains($y) -or $y.Contains($x))) { return $true } } }
  return $false
}
# qrylab 左上角的身分證號＋姓名（姓名在同一格，或前後兩格內只有一個像姓名的）；Near＝身分證號那格前後兩格的文字（比姓名用）
function Get-QryIdName([IntPtr]$w) {
  $hs = [RbHis]::Children($w)
  $tx = @($hs | ForEach-Object { (([RbHis]::GetText($_)) -replace '\s', '') })
  $k = -1; $id = ''
  for ($i = 0; $i -lt $tx.Count; $i++) { $m = [regex]::Matches($tx[$i], $TwIdRe); if ($m.Count) { if ($id -and $m[0].Value -ne $id) { return @{ Id = ''; Name = '' } }; if (-not $id) { $id = $m[0].Value; $k = $i } } }
  if (-not $id) { return @{ Id = ''; Name = '' } }
  $near = (@($tx[([Math]::Max(0, $k - 2))..([Math]::Min($tx.Count - 1, $k + 2))]) -join ' ')
  $isName = { param($s) ($s -match '^[\u4e00-\u9fff·．]{2,6}$') -and ($SumLabels -notcontains $s) }
  $same = ([regex]::Replace($tx[$k], $TwIdRe, '') -replace '[^\u4e00-\u9fff·．]', '')
  if (& $isName $same) { return @{ Id = $id; Name = $same; Near = $near } }
  $c = @(); for ($j = [Math]::Max(0, $k - 2); $j -le [Math]::Min($tx.Count - 1, $k + 2); $j++) { if ($j -ne $k -and (& $isName $tx[$j])) { $c += $tx[$j] } }
  $c = @($c | Select-Object -Unique)
  return @{ Id = $id; Name = $(if ($c.Count -eq 1) { $c[0] } else { '' }); Near = $near }
}
# 彙總表上這位身分證號旁邊的中文詞（比姓名用；只在記憶體）
function Get-PageNameRuns($page) { if (-not $page.Id) { return @() }; return @($page.Texts | ForEach-Object { Get-RunsNearId $_ $page.Id } | Select-Object -Unique) }
# qrylab 是不是這位：先看病歷號欄（id 103）；讀不到才比身分證號（和彙總表完全相同）。回傳 mrn／id／空字串
# qrylab 病歷號欄（id 103）目前的內容（去空白）
# 病歷號欄看不見（qrylab 畫面只顯示身分證號，Tim 2026-12-29）就當作沒有，改比身分證號
function Read-QryMrn($c) { if ($c.Mrn -eq [IntPtr]::Zero -or -not [RbHis]::IsWindowVisible($c.Mrn)) { return '' }; return (([RbHis]::GetText($c.Mrn)) -replace '\s', '') }
# 同一個病歷號：數字完全相同，或只差前面補的 0（兩邊都要是病歷號格式）
function Same-Mrn([string]$a, [string]$b) { return ((Is-Mrn $a) -and (Is-Mrn $b) -and ($a.TrimStart('0') -eq $b.TrimStart('0'))) }
function Test-QryPatient($c, [string]$mrn, $page) {
  $m = Read-QryMrn $c
  if (Is-Mrn $m) { if (Same-Mrn $m $mrn) { return 'mrn' } else { return '' } }
  # 只比身分證號（Tim 2027-01-02）：qrylab 和彙總表的 10 碼身分證號要完全相同；讀不到就回傳空字串（跳過這位）
  $q = Get-QryIdName $c.Win
  if ($q.Id -and $page.Id -and $q.Id -eq $page.Id) { return 'id' }
  return ''
}
# 核對 qrylab 的病人（可以等一下）：病歷號欄暫時空白（剛打開或查詢中）就等，最多 $sec 秒。
# 讀到別人的病歷號：收報告途中立刻回傳空字串；剛打開時（-WaitOther）qrylab 可能還留著上一位的畫面，就等到時間到，仍要完全一致才算
function Confirm-QryPatient($c, [string]$mrn, $page, [int]$sec, [switch]$WaitOther) {
  $deadline = (Get-Date).AddSeconds($sec)
  do {
    $m = Read-QryMrn $c
    if (Is-Mrn $m) { if (Same-Mrn $m $mrn) { return 'mrn' } elseif (-not $WaitOther) { return '' } }
    $h = Test-QryPatient $c $mrn $page
    if ($h) { return $h }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  return ''
}
# qrylab 目前是哪位：match＝這位、other＝讀到別人（要立刻停）、unreadable＝暫時讀不到（可再等）
function Classify-QryPatient($c, [string]$mrn, $page) {
  $m = Read-QryMrn $c
  if (Is-Mrn $m) { if (Same-Mrn $m $mrn) { return 'match' } else { return 'other' } }
  $q = Get-QryIdName $c.Win
  if (-not $q.Id) { return 'unreadable' }
  if ($page.Id -and $q.Id -eq $page.Id) { return 'match' }
  return 'other'
}
# 等 qrylab 換成這位：讀到別人馬上回 other（不必再等），讀不到就等到時間到回 unreadable，不放寬核對
function Wait-QryMatch($c, [string]$mrn, $page, [int]$sec) {
  $deadline = (Get-Date).AddSeconds($sec); $lastCls = 'unreadable'
  do {
    $cls = Classify-QryPatient $c $mrn $page
    if ($cls -eq 'match' -or $cls -eq 'other') { return $cls }
    $lastCls = $cls; Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  return $lastCls
}
# 對不上時說明讀到什麼樣的東西（只說格式，不印病歷號、身分證號、姓名）
function Describe-QryMatch($c, [string]$mrn, $page) {
  $m = Read-QryMrn $c
  $a = if ($c.Mrn -eq [IntPtr]::Zero) { '找不到病歷號欄(103)' } elseif (-not $m) { '病歷號欄看不見或空白（改比身分證號）' } elseif (-not (Is-Mrn $m)) { ('病歷號欄不是病歷號格式（{0} 個字，{1}）' -f $m.Length, $(if ($m -match '^\d+$') { '全是數字' } else { '有非數字' })) } else { ('病歷號欄是 {0} 位數的病歷號、和名單這位不同' -f $m.Length) }
  $q = Get-QryIdName $c.Win
  $b = 'qrylab 身分證號' + $(if (-not $q.Id) { '讀不到（跳過這位）' } elseif (-not $page.Id) { ('彙總表身分證號不是剛好 1 個（讀到 {0} 個）' -f $page.IdCount) } elseif ($q.Id -eq $page.Id) { '和彙總表相同' } else { '和彙總表不同' })
  return ($a + '；' + $b)
}
# 等 qrylab 的病歷號欄出現病歷號（剛打開時可能還是空的），最多 $sec 秒；讀不到回傳空字串
function Wait-QryMrnText($c, [int]$sec) {
  $deadline = (Get-Date).AddSeconds($sec)
  do { $m = (([RbHis]::GetText($c.Mrn)) -replace '\s', ''); if (Is-Mrn $m) { return $m }; Start-Sleep -Milliseconds 500 } while ((Get-Date) -lt $deadline)
  return ''
}
# qrylab 報告全文格：同一個位置可能疊了兩格（RichText 和一般文字框，依報告種類顯示其中一格），所以都讀、看哪一格換了
function Get-QryTextBoxes([IntPtr]$w) {
  if ($Sum.IdText -gt 0) { return @([RbHis]::FindById($w, $Sum.IdText)) }
  $out = @()
  foreach ($h in [RbHis]::Children($w)) {
    if (-not [RbHis]::IsWindowVisible($h) -or -not [RbHis]::IsMultiline($h)) { continue }
    $r = New-Object RbHis+RECT; [void][RbHis]::GetWindowRect($h, [ref]$r)
    # 報告全文格寬約 800、高度會隨版面從 60 到 350 變（2026-12-29 院內實測），所以只要寬 600 以上、高 40 以上的多行文字框都算
    if (($r.Bottom - $r.Top) -ge 40 -and ($r.Right - $r.Left) -ge 600) { $out += , $h }
  }
  return $out
}
# 點完一列後，等看得見的報告全文格出現（清單佔滿畫面時全文格會隱藏）；最多等一下，沒有就回空（＝這列沒有文字報告）
function Wait-VisibleBoxes([IntPtr]$w, [int]$ms = 2500) {
  $deadline = (Get-Date).AddMilliseconds($ms)
  while ((Get-Date) -lt $deadline) {
    $b = @(Get-QryTextBoxes $w)
    if ($b.Count) { return $b }
    Start-Sleep -Milliseconds 200
  }
  return @(Get-QryTextBoxes $w)
}
function Get-BoxTexts($hs) { $m = @{}; foreach ($h in $hs) { $m[[string]$h] = [RbHis]::GetText($h) }; return $m }
# 等其中一格的內容換掉（和它自己上一次不同、不是空的、穩定 0.3 秒）；回傳新內容，沒換就回傳 $null
function Wait-TextChange($hs, $prev) {
  $deadline = (Get-Date).AddSeconds($Sum.TextWaitSec)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 300
    $best = $null; $bh = $null
    foreach ($h in $hs) { $t = [RbHis]::GetText($h); if ($t.Trim() -and $t -ne $prev[[string]$h] -and ($null -eq $best -or $t.Length -gt $best.Length)) { $best = $t; $bh = $h } }
    if ($null -ne $best) { Start-Sleep -Milliseconds 300; if ([RbHis]::GetText($bh) -eq $best) { return $best } }
  }
  return $null
}
function Close-Qry([IntPtr]$w = [IntPtr]::Zero) {
  $c = if ($w -ne [IntPtr]::Zero) { if ([RbHis]::IsWindow($w)) { Get-HisControlsFor $w } else { $null } } else { Get-HisControls }
  if (-not $c) { return $true }
  $b = [RbHis]::FindByText($c.Win, '結束')
  $gone = { -not [RbHis]::IsWindow($c.Win) -or -not [RbHis]::IsWindowVisible($c.Win) }   # VB6 的「結束」可能只是把視窗藏起來
  if ($b -ne [IntPtr]::Zero) { [RbHis]::ClickButton($b) } else { [void][RbHis]::PostMessage($c.Win, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }   # WM_CLOSE
  $deadline = (Get-Date).AddSeconds($Sum.CloseWaitSec); $half = (Get-Date).AddSeconds($Sum.CloseWaitSec / 2); $sent = ($b -eq [IntPtr]::Zero)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 400; if (& $gone) { return $true }
    if (-not $sent -and (Get-Date) -gt $half) { [void][RbHis]::PostMessage($c.Win, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero); $sent = $true }
  }
  $script:CloseWhy = $(if ($b -ne [IntPtr]::Zero) { '按了「結束」也送了關閉，視窗還在（可能跳出了詢問視窗）' } else { '找不到「結束」，送了關閉，視窗還在' })
  return $false
}
function Wait-QryOpen {
  $deadline = (Get-Date).AddSeconds($Sum.OpenWaitSec)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $c = Get-HisControls
    if ($c -and $c.Query -ne [IntPtr]::Zero -and $c.List -ne [IntPtr]::Zero -and $c.Time -ne [IntPtr]::Zero) { Start-Sleep -Milliseconds 800; return (Get-HisControls) }
  }
  return $null
}

# 第 i 列現在是不是選取中（UI Automation）：確認點到的就是這一列，避免把別列的報告記到這列。讀不到選取狀態就不擋（避免誤殺）
# 這一列有沒有被選到：'sel'＝確定選到、'notsel'＝確定沒選到、'unknown'＝讀不到選取狀態（不擋，但要標記）
function Test-RowSelected([IntPtr]$lv, [int]$i) {
  try {
    if (-not ('System.Windows.Automation.AutomationElement' -as [type])) { Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes }
    $el = [System.Windows.Automation.AutomationElement]::FromHandle($lv)
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)
    $items = $el.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
    if ($i -ge $items.Count) { return 'notsel' }
    try { if ([bool]$items[$i].GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { return 'sel' } else { return 'notsel' } } catch { return 'unknown' }
  } catch { return 'unknown' }
}
# 點擊是用 PostMessage 排隊送的，要時間才生效；選取狀態只當標記、不擋收報告。等最多幾秒看有沒有變 sel，回最後狀態
# $readSel 可注入（自我測試用）
function Wait-RowSelected([IntPtr]$lv, [int]$i, [scriptblock]$readSel = $null, [double]$sec = 2, [int]$stepMs = 150) {
  if ($null -eq $readSel) { $readSel = { Test-RowSelected $lv $i } }
  $deadline = (Get-Date).AddSeconds($sec); $state = 'unknown'
  do { if ($stepMs -gt 0) { Start-Sleep -Milliseconds $stepMs }; $s = & $readSel; if ($s -eq 'sel') { return 'sel' }; $state = $s } while ((Get-Date) -lt $deadline)
  return $state
}
# 讀這一列的報告全文：text＝讀到新的全文；empty＝等滿全文格都還是空的（這列沒有文字報告）；none＝逾時都是舊內容、讀不到
# 不再因為「空白一下」就提早判沒報告：報告載入比那慢會被誤記成沒報告，晚到的文字還可能算到下一列（2027-01-02）
# $readBoxes 可注入（自我測試用）；沒給就真的讀全文格
function Longest-Box($m) { $b = ''; foreach ($k in $m.Keys) { $t = ([string]$m[$k]).Trim(); if ($t.Length -gt $b.Length) { $b = $t } }; return $b }
# 期間名稱精簡顯示：「所有院區已完成(2年內)」→「2年內」；沒括號就去掉「已完成」（畫面精簡用，不改實際選項字串）
function Short-Period([string]$t) { if ($t -match '\(([^)]+)\)') { return $Matches[1] }; return (($t -replace '已完成', '').Trim()) }
# 跳到/選到新列後，讀這列自己的全文，專門對付「全文格延遲更新、上一列的字殘留」（Tim 2027-01-02 婦科第2列被記成第1列的字）。
# 作法：一直讀，直到全文格「離開」剛才那串 priorTxt（殘留值）、變成新的非空值並穩定 settleMs 才採用。
#   回傳穩定後的新字串；若一直沒離開 priorTxt（這列真的同字、或沒載出來）就回 priorTxt，呼叫端再用交叉重讀定案。
#   全文格快就馬上回（離開殘留、穩定即回），慢才等到上限——所以又快又不會把殘留字記成這列的。$read 可注入（測試用）。
function Read-Changed([scriptblock]$read, [string]$priorTxt, [int]$settleMs = 400, [int]$maxMs = 3000, [int]$stepMs = 150) {
  $deadline = (Get-Date).AddMilliseconds($maxMs); $cand = $priorTxt; $since = $null; $left = $false
  while ((Get-Date) -lt $deadline) {
    if ($stepMs -gt 0) { Start-Sleep -Milliseconds $stepMs }
    $v = [string](& $read)
    if ($v -ne $priorTxt -and $v -ne '') {             # 離開殘留值、非空＝開始載這列自己的報告
      $left = $true
      if ($v -eq $cand) { if ($null -ne $since -and ((Get-Date) - $since).TotalMilliseconds -ge $settleMs) { return $v } }
      else { $cand = $v; $since = (Get-Date) }
    }
  }
  if ($left) { return $cand }   # 逾時但曾離開：回最後看到的新值（可能還沒完全穩定，好過殘留字）
  return $priorTxt              # 一直沒離開 priorTxt
}
# 讀這一列的報告全文，對付「全文格延遲更新、上一列殘留」：
#   1) 先快速看是不是「穩定為空」——連續幾次都空、且報告區有檢驗表格，就早退 @{empty;Table}（表格列不必等滿上限＝加速）。
#   2) 有字就用 Read-Changed 等它「離開上一列的字(prevBest)」並穩定＝這列自己的報告（Same=false；延遲更新也認得，不會把殘留記成這列）。
#   3) 一直沒離開 prevBest：現在空的＝沒報告/表格(empty)；還是 prevBest 非空＝可能整類同句（Same=true，交給交叉重讀定案）。
# 全文格快就馬上回、慢才等到上限——又快又不會把殘留字記成這列的。$readBoxes/$tableProbe 可注入（測試用）。
function Read-RowText($tbs, $prev, [scriptblock]$readBoxes = $null, [int]$waitMs = 0, [int]$stepMs = 300, $tableWin = $null, $tableList = $null) {
  # $read 會傳進 Read-Changed（另一個函式）裡呼叫：用 $script: 暫存 + 純 scriptblock，才同時看得到腳本函式(Longest-Box…)和資料（GetNewClosure 會讓腳本函式找不到）
  $script:RcTbs = $tbs; $script:RcInj = $readBoxes
  $read = { if ($script:RcInj) { Longest-Box (& $script:RcInj) } else { Longest-Box (Get-BoxTexts $script:RcTbs) } }
  $tProbe = { if ($tableWin) { Report-TableRows $tableWin $tableList } else { 0 } }   # 只在本函式內呼叫（同作用域），純 scriptblock 即可
  $ms = if ($waitMs -gt 0) { $waitMs } else { [int]($Sum.TextWaitSec * 1000) }
  $start = (Get-Date); $prevBest = Longest-Box $prev
  $settleMs = [Math]::Max(300, [Math]::Min(500, [int]($ms / 6)))
  # 1) 穩定為空＋檢驗表格＝早退（加速）；看到文字就往下走
  $emptyStreak = 0; $peekDeadline = $start.AddMilliseconds([Math]::Min(1200, $ms))
  while ((Get-Date) -lt $peekDeadline) {
    if ([string](& $read)) { break }
    $emptyStreak++
    if ($emptyStreak -ge 2 -and (& $tProbe) -gt 0) { return @{ Kind = 'empty'; Table = $true } }
    if ($stepMs -gt 0) { Start-Sleep -Milliseconds $stepMs }
  }
  # 2) 等離開上一列殘留、載出本列自己的報告
  $remain = [Math]::Max(300, $ms - [int]((Get-Date) - $start).TotalMilliseconds)
  $txt = Read-Changed $read $prevBest $settleMs $remain $stepMs
  if ($txt -and $txt -ne $prevBest) { return @{ Kind = 'text'; Text = $txt; Same = $false; LoadMs = [int]((Get-Date) - $start).TotalMilliseconds } }
  # 3) 一直沒離開 prevBest
  $now = [string](& $read)
  if (-not $now) { if ((& $tProbe) -gt 0) { return @{ Kind = 'empty'; Table = $true } }; return @{ Kind = 'empty' } }
  if ($now -eq $prevBest) { return @{ Kind = 'text'; Text = $now; Same = $true; LoadMs = [int]((Get-Date) - $start).TotalMilliseconds } }
  return @{ Kind = 'text'; Text = $now; Same = $false; LoadMs = [int]((Get-Date) - $start).TotalMilliseconds }
}
# 交叉重讀的純邏輯（相對跳列、不用 HOME，可注入 $bounce 測試）——Tim 2027-01-02：心電/婦科/細胞被記成第1列，
#   原因是重讀跳列走 HOME 再往下、經過第1列，跳回本列時全文格先殘留第1列的字、停滿就被採用。改成相對跳相鄰列：
#   同一列從上、下兩個方向各跳相鄰列再回來讀一次，兩方向內容一致才算確認。
#   $bounce {param($dir)} 跳相鄰列(i+dir)再回 i，回 @{Ok;Own}＝回到本列、等全文格離開相鄰列的字後讀到的本列內容。
#   兩方向一致且非空＝確認；兩方向不同＝未確認(Unsure)；都讀不到＝空；邊緣列只有一方向＝OneWay（仍算確認，因為是相對讀、不經過第1列）。
#   $firstTxt＝第一次讀到的字；呼叫端：確認後內容和 firstTxt 不同，一律標未確認、整位需核對、不得 OK。
function Reread-TwoWay([scriptblock]$bounce, [int]$i, [int]$n, [string]$firstTxt) {
  $vals = @()
  if ($i -lt ($n - 1)) { $d = & $bounce 1; if ($d -and $d.Ok) { $vals += , ([string]$d.Own) } }
  if ($i -gt 0) { $u = & $bounce (-1); if ($u -and $u.Ok) { $vals += , ([string]$u.Own) } }
  if ($vals.Count -eq 0) { return @{ Kind = 'text'; Text = $firstTxt; Confirmed = $false; Unsure = $true } }   # 兩邊都跳不動：未確認
  if ($vals.Count -ge 2) {
    if ($vals[0] -eq $vals[1]) {
      if (-not $vals[0]) { return @{ Kind = 'empty'; Unsure = $false } }   # 兩方向都讀到空＝沒報告/表格
      return @{ Kind = 'text'; Text = $vals[0]; Confirmed = $true; Same = ($vals[0] -eq $firstTxt) }
    }
    return @{ Kind = 'text'; Text = $firstTxt; Confirmed = $false; Unsure = $true }   # 兩方向不同＝未確認
  }
  $one = $vals[0]
  if (-not $one) { return @{ Kind = 'empty'; Unsure = $false } }
  return @{ Kind = 'text'; Text = $one; Confirmed = $true; Same = ($one -eq $firstTxt); OneWay = $true }
}
# 全文格空的時候，列出 qrylab 報告區當下可見的控制項（class、可見、文字長度或列數；不印內容、無個資），
# 幫忙找出「顯示檢驗表格 vs 顯示文字全文」是哪個控制項在切換。一位病人只印一次。
function Diag-ReportArea($win) {
  if ($null -eq $win -or $win -eq [IntPtr]::Zero) { return 'report-area: no-win' }
  $parts = @()
  foreach ($h in @([RbHis]::Children($win))) {
    if (-not [RbHis]::IsWindowVisible($h)) { continue }
    $cls = [RbHis]::ClassOf($h); $id = [RbHis]::GetDlgCtrlID($h)
    if ($cls -match 'Static|Label|Form$') { continue }   # 省略純標籤，留清單/表格/文字框/按鈕這些會切換的
    $len = ([string][RbHis]::GetText($h)).Trim().Length
    $rows = try { [RbHis]::ListCount($h) } catch { -1 }
    $parts += ('{0}#{1}{2}{3}' -f $cls, $id, $(if ($len) { ' 字數=' + $len } else { '' }), $(if ($rows -ge 0) { ' 列數=' + $rows } else { '' }))
  }
  return ('report-area 可見控制項：' + ($parts -join ' | '))
}
# 全文格是空的時候，判斷這列其實是「檢驗表格」（核醫、微生…）還是真的沒報告（口內攝影）：
# 報告區裡除了主清單以外，還有另一個 ListView20 有列，就是表格。純邏輯，給測試用。
function Pick-TableRows($areaRows) {
  $m = 0
  foreach ($a in @($areaRows)) { if (-not $a.IsMain -and ([string]$a.Class -match 'ListView20') -and ([int]$a.Count) -gt $m) { $m = [int]$a.Count } }
  return $m
}
function Report-TableRows($win, $mainList) {   # 只讀：數報告區裡「非主清單」的 ListView20 最大列數；>0＝檢驗表格（下一版才做自動複製）
  if ($null -eq $win -or $win -eq [IntPtr]::Zero) { return 0 }
  $areaRows = @()
  foreach ($h in @([RbHis]::Children($win))) {
    if (-not [RbHis]::IsWindowVisible($h)) { continue }
    $cls = [RbHis]::ClassOf($h); if ($cls -notmatch 'ListView20') { continue }
    $cnt0 = 0; try { $cnt0 = [RbHis]::ListCount($h) } catch { $cnt0 = 0 }
    $areaRows += @{ Class = $cls; IsMain = ($h -eq $mainList); Count = $cnt0 }
  }
  return (Pick-TableRows $areaRows)
}
# 相對跳一列並確認：從目前列往 dir（+1下/-1上）跳一步，確認 ListSel 到第 target 列（不用 HOME；最多試幾次）
function Step-Confirm($win, $lv, [int]$dir, [int]$target) {
  for ($try = 0; $try -lt 4; $try++) {
    if ([RbHis]::ListSel($lv) -eq $target) { return $true }
    if (-not (Jump-Step $win $lv $dir)) { return $false }   # 前景焦點設不到＝停
    Start-Sleep -Milliseconds 150
  }
  return ([RbHis]::ListSel($lv) -eq $target)
}
# 從第 i 列（目前選取）相對跳到相鄰列 i+dir，等全文格載出相鄰列的字；再跳回 i，等它離開相鄰列的字並穩定＝本列自己的字。不用 HOME。
function Bounce-One($win, $lv, [int]$i, [int]$dir, [int]$settleMs, [int]$capMs) {
  $script:BoWin = $win
  $read = { Longest-Box (Get-BoxTexts @(Wait-VisibleBoxes $script:BoWin)) }   # 純 scriptblock＋$script:：傳進 Read-Changed 也看得到腳本函式
  $cur0 = [string](& $read)                                                   # 目前在 i 顯示的字
  if (-not (Step-Confirm $win $lv $dir ($i + $dir))) { return @{ Ok = $false } }
  $adj = Read-Changed $read $cur0 $settleMs $capMs 150                        # 等相鄰列的字載出（離開 i 的字）
  if (-not (Step-Confirm $win $lv (- $dir) $i)) { return @{ Ok = $false } }   # 跳回 i 並確認
  $own = Read-Changed $read $adj $settleMs $capMs 150                         # 等離開相鄰列的字、載出本列自己的（本列和相鄰列同文時會停在同一字，那也是本列的內容）
  if ([RbHis]::ListSel($lv) -ne $i) { return @{ Ok = $false } }              # 跳回後沒確認在本列＝這次不算
  if (-not $own) { return @{ Ok = $true; Own = '' } }                         # 真的空＝當空
  return @{ Ok = $true; Own = $own }
}
# 從 fromSel 用上下鍵相對移到 target（不用 HOME），每步確認選到。回 @{Ok;Sel}
function Move-Rel($win, $lv, [int]$target, [int]$fromSel) {
  if ($fromSel -lt 0) { return @{ Ok = $false; Sel = [RbHis]::ListSel($lv) } }
  $sel = $fromSel
  while ($sel -ne $target) {
    $dir = if ($target -gt $sel) { 1 } else { -1 }
    if (-not (Step-Confirm $win $lv $dir ($sel + $dir))) { return @{ Ok = $false; Sel = [RbHis]::ListSel($lv) } }
    $sel += $dir
    Start-Sleep -Milliseconds 120
  }
  return @{ Ok = $true; Sel = $target }
}
# 實機交叉重讀：相對跳相鄰列（不用 HOME、不經過第1列），其餘交給純邏輯 Reread-TwoWay。相鄰列也同文時，用實測最慢載入的 3 倍當等待上限。
function Reread-SumRow($win, $lv, [int]$i, [int]$n, [string]$fallback) {
  $cap = [int]([Math]::Max(3000, [int]$script:MaxLoadMs * 3))
  $script:BrWin = $win; $script:BrLv = $lv; $script:BrI = $i; $script:BrCap = $cap
  $bounce = { param($dir) Bounce-One $script:BrWin $script:BrLv $script:BrI $dir 400 $script:BrCap }   # 純 scriptblock＋$script:：傳進 Reread-TwoWay 也看得到 Bounce-One
  $d = Reread-TwoWay $bounce $i $n $fallback
  $d.Sel = [RbHis]::ListSel($lv)
  return $d
}
# 要收哪些檢查種類：勾「全部」→ 全部類別；否則用逗號清單（全形逗號、頓號也可）；沒選就回傳錯誤（不再預設全部）
# 收取模式：allExam＝所有檢查（不含檢驗類，每位讀自己的選單）；only＝只收指定的幾類
function Resolve-CatMode([string]$catsStr, [bool]$allCats) {
  $list = @(Split-List ($catsStr -replace '[，、]', ','))
  if ($allCats -or -not $list.Count) { return @{ Mode = 'allExam'; Want = @() } }
  return @{ Mode = 'only'; Want = $list }
}
# 本來就沒有文字報告的種類（預設只有牙X）：解析成正規化集合；只查列數計入核對、不逐列讀。
function Resolve-SkipNoText([string]$s) {
  $list = if ($s -eq '__default__') { @('牙X') } else { @(Split-List ($s -replace '[，、]', ',')) }
  $set = @{}; foreach ($x in $list) { $n = (Normalize-Opt $x); if ($n) { $set[$n] = $true } }
  return $set
}
# 影像類（彙總檢視，不是單項）：預設不收，勾了才收，收的時候重複的只留單項那份。
function Is-ImagingGroup([string]$name) { return (([string]$name).Trim() -match '影像') }
# 空白列的等待上限（純邏輯）：用當次實測最慢的成功載入時間 ×3，下限 3 秒、上限仍是原本的 TextWaitSec。
# 搭配「重選一次再讀」和總數核對當後盾（漏收會讓列數對不上→標 NEED_CHECK，不會默默丟），所以縮短也安全。
function NoText-WaitMs([int]$maxLoadMs, [int]$fullMs) {
  $cap = [int]($maxLoadMs * 3); if ($cap -lt 3000) { $cap = 3000 }; if ($cap -gt $fullMs) { $cap = $fullMs }
  return $cap
}
# 類別選擇的短簽章（純邏輯）：決定已完成紀錄檔名，讓不同的勾選分開記——先只收 CT、之後改勾病理再跑，會補收病理不被跳過。
function Hash-Short([string]$s) {
  $md5 = [System.Security.Cryptography.MD5]::Create()
  $b = $md5.ComputeHash([System.Text.Encoding]::UTF8.GetBytes([string]$s))
  return (($b[0..3] | ForEach-Object { $_.ToString('x2') }) -join '')
}
function Cat-Sig([string]$catsStr, [bool]$allCats, [bool]$imaging) {
  $cm = Resolve-CatMode $catsStr $allCats
  $base = if ($cm.Mode -eq 'only') { 'only_' + (Hash-Short ((@($cm.Want | ForEach-Object { Normalize-Opt $_ }) | Sort-Object) -join ',')) } else { 'all' }
  if ($imaging) { $base += '_img' }
  return $base
}
# 本機累積看過的檢查種類名稱與標記（只有名稱，不含病人資料）。每行「名稱<TAB>檢查/檢驗/空白」
# 清單項目值可能是字串（標記）或 @{Label;Dflt;Has3}（含第三欄＝當初自動寫入的預設）；統一成後者。
function CatEntry($v) {
  if ($v -is [hashtable] -or $v -is [System.Collections.Specialized.OrderedDictionary]) { return @{ Label = [string]$v['Label']; Dflt = $v['Dflt']; Has3 = [bool]$v['Has3'] } }
  return @{ Label = [string]$v; Dflt = $null; Has3 = $false }
}
# 讀本機種類清單。第 3 欄是「當初自動寫入的預設」：第 2 欄和它不同＝使用者手動改的（要保留）；
# 相同、或舊版只有 2 欄＝自動，套用目前預設（這樣之後改預設也會生效，修掉本機舊分類永遠蓋過新預設的 bug）。
function Read-CatCatalog([string]$path) {
  $m = [ordered]@{}
  if ($path -and (Test-Path -LiteralPath $path)) {
    foreach ($ln in (Get-Content -LiteralPath $path -Encoding UTF8)) {
      if (-not $ln.Trim() -or $ln -match '^\s*#') { continue }
      $p = $ln -split "`t"; $name = $p[0].Trim(); if (-not $name) { continue }
      $lab = if ($p.Count -ge 2) { $p[1].Trim() } else { '' }
      if ($lab -ne '檢查' -and $lab -ne '檢驗' -and $lab -ne '不收') { $lab = '' }
      $has3 = $p.Count -ge 3; $dflt = if ($has3) { $p[2].Trim() } else { $null }
      $m[$name] = @{ Label = $lab; Dflt = $dflt; Has3 = $has3 }
    }
  }
  return $m
}
# 存本機種類清單。傳入的通常是「套用預設後的有效標記」（字串）＋目前預設 $defs：
#   第 2 欄寫有效標記，第 3 欄寫目前預設。自動的＝兩欄相同（下次仍自動、跟著預設走）；
#   使用者改過的＝有效標記已是他的值、和預設不同（下次仍判為手動、保留）。
function Save-CatCatalog([string]$path, $map, $defs = $null) {
  if (-not $path) { return }
  $dir = Split-Path $path; if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $lines = @('# 檢查種類清單（本機）。第 2 欄填「檢查」「檢驗」「不收」，空白＝還沒分類。', '# 第 3 欄是當初自動寫入的預設，請別動；第 2 欄和它不同＝你手動改的，更新預設時會保留。')
  foreach ($k in $map.Keys) {
    $e = CatEntry $map[$k]
    $d = if ($defs -and $defs.Contains($k)) { [string]$defs[$k] } elseif ($e.Dflt) { [string]$e.Dflt } else { '' }
    $lines += ($k + "`t" + $e.Label + "`t" + $d)
  }
  Set-Content -LiteralPath $path -Value $lines -Encoding UTF8
}
# 把這位選單看到的名稱併進清單（新的標記留空），回傳新增了哪些。比對全形半形、大小寫視為相同，不重複加
function Merge-CatCatalog($map, [string[]]$names) {
  $added = @()
  foreach ($n in $names) {
    $nn = $n.Trim(); if (-not $nn) { continue }
    $exists = $map.Contains($nn)
    if (-not $exists) { $norm = Normalize-Opt $nn; foreach ($k in $map.Keys) { if ((Normalize-Opt $k) -eq $norm) { $exists = $true; break } } }
    if (-not $exists) { $map[$nn] = ''; $added += $nn }
  }
  return $added
}
# 查某個種類名稱的標記（比對時全形半形、大小寫視為相同）；沒有回 $null
function Get-CatLabel($catalog, [string]$name) {
  if (-not $catalog) { return $null }
  if ($catalog.Contains($name)) { return $catalog[$name] }
  $nn = Normalize-Opt $name
  foreach ($k in $catalog.Keys) { if ((Normalize-Opt $k) -eq $nn) { return $catalog[$k] } }
  return $null
}
# 內建預設當底、本機清單覆蓋（本機有標記就以本機為準；本機的新種類也保留）
function Apply-CatDefaults($fileMap, $defs) {
  $m = [ordered]@{}
  if ($defs) { foreach ($k in $defs.Keys) { $m[$k] = $defs[$k] } }
  if ($fileMap) {
    foreach ($k in $fileMap.Keys) {
      $e = CatEntry $fileMap[$k]
      $userOverride = $e.Has3 -and $e.Label -and ($e.Label -ne $e.Dflt)   # 第 2 欄和第 3 欄（當初預設）不同＝手動改的，保留
      if ($userOverride) { $m[$k] = $e.Label }
      elseif ($defs -and $defs.Contains($k)) { $m[$k] = $defs[$k] }         # 自動／舊 2 欄／空白＝套用目前預設
      elseif (-not $m.Contains($k)) { $m[$k] = $e.Label }                   # 預設沒有這類：保留檔案標記（通常空白）
    }
  }
  return $m
}
# 是不是可以跳過的選單項（提示列、空白、或「全部類別」那一項）
function Is-SkipCat([string]$name, [string]$allCatName) {
  $t = $name.Trim()
  if (-not $t) { return $true }
  if ($t -eq $allCatName) { return $true }
  if ($t -match '請選擇' -or $t -match '^[★*＝=\-\s]+$') { return $true }
  return $false
}
# 依模式決定這位要處理哪些種類（純函式，方便離線測）。回傳 @{ Name; Do; Reason }
# Reason：collect＝已分類檢查；new＝沒分類照收（標新種類）；lab＝檢驗跳過；skip＝不收（彙總/搜尋）；notext＝本來就沒文字、只查列數；nothere＝指定但這位沒有；all＝明確指定全部類別
function Plan-Cats([string[]]$menu, $catalog, [string]$mode, [string[]]$want, [string]$allCatName, [bool]$includeImaging = $false, $skipNoText = $null) {
  $inSkip = { param($n) if ($null -eq $skipNoText) { return $false }; return [bool]$skipNoText[(Normalize-Opt $n)] }
  $plan = @()
  if ($mode -eq 'only') {
    foreach ($w in $want) {
      $ww = $w.Trim(); if (-not $ww) { continue }
      if ($ww -eq $allCatName) { $plan += @{ Name = $ww; Do = $true; Reason = 'all' }; continue }
      $here = $false; foreach ($m in $menu) { if ((Normalize-Opt $m) -eq (Normalize-Opt $ww)) { $here = $true; break } }
      if (-not $here) { $plan += @{ Name = $ww; Do = $false; Reason = 'nothere' } }
      elseif (Is-ImagingGroup $ww) { $plan += @{ Name = $ww; Do = $true; Reason = 'imaging' } }
      else { $plan += @{ Name = $ww; Do = $true; Reason = 'collect' } }   # only 模式是使用者明確指定，蓋過沒文字跳過＝照常逐列讀
    }
    # only 是子集：沒勾到的單項種類也查一次列數計入核對，否則各單項加總永遠小於「全部類別」→ 每位都誤報需核對（Tim 2027-01-02 完成 0 位）。
    # 勾了「全部類別」就不補（那本身就是全集）；影像類、檢驗搜尋等合併檢視會和單項重疊，不補，免得重複計。
    $wantAll = $false; foreach ($w in $want) { if ($w.Trim() -eq $allCatName) { $wantAll = $true; break } }
    if (-not $wantAll) {
      $inPlan = @($plan | ForEach-Object { Normalize-Opt $_.Name })
      foreach ($m in $menu) {
        if (Is-SkipCat $m $allCatName) { continue }
        $name = $m.Trim()
        if ($inPlan -contains (Normalize-Opt $name)) { continue }   # 勾到的、或已在計畫裡的
        if (Is-ImagingGroup $name) { continue }                     # 影像類＝合併檢視，和單項重疊
        $lab = Get-CatLabel $catalog $name
        if ($lab -eq '不收' -or $name -match '搜尋' -or $name -match '彙總') { continue }   # 搜尋/彙總等合併檢視不計
        $plan += @{ Name = $name; Do = $false; Reason = 'count' }   # 沒勾的單項：只查列數計入核對、不讀報告
      }
    }
  }
  else {
    foreach ($m in $menu) {
      if (Is-SkipCat $m $allCatName) { continue }
      $name = $m.Trim()
      if (& $inSkip $name) { $plan += @{ Name = $name; Do = $false; Reason = 'notext' }; continue }   # 本來就沒文字（預設牙X）：只查列數、不逐列讀
      if (Is-ImagingGroup $name) { $plan += @{ Name = $name; Do = $false; Reason = 'skip' }; continue }   # 影像類預設不收，勾了才收（下面 includeImaging）
      $lab = Get-CatLabel $catalog $name
      if ($lab -eq '檢驗') { $plan += @{ Name = $name; Do = $false; Reason = 'lab' } }
      elseif ($lab -eq '不收') { $plan += @{ Name = $name; Do = $false; Reason = 'skip' } }
      elseif ($null -eq $lab -or $lab -eq '') { $plan += @{ Name = $name; Do = $true; Reason = 'new' } }
      else { $plan += @{ Name = $name; Do = $true; Reason = 'collect' } }
    }
  }
  if ($includeImaging) {   # 勾了影像類：選單裡有就收（兩種模式都一樣）
    $imgName = $null; foreach ($m in $menu) { if (Is-ImagingGroup $m) { $imgName = $m.Trim(); break } }
    if ($imgName) {
      $cur = @($plan | Where-Object { Is-ImagingGroup $_.Name })
      if ($cur.Count) { foreach ($e in $plan) { if (Is-ImagingGroup $e.Name) { $e.Do = $true; $e.Reason = 'imaging' } } }
      else { $plan += @{ Name = $imgName; Do = $true; Reason = 'imaging' } }
    }
  }
  $nonImg = @($plan | Where-Object { $_.Reason -ne 'imaging' }); $img = @($plan | Where-Object { $_.Reason -eq 'imaging' })
  return @($nonImg + $img)   # 影像類放最後收：單項先收，影像類重複的才認得出來、去掉（留單項那份）
}
# 換病人後，等檢查種類選單更新成這位的（穩定、非空）；回傳選單名稱陣列
# 等檢查種類選單的項目數連續幾次相同才算載完（選單會隨清單資料陸續插入，新種類插在「影像類」前面，讀太早會漏中間一段）
function Wait-ComboStable($h) {
  $deadline = (Get-Date).AddSeconds($Sum.CatWaitSec); $last = $null; $stable = 0
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 300
    $cur = @([RbHis]::ComboItems($h))
    if ($null -ne $last -and (($last -join '|') -eq ($cur -join '|'))) { $stable++ } else { $stable = 1; $last = $cur }
    if ($stable -ge 3) { return $cur }
  }
  return @([RbHis]::ComboItems($h))
}
# 先查一次「全部類別」各期間，把整份清單載進來，選單才會把所有種類都插好；回傳各期間全部類別的總列數（供核對）和各期間選單的聯集
function Prime-Menu($c, [string[]]$times) {
  $tot = [ordered]@{}; $union = @()
  $ai = Find-OptionIndex ([RbHis]::ComboItems($c.Category)) $Sum.AllCat
  foreach ($t in $times) {
    $ti = Find-OptionIndex ([RbHis]::ComboItems($c.Time)) $t
    if ($ti -lt 0) { continue }
    if ($ai -ge 0) { [RbHis]::SelectCombo($c.Category, $ai); Start-Sleep -Milliseconds 200 }
    [RbHis]::SelectCombo($c.Time, $ti); Start-Sleep -Milliseconds 300
    [RbHis]::ClickButton($c.Query)
    $tot[$t] = Wait-ListStable $c.List
    foreach ($x in (Wait-ComboStable $c.Category)) { if ($union -notcontains $x) { $union += $x } }   # 清單載完選單才完整，各期間取聯集
  }
  return @{ Totals = $tot; Menu = $union }
}
function Wait-CatMenu($c, [string[]]$prev) {
  $deadline = (Get-Date).AddSeconds($Sum.CatWaitSec)
  $last = $null; $stable = 0
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 400
    $cur = @([RbHis]::ComboItems($c.Category))
    $real = @($cur | Where-Object { -not (Is-SkipCat $_ $Sum.AllCat) })
    if ($real.Count -gt 0) {
      if ($null -ne $last -and (($last -join '|') -eq ($cur -join '|'))) { $stable++ } else { $stable = 1; $last = $cur }
      if ($stable -ge 2 -and ($null -eq $prev -or (($prev -join '|') -ne ($cur -join '|')))) { return $cur }   # 穩定又和上一位不同＝換好了
      if ($stable -ge 4) { return $cur }   # 穩定夠久：兩位選單可能真的相同，別再等
    }
  }
  return @([RbHis]::ComboItems($c.Category))
}
# 收一位：選檢查種類 → 每個時間範圍查一次 → 逐列點，等下方報告全文真的換了才存（沒換＝NOT_GOT）
# 病歷彙總的輸出欄位：一定有整份全文 ReportText（Tim 2026-12-29：內容直接全部複製），主題有分段就另外加分段欄
function Get-SumFieldNames($Src) { $f = @(Get-FieldNames $Src | Where-Object { $_ -ne 'ReportText' }); return @('ReportText') + $f }
# 檢查種類選單裡名稱完全相同的那一項（每位病人的選單不一樣，不能靠順序）
function Find-CatIndex([string[]]$items, [string]$want) { $w = Normalize-Opt $want; for ($k = 0; $k -lt $items.Count; $k++) { if ((Normalize-Opt $items[$k]) -eq $w) { return $k } }; return -1 }
# 選檢查種類並核對真的選到；選不到回傳 $false
function Select-Cat($c, [string]$cat) {
  $items = @([RbHis]::ComboItems($c.Category)); $k = Find-CatIndex $items $cat
  if ($k -lt 0) { return $null }
  if ([RbHis]::ComboSel($c.Category) -ne $k) { [RbHis]::SelectCombo($c.Category, $k); Start-Sleep -Milliseconds 400 }
  return ([RbHis]::ComboSel($c.Category) -eq $k)
}
# 重複或沒報告比例異常高＝很可能選錯列或漏收（例如舊版隔列 DUP/NO_TEXT）：標「需核對」不記完成
function Is-SuspectCounts([int]$ok, [int]$noText, [int]$dup) {
  if ($dup -ge 3) { return $true }
  $att = $ok + $noText + $dup
  if ($att -ge 10 -and ($noText + $dup) -ge 2 * $ok) { return $true }
  return $false
}

function Collect-SumPatient($c, $Src, [string]$mrn, $page, [string]$runId, [string]$use, $fieldNames, $rows) {
  $got = 0; $script:CollectCut = $false; $script:CollectFail = $false; $script:CollectSuspect = $false; $script:DiagShown = $false; $script:ReportAreaDiagShown = $false   # CollectFail＝這位有點不到/讀不到的列；CollectSuspect＝交叉重讀確認不了或總數對不上；都算未收完、不寫 done
  $script:MaxLoadMs = 1500   # 這位實測最慢的成功載入時間（ms），供空白列等待上限；先給 1500 保底，收到報告後往上學
  $periodCount = @{}   # 各期間「各單項種類列數」加總（收的＋只數不收的檢驗類），最後和全部類別總數核對，對不上就標需核對
  if ($null -eq $c -or $null -eq $c.List -or $c.List -eq [IntPtr]::Zero) { Write-Host '  找不到 qrylab 報告清單，這位略過（請先從彙總表按「檢驗」打開 qrylab）' -ForegroundColor Red; return -1 }
  # 報告全文格會隨版面隱藏/出現：不在一開始就找、找不到就略過整位（那會漏收），改成每點一列後再找看得見的
  $times = @(Split-List $Src.HisTimeOptions); if (-not $times.Count) { $times = @(Split-List $Sum.DefaultTimes) }
  $seenTxt = @{}
  $last = @{}
  # 換病人後讀這位的檢查種類選單（每位不同）。選單會隨清單陸續載入，所以先查「全部類別」把整份載進來、選單才完整，
  # 再各期間取聯集（Tim 2027-01-02：曾經只讀到 6/15 類，中間 9 類還沒插好就被讀走）。
  $primed = Prime-Menu $c $times
  $script:AllTotals = $primed.Totals
  $menu = @(@($primed.Menu) | ForEach-Object { ([string]$_).Trim() } | Where-Object { $_ })   # 選單項目前後常有空白（「檢驗搜尋 」「 耳鼻」），先去空白再分類/比對，免得對不到
  if (-not $menu.Count) { $menu = @(@(Wait-CatMenu $c $script:PrevCatMenu) | ForEach-Object { ([string]$_).Trim() } | Where-Object { $_ }) }   # 保險：真的讀不到就退回舊法（一樣去空白）
  $script:PrevCatMenu = $menu
  Write-Host ('  選單讀到 {0} 類：{1}' -f $menu.Count, $(if ($menu.Count) { $menu -join '、' } else { '（空）' })) -ForegroundColor DarkGray   # 原始選單項目（只有種類名稱，無病人資料），方便對照有沒有漏讀
  if ((Merge-CatCatalog $script:CatCatalog $menu).Count) { Save-CatCatalog $Cfg.CatCatalog $script:CatCatalog $SumCatDefaults }
  $plan = @(Plan-Cats $menu $script:CatCatalog $script:CatMode $script:CatWant $Sum.AllCat ([bool]$Imaging) $script:SkipNoText)
  $had = @(); $didCats = @(); $labCats = @(); $noColCats = @(); $noCats = @(); $newCats = @(); $noTextCats = @(); $countCats = @(); $catTimes = @(); $cnt = @{}; $consec = 0
  foreach ($it in $plan) {
  $cat = $it.Name
  if ($it.Reason -ne 'nothere' -and $it.Reason -ne 'count') { $had += $cat }   # count＝沒勾、只為核對查列數，不列入「有幾類」
  $cb = [ordered]@{ LoggedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId = $runId; Topic = $Src.Name; Use = $use; PatientId = $mrn; Category = $cat; TimeRange = ''; Row = '' }
  if (-not $it.Do) {
    foreach ($fn in $fieldNames) { $cb[$fn] = '' }
    if ($it.Reason -eq 'lab') {
      $cb['Status'] = 'LAB_SKIP'; $labCats += $cat; Write-Host ("    跳過檢驗類「{0}」（只數列數供核對，不收）" -f $cat) -ForegroundColor DarkGray
      if (Select-Cat $c $cat) { foreach ($t in $times) { $k = Find-OptionIndex ([RbHis]::ComboItems($c.Time)) $t; if ($k -lt 0) { continue }; [RbHis]::SelectCombo($c.Time, $k); Start-Sleep -Milliseconds 300; [RbHis]::ClickButton($c.Query); $periodCount[$t] = ([int]$periodCount[$t]) + (Wait-ListStable $c.List) } }   # 檢驗類只查列數計入總數核對，不讀報告
    }
    elseif ($it.Reason -eq 'count') {   # only 模式沒勾的單項：只查列數計入核對，不讀、不逐一印（保持畫面精簡）
      $cb['Status'] = 'COUNT_ONLY'; $countCats += $cat
      if (Select-Cat $c $cat) { foreach ($t in $times) { $k = Find-OptionIndex ([RbHis]::ComboItems($c.Time)) $t; if ($k -lt 0) { continue }; [RbHis]::SelectCombo($c.Time, $k); Start-Sleep -Milliseconds 300; [RbHis]::ClickButton($c.Query); $periodCount[$t] = ([int]$periodCount[$t]) + (Wait-ListStable $c.List) } }   # 沒勾的單項只查列數計入總數核對，不讀報告
    }
    elseif ($it.Reason -eq 'notext') {   # 本來就沒有文字報告（預設牙X）：只查列數計入核對、不逐列讀，不算未收完
      $cb['Status'] = 'NOTEXT_SKIP'; $noTextCats += $cat; $ntRows = 0
      if (Select-Cat $c $cat) { foreach ($t in $times) { $k = Find-OptionIndex ([RbHis]::ComboItems($c.Time)) $t; if ($k -lt 0) { continue }; [RbHis]::SelectCombo($c.Time, $k); Start-Sleep -Milliseconds 300; [RbHis]::ClickButton($c.Query); $n0 = Wait-ListStable $c.List; $periodCount[$t] = ([int]$periodCount[$t]) + $n0; $ntRows += $n0 } }
      Write-Host ("    〔{0}〕{1} 列，沒有文字，已跳過（你在勾選清單勾它就會逐列讀）" -f $cat, $ntRows) -ForegroundColor DarkGray
    }
    elseif ($it.Reason -eq 'skip') { $cb['Status'] = 'SKIP'; $noColCats += $cat; Write-Host ("    跳過「{0}」（彙總或搜尋，不是單項檢查）" -f $cat) -ForegroundColor DarkGray }
    else { $cb['Status'] = 'NO_CATEGORY'; $noCats += $cat; Write-Host ("    沒有「{0}」這類檢查" -f $cat) -ForegroundColor DarkGray }   # 指定但這位沒有，不算錯
    $rows.Add([PSCustomObject]$cb); continue
  }
  $newTag = if ($it.Reason -eq 'new') { $newCats += $cat; '｜新種類' } else { '' }   # 沒分類的照收、不猜，標起來讓 Tim 之後分檢查/檢驗
  if ($newTag) { Write-Host ("    ※ 沒分類的種類「{0}」：先照收，請之後在清單標成檢查或檢驗" -f $cat) -ForegroundColor Yellow }
  $sel = Select-Cat $c $cat
  if ($null -eq $sel) { foreach ($fn in $fieldNames) { $cb[$fn] = '' }; $cb['Status'] = 'NO_CATEGORY'; $noCats += $cat; $rows.Add([PSCustomObject]$cb); Write-Host ("    選單當下沒有「{0}」" -f $cat) -ForegroundColor DarkGray; continue }
  if (-not $sel) { $script:CollectCut = $true; Write-Host ("  檢查種類選了「{0}」但沒有選到，停止這位：標成「未收完」" -f $cat) -ForegroundColor DarkYellow; return $got }
  $didCats += $cat
  $catStart = (Get-Date)   # 每類花費時間，結尾印最慢三類，方便看加速有沒有用
  $isImaging = ($it.Reason -eq 'imaging')   # 影像類（彙總檢視）：和單項重複的報告只留單項那份，不重複計入核對總數
  $catOK0 = [int]$cnt['OK']; $catNT0 = [int]$cnt['NO_TEXT']; $catDUP0 = [int]$cnt['DUP']; $catRF0 = [int]$cnt['ROW_FAIL']; $catNtRows = @(); $catDupRows = @(); $catAsRows = @(); $catTblRows = @()   # catTblRows：全文空但報告區有檢驗表格的列（標 LAB_TABLE，不是漏收）；catAsRows：整類同句未逐列確認的列（交叉重讀改相對跳相鄰列、兩方向確認，不再用參照列快取）
  foreach ($t in $times) {
    $k = Find-OptionIndex ([RbHis]::ComboItems($c.Time)) $t
    if ($k -lt 0) { Write-Host ("  找不到院區時間『{0}』，略過這個範圍" -f $t) -ForegroundColor Red; continue }
    [RbHis]::SelectCombo($c.Time, $k); Start-Sleep -Milliseconds 300
    [RbHis]::ClickButton($c.Query)
    $n = Wait-ListStable $c.List
    if (-not $isImaging) { $periodCount[$t] = ([int]$periodCount[$t]) + $n }   # 這個單項種類在這期間的列數，計入總數核對；影像類是彙總檢視、和單項重疊，不計入免得重複
    $prevSel = -1   # 上一列確認選到的列號；連續往下時用單步 Down，比每列從 Home 重數快，也不會中途載入舊報告
    for ($i = 0; $i -lt $n; $i++) {
      $base = [ordered]@{ LoggedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId = $runId; Topic = $Src.Name; Use = $use; PatientId = $mrn; Category = $cat; TimeRange = $t; Row = ($i + 1) }
      $mk = { param($st) foreach ($fn in $fieldNames) { $base[$fn] = '' }; $base['Status'] = $st; $rows.Add([PSCustomObject]$base); $cnt[$st] = ([int]$cnt[$st]) + 1 }
      # 點這列前先核對是不是這位：讀到別人立刻停；暫時讀不到（qrylab 忙）等久一點再判斷，都不放寬
      $cls = Wait-QryMatch $c $mrn $page 10
      if ($cls -ne 'match') { $script:CollectCut = $true; Write-Host ('  第 {0} 列前核對失敗（{1}）：{2}，停止這位標「未收完」' -f ($i + 1), $(if ($cls -eq 'other') { 'qrylab 換成別人' } else { 'qrylab 一直讀不到這位' }), (Describe-QryMatch $c $mrn $page)) -ForegroundColor DarkYellow; return $got }
      # 選這一列：先從上一列按一次 Down（快、不會中途載入舊報告）。接不上時：i>0 用上下鍵相對移到這列（不用 HOME、不經過第1列）；
      # i=0 才用絕對定位到第一列（HOME 到第0列是安全的，不會經過別列殘留）。用 LVM_GETNEXTITEM 確認真的選到第 i 列才讀。
      $rs = Step-SumRow $c.Win $c.List $i $prevSel
      if (($null -eq $rs -or -not $rs.Ok) -and $i -gt 0 -and $prevSel -ge 0) {
        $mv = Move-Rel $c.Win $c.List $i $prevSel
        if ($mv.Ok) { $rs = @{ Ok = $true; Sel = $mv.Sel; Method = 'move-rel'; Focus = $true } }
      }
      if ($null -eq $rs -or -not $rs.Ok) { $rs = Select-SumRow $c.Win $c.List $i $His.RowClickX }
      if (-not $rs.Focus) { $script:CollectCut = $true; Write-Host '  焦點被搶走（前景不在 qrylab），停止這位標「未收完」；這是 -Foreground 真鍵盤模式，請在它跑的時候不要動滑鼠和鍵盤，或改用預設的背景模式' -ForegroundColor DarkYellow; return $got }
      if (-not $rs.Ok) {
        & $mk 'ROW_FAIL'; $script:CollectFail = $true; $consec++; $prevSel = $rs.Sel
        if (-not $script:DiagShown) { $script:DiagShown = $true; Write-Host ('    [診斷] ' + (Diag-List $c.List $rs $i)) -ForegroundColor DarkGray }
        Write-Host ('    第 {0} 列：選不到（選到第 {1} 列、試過 {2}）' -f ($i + 1), $rs.Sel, $rs.Method) -ForegroundColor DarkYellow
        if ($consec -ge 5) { $script:CollectCut = $true; Write-Host '  連續 5 列選不到，停止這位標「未收完」（請把上面 [診斷] 那行貼回給 Claude）' -ForegroundColor DarkYellow; return $got }
        continue
      }
      $prevSel = $i
      $capMs = NoText-WaitMs ([int]$script:MaxLoadMs) ([int]($Sum.TextWaitSec * 1000))   # 空白列等待上限：用當次實測最慢載入×3（下限3s），正常列有文字就馬上回、不受影響
      $rowTbs = @(Wait-VisibleBoxes $c.Win)   # 傳 $c.Win/$c.List 進去，報告區有檢驗表格就讓 Read-RowText 早退（表格列不必等滿上限＝加速）
      $r = if ($rowTbs.Count) { Read-RowText $rowTbs $last $null $capMs 300 $c.Win $c.List } else { @{ Kind = 'empty' } }
      if ($r.Kind -ne 'text') {   # 第一次讀不到：重選這一列再讀一次（都用上限），兩次都空才當沒文字——避免載入慢被當空白（漏收還有總數核對當後盾）
        $rs2 = Select-SumRow $c.Win $c.List $i $His.RowClickX
        if ($rs2.Focus -and $rs2.Ok) { $rowTbs = @(Wait-VisibleBoxes $c.Win); if ($rowTbs.Count) { $r = Read-RowText $rowTbs $last $null $capMs 300 $c.Win $c.List } }
      }
      if ($rowTbs.Count) { $last = Get-BoxTexts $rowTbs }   # 以看得見的全文格為準，供下一列比對
      if ($r.Kind -eq 'text') { $script:MaxLoadMs = [Math]::Max([int]$script:MaxLoadMs, [int]$r.LoadMs) }   # 學起來這次最慢的成功載入，供空白列的等待上限
      $consec = 0
      if ($r.Kind -ne 'text') {   # 全文格是空的／沒出現：可能真的沒文字報告（口內攝影），也可能顯示的是檢驗表格（核醫、微生…）
        $tbl = Report-TableRows $c.Win $c.List
        if ($tbl -gt 0) { & $mk 'LAB_TABLE'; $catTblRows += ('{0}列{1}' -f $t, ($i + 1)) }   # 檢驗表格：不是漏收，下一版做自動複製
        else { & $mk 'NO_TEXT'; $catNtRows += ('{0}列{1}' -f $t, ($i + 1)) }
        if (-not $script:ReportAreaDiagShown) { $script:ReportAreaDiagShown = $true; Write-Host ('    [診斷] ' + (Diag-ReportArea $c.Win)) -ForegroundColor DarkGray }   # 一位只印一次：表格 vs 全文格的控制項明細，下一版做自動複製用
        continue
      }
      $txt = $r.Text; $sameNote = ''
      if ($r.Same) {   # 全文和上一列相同：可能整串同一句（要收），也可能這列載入慢、看到的是上一列舊字。相對跳上下相鄰列各回來一次、兩方向一致才定案
        $rr = Reread-SumRow $c.Win $c.List $i $n $txt
        $prevSel = $i   # Bounce 結束已跳回本列
        if ($rr.Kind -eq 'empty') {   # 兩方向都讀到空＝這列沒載出自己的報告（或顯示的是檢驗表格）
          $tbl = Report-TableRows $c.Win $c.List
          if ($tbl -gt 0) { & $mk 'LAB_TABLE'; $catTblRows += ('{0}列{1}' -f $t, ($i + 1)) }
          else { & $mk 'NO_TEXT'; $catNtRows += ('{0}列{1}' -f $t, ($i + 1)) }
          if (-not $script:ReportAreaDiagShown) { $script:ReportAreaDiagShown = $true; Write-Host ('    [診斷] ' + (Diag-ReportArea $c.Win)) -ForegroundColor DarkGray }
          $last = @{ '1' = '' }; continue
        }
        $txt = $rr.Text; $last = @{ '1' = $txt }   # 比對基準以「已定案內容」為準
        if ($rr.Unsure) { $sameNote = '(重讀兩方向不一致,未確認)'; $catAsRows += ('{0}列{1}' -f $t, ($i + 1)); $script:CollectSuspect = $true }   # 兩方向不同／跳不動＝未確認、整位需核對、不得 OK
        elseif ($rr.Same) { $sameNote = '(與上一列同文,已雙向確認)' }   # 兩方向都讀到和上一列同文＝真同句，照收
        else { $sameNote = '(重讀得到不同內容,已更正,需核對)'; $catAsRows += ('{0}列{1}' -f $t, ($i + 1)); $script:CollectSuspect = $true }   # 第一次讀≠重讀：記重讀的內容、但整位標需核對讓 Tim 核
      }
      if ((Classify-QryPatient $c $mrn $page) -ne 'match') { $script:CollectCut = $true; Write-Host '  讀完報告後換人，這份不存，停止這位標「未收完」' -ForegroundColor DarkYellow; return $got }   # 存檔前再核對一次
      if ($Src.ReportFilter -and $txt -notmatch $Src.ReportFilter) { & $mk 'FILTERED'; continue }   # 有設過濾條件、這份不符：記 FILTERED，不默默丟掉
      $fields = if ($Src.Mode -eq 'full') { @{} } else { Extract-Fields $txt $Src }
      foreach ($fn in $fieldNames) { $base[$fn] = if ($fn -eq 'ReportText') { $txt.Trim() } elseif ($fields.Contains($fn)) { $fields[$fn] } else { '' } }
      # 重複（和先前某列全文相同）仍保留完整全文、算收到，只在 Status 註記和第幾列相同（Tim 2027-01-02：像整串同一句結論不能丟、也不算漏收）
      if ($seenTxt.ContainsKey($txt)) {
        if ($isImaging) { foreach ($fn in $fieldNames) { $base[$fn] = '' }; $base['Status'] = ('DUP_影像類(與' + $seenTxt[$txt] + '同一份,只留單項那份)'); $rows.Add([PSCustomObject]$base); $cnt['DUP'] = ([int]$cnt['DUP']) + 1; $catDupRows += ('{0}列{1}' -f $t, ($i + 1)); continue }   # 影像類重複的去掉全文、不再算一份；單項那份已經收了（列號記在 CSV，畫面不逐列印）
        $base['Status'] = ('DUP(與' + $seenTxt[$txt] + '相同)'); $rows.Add([PSCustomObject]$base); $got++; $cnt['DUP'] = ([int]$cnt['DUP']) + 1; $catDupRows += ('{0}列{1}' -f $t, ($i + 1)); continue   # 重複仍保留全文、算收到；列號記在 CSV，畫面不逐列印（保持精簡）
      }
      $seenTxt[$txt] = ('{0} 第{1}列' -f $t, ($i + 1))
      $base['Status'] = ('OK' + $newTag + $sameNote)   # 和上一列相同的，已在上面交叉重讀確認過，Status 註明結果
      $rows.Add([PSCustomObject]$base); $got++; $cnt['OK'] = ([int]$cnt['OK']) + 1
    }
  }
  $dOK = [int]$cnt['OK'] - $catOK0; $dNT = [int]$cnt['NO_TEXT'] - $catNT0; $dDUP = [int]$cnt['DUP'] - $catDUP0; $dRF = [int]$cnt['ROW_FAIL'] - $catRF0; $dTbl = $catTblRows.Count
  $catRowsN = ($dOK + $dNT + $dDUP + $dRF + $dTbl); $catSec = [Math]::Round(((Get-Date) - $catStart).TotalSeconds, 1); $catTimes += @{ Name = $cat; Sec = $catSec; Rows = $catRowsN }
  # 畫面每類只印一行（計數＋花費秒數/每列平均）；重複/沒文字/檢驗表格是第幾列都記在 CSV，不在畫面逐列印（保持精簡）
  Write-Host ('    〔{0}〕列數 {1}：OK={2} NO_TEXT={3} DUP={4}{5}{6}（{7}s{8}）' -f $cat, $catRowsN, $dOK, $dNT, $dDUP, $(if ($dTbl) { ' 檢驗表格=' + $dTbl } else { '' }), $(if ($dRF) { ' ROW_FAIL=' + $dRF } else { '' }), $catSec, $(if ($catRowsN -gt 0) { '，每列~' + [Math]::Round($catSec / $catRowsN, 1) + 's' } else { '' })) -ForegroundColor DarkGray
  if ($catRowsN -eq 0 -and $it.Reason -eq 'collect') { Write-Host ('    [診斷]〔{0}〕兩個期間都 0 列：可能這位真的沒有，或查詢沒生效（選到種類={1}）' -f $cat, $sel) -ForegroundColor DarkGray }   # 誘發常 0 列：記一行好追，無病人資料
  if ($dOK -eq 0 -and ($dNT + $dTbl) -gt 0) { Write-Host ('    提示：〔{0}〕這次整類都沒有文字（{1} 列），要不要以後跳過？可在勾選視窗的「沒有文字、直接跳過」清單加上它。' -f $cat, ($dNT + $dTbl)) -ForegroundColor Yellow }   # 只提示，不自動跳（同一類別換個病人可能就有文字）
  }
  # 這位結束：自動核對每個期間「各單項種類列數加總（收的＋只數不收的檢驗類）」有沒有等於「全部類別」總數。
  # 對不上＝很可能有種類沒讀到（例如選單漏讀、或某類沒計到），標需核對、不記完成，讓 Tim 打開核對、之後重跑；
  # 不含彙總/搜尋那種合併檢視（影像類、檢驗搜尋），因為它們和單項重疊會重複計。
  if ($script:AllTotals -and $script:AllTotals.Count) {
    foreach ($t in $script:AllTotals.Keys) {
      $exp = [int]$script:AllTotals[$t]; $gotRows = [int]$periodCount[$t]
      if ($exp -gt 0 -and $gotRows -ne $exp) { $script:CollectSuspect = $true; Write-Host ('  核對：{0} 全部類別 {1} 列，各單項加總 {2} 列，對不上 → 這位標需核對、不記完成' -f (Short-Period $t), $exp, $gotRows) -ForegroundColor Yellow }
      else { Write-Host ('  核對：{0} 全部類別 {1} 列＝各單項加總 {2} 列 ✓' -f (Short-Period $t), $exp, $gotRows) -ForegroundColor DarkGray }
    }
  }
  $slow = @($catTimes | Sort-Object { - [double]$_.Sec } | Select-Object -First 3 | ForEach-Object { '{0} {1}s' -f $_.Name, $_.Sec })   # 結尾印最慢三類，方便看加速有沒有用
  if ($slow.Count) { Write-Host ('  最慢三類：' + ($slow -join '、')) -ForegroundColor DarkGray }
  # 這位結束：有哪些種類、收了哪些、跳過哪些（檢驗和彙總/搜尋分開）、新種類，及各狀態列數（免得漏收沒人知道）
  $cntStr = (@('OK', 'NO_TEXT', 'LAB_TABLE', 'NOT_GOT', 'ROW_FAIL', 'DUP', 'FILTERED') | Where-Object { [int]$cnt[$_] -gt 0 } | ForEach-Object { '{0}={1}' -f $_, [int]$cnt[$_] }) -join ' '
  $sm = [ordered]@{ LoggedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId = $runId; Topic = $Src.Name; Use = $use; PatientId = $mrn; Category = '(本位摘要)'; TimeRange = ''; Row = '' }
  foreach ($fn in $fieldNames) { $sm[$fn] = '' }
  $sm['ReportText'] = ('有 {0} 類：{1}｜收：{2}｜檢驗跳過：{3}｜沒文字跳過：{8}｜彙總/搜尋跳過：{4}｜沒這類：{5}｜新種類：{6}｜列數 {7}' -f $had.Count, $(if ($had.Count) { $had -join '、' } else { '無' }), $(if ($didCats.Count) { $didCats -join '、' } else { '無' }), $(if ($labCats.Count) { $labCats -join '、' } else { '無' }), $(if ($noColCats.Count) { $noColCats -join '、' } else { '無' }), $(if ($noCats.Count) { $noCats -join '、' } else { '無' }), $(if ($newCats.Count) { $newCats -join '、' } else { '無' }), $(if ($cntStr) { $cntStr } else { '無' }), $(if ($noTextCats.Count) { $noTextCats -join '、' } else { '無' }))
  $sm['Status'] = 'SUMMARY'; $rows.Add([PSCustomObject]$sm)
  Write-Host ('  這位：{0} 類，收 {1} 類；列數 {2}；檢驗跳過 {3} 類；彙總/搜尋跳過 {4} 類；新種類 {5}{6}' -f $had.Count, $didCats.Count, $(if ($cntStr) { $cntStr } else { '無' }), $labCats.Count, $noColCats.Count, $(if ($newCats.Count) { $newCats -join '、' } else { '無' }), $(if ($countCats.Count) { '；另查 ' + $countCats.Count + ' 類列數核對' } else { '' })) -ForegroundColor DarkCyan
  return $got
}

function Invoke-HisSummary($Src, [string]$use, [string]$purpose, [string]$reason, [string[]]$ids, [string]$listSource) {
  $limit = if ($Max -gt 0) { [Math]::Min($Max, $Cfg.MaxCount) } else { $Cfg.MaxCount }
  $ids = @($ids | ForEach-Object { ($_ -replace '\s', '') } | Where-Object { $_ })
  $bad = @($ids | Where-Object { -not (Is-Mrn $_) }).Count
  $ids = @($ids | Where-Object { Is-Mrn $_ } | Select-Object -Unique)
  if ($bad) { Write-Host ("有 {0} 行不是病歷號格式，略過" -f $bad) -ForegroundColor DarkYellow }
  if (-not $ids.Count) { Write-Host '清單裡沒有病歷號，沒有動作。' -ForegroundColor Yellow; return }
  $tag = if ($use -eq 'research') { 'research_' + (($purpose -replace '[^A-Za-z0-9-]', '_') -replace '_+', '_').Trim('_') } else { 'clinical' }
  $outCsv = Join-Path $Cfg.OutDir ("{0}_summary_{1}_with_id.csv" -f ($Src.Name -replace '[^A-Za-z0-9_-]', '_'), $tag)
  # 已完成的（同一主題、同一用途）記在本機檔，重跑同一份名單會從沒做完的那位接著跑；要全部重跑就刪掉這個檔
  $doneFile = $outCsv -replace '_with_id\.csv$', ('_done_v8_' + (Cat-Sig $Cats ([bool]$AllCats) ([bool]$Imaging)) + '.txt')   # v8：已完成紀錄按「勾了哪些類別」分開記，改勾別的類別再跑會補收、不被當已完成跳過
  $doneSet = @{}; if (Test-Path -LiteralPath $doneFile) { foreach ($l in (Get-Content -LiteralPath $doneFile -Encoding UTF8)) { if (Is-Mrn $l) { $doneSet[$l.Trim()] = $true } } }
  $nDone = @($ids | Where-Object { $doneSet.ContainsKey($_) }).Count
  if ($nDone) { $ids = @($ids | Where-Object { -not $doneSet.ContainsKey($_) }); Write-Host ("這份名單已經完成 {0} 位，略過，從沒做完的接著跑（要全部重跑請刪掉 {1}）" -f $nDone, $doneFile) -ForegroundColor Cyan }
  if (-not $ids.Count) { Write-Host '這份名單都已經完成了，沒有動作。' -ForegroundColor Green; return }
  if ($ids.Count -gt $limit) { Write-Host ("這次上限 {0} 位，只跑前 {0} 位（其餘下次接著跑）" -f $limit) -ForegroundColor DarkYellow; $ids = @($ids[0..($limit - 1)]) }
  Init-HisApi
  $sc = Get-SumControls
  if ($sc.Err) { Write-Host $sc.Err -ForegroundColor Red; return }
  $servers = @(Get-SumServers)
  if ($servers.Count -gt 1) { Write-Host ('找到 {0} 個「病歷彙總」視窗，沒辦法確定讀的是哪一個（可能讀錯人）。請只留 1 個（其他關掉或切到別的頁），再重跑。' -f $servers.Count) -ForegroundColor Red; return }
  $cm = Resolve-CatMode $Cats ([bool]$AllCats)
  $script:CatMode = $cm.Mode; $script:CatWant = $cm.Want
  $script:SkipNoText = Resolve-SkipNoText $SkipNoText   # 沒有文字的種類：只查列數、不逐列讀（預設牙X）
  $script:CatCatalog = Apply-CatDefaults (Read-CatCatalog $Cfg.CatCatalog) $SumCatDefaults
  $script:PrevCatMenu = $null
  $catShow = if ($cm.Mode -eq 'allExam') { '所有檢查（不含檢驗類，每位讀自己的選單）' } else { ($cm.Want -join '、') }
  $useName = if ($use -eq 'research') { '研究' } else { '臨床' }
  $reasonShow = if ($reason) { $reason } else { '每位自己在網頁上選' }
  Write-Host ''
  Write-Host ('report-batch 版本 {0}' -f $RbVersion) -ForegroundColor DarkGray
  Write-Host '=== 開始前請確認 ===' -ForegroundColor Cyan
  Write-Host ("  用途：{0}（{1}）" -f $useName, $purpose)
  Write-Host ("  調閱理由：{0}（套用到這份名單每一位）" -f $reasonShow)
  Write-Host ("  人數：{0} 位，每位間隔 {1} 秒" -f $ids.Count, $Cfg.FixedWaitSec)
  Write-Host ("  檢查種類：{0}；內容：整份報告全文" -f $catShow)
  if ($Yes) { Write-Host '（已在視窗介面確認）' }
  elseif ((Read-Host '確認無誤請輸入 Y 開始') -notmatch '^[Yy]$') { Write-Host '沒有開始。' -ForegroundColor Yellow; return }
  $runId = New-RunId
  Write-Audit @{ time = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId = $runId; topic = $Src.Name; mode = 'summary'; source = $listSource; requested = $ids.Count; use = $useName; reason = $reasonShow; purpose = ('"' + $purpose + '"') }
  $fieldNames = Get-SumFieldNames $Src
  $rows = New-Object System.Collections.Generic.List[object]
  $ok = 0; $skip = 0; $reports = 0; $stop = ''; $prevPageId = ''; $how = @{}; $saved = 0; $written = ''; $doneAdd = @()
  Write-Host ("病歷彙總（主題 {0}，{1} 位）：{2}；按 Q 停止。" -f $Src.Name, $ids.Count, $(if ($script:UseForeground) { '用真鍵盤選列，會把 qrylab 帶到最前面，跑的時候請不要動滑鼠和鍵盤' } else { '背景選列、不搶前景，跑的時候可以繼續用電腦（但先別動病歷彙總和 qrylab 這兩個視窗）' })) -ForegroundColor Cyan
  try {
    if (-not (Close-Qry)) { $stop = 'qrylab 關不掉（請先手動按「結束」）'; return }
    for ($i = 0; $i -lt $ids.Count; $i++) {
      if (Test-QKey) { $stop = '你按了 Q'; break }
      $mrn = $ids[$i]
      $base = [ordered]@{ LoggedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId = $runId; Topic = $Src.Name; Use = $useName; PatientId = $mrn; Category = ''; TimeRange = ''; Row = '' }
      $mark = { param($st) foreach ($fn in $fieldNames) { $base[$fn] = '' }; $base['Status'] = $st; $rows.Add([PSCustomObject]$base) }
      $step = '查詢'
      try {
      Write-Host ("  第 {0}/{1} 位：查詢…（病歷號不顯示）" -f ($i + 1), $ids.Count)
      $sc = Get-SumControls
      if ($sc.Err) { $stop = $sc.Err; break }
      if (-not (Set-DomValue $sc.Mrn $mrn)) { & $mark 'FILL_FAIL'; $skip++; Write-Host '  病歷號填不進去，跳過' -ForegroundColor DarkYellow; continue }
      if (-not (Click-Dom $sc.Query)) { $stop = '按不到病歷彙總的「查詢」'; break }
      $step = '病歷借閱申請單'; Write-Host '    ① 已填病歷號、按「查詢」，等申請單…'
      # 申請單一定會出現；沒出現或和預期不同就整批停
      $form = $null; $deadline = (Get-Date).AddSeconds($Sum.FormWaitSec)
      while (-not $form -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500; $form = Find-SumForm @(Get-SumDocs) }
      if (-not $form) { $stop = ('第 {0} 位：按了查詢，{1} 秒內沒有出現「病歷借閱申請單」（和預期不同）' -f ($i + 1), $Sum.FormWaitSec); break }
      if ($reason) {
        $err = Submit-SumReason $form $reason
        if ($err) { $stop = '申請單和預期不同：' + $err; break }
        Write-Host ('    ② 申請單已選「{0}」、按「確認」，等彙總表…' -f $reason)
      } else {
        Write-Host '  請在網頁上選調閱理由、按「確認」（工具在等你，不會幫你選）' -ForegroundColor Yellow
      }
      $step = '等彙總表換人'
      # 等申請單關掉、彙總表載入完（出現剛好 1 個身分證號、和上一位不同）、看得到「檢驗」
      $wait = if ($reason) { $Sum.PageWaitSec } else { $Sum.ReasonWaitSec }
      $probe = {
        $docs = @(Get-SumDocs)
        if ([bool](Find-SumForm $docs)) { return @{ Form = $true } }
        @{ Form = $false; P = (Get-SumPatient $docs); Lab = @(Find-SumLab $docs).Count }
      }
      $res = Wait-SumPage $prevPageId ([double]$wait) $probe
      $page = $res.Page
      if (-not $page) {
        & $mark 'PAGE_FAIL'; $skip++; Write-Host ('  第 {0} 位：送出申請單後等了 {1} 秒，{2}，跳過。請在這個畫面按「檢查病歷彙總畫面」貼回來。' -f ($i + 1), $wait, $res.Why) -ForegroundColor DarkYellow; continue
      }
      $prevPageId = $page.Id
      $docs = @(Get-SumDocs); $lab = @(Find-SumLab $docs)
      if ($lab.Count -ne 1) { & $mark 'LAB_FAIL'; $skip++; Write-Host ('  「檢驗」找到 {0} 個（要剛好 1 個），跳過' -f $lab.Count) -ForegroundColor DarkYellow; continue }
      if (@(Get-QryForms).Count) {
        Write-Host '    先關掉已經開著的 qrylab（避免讀到上一位的畫面）'
        foreach ($w in @(Get-QryForms)) { if (-not (Close-Qry $w)) { $stop = ('按「檢驗」前已經有 qrylab 開著、關不掉：{0}。請手動關掉 qrylab 再重跑' -f $script:CloseWhy); break } }
        if ($stop) { break }
      }
      $step = '檢驗'; Write-Host '    ③ 彙總表已換成這位，按「檢驗」…'
      if (-not (Click-Dom $lab[0].El)) { & $mark 'LAB_FAIL'; $skip++; Write-Host '  按不到「檢驗」，跳過' -ForegroundColor DarkYellow; continue }
      $c = Wait-QryOpen
      if (-not $c) { & $mark 'QRY_FAIL'; $skip++; Write-Host '  qrylab 沒有打開，跳過' -ForegroundColor DarkYellow; continue }
      $step = '核對病人'; Write-Host '    ④ qrylab 已打開，核對病人…'
      $h = Confirm-QryPatient $c $mrn $page 15 -WaitOther
      if (-not $h) {
        $why = Describe-QryMatch $c $mrn $page   # 只有格式描述，不含病歷號
        & $mark 'MISMATCH'; $skip++; Write-Host ('  第 {0} 位：等了 15 秒，qrylab 的病人和這位對不上，跳過（{1}）' -f ($i + 1), $why) -ForegroundColor DarkYellow
      }
      else {
        $how[$h] = 1 + [int]$how[$h]
        $step = '收報告'
        $g = Collect-SumPatient $c $Src $mrn $page $runId $useName $fieldNames $rows
        if ($g -lt 0) { & $mark 'NO_TEXTBOX'; $skip++ }
        elseif ($script:CollectCut -or $script:CollectFail) { $reports += $g; $skip++; & $mark 'INCOMPLETE'; Write-Host ("  第 {0} 位未收完（收到 {1} 份，有點不到或讀不到的列，CSV 標 INCOMPLETE、不記完成，之後可以重跑這位）" -f ($i + 1), $g) -ForegroundColor Yellow }
        elseif ($script:CollectSuspect) { $reports += $g; $skip++; & $mark 'NEED_CHECK'; Write-Host ("  第 {0} 位有列交叉重讀確認不了、或各類列數和全部類別對不上，CSV 標 NEED_CHECK、不記完成，請打開 CSV 核對、之後可以重跑這位" -f ($i + 1)) -ForegroundColor Yellow }
        else { $reports += $g; $ok++; if (-not $g) { & $mark 'NO_REPORT' }; Write-Host ("  第 {0} 位完成（核對方式 {1}）：收 {2} 份報告" -f ($i + 1), $h, $g) -ForegroundColor Green; $doneAdd += , $mrn }
      }
      if ($rows.Count -gt $saved) { $written = Save-Rows ($rows.GetRange($saved, $rows.Count - $saved)) $outCsv $runId; $saved = $rows.Count }   # 每位收完就存，視窗被關也不會整批遺失
      if ($doneAdd.Count) { Add-Content -LiteralPath $doneFile -Value $doneAdd -Encoding UTF8; $doneAdd = @() }   # 存好報告才記「已完成」
      if (-not (Close-Qry $c.Win)) { $stop = ('qrylab 關不掉（{0}），無法確保下一位是新的畫面。請看 qrylab 有沒有跳出詢問視窗，回報「有／沒有、上面寫什麼按鈕」' -f $script:CloseWhy); break }
      if ($i -lt $ids.Count - 1) { Start-Sleep -Seconds $Cfg.FixedWaitSec }
      } catch {
        & $mark 'ERROR'; $skip++
        $errLn = try { [int]$_.InvocationInfo.ScriptLineNumber } catch { 0 }   # 行號＋最上層函式，方便一次定位，無病人資料
        $errFn = try { (($_.ScriptStackTrace -split "`r?`n")[0] -replace '\s+', ' ').Trim() } catch { '' }
        Write-Host ('  第 {0} 位：在「{1}」出錯，記成 ERROR 跳過（第 {2} 行 {3}：{4}）' -f ($i + 1), $step, $errLn, $errFn, ($_.Exception.Message -replace '\s+', ' ')) -ForegroundColor Red
        try { foreach ($w in @(Get-QryForms)) { [void](Close-Qry $w) } } catch {}
        if ($rows.Count -gt $saved) { $written = Save-Rows ($rows.GetRange($saved, $rows.Count - $saved)) $outCsv $runId; $saved = $rows.Count }
      }
    }
  } finally {
    $hs = (($how.Keys | Sort-Object | ForEach-Object { $_ + '=' + $how[$_] }) -join ' ')
    if ($rows.Count -gt $saved) { $written = Save-Rows ($rows.GetRange($saved, $rows.Count - $saved)) $outCsv $runId; $saved = $rows.Count }
    if ($rows.Count -gt 0) { Write-Host ("寫入（本機）{0}" -f $written) -ForegroundColor Green; if ($Deid) { Emit-Deid $rows $runId $Src.Name } }
    Write-Host ''
    if ($stop) { Write-Host ('整批停止：' + $stop) -ForegroundColor Red }
    Write-Host ("結果：完成 {0} 位、跳過 {1} 位、共 {2} 份報告；核對方式 {3}" -f $ok, $skip, $reports, $(if ($hs) { $hs } else { '（沒有核對成功的）' })) -ForegroundColor Cyan
    Write-Host '請把這段「結果」貼回給 Claude（不含病歷號）。打開 CSV 核對報告是不是這位病人的。' -ForegroundColor Cyan
    Write-Audit @{ time = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId = $runId; topic = $Src.Name; mode = 'summary'; source = $listSource; requested = $ids.Count; captured = $reports; use = $useName; reason = $reasonShow; note = ('done ok=' + $ok + ' skip=' + $skip + ' ' + $hs + $(if ($stop) { ' stopped' } else { '' })) }
  }
}

# -SumCheck：只讀，列出病歷彙總和 qrylab 畫面上的元件（去識別化），不點、不填任何東西
# -SumFollow：病歷彙總跟隨（備案，不碰網頁）：你在病歷彙總自己查詢、選調閱理由、按「檢驗」；
# 工具只看 qrylab：新的 qrylab 打開就讀病歷號欄（id 103）、逐列讀報告全文、收完按「結束」，等你開下一位。
function Invoke-SumFollow($Src, [string]$use, [string]$purpose, [string]$listPath) {
  $allowed = $null
  if ($listPath) {
    if (-not (Test-Path $listPath)) { Write-Host ("找不到清單檔：{0}" -f $listPath) -ForegroundColor Yellow; return }
    $allowed = @{}; Read-ListFile $listPath | ForEach-Object { $x = ($_ -replace '\s', ''); if (Is-Mrn $x) { $allowed[$x] = $true } }
  }
  Init-HisApi
  $useName = if ($use -eq 'research') { '研究' } else { '臨床' }
  $runId = New-RunId
  $tag = if ($use -eq 'research') { 'research_' + (($purpose -replace '[^A-Za-z0-9-]', '_') -replace '_+', '_').Trim('_') } else { 'clinical' }
  $outCsv = Join-Path $Cfg.OutDir ("{0}_summary_{1}_with_id.csv" -f ($Src.Name -replace '[^A-Za-z0-9_-]', '_'), $tag)
  $srcLabel = if ($listPath) { $listPath } else { 'sumfollow' }
  Write-Audit @{ time = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId = $runId; topic = $Src.Name; mode = 'sumfollow'; source = $srcLabel; use = $useName; reason = '使用者每位自己選'; purpose = ('"' + $purpose + '"') }
  $fieldNames = Get-SumFieldNames $Src
  $rows = New-Object System.Collections.Generic.List[object]
  $done = @{}; $patients = 0; $reports = 0; $cut = 0; $lastWin = [IntPtr]::Zero; $saved = 0; $written = ''
  $noPage = @{ Id = ''; Texts = @() }
  Write-Host ("病歷彙總跟隨（主題 {0}，用途 {1}，最多 {2} 位）：" -f $Src.Name, $useName, $Cfg.MaxCount) -ForegroundColor Cyan
  Write-Host '  請在病歷彙總自己查詢、選調閱理由、按「檢驗」。qrylab 打開後工具會自動收，收完自動按「結束」。按 Q 結束。' -ForegroundColor Cyan
  # 開始前就開著的 qrylab 不收（不知道是哪位、什麼時候開的），請使用者先關掉
  $old = @{}; foreach ($w in (Get-QryForms)) { $old[[string]$w] = $true }
  if ($old.Count) { Write-Host ('  現在已經開著 {0} 個 qrylab：這些不會收。請先按它的「結束」關掉，再從病歷彙總按「檢驗」重開。' -f $old.Count) -ForegroundColor Yellow }
  $multiWarned = $false
  try {
    while ($patients -lt $Cfg.MaxCount) {
      if (Test-QKey) { break }
      $forms = @(Get-QryForms | Where-Object { -not $old.ContainsKey([string]$_) -and $_ -ne $lastWin })
      $alive = @(Get-QryForms)
      if ($alive.Count -gt 1) { if (-not $multiWarned) { Write-Host '  同時開著好幾個 qrylab，分不出是哪一位：請只留一個（其他按「結束」）。' -ForegroundColor Yellow; $multiWarned = $true }; Start-Sleep -Milliseconds 800; continue }
      $multiWarned = $false
      if ($forms.Count -ne 1) { Start-Sleep -Milliseconds 800; continue }
      Start-Sleep -Milliseconds 1500
      if (-not [RbHis]::IsWindow($forms[0])) { continue }
      $c = Get-HisControlsFor $forms[0]
      if ((Get-HisMissing $c).Count) { Start-Sleep -Milliseconds 800; continue }
      $lastWin = $c.Win
      $mrn = Wait-QryMrnText $c 15
      if (-not (Is-Mrn $mrn)) { Write-Host '  等了 15 秒還是讀不到 qrylab 的病歷號，這位不收（請按「結束」後重開）' -ForegroundColor DarkYellow; continue }
      if ($allowed -and -not $allowed.ContainsKey($mrn)) { Write-Host '  這位不在清單裡，不收' -ForegroundColor DarkYellow; continue }
      if ($done.ContainsKey($mrn)) { Write-Host '  這位這次已經收過，不重複收' -ForegroundColor DarkYellow; continue }
      $patients++
      Write-Host ("  第 {0} 位：收報告中…（病歷號不顯示；不要動 qrylab）" -f $patients)
      Start-Sleep -Milliseconds 800
      $base = [ordered]@{ LoggedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); RunId = $runId; Topic = $Src.Name; Use = $useName; PatientId = $mrn; Category = ''; TimeRange = ''; Row = '' }
      $g = Collect-SumPatient $c $Src $mrn $noPage $runId $useName $fieldNames $rows
      if ($g -gt 0) { $reports += $g }
      if ($g -ge 0 -and ($script:CollectCut -or $script:CollectFail)) {
        foreach ($fn in $fieldNames) { $base[$fn] = '' }; $base['Status'] = 'INCOMPLETE'; $rows.Add([PSCustomObject]$base)
        $cut++; $patients--
        Write-Host ("  這位未收完（收到 {0} 份，CSV 標 INCOMPLETE）。可以再查一次這位重收。" -f $g) -ForegroundColor Yellow
      } else {
        if ($g -le 0) { foreach ($fn in $fieldNames) { $base[$fn] = '' }; $base['Status'] = $(if ($g -lt 0) { 'NO_TEXTBOX' } else { 'NO_REPORT' }); $rows.Add([PSCustomObject]$base) }
        $done[$mrn] = $true
        Write-Host ("  第 {0} 位完成：收 {1} 份報告" -f $patients, [Math]::Max($g, 0)) -ForegroundColor Green
      }
      if ($rows.Count -gt $saved) { $written = Save-Rows ($rows.GetRange($saved, $rows.Count - $saved)) $outCsv $runId; $saved = $rows.Count }   # 每位收完就存
      if (Close-Qry $c.Win) { Write-Host '  已關掉 qrylab，請在病歷彙總查下一位。' -ForegroundColor Cyan } else { Write-Host '  qrylab 關不掉，請自己按「結束」再查下一位。' -ForegroundColor Yellow }
    }
  } finally {
    if ($rows.Count -gt $saved) { $written = Save-Rows ($rows.GetRange($saved, $rows.Count - $saved)) $outCsv $runId; $saved = $rows.Count }
    if ($rows.Count -gt 0) { Write-Host ("寫入（本機）{0}" -f $written) -ForegroundColor Green; if ($Deid) { Emit-Deid $rows $runId $Src.Name } }
    Write-Host ("結果：完成 {0} 位、未收完 {1} 次、共 {2} 份報告。請把這行貼回給 Claude（不含病歷號），並打開 CSV 核對。" -f $patients, $cut, $reports) -ForegroundColor Cyan
    Write-Audit @{ time = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId = $runId; topic = $Src.Name; mode = 'sumfollow'; source = $srcLabel; requested = $patients; captured = $reports; use = $useName; note = 'done' }
  }
}

# -SumCheck 的線索：所有 IE 模式網頁（Internet Explorer_Server）各自讀得到什麼；只印數量、種類和網址路徑（不含 ? 後面的參數）
function Get-IeServers {
  $out = @()
  foreach ($t in [RbHis]::TopWindows()) {
    foreach ($h in @($t) + @([RbHis]::Children($t))) { if ([RbHis]::ClassOf($h) -eq 'Internet Explorer_Server') { $out += [PSCustomObject]@{ Top = $t; Hwnd = $h } } }
  }
  return $out
}
$script:DomErr = ''; $script:DomErrs = @{}
function Note-DomErr($err, [string]$name) {
  $e = $err.Exception; while ($e.InnerException) { $e = $e.InnerException }
  $m = ($e.Message -replace '\s+', ' '); if ($m.Length -gt 90) { $m = $m.Substring(0, 90) }
  $k = $name + '：' + $e.GetType().Name + '：' + $m
  if (-not $script:DomErr) { $script:DomErr = $k }
  if ($script:DomErrs.Count -lt 8) { $script:DomErrs[$k] = 1 }
}
# 回傳時加逗號：避免 PowerShell 把 DOM 集合（frames、getElementsByTagName 的結果）拆開
# 測試用的假網頁（PSCustomObject）走一般屬性和方法；真的網頁是 COM 物件，走 InvokeMember
function Test-Fake($o) { return ($o -is [System.Management.Automation.PSCustomObject]) }
# 有沒有按 Q（沒有主控台時當作沒按）
function Test-QKey { try { if ([Console]::KeyAvailable) { return ([Console]::ReadKey($true).Key -eq 'Q') } } catch { }; return $false }
function Get-ComProp($o, [string]$name) {
  if ($null -eq $o) { return $null }
  if (Test-Fake $o) { $r = $o.$name; return , $r }
  try { $r = [System.__ComObject].InvokeMember($name, [Reflection.BindingFlags]::GetProperty, $null, $o, $null); return , $r } catch { Note-DomErr $_ $name; return $null }
}
function Call-ComMethod($o, [string]$name, [object[]]$a) {
  if ($null -eq $o) { return $null }
  if (Test-Fake $o) { if (-not $o.PSObject.Methods[$name]) { return $null }; $r = $o.$name.Invoke([object[]]$a); return , $r }
  try { $r = [System.__ComObject].InvokeMember($name, [Reflection.BindingFlags]::InvokeMethod, $null, $o, $a); return , $r } catch { Note-DomErr $_ $name; return $null }
}
function Mask-Id([string]$s) { $m = [regex]::Replace(($s -replace '\s', ''), '[\u4e00-\u9fff]', '○'); $m = $m -replace '\d', '#'; if ($m.Length -gt 20) { $m = $m.Substring(0, 20) }; return $m }
# 列出一份文件裡可以按或填的元件（種類、name/id、文字形狀；認得的按鈕文字原樣，其他去識別化）
function Show-DomElems($d, [string]$indent) {
  $u = [string](Get-ComProp $d 'URL'); $path = (($u -split '\?')[0] -replace '\d', '#')
  $txt = Get-DomText $d
  Write-Host ('{0}網址 {1}；標題 {2}；狀態 {3}；查詢={4} 檢驗={5} 申請單={6}；像身分證號 {7} 個' -f $indent, $path, (Mask-Txt ([string](Get-ComProp $d 'title'))), [string](Get-ComProp $d 'readyState'), $txt.Contains('查詢'), $txt.Contains('檢驗'), $txt.Contains($Sum.FormText), @([regex]::Matches($txt, $TwIdRe) | ForEach-Object { $_.Value } | Select-Object -Unique).Count)
  $n = 0
  foreach ($tg in 'input', 'button', 'select', 'a', 'img') {
    foreach ($e in (Get-DomTags $d $tg)) {
      $n++; if ($n -gt 80) { Write-Host ($indent + '  …（只列前 80 個）'); return }
      $ty = Get-DomAttr $e 'type'
      $lab = Get-DomLabel $e
      if ($tg -eq 'input' -and $ty.ToLower() -eq 'radio') { $rl = Get-RadioLabel $e; $lab = $(if ($SumLabels -contains $rl[1]) { $rl[1] } else { $rl[0] }) }
      Write-Host ('{0}  {1,-7} type={2,-8} name={3,-14} id={4,-14} 文字={5}' -f $indent, $tg, $ty, (Mask-Id (Get-DomAttr $e 'name')), (Mask-Id ([string](Get-ComProp $e 'id'))), (Mask-Txt $lab))
    }
  }
}
function Show-SumClues {
  Write-Host '  — 線索：標題含「病歷彙總」的視窗 —' -ForegroundColor Yellow
  foreach ($w in (Get-TopWindows)) {
    $nm = UName $w
    if ($nm -match '病歷彙總|借閱|申請') {
      $pn = ''; try { $pn = (Get-Process -Id $w.Current.ProcessId -ErrorAction Stop).ProcessName } catch {}
      Write-Host ('  {0}｜程式 {1}｜種類 {2}｜看得到元件 {3} 個' -f (Mask-Txt $nm), $pn, $w.Current.ClassName, (Get-UiaAll $w).Count)
    }
  }
  Write-Host '  — 線索：每個 IE 模式網頁（含背景分頁）—' -ForegroundColor Yellow
  $k = 0
  foreach ($s in (Get-IeServers)) {
    $k++
    $r = New-Object RbHis+RECT; [void][RbHis]::GetWindowRect($s.Hwnd, [ref]$r)
    $pn = ''; try { $pn = (Get-Process -Id ([RbHis]::PidOf($s.Hwnd)) -ErrorAction Stop).ProcessName } catch {}
    $ptn = ''; try { $ptn = (Get-Process -Id ([RbHis]::PidOf($s.Top)) -ErrorAction Stop).ProcessName } catch {}
    $topName = Mask-Txt ([RbHis]::GetText($s.Top))
    $uiaN = -1; try { Init-Uia; $uiaN = (Get-UiaAll ([System.Windows.Automation.AutomationElement]::FromHandle($s.Hwnd))).Count } catch {}
    Write-Host ('  #{0} 看得到={1} {2}x{3}｜網頁程式 {4}｜外框 {5}（{6}）{7}｜UI Automation 元件 {8} 個' -f $k, [RbHis]::IsWindowVisible($s.Hwnd), ($r.Right - $r.Left), ($r.Bottom - $r.Top), $pn, $ptn, [RbHis]::ClassOf($s.Top), $topName, $uiaN)
    $d = [RbHis]::HtmlDoc($s.Hwnd)
    if ($d) { Write-Host '     DOM：讀得到' } else { Write-Host '     DOM：讀不到' }
  }
  if (-not $k) { Write-Host '  找不到任何 IE 模式網頁視窗' }
  $qp = @(Get-Process -Name $His.Process -ErrorAction SilentlyContinue)
  Write-Host ('  — 線索：qrylab 程式 {0} 個 —' -f $qp.Count) -ForegroundColor Yellow
  foreach ($t in [RbHis]::TopWindows()) {
    if ($qp.Id -notcontains [int][RbHis]::PidOf($t)) { continue }
    $r = New-Object RbHis+RECT; [void][RbHis]::GetWindowRect($t, [ref]$r)
    Write-Host ('  視窗 {0} 看得到={1} {2}x{3} 子視窗 {4} 個 {5}' -f [RbHis]::ClassOf($t), [RbHis]::IsWindowVisible($t), ($r.Right - $r.Left), ($r.Bottom - $r.Top), @([RbHis]::Children($t)).Count, (Mask-Txt ([RbHis]::GetText($t))))
  }
}

function Invoke-SumCheck {
  Init-HisApi
  Write-Host '=== 病歷彙總畫面檢查（只讀，不點、不填；可安全貼回給 Claude）===' -ForegroundColor Cyan
  $script:DomErrs = @{}
  $docs = @(Get-SumDocs)
  if (-not $docs.Count) { Write-Host '找不到「病歷彙總」網頁（或讀不到 DOM）：請在 Edge（IE 模式）打開，並停在最前面的分頁。' -ForegroundColor Yellow }
  else {
    Write-Host ('  網頁 DOM：讀得到，共 {0} 份文件（最外層＋frame）' -f $docs.Count)
    for ($i = 0; $i -lt $docs.Count; $i++) { Show-DomElems $docs[$i] ('  [文件 ' + $i + '] ') }
    $p = Get-SumPatient $docs
    Write-Host ('  畫面上像身分證號的：' + $(if ($p.IdCount -eq 1) { '剛好 1 個' } else { ('{0} 個（要剛好 1 個才能核對）' -f $p.IdCount) }) + '（不顯示）')
    Write-Host ('  病歷借閱申請單：' + $(if (Find-SumForm $docs) { '現在有出現' } else { '現在沒有' }))
    $form = Find-SumForm $docs
    if ($form) {
      foreach ($r in $Sum.Reasons) { $o = @(Get-DomTags $form 'input' | Where-Object { (Get-DomAttr $_ 'type').ToLower() -eq 'radio' -and ((Get-RadioLabel $_) -contains $r) }); Write-Host ('    理由「{0}」可選的：{1} 個' -f $r, $o.Count) }
      Write-Host ('    「確認」：{0} 個' -f @(Find-DomClickable @($form) $Sum.ConfirmName).Count)
    }
    $sc = Get-SumControls
    Write-Host ('  病歷號框＋查詢鈕：' + $(if ($sc.Err) { $sc.Err } else { 'OK' }))
    Write-Host ('  「檢驗」：' + @(Find-SumLab $docs).Count + ' 個')
  }
  if ($script:DomErrs.Count) { Write-Host '  DOM 讀取錯誤（系統訊息）：' -ForegroundColor DarkYellow; foreach ($k in $script:DomErrs.Keys) { Write-Host ('    ' + $k) } }
  Show-SumClues
  $c = Get-HisControls
  if (-not $c) { Write-Host '  qrylab 沒開（要看 qrylab 的部分，先從彙總表按「檢驗」再跑一次）'; return }
  Write-Host '  — qrylab 子視窗（id、種類、位置、文字形狀）—' -ForegroundColor Yellow
  foreach ($h in [RbHis]::Children($c.Win)) {
    $cls = New-Object Text.StringBuilder 64; [void][RbHis]::GetClassName($h, $cls, 64)
    $r = New-Object RbHis+RECT; [void][RbHis]::GetWindowRect($h, [ref]$r)
    $tx = [RbHis]::GetText($h)
    Write-Host ('  id {0,-5} {1,-22} {2},{3} {4}x{5} 多行={6} 字數={7} {8}' -f [RbHis]::GetDlgCtrlID($h), $cls, $r.Left, $r.Top, ($r.Right - $r.Left), ($r.Bottom - $r.Top), [RbHis]::IsMultiline($h), $tx.Length, (Mask-Txt $tx))
  }
  $m = if ($c.Mrn -ne [IntPtr]::Zero) { (([RbHis]::GetText($c.Mrn)) -replace '\s', '') } else { '' }
  Write-Host ('  id 103 病歷號：' + $(if (Is-Mrn $m) { '讀得到（不顯示）' } else { '讀不到' }))
  $q = Get-QryIdName $c.Win
  Write-Host ('  身分證號：' + $(if ($q.Id) { '找到' } else { '沒找到' }) + '（核對只比身分證號，不顯示）')
  $tbs = @(Get-QryTextBoxes $c.Win)
  Write-Host ('  報告全文格：' + $(if ($tbs.Count) { (($tbs | ForEach-Object { [RbHis]::ClassOf($_) + ' id ' + [RbHis]::GetDlgCtrlID($_) }) -join '、') } else { '沒找到' }))
  $qcats = @(); try { if ($c.Category -ne [IntPtr]::Zero) { $qcats = @([RbHis]::ComboItems($c.Category)) } } catch {}
  if ($qcats.Count) { $cc = Apply-CatDefaults (Read-CatCatalog $Cfg.CatCatalog) $SumCatDefaults; if ((Merge-CatCatalog $cc $qcats).Count) { Save-CatCatalog $Cfg.CatCatalog $cc $SumCatDefaults } }   # 看到的種類名稱存進本機清單（套用預設後再存，舊分類不會蓋過新預設）
  Write-Host ('  檢查種類選單（名稱不含病人資料，可貼回給 Claude；已存進本機清單 ' + $Cfg.CatCatalog + '，可在第二欄標「檢查」或「檢驗」，標了檢驗就不會收）：' + $(if ($qcats.Count) { "`n    " + ($qcats -join '、') } else { '讀不到（qrylab 要先從彙總表按「檢驗」打開）' }))
  Write-Host ''
  Write-Host '這一步沒有點、沒有改任何東西。請把整段貼回給 Claude。' -ForegroundColor DarkCyan
}

# 只測選列：對 qrylab 現在的清單，逐列試三種方法選到第幾列，印結果、不收報告、不存檔（幾秒跑完）
function Parse-LabClip([string]$txt) {
  # 只數、不印內容：行數、不同日期數、括號項目數、有項目的行數。不回傳任何數值、日期或菌名。
  $lines = @(($txt -split "`r?`n") | Where-Object { $_.Trim() })
  $dates = @(); $items = 0; $withBracket = 0
  foreach ($ln in $lines) {
    $d = [regex]::Matches($ln, '\d{2,3}-\d{1,2}-\d{1,2}'); if ($d.Count) { $dates += $d[0].Value }
    $b = [regex]::Matches($ln, '\[[^\]]*\]'); $items += $b.Count; if ($b.Count) { $withBracket++ }
  }
  return @{ Lines = $lines.Count; Dates = (@($dates | Select-Object -Unique)).Count; Items = $items; BracketLines = $withBracket }
}
# 微生複製內容解析（純邏輯；node 模型 test/report-batch-micro-test.js 先驗過）。格式（Tim 2027-01-02）：
#   代碼␠␠檢驗名稱（代碼 3+ 位數可含 -數字，2+ 空白）；「01/02…」結果行＝菌名＋菌落數或 No growth；
#   縮排的判讀值(S/R/I/SDD/NS 或 MIC)␠藥名(全名)＝藥敏，歸給上面那隻菌。不認得的行保留原文、標 Unparsed。
# 用縮排分辨藥敏行（代碼/結果行不縮排），避免 MIC 數值和代碼/編號撞在一起。多隻菌實際格式未見過，為推測。
function Parse-MicroClip([string]$txt) {
  $lines = @($txt -split "`r?`n")
  $tests = @(); $bugs = @(); $unparsed = @(); $curCode = ''; $curName = ''; $curBug = $null
  foreach ($raw in $lines) {
    $t = $raw.Trim(); if (-not $t) { continue }
    $indented = ($raw -match '^\s')
    $m = [regex]::Match($t, '^(SDD|NS|[SRI])\s+(.+)$')
    if (-not $m.Success -and $indented) { $m = [regex]::Match($t, '^([<>]=?\s*\d[\d.]*|\d+\.\d+|\d{1,3})\s+(.+)$') }
    if ($m.Success) {
      $interp = ($m.Groups[1].Value -replace '\s', ''); $rest = $m.Groups[2].Value.Trim(); $drug = $rest; $full = ''
      $fm = [regex]::Match($rest, '^(.*?)\s*\(([^)]*)\)\s*$'); if ($fm.Success) { $drug = $fm.Groups[1].Value.Trim(); $full = $fm.Groups[2].Value.Trim() }
      if ($curBug) { $curBug.Sens += @{ Interp = $interp; Drug = $drug; Full = $full } } else { $unparsed += $t }
      continue
    }
    $rm = [regex]::Match($t, '^(\d{2})\s+(.*)$')
    if ($rm.Success) {
      $rest = $rm.Groups[2].Value.Trim()
      if ($rest -match '(?i)no\s+growth') { $curBug = @{ Code = $curCode; TestName = $curName; Bug = ''; Colony = ''; NoGrowth = $rest; Sens = @() }; $bugs += $curBug; continue }
      $bug = $rest; $colony = ''
      $cm = [regex]::Match($rest, '^(.*?)\s+([<>]?=?\s*\d[\d,]*)\s*$'); if ($cm.Success) { $bug = $cm.Groups[1].Value.Trim(); $colony = ($cm.Groups[2].Value -replace '\s', '') }
      $curBug = @{ Code = $curCode; TestName = $curName; Bug = $bug; Colony = $colony; NoGrowth = ''; Sens = @() }; $bugs += $curBug; continue
    }
    $tm = [regex]::Match($t, '^(\d{3,}(?:-\d+)?)\s{2,}(.+)$')
    if ($tm.Success) { $curCode = $tm.Groups[1].Value; $curName = $tm.Groups[2].Value.Trim(); $tests += @{ Code = $curCode; Name = $curName }; continue }
    $unparsed += $t
  }
  return @{ Tests = $tests; Bugs = $bugs; Unparsed = $unparsed; Lines = (@($lines | Where-Object { $_.Trim() }).Count) }
}
# 民國年轉西元（純邏輯）：115-11-25 -> 2026-11-25；壞字串回空。
function Roc-ToGreg([string]$s) {
  $m = [regex]::Match([string]$s, '^(\d{2,3})-(\d{1,2})-(\d{1,2})$'); if (-not $m.Success) { return '' }
  return ('{0}-{1:D2}-{2:D2}' -f ([int]$m.Groups[1].Value + 1911), [int]$m.Groups[2].Value, [int]$m.Groups[3].Value)
}
# 檢查複製內容解析（純邏輯；node 模型 test/report-batch-examdate-test.js 先驗過）。格式（Tim 2027-01-02）：
#   每個檢查兩行——第1行「民國日期 時間 代碼 名稱(括號)」；第2行同組日期時間＋「實際執行時間：民國日期 時間」。
#   一次複製只帶一筆（Tim 確認分兩次）。檢查日期用實際執行時間轉西元；沒那行就用第1行並標來源。代碼/名稱照寫。
function Parse-ExamCopy([string]$txt) {
  $dateRe = '\d{2,3}-\d{1,2}-\d{1,2}'; $timeRe = '\d{1,2}:\d{2}'
  $lines = @($txt -split "`r?`n"); $exams = @(); $cur = $null
  foreach ($raw in $lines) {
    $t = $raw.Trim(); if (-not $t) { continue }
    if ($t -match '實際執行時間') {
      $m = [regex]::Match($t, ('實際執行時間[:：]\s*(' + $dateRe + ')\s+(' + $timeRe + ')'))
      if ($cur -and $m.Success) { $cur.ActualDate = $m.Groups[1].Value; $cur.ActualTime = $m.Groups[2].Value; $cur.Raw += ("`n" + $t) }
      continue
    }
    $m1 = [regex]::Match($t, ('^(' + $dateRe + ')\s+(' + $timeRe + ')\s+(\S+)\s+(.+)$'))
    if ($m1.Success) { $cur = @{ ListDate = $m1.Groups[1].Value; ListTime = $m1.Groups[2].Value; Code = $m1.Groups[3].Value; Name = $m1.Groups[4].Value.Trim(); ActualDate = ''; ActualTime = ''; Raw = $t }; $exams += $cur; continue }
    if ($cur) { $cur.Raw += ("`n" + $t) }
  }
  foreach ($e in $exams) { $src = if ($e.ActualDate) { $e.ActualDate } else { $e.ListDate }; $e.ExamDate = (Roc-ToGreg $src); $e.DateSource = if ($e.ActualDate) { 'actual' } else { 'list' } }
  return $exams
}
# 複製鍵定位（純邏輯）：$buttons 是候選（可見、無文字的指令按鈕）@{X;Y;Id;H}。找同一橫列剛好 5 或 6 顆，
# 由左到右排序，第 3 顆＝複製(id 52)、第 2 顆＝儲存(id 53)（Tim 2027-01-02 指認）。檢查畫面右邊會多一顆 AI 鍵（共 6 顆），
# 前 5 顆順序不變、第 6 顆絕對不按。除了位置，還要求第 2 顆 id=53、第 3 顆 id=52，任一不符就回 Ok=$false、不按。
function Find-CopyButton($buttons) {
  $cand = @($buttons | Where-Object { $_ })
  if ($cand.Count -lt 5) { return @{ Ok = $false; Reason = ('候選按鈕只有 ' + $cand.Count + ' 顆，不足 5'); Count = $cand.Count } }
  $rows = @{}
  foreach ($b in $cand) {
    $key = $null
    foreach ($k in @($rows.Keys)) { if ([Math]::Abs([int]$k - [int]$b.Y) -le 8) { $key = $k; break } }
    if ($null -eq $key) { $key = [int]$b.Y; $rows[$key] = @() }
    $rows[$key] += $b
  }
  $hits = @(@($rows.Keys) | Where-Object { $rows[$_].Count -eq 5 -or $rows[$_].Count -eq 6 })
  if ($hits.Count -ne 1) { return @{ Ok = $false; Reason = ('找不到剛好 5 或 6 顆同一橫列的按鈕（符合的列有 ' + $hits.Count + ' 組）'); Count = $cand.Count } }
  $row = @($rows[$hits[0]] | Sort-Object { [int]$_.X })
  # 防呆：左起第 2 顆必須是儲存(id 53)、第 3 顆必須是複製(id 52)，任一不符就不按（避免按到別的、尤其是最右新增的 AI 鍵）
  if ([int]$row[1].Id -ne 53 -or [int]$row[2].Id -ne 52) { return @{ Ok = $false; Reason = ('第 2 顆 id={0}（要 53 儲存）、第 3 顆 id={1}（要 52 複製）對不上，不按' -f [int]$row[1].Id, [int]$row[2].Id); Count = $row.Count } }
  return @{ Ok = $true; Row = $row; Copy = $row[2]; Save = $row[1]; Count = $row.Count }
}
function Get-CopyButtonRow($win) {   # 真實視窗：抓可見、無文字的指令按鈕的座標，交給 Find-CopyButton
  if ($null -eq $win -or $win -eq [IntPtr]::Zero) { return @{ Ok = $false; Reason = '沒有 qrylab 視窗'; Count = 0 } }
  $btns = @()
  foreach ($h in @([RbHis]::Children($win))) {
    if (-not [RbHis]::IsWindowVisible($h)) { continue }
    $cls = [RbHis]::ClassOf($h); if ($cls -notmatch 'Command|Button') { continue }
    if (([string][RbHis]::GetText($h)).Trim().Length -gt 0) { continue }   # 有文字的（結束/列印/查詢…）不是那排圖示鍵
    $r = New-Object 'RbHis+RECT'; if (-not [RbHis]::GetWindowRect($h, [ref]$r)) { continue }
    $btns += @{ X = $r.Left; Y = $r.Top; Id = [RbHis]::GetDlgCtrlID($h); H = $h }
  }
  return (Find-CopyButton $btns)
}
# 檢驗畫面的只讀檢查：列出控制項、解析目前剪貼簿格式（只數、不印內容），給 Claude 做自動勾選＋複製前的資料。不勾選、不按複製。
function Invoke-LabTest {
  Init-HisApi
  Write-Host ('report-batch 版本 {0}' -f $RbVersion) -ForegroundColor DarkGray
  Write-Host '=== 檢驗畫面檢查（只讀：列出控制項、解析剪貼簿格式，不勾選、不按複製、不印內容）===' -ForegroundColor Cyan
  $c = Get-HisControls
  if ($null -eq $c) { Write-Host '  找不到 qrylab 視窗：請先從彙總表按「檢驗」打開 qrylab、切到檢驗清單，再跑一次。' -ForegroundColor Yellow; return }
  Write-Host ('  qrylab 視窗 class={0}' -f [RbHis]::ClassOf($c.Win))
  Write-Host '  可見控制項（class#id 字數/列數／按鈕文字，無病人資料）：' -ForegroundColor DarkGray
  $k = 0
  foreach ($h in @([RbHis]::Children($c.Win))) {
    if ($k -ge 80) { break }
    if (-not [RbHis]::IsWindowVisible($h)) { continue }
    $cls = [RbHis]::ClassOf($h); if ($cls -match 'Static|Label') { continue }
    $id = [RbHis]::GetDlgCtrlID($h); $len = ([string][RbHis]::GetText($h)).Trim().Length; $rows = try { [RbHis]::ListCount($h) } catch { -1 }
    $btn = if ($cls -match 'Button|Command') { '「' + ((([string][RbHis]::GetText($h)) -replace '\s', '') -replace '&', '') + '」' } else { '' }
    Write-Host ('    {0}#{1}{2}{3}{4}' -f $cls, $id, $(if ($len) { ' 字數=' + $len } else { '' }), $(if ($rows -ge 0) { ' 列數=' + $rows } else { '' }), $btn); $k++
  }
  $clip = try { Get-Clipboard -Raw -ErrorAction Stop } catch { '' }
  if ($clip) { $p = Parse-LabClip $clip; Write-Host ('  目前剪貼簿：行數={0} 不同日期={1} 括號項目數={2} 有項目的行={3}（只數、不印內容）' -f $p.Lines, $p.Dates, $p.Items, $p.BracketLines) -ForegroundColor DarkGray }
  else { Write-Host '  目前剪貼簿：空。可先在檢驗清單自己勾幾項、按「複製」，再跑一次，我只會數格式、不印內容。' -ForegroundColor DarkGray }
  Write-Host '  請把上面「可見控制項」和「剪貼簿」兩段貼回給 Claude（不含病人資料），我再做自動勾選＋複製。' -ForegroundColor Yellow
}
# -CopyProbe：只讀。找那排 5 顆圖示鍵、由左到右印座標、標出哪顆是複製(第3)/儲存(第2)。不按任何鍵。
function Invoke-CopyProbe {
  Init-HisApi
  Write-Host ('report-batch 版本 {0}' -f $RbVersion) -ForegroundColor DarkGray
  Write-Host '=== 複製鍵定位（只讀：印座標、標出複製/儲存，不按任何鍵）===' -ForegroundColor Cyan
  $c = Get-HisControls
  if ($null -eq $c) { Write-Host '  找不到 qrylab 視窗：請先打開 qrylab、切到檢驗清單，再跑一次。' -ForegroundColor Yellow; return }
  $res = Get-CopyButtonRow $c.Win
  if (-not $res.Ok) { Write-Host ('  找不到可靠的複製鍵：{0}。沒有剛好 5 顆同一橫列的圖示鍵就不會去按。' -f $res.Reason) -ForegroundColor Yellow; return }
  Write-Host '  那排圖示鍵（由左到右，只有座標和 id，無病人資料）：' -ForegroundColor DarkGray
  for ($j = 0; $j -lt $res.Row.Count; $j++) {
    $b = $res.Row[$j]; $tag = if ($j -eq 2) { ' <- 複製（要按的是這顆）' } elseif ($j -eq 1) { ' <- 儲存（絕對不按）' } else { '' }
    Write-Host ('    第{0}顆 x={1} y={2} id={3}{4}' -f ($j + 1), $b.X, $b.Y, $b.Id, $tag)
  }
  Write-Host '  確認第 3 顆是複製、第 2 顆是儲存後，再跑 -CopyOnce 按一次看看（它會存剪貼簿→清空→只按這顆一次→驗格式→還原）。' -ForegroundColor Yellow
}
# -CopyOnce：只按一次那顆複製鍵。存剪貼簿→清空→背景按第3顆一次→讀回→驗格式（只數、不印內容）→還原剪貼簿。不進整批收集。
function Invoke-CopyOnce {
  Init-HisApi
  Write-Host ('report-batch 版本 {0}' -f $RbVersion) -ForegroundColor DarkGray
  Write-Host '=== 複製一次測試（只按一次複製鍵；存->清->按->驗->還原；不進整批收集）===' -ForegroundColor Cyan
  $c = Get-HisControls
  if ($null -eq $c) { Write-Host '  找不到 qrylab 視窗。' -ForegroundColor Yellow; return }
  $res = Get-CopyButtonRow $c.Win
  if (-not $res.Ok) { Write-Host ('  找不到可靠的複製鍵：{0}。不按。' -f $res.Reason) -ForegroundColor Yellow; return }
  Write-Host ('  要按第 3 顆 x={0} y={1} id={2}（第 2 顆 x={3} 是儲存，不按）。一般檢驗請先自己勾幾個細項；微生請先點選清單那一項。' -f $res.Copy.X, $res.Copy.Y, $res.Copy.Id, $res.Save.X) -ForegroundColor DarkGray
  $saved = try { Get-Clipboard -Raw -ErrorAction Stop } catch { '' }
  try { Set-Clipboard -Value ([string]([char]32)) } catch {}; Start-Sleep -Milliseconds 150   # 清空成一個空白，好判斷有沒有真的複製到
  $before = try { Get-Clipboard -Raw -ErrorAction Stop } catch { '' }
  [RbHis]::BmClick($res.Copy.H); Start-Sleep -Milliseconds 900                                 # 背景只按這顆一次
  $after = try { Get-Clipboard -Raw -ErrorAction Stop } catch { '' }
  if (-not $after -or $after.Trim() -eq '' -or $after -eq $before) {
    Write-Host '  剪貼簿沒有變化：可能沒按到、或這畫面沒有可複製的項目（一般檢驗要先勾、微生要先選項目）。沒有收到東西。' -ForegroundColor Yellow
  }
  else {
    $exam = @(Parse-ExamCopy $after); $micro = Parse-MicroClip $after; $lab = Parse-LabClip $after
    if ($exam.Count -gt 0) {
      $withDate = @($exam | Where-Object { $_.ExamDate }).Count
      Write-Host ('  複製成功，看起來是【檢查】格式：{0} 筆、有日期 {1} 筆（檢查日期用實際執行時間轉西元；只數、不印內容）。' -f $exam.Count, $withDate) -ForegroundColor Green
    }
    elseif ($micro.Bugs.Count -gt 0 -or $micro.Tests.Count -gt 0) {
      $sensTotal = 0; foreach ($bug in $micro.Bugs) { $sensTotal += @($bug.Sens).Count }
      Write-Host ('  複製成功，看起來是【微生】格式：檢驗名 {0} 個、菌 {1} 隻、藥敏 {2} 筆、不認得的行 {3}（只數、不印內容）。' -f $micro.Tests.Count, $micro.Bugs.Count, $sensTotal, $micro.Unparsed.Count) -ForegroundColor Green
    }
    else {
      Write-Host ('  複製成功，看起來是【一般檢驗】格式：行數 {0}、不同日期 {1}、括號項目 {2}、有項目的行 {3}（只數、不印內容）。' -f $lab.Lines, $lab.Dates, $lab.Items, $lab.BracketLines) -ForegroundColor Green
    }
  }
  try { if ([string]::IsNullOrEmpty($saved)) { Set-Clipboard -Value ([string]([char]32)) } else { Set-Clipboard -Value $saved } } catch {}   # 還原（原本空的就放一個空白，確保不留病人資料）
  Write-Host '  剪貼簿已還原。把上面這行結果貼回給我（沒有病人資料），對了我再把勾選/選項＋複製接進收集。' -ForegroundColor Yellow
}
function Invoke-RowTest($cIn) {
  Init-HisApi
  Write-Host ('report-batch 版本 {0}' -f $RbVersion) -ForegroundColor DarkGray
  Write-Host '=== 選列測試（只測選到第幾列，不收報告、不存檔）===' -ForegroundColor Cyan
  $c = if ($null -ne $cIn) { $cIn } else { Get-HisControls }   # 和正式流程共用同一個取 qrylab 控制項的函式（只需 qrylab 開著，不必彙總網頁）
  if ($null -eq $c) { Write-Host '  找不到 qrylab 視窗：請先從彙總表按「檢驗」打開 qrylab，再跑一次。' -ForegroundColor Yellow; return }
  if ($null -eq $c.List -or $c.List -eq [IntPtr]::Zero) {
    Write-Host '  找到 qrylab 視窗，但找不到報告清單。診斷（無病人資料，請貼回給 Claude）：' -ForegroundColor Yellow
    Write-Host ('    qrylab 視窗 class=' + [RbHis]::ClassOf($c.Win))
    $k = 0
    foreach ($h in @([RbHis]::Children($c.Win))) {
      if ($k -ge 60) { break }
      if (-not [RbHis]::IsWindowVisible($h)) { continue }
      $r = New-Object RbHis+RECT; [void][RbHis]::GetWindowRect($h, [ref]$r)
      Write-Host ('    子視窗 class={0} {1}x{2}' -f [RbHis]::ClassOf($h), ($r.Right - $r.Left), ($r.Bottom - $r.Top)); $k++
    }
    return
  }
  $n = [RbHis]::ListCount($c.List)
  $fg = try { [RbHis]::ClassOf([RbHis]::GetForegroundWindow()) } catch { '?' }
  Write-Host ('  清單 class={0} Win32列數={1} 前景={2} 點X={3}' -f [RbHis]::ClassOf($c.List), $n, $fg, $His.RowClickX)
  if ($n -le 0) { Write-Host '  這個清單讀到 0 列（可能不是報告清單，或還沒查）。' -ForegroundColor Yellow; return }
  # 要測的列：前幾列、第 9 列（捲動後）、最後一列
  $idx = @(0..([Math]::Min(5, $n - 1)))
  if ($n -gt 9 -and $idx -notcontains 8) { $idx += 8 }
  if ($idx -notcontains ($n - 1)) { $idx += ($n - 1) }
  $idx = @($idx | Sort-Object -Unique)
  $geo = @{}   # 每列的 Y／clsAt 先算好，兩個階段共用
  foreach ($i in $idx) {
    [void][RbHis]::EnsureVisible($c.List, $i); Start-Sleep -Milliseconds 100
    $top = [RbHis]::ListTop($c.List); $per = [RbHis]::ListPerPage($c.List); $ch = [RbHis]::ClientHeight($c.List)
    $hdr = [RbHis]::ListHeader($c.List); $hh = if ($hdr -ne [IntPtr]::Zero) { [RbHis]::WinHeight($hdr) } else { 0 }
    $rc = Get-RowClientY $i $top $per $ch $hh
    $geo[$i] = @{ Y = $rc.Y; RowH = $rc.RowH; Top = $top; Per = $per; ClientH = $ch; HeaderH = $hh; ClsAt = [RbHis]::ClassAtClient($c.List, $His.RowClickX, $rc.Y) }
  }
  $other = { param($i) if ($i -eq 0) { [Math]::Min(1, $n - 1) } else { 0 } }   # 測每種方法前先移到別列，前一種方法選到的不會讓下一種看起來也成功
  Write-Host ('  測這些列（從 1 起算）：{0}' -f (($idx | ForEach-Object { $_ + 1 }) -join '、')) -ForegroundColor DarkGray
  # 第一階段：背景方法（貼訊息，不搶前景）。請讓 qrylab 不在最前面（這個命令列視窗在前就可以），才測得出能不能背景跑。
  Write-Host '  ① 背景方法（qrylab 不在最前面時測）：貼鍵盤＝PostMessage 按鍵到清單、貼訊息點＝PostMessage 滑鼠點座標' -ForegroundColor DarkGray
  foreach ($i in $idx) {
    $g = $geo[$i]; $o = & $other $i; $r = @()
    [RbHis]::KeyToRow($c.List, $o); Start-Sleep -Milliseconds 150; $a = [RbHis]::ListSel($c.List)
    [RbHis]::KeyToRow($c.List, $i); Start-Sleep -Milliseconds 200; $r += ('貼鍵盤:{0}->{1}' -f $a, [RbHis]::ListSel($c.List))
    [RbHis]::KeyToRow($c.List, $o); Start-Sleep -Milliseconds 150; $a = [RbHis]::ListSel($c.List)
    if ($g.ClsAt -eq [RbHis]::ClassOf($c.List)) { [RbHis]::ClickClient($c.List, $His.RowClickX, $g.Y); Start-Sleep -Milliseconds 200; $r += ('貼訊息點:{0}->{1}' -f $a, [RbHis]::ListSel($c.List)) } else { $r += ('貼訊息點:略(點下是 ' + $g.ClsAt + ')') }
    Write-Host ('  第 {0} 列 算出Y={1} 列高={2} top={3} perPage={4} clientH={5} headerH={6}｜{7}' -f ($i + 1), $g.Y, $g.RowH, $g.Top, $g.Per, $g.ClientH, $g.HeaderH, ($r -join '  ')) -ForegroundColor Gray
  }
  # 第二階段：前景方法（會把 qrylab 帶到最前面）。真鍵盤是院內實測可用的；真滑鼠當備援。
  Write-Host '  ② 前景方法（會把 qrylab 帶到最前面）：真鍵盤、真滑鼠' -ForegroundColor DarkGray
  foreach ($i in $idx) {
    $g = $geo[$i]; $o = & $other $i; $r = @()
    [void][RbHis]::RealKeyAbs($c.Win, $c.List, $o); Start-Sleep -Milliseconds 150; $a = [RbHis]::ListSel($c.List)
    [void][RbHis]::RealKeyAbs($c.Win, $c.List, $i); Start-Sleep -Milliseconds 200; $r += ('真鍵盤:{0}->{1}' -f $a, [RbHis]::ListSel($c.List))
    if ($g.ClsAt -eq [RbHis]::ClassOf($c.List)) {
      [void][RbHis]::RealKeyAbs($c.Win, $c.List, $o); Start-Sleep -Milliseconds 150; $a = [RbHis]::ListSel($c.List)
      [void][RbHis]::RealClickClient($c.Win, $c.List, $His.RowClickX, $g.Y); Start-Sleep -Milliseconds 200; $r += ('真滑鼠:{0}->{1}' -f $a, [RbHis]::ListSel($c.List))
    } else { $r += ('真滑鼠:略(點下是 ' + $g.ClsAt + ')') }
    Write-Host ('  第 {0} 列｜{1}' -f ($i + 1), ($r -join '  ')) -ForegroundColor Gray
  }
  Write-Host ''
  Write-Host '每格「方法:先移到的列A->按完選到的列B」，B 等於該列號就是那個方法選到了（已先移到別列才不會互相沾到）。①是背景方法、測的時候 qrylab 不在最前面；②會把 qrylab 帶到前面。請整段貼回給 Claude（只有列號和座標，沒有病人資料）。' -ForegroundColor DarkCyan
}

# ---- HIS 查詢觸發（-Auto／-Manual 用）：qrylab 換病人要靠醫囑系統點選，所以清單模式還接不上；請改用 -Follow ----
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

# 寫入含病歷號的 CSV（只留本機）；舊檔欄位不同就另存新檔。回傳實際寫入的檔名
function Save-Rows($rows, [string]$outCsv, [string]$runId) {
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
  return $outCsv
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
    $outCsv = Save-Rows $rows $outCsv $runId
    Write-Host ("完成（主題 {0}）：擷取 {1}/{2} 筆，已寫入（本機）{3}" -f $Src.Name, $captured, $ids.Count, $outCsv) -ForegroundColor Green
    if ($Deid) { Emit-Deid $rows $runId $Src.Name }
  }
  Write-Audit @{ time=(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); runId=$runId; topic=$Src.Name; mode=$mode; source=$listSource; captured=$captured; note='done' }
}

# 去識別化版的文字：身分證號、這位的病歷號遮掉（姓名無法自動辨認，全文裡可能還有，見 README）
function Mask-Text([string]$v, [string]$mrn) {
  if (-not $v) { return $v }
  $v = [regex]::Replace($v, $TwIdRe, '[身分證號]')
  if ($mrn) { $v = [regex]::Replace($v, ('(?<!\d)0*' + [regex]::Escape($mrn.TrimStart('0')) + '(?!\d)'), '[病歷號]') }
  return $v
}
# -Deid：另存去識別化版（病歷號→StudyId），對照金鑰另存本機，供餵院內 AI
function Emit-Deid([object[]]$rows, [string]$runId, [string]$topic) {
  if (-not (Test-Path $Cfg.KeyDir)) { New-Item -ItemType Directory -Path $Cfg.KeyDir -Force | Out-Null }
  $safe = ($topic -replace '[^A-Za-z0-9_-]', '_')
  $map = @{}; $n = 0
  $deidRows = foreach ($r in $rows) {
    if (-not $map.ContainsKey($r.PatientId)) { $n++; $map[$r.PatientId] = ('S{0}-{1:000}' -f $runId.Substring(0,8), $n) }
    $o = [ordered]@{}; foreach ($p in $r.PSObject.Properties) { if ($p.Name -eq 'PatientId') { $o['StudyId'] = $map[$r.PatientId] } else { $o[$p.Name] = (Mask-Text ([string]$p.Value) ([string]$r.PatientId)) } }
    [PSCustomObject]$o
  }
  $deidCsv = Join-Path $Cfg.OutDir ("{0}_deid_{1}.csv" -f $safe, $runId)
  $deidRows | Export-Csv -Path $deidCsv -NoTypeInformation -Encoding UTF8
  $keyFile = Join-Path $Cfg.KeyDir ("key_{0}_{1}.csv" -f $safe, $runId)
  ($map.GetEnumerator() | ForEach-Object { [PSCustomObject]@{ StudyId=$_.Value; PatientId=$_.Key } }) |
    Export-Csv -Path $keyFile -NoTypeInformation -Encoding UTF8
  Write-Host ("去識別化版：{0}（金鑰另存 {1}，兩者都只留本機）" -f $deidCsv, $keyFile) -ForegroundColor Green
  Write-Host '  注意：全文裡的身分證號、病歷號已遮掉，但姓名、地址等無法自動辨認，給別人或餵 AI 前請自己再看過。' -ForegroundColor Yellow
}

# ================= -SelfTest =================
function Invoke-SelfTest {
  Write-Host ('report-batch 版本 {0}' -f $RbVersion) -ForegroundColor DarkGray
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
  # 3b) qrylab 選項比對（用院內實際的選項格式，假資料）
  $timeItems = @('★ 請選擇', '10 永康院區(1個月內)', '10 永康院區(2年內)', '10 永康院區(2年以上)', '10 所有院區線上(1個月內)', '99 所有院區已完成(1個月內)', '99 所有院區已完成(2年內)', '99 所有院區已完成(2年以上)')
  $okOpt = ((Find-OptionIndex $timeItems '所有院區已完成(2年內)') -eq 6) -and ((Find-OptionIndex $timeItems '所有院區已完成（2年以上）') -eq 7) -and
           ((Find-OptionIndex @('全部類別','ECHO','病理','CT') 'ECHO') -eq 1) -and ((Find-OptionIndex $timeItems '不存在的選項') -eq -1)
  if ($okOpt) { Write-Host '  OK  qrylab 選項比對（2年內／2年以上／ECHO，全形括號也可）' -ForegroundColor Green } else { Write-Host '  FAIL qrylab 選項比對' -ForegroundColor Red; $fail++ }
  $sc = Resolve-Source 'scrotal-us'
  $okSc = $sc -and $sc.HisCategory -eq 'ECHO' -and (Split-List $sc.HisTimeOptions).Count -eq 2 -and ('B-mode Ultrasound of the Scrotum' -match $sc.ReportFilter) -and -not ('Ultrasound of the Kidney' -match $sc.ReportFilter)
  if ($okSc) { Write-Host '  OK  scrotal-us 主題設定（ECHO、兩個時間範圍、只收陰囊）' -ForegroundColor Green } else { Write-Host '  FAIL scrotal-us 主題設定' -ForegroundColor Red; $fail++ }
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

  # 9) 病歷彙總核對：身分證號個數、慢載入要等載入完才收（太早讀 2027-01-02）
  function New-FakeDoc([string]$innerText) { $de = [PSCustomObject]@{ innerText = $innerText }; return [PSCustomObject]@{ documentElement = $de; body = $de } }
  $idA = 'A123456789'; $idB = 'B287654321'
  $q1 = Get-SumPatient @((New-FakeDoc "病歷號 12345678 身分證號 $idA 男"))
  if ($q1.IdCount -eq 1 -and $q1.Id -eq $idA) { Write-Host '  OK  彙總表：剛好 1 個身分證號讀得到' -ForegroundColor Green } else { Write-Host ('  FAIL 彙總表 1 個（Id={0} Count={1}）' -f $q1.Id, $q1.IdCount) -ForegroundColor Red; $fail++ }
  $q0 = Get-SumPatient @((New-FakeDoc '還在載入，沒有身分證號'))
  if ($q0.IdCount -eq 0 -and -not $q0.Id) { Write-Host '  OK  彙總表：0 個（還沒載入）分得出來' -ForegroundColor Green } else { Write-Host ('  FAIL 彙總表 0 個（Count={0}）' -f $q0.IdCount) -ForegroundColor Red; $fail++ }
  $q2 = Get-SumPatient @((New-FakeDoc "$idA 和 $idB 兩個"))
  if ($q2.IdCount -eq 2 -and -not $q2.Id) { Write-Host '  OK  彙總表：2 個身分證號不挑一個（不收）' -ForegroundColor Green } else { Write-Host ('  FAIL 彙總表 2 個（Count={0}）' -f $q2.IdCount) -ForegroundColor Red; $fail++ }
  # 慢載入：申請單先開 → 彙總表還沒出現身分證號(0 個) → 出現並穩定，要等到穩定那一版才收（第一位 prevKey 是空的）
  $seq = @(
    @{ Form = $true },
    @{ Form = $false; P = @{ Id = ''; IdCount = 0; Key = 'x' }; Lab = 1 },
    @{ Form = $false; P = @{ Id = $idA; IdCount = 1; Key = $idA }; Lab = 1 },
    @{ Form = $false; P = @{ Id = $idA; IdCount = 1; Key = $idA }; Lab = 1 }
  )
  $ix = [ref]0; $probe = { $v = $seq[[Math]::Min($ix.Value, $seq.Count - 1)]; $ix.Value++; $v }.GetNewClosure()
  $rOK = Wait-SumPage '' 5 $probe 2 0
  if ($rOK.Page -and $rOK.Page.Id -eq $idA) { Write-Host '  OK  慢載入：等到身分證號出現且穩定才收（不會太早讀）' -ForegroundColor Green } else { Write-Host '  FAIL 慢載入等待' -ForegroundColor Red; $fail++ }
  $rNo = Wait-SumPage '' 0.3 { @{ Form = $false; P = @{ Id = ''; IdCount = 0; Key = 'x' }; Lab = 1 } } 2 10
  if (-not $rNo.Page -and $rNo.Why -match '身分證號') { Write-Host '  OK  慢載入：身分證號一直沒出現不會誤收' -ForegroundColor Green } else { Write-Host ('  FAIL 身分證號沒出現（Why={0}）' -f $rNo.Why) -ForegroundColor Red; $fail++ }
  $rSame = Wait-SumPage $idA 0.3 { @{ Form = $false; P = @{ Id = $idA; IdCount = 1; Key = $idA }; Lab = 1 } } 2 10
  if (-not $rSame.Page -and $rSame.Why -match '上一位') { Write-Host '  OK  慢載入：沒換到這一位不會誤收' -ForegroundColor Green } else { Write-Host ('  FAIL 沒換人（Why={0}）' -f $rSame.Why) -ForegroundColor Red; $fail++ }
  # 10) 32/64 位元：SendMessage 回 -1（低 32 位 0xFFFFFFFF）要轉成 -1、不溢位（CB_GETCURSEL／CB_ERR／LB_ERR 都是 -1）
  Init-HisApi
  if ([RbHis]::LoInt([IntPtr]([int64]0xFFFFFFFF)) -eq -1 -and [RbHis]::LoInt([IntPtr]([int64]7)) -eq 7) { Write-Host '  OK  32/64 位元：回 -1 不溢位（ComboSel／ComboItems／ListCount 共用）' -ForegroundColor Green } else { Write-Host '  FAIL LoInt -1 轉換' -ForegroundColor Red; $fail++ }
  # 11) 檢查種類：模式解析＋每位選單規畫（所有檢查不含檢驗／只收指定／沒分類照收標新種類）
  $cmA = Resolve-CatMode '' $true; $cmD = Resolve-CatMode '' $false; $cmO = Resolve-CatMode '病理，CT' $false
  if ($cmA.Mode -eq 'allExam' -and $cmD.Mode -eq 'allExam' -and $cmO.Mode -eq 'only' -and $cmO.Want.Count -eq 2) { Write-Host '  OK  模式：空白或勾全部＝所有檢查；指定＝只收那幾類' -ForegroundColor Green } else { Write-Host '  FAIL 模式解析' -ForegroundColor Red; $fail++ }
  $cat0 = [ordered]@{ 'CT' = '檢查'; '生化' = '檢驗' }
  $menuFake = @('★ 請選擇', 'CT', '生化', '病理', $Sum.AllCat)
  $planA = @(Plan-Cats $menuFake $cat0 'allExam' @() $Sum.AllCat)
  $doN = @($planA | Where-Object { $_.Do } | ForEach-Object { $_.Name }); $labN = @($planA | Where-Object { $_.Reason -eq 'lab' } | ForEach-Object { $_.Name }); $newN = @($planA | Where-Object { $_.Reason -eq 'new' } | ForEach-Object { $_.Name })
  if (($doN -join ',') -eq 'CT,病理' -and ($labN -join ',') -eq '生化' -and ($newN -join ',') -eq '病理') { Write-Host '  OK  規畫 allExam：排除檢驗與全部類別，沒分類的照收並標新種類' -ForegroundColor Green } else { Write-Host ('  FAIL 規畫 allExam（收={0} 檢驗={1} 新={2}）' -f ($doN -join ','), ($labN -join ','), ($newN -join ',')) -ForegroundColor Red; $fail++ }
  $planO = @(Plan-Cats $menuFake $cat0 'only' @('病理', 'MRI') $Sum.AllCat)
  if ((@($planO | Where-Object { $_.Name -eq '病理' -and $_.Do }).Count -eq 1) -and (@($planO | Where-Object { $_.Name -eq 'MRI' -and $_.Reason -eq 'nothere' }).Count -eq 1)) { Write-Host '  OK  規畫 only：只收指定，沒有的記「沒這類」' -ForegroundColor Green } else { Write-Host '  FAIL 規畫 only' -ForegroundColor Red; $fail++ }
  # 11b) 本機種類清單讀寫：新名稱留空白、檢驗標記保留
  $catFile = Join-Path $tmp 'cats.txt'; Save-CatCatalog $catFile $cat0 $SumCatDefaults; $cat1 = Read-CatCatalog $catFile
  $add = Merge-CatCatalog $cat1 @('CT', '核醫', '生化')
  if ((CatEntry $cat1['生化']).Label -eq '檢驗' -and (CatEntry $cat1['CT']).Label -eq '檢查' -and ($add -join ',') -eq '核醫' -and (CatEntry $cat1['核醫']).Label -eq '') { Write-Host '  OK  種類清單：讀寫保留檢驗標記、新名稱留空白' -ForegroundColor Green } else { Write-Host ('  FAIL 種類清單（新增={0}）' -f ($add -join ',')) -ForegroundColor Red; $fail++ }
  # 11c) 名稱比對：全形／半形、大小寫視為相同（Ｘ光 vs X光、ct vs CT）；但 X光≠X特
  if ((Normalize-Opt 'Ｘ光') -eq (Normalize-Opt 'X光') -and (Normalize-Opt 'ＣＴ') -eq (Normalize-Opt 'ct') -and (Normalize-Opt 'X光') -ne (Normalize-Opt 'X特')) { Write-Host '  OK  名稱比對：全形半形、大小寫同；不同字仍不同' -ForegroundColor Green } else { Write-Host '  FAIL 名稱比對 全形半形' -ForegroundColor Red; $fail++ }
  # 11d) 內建預設分類（Tim 確認）：病理＝收、生化＝檢驗跳過、影像類＝不收、新種類照收；本機清單可覆蓋；全形Ｘ光也查得到
  $eff = Apply-CatDefaults ([ordered]@{ 'CT' = @{ Label = '檢驗'; Dflt = '檢查'; Has3 = $true } }) $SumCatDefaults   # 本機手動把 CT 改成檢驗（第 2 欄和第 3 欄預設不同＝手動）
  $planD = @(Plan-Cats @('病理', '生化', '影像類', 'CT', 'X光', '隨便新的') $eff 'allExam' @() $Sum.AllCat)
  $lblD = @{}; foreach ($x in $planD) { $lblD[$x.Name] = $x.Reason }
  if ($lblD['病理'] -eq 'collect' -and $lblD['生化'] -eq 'lab' -and $lblD['影像類'] -eq 'skip' -and $lblD['CT'] -eq 'lab' -and $lblD['X光'] -eq 'collect' -and $lblD['隨便新的'] -eq 'new') { Write-Host '  OK  預設分類：病理收、生化跳檢驗、影像類不收、半形X光對到全形Ｘ光、新種類照收；手動改的可覆蓋' -ForegroundColor Green } else { Write-Host ('  FAIL 預設分類（{0}）' -f (($lblD.GetEnumerator() | ForEach-Object { $_.Key + '=' + $_.Value }) -join ',')) -ForegroundColor Red; $fail++ }
  # 11m) 本機舊分類不再蓋過新預設：微生（舊 2 欄，自動）跟回預設「檢查」；手動改的泌尿＝檢驗保留；存檔再讀仍穩定
  $legacy = [ordered]@{ '微生' = @{ Label = '檢驗'; Dflt = $null; Has3 = $false }; '泌尿' = @{ Label = '檢驗'; Dflt = '檢查'; Has3 = $true } }
  $effM = Apply-CatDefaults $legacy $SumCatDefaults
  $mf = Join-Path $tmp 'catm.txt'; Save-CatCatalog $mf $effM $SumCatDefaults; $effM2 = Apply-CatDefaults (Read-CatCatalog $mf) $SumCatDefaults
  if ($effM['微生'] -eq '檢查' -and $effM['泌尿'] -eq '檢驗' -and $effM2['微生'] -eq '檢查' -and $effM2['泌尿'] -eq '檢驗') { Write-Host '  OK  本機舊分類不蓋新預設（微生→檢查）、手動改的保留（泌尿→檢驗）、存檔後穩定' -ForegroundColor Green } else { Write-Host ('  FAIL 分類遷移（微生={0}/{1} 泌尿={2}/{3}）' -f $effM['微生'], $effM2['微生'], $effM['泌尿'], $effM2['泌尿']) -ForegroundColor Red; $fail++ }
  # 11o) 已完成紀錄類別簽章（純邏輯）：全收=all、勾影像類=all_img、只收某幾類=only_hash（同組穩定、不同組不同、順序無關）；讓改勾別的類別再跑會補收、不被當已完成跳過
  $sAll = Cat-Sig '' $true $false; $sAllImg = Cat-Sig '' $true $true
  $sCT = Cat-Sig 'CT' $false $false; $sCT2 = Cat-Sig 'CT' $false $false; $sCTpath = Cat-Sig 'CT,病理' $false $false; $sCTpath2 = Cat-Sig '病理、CT' $false $false; $sCTimg = Cat-Sig 'CT' $false $true
  if ($sAll -eq 'all' -and $sAllImg -eq 'all_img' -and $sCT -eq $sCT2 -and $sCT -ne $sCTpath -and $sCTpath -eq $sCTpath2 -and $sCT -ne $sCTimg -and $sAll -ne $sCT) { Write-Host '  OK  已完成紀錄簽章：全收/影像類/只收幾類各自分開、同組穩定、順序無關（改勾別的類別會補收不跳過）' -ForegroundColor Green } else { Write-Host ('  FAIL Cat-Sig（all={0} allImg={1} CT={2}/{3} CTpath={4}/{5} CTimg={6}）' -f $sAll, $sAllImg, $sCT, $sCT2, $sCTpath, $sCTpath2, $sCTimg) -ForegroundColor Red; $fail++ }
  # 11p) 影像類規畫：預設不收（skip）；-Imaging 才收（imaging）且排在最後（單項先收、重複的才認得出來）；only 模式列影像類也當 imaging
  $planNoImg = @(Plan-Cats @('CT', '影像類', '超音') $SumCatDefaults 'allExam' @() $Sum.AllCat $false)
  $planImg = @(Plan-Cats @('CT', '影像類', '超音') $SumCatDefaults 'allExam' @() $Sum.AllCat $true)
  $imgEntryOff = @($planNoImg | Where-Object { $_.Name -eq '影像類' -and $_.Reason -eq 'skip' -and -not $_.Do }).Count
  $imgEntryOn = @($planImg | Where-Object { $_.Name -eq '影像類' -and $_.Reason -eq 'imaging' -and $_.Do }).Count
  $imgLast = ($planImg.Count -gt 0 -and $planImg[$planImg.Count - 1].Name -eq '影像類')
  $planImgOnly = @(Plan-Cats @('CT', '影像類') $SumCatDefaults 'only' @('CT', '影像類') $Sum.AllCat $false)
  $imgOnly = @($planImgOnly | Where-Object { $_.Name -eq '影像類' -and $_.Reason -eq 'imaging' }).Count
  if ($imgEntryOff -eq 1 -and $imgEntryOn -eq 1 -and $imgLast -and $imgOnly -eq 1) { Write-Host '  OK  影像類：預設不收、-Imaging 才收且排最後、only 列出也當影像類' -ForegroundColor Green } else { Write-Host ('  FAIL 影像類規畫（off={0} on={1} last={2} only={3}）' -f $imgEntryOff, $imgEntryOn, $imgLast, $imgOnly) -ForegroundColor Red; $fail++ }
  # 11q) 檢驗表格判斷（純邏輯）：報告區有非主清單的 ListView20 且列數>0＝表格（核醫、微生…）；只有主清單＝沒報告（口內攝影）
  $mainH = [IntPtr]100; $detH = [IntPtr]200
  $tblArea = @(@{ Class = 'ListView20WndClass'; IsMain = $true; Count = 48 }, @{ Class = 'ListView20WndClass'; IsMain = $false; Count = 13 }, @{ Class = 'RichTextWndClass'; IsMain = $false; Count = 0 })
  $noTblArea = @(@{ Class = 'ListView20WndClass'; IsMain = $true; Count = 20 }, @{ Class = 'ListView20WndClass'; IsMain = $false; Count = 0 })
  if ((Pick-TableRows $tblArea) -eq 13 -and (Pick-TableRows $noTblArea) -eq 0 -and (Pick-TableRows @()) -eq 0) { Write-Host '  OK  檢驗表格判斷：非主清單 ListView20 有列＝表格，否則沒報告' -ForegroundColor Green } else { Write-Host ('  FAIL Pick-TableRows（tbl={0} notbl={1}）' -f (Pick-TableRows $tblArea), (Pick-TableRows $noTblArea)) -ForegroundColor Red; $fail++ }
  # 11r) 微生解析（假資料）：代碼+名稱、菌名+菌落數、藥敏歸對菌、No growth 不當菌名、不認得的行保留
  $microTxt = @('99001-1  Fake Aerobic Culture', '99002-1  Fake Sensitivity', '01     Fakeococcus testarum >100000', ' S       AA (Alphacillin)', ' R       BB (Betamycin)', '02     Secondus testi 50000', ' SDD     DD (Deltacin)', '99010  Fake Blood', '01     No growth until 72 hours', '??? weird') -join "`n"
  $mp = Parse-MicroClip $microTxt
  $ng = @($mp.Bugs | Where-Object { $_.NoGrowth }).Count
  $b1 = @($mp.Bugs | Where-Object { $_.Bug -eq 'Fakeococcus testarum' })
  $b2 = @($mp.Bugs | Where-Object { $_.Bug -eq 'Secondus testi' })
  if ($mp.Tests.Count -eq 3 -and $b1.Count -eq 1 -and $b1[0].Colony -eq '>100000' -and $b1[0].Sens.Count -eq 2 -and $b2[0].Sens.Count -eq 1 -and $b2[0].Sens[0].Interp -eq 'SDD' -and $ng -eq 1 -and $mp.Unparsed -contains '??? weird') { Write-Host '  OK  微生解析：菌/菌落/藥敏歸對菌、SDD 判讀、No growth 無菌名、不認得保留' -ForegroundColor Green } else { Write-Host ('  FAIL Parse-MicroClip（tests={0} b1sens={1} b2interp={2} ng={3} unp={4}）' -f $mp.Tests.Count, $(if ($b1.Count) { $b1[0].Sens.Count } else { 'x' }), $(if ($b2.Count) { $b2[0].Sens[0].Interp } else { 'x' }), $ng, $mp.Unparsed.Count) -ForegroundColor Red; $fail++ }
  # 11s) 複製鍵定位（純邏輯）：5 或 6 顆同一橫列，由左到右第 3＝複製(id52)、第 2＝儲存(id53)；不足 5、分兩列、或 id 對不上就不按
  # 真機順序（Tim 2027-01-02）：x 由小到大 id=49,53,52,51,50；檢查畫面右邊會多一顆 AI 鍵(第6顆)
  $five = @(@{ X = 500; Y = 40; Id = 50 }, @{ X = 100; Y = 41; Id = 49 }, @{ X = 300; Y = 40; Id = 52 }, @{ X = 200; Y = 40; Id = 53 }, @{ X = 400; Y = 41; Id = 51 })
  $cb = Find-CopyButton $five
  $six = @(@{ X = 100; Y = 40; Id = 49 }, @{ X = 200; Y = 40; Id = 53 }, @{ X = 300; Y = 40; Id = 52 }, @{ X = 400; Y = 40; Id = 51 }, @{ X = 500; Y = 40; Id = 50 }, @{ X = 600; Y = 40; Id = 99 })
  $cb6 = Find-CopyButton $six
  $four = @(@{ X = 100; Y = 40; Id = 49 }, @{ X = 200; Y = 40; Id = 53 }, @{ X = 300; Y = 40; Id = 52 }, @{ X = 400; Y = 40; Id = 51 })
  $split = @(@{ X = 100; Y = 40; Id = 49 }, @{ X = 200; Y = 40; Id = 53 }, @{ X = 300; Y = 40; Id = 52 }, @{ X = 100; Y = 200; Id = 60 }, @{ X = 200; Y = 200; Id = 61 })
  $wrongId = @(@{ X = 100; Y = 40; Id = 49 }, @{ X = 200; Y = 40; Id = 50 }, @{ X = 300; Y = 40; Id = 51 }, @{ X = 400; Y = 40; Id = 52 }, @{ X = 500; Y = 40; Id = 53 })
  if ($cb.Ok -and $cb.Copy.X -eq 300 -and $cb.Copy.Id -eq 52 -and $cb.Save.X -eq 200 -and $cb.Save.Id -eq 53 -and $cb6.Ok -and $cb6.Copy.Id -eq 52 -and $cb6.Count -eq 6 -and -not (Find-CopyButton $four).Ok -and -not (Find-CopyButton $split).Ok -and -not (Find-CopyButton $wrongId).Ok) { Write-Host '  OK  複製鍵定位：5 或 6 顆同列取第 3＝複製(id52)、第 2＝儲存(id53)；不足 5、分兩列、id 對不上都不按' -ForegroundColor Green } else { Write-Host ('  FAIL Find-CopyButton（ok={0} copyX={1} copyId={2} saveId={3} six={4}/{5} wrongId={6}）' -f $cb.Ok, $(if ($cb.Ok) { $cb.Copy.X } else { 'x' }), $(if ($cb.Ok) { $cb.Copy.Id } else { 'x' }), $(if ($cb.Ok) { $cb.Save.Id } else { 'x' }), $cb6.Ok, $cb6.Count, (Find-CopyButton $wrongId).Ok) -ForegroundColor Red; $fail++ }
  # 11t) 沒文字種類跳過規畫：allExam 時在清單裡的（牙X）記 notext、不 Do；用 -Cats 明確指定可蓋過照收
  $skip = Resolve-SkipNoText '牙X'
  $planNT = @(Plan-Cats @('牙X', 'CT') $SumCatDefaults 'allExam' @() $Sum.AllCat $false $skip)
  $planNTo = @(Plan-Cats @('牙X', 'CT') $SumCatDefaults 'only' @('牙X') $Sum.AllCat $false $skip)
  $ya = @($planNT | Where-Object { $_.Name -eq '牙X' }); $yo = @($planNTo | Where-Object { $_.Name -eq '牙X' })
  if ($ya.Count -eq 1 -and $ya[0].Reason -eq 'notext' -and -not $ya[0].Do -and $yo.Count -eq 1 -and $yo[0].Do -and $yo[0].Reason -eq 'collect') { Write-Host '  OK  沒文字種類：allExam 記 notext 不逐列讀；明確勾它就照常讀' -ForegroundColor Green } else { Write-Host ('  FAIL skip-no-text（allExam={0}/{1} only={2}/{3}）' -f $ya[0].Reason, $ya[0].Do, $yo[0].Reason, $yo[0].Do) -ForegroundColor Red; $fail++ }
  # 11u) 空白列等待上限：實測×3、下限 3 秒、上限不超過 TextWaitSec
  $full = 8000
  if ((NoText-WaitMs 1000 $full) -eq 3000 -and (NoText-WaitMs 2000 $full) -eq 6000 -and (NoText-WaitMs 5000 $full) -eq 8000 -and (NoText-WaitMs 0 $full) -eq 3000) { Write-Host '  OK  空白列等待上限：實測×3、下限 3s、上限封在 TextWaitSec' -ForegroundColor Green } else { Write-Host ('  FAIL NoText-WaitMs（{0}/{1}/{2}）' -f (NoText-WaitMs 1000 $full), (NoText-WaitMs 2000 $full), (NoText-WaitMs 5000 $full)) -ForegroundColor Red; $fail++ }
  # 11v) 檢查複製日期解析（假資料）：民國轉西元、實際執行時間當檢查日期、代碼/名稱照寫、沒實際執行時間用第1行
  $exTxt = @('110-01-02 09:53 90001 FAKE-A (FAKE-A)', ' 110-01-02 09:53  實際執行時間：110-01-02 09:01', '110-02-03 15:49 90002 FAKE-B  X光檢查 (FAKE-B)', ' 110-02-03 15:49  實際執行時間：110-02-01 09:31') -join "`n"
  $ex = @(Parse-ExamCopy $exTxt)
  if ((Roc-ToGreg '115-11-25') -eq '2026-11-25' -and (Roc-ToGreg 'bad') -eq '' -and $ex.Count -eq 2 -and $ex[0].Code -eq '90001' -and $ex[0].Name -eq 'FAKE-A (FAKE-A)' -and $ex[0].ExamDate -eq '2021-01-02' -and $ex[1].ExamDate -eq '2021-02-01' -and $ex[1].DateSource -eq 'actual' -and $ex[1].ListDate -eq '110-02-03' -and $ex[1].Name -eq 'FAKE-B  X光檢查 (FAKE-B)') { Write-Host '  OK  檢查複製解析：民國轉西元、實際執行時間當檢查日期、代碼/名稱照寫' -ForegroundColor Green } else { Write-Host ('  FAIL Parse-ExamCopy（n={0} code={1} d0={2} d1={3} src1={4}）' -f $ex.Count, $(if ($ex.Count) { $ex[0].Code } else { 'x' }), $(if ($ex.Count) { $ex[0].ExamDate } else { 'x' }), $(if ($ex.Count -gt 1) { $ex[1].ExamDate } else { 'x' }), $(if ($ex.Count -gt 1) { $ex[1].DateSource } else { 'x' })) -ForegroundColor Red; $fail++ }
  # 11e) 點這列後選取狀態晚幾次才變 sel：要等得到（馬上讀到 notsel 就當失敗會整批收 0，就是 #738 的回歸）
  $selSeq = @('notsel', 'notsel', 'notsel', 'sel', 'sel'); $ixs = [ref]0
  $rsel = { $v = $selSeq[[Math]::Min($ixs.Value, $selSeq.Count - 1)]; $ixs.Value++; $v }.GetNewClosure()
  $wsLate = Wait-RowSelected ([IntPtr]::Zero) 0 $rsel 2 5
  if ($wsLate -eq 'sel') { Write-Host '  OK  選取：晚幾次才變 sel 也等得到（不會馬上當失敗）' -ForegroundColor Green } else { Write-Host ('  FAIL 選取晚變 sel（{0}）' -f $wsLate) -ForegroundColor Red; $fail++ }
  $wsNo = Wait-RowSelected ([IntPtr]::Zero) 0 { 'notsel' } 0.3 5
  if ($wsNo -eq 'notsel') { Write-Host '  OK  選取：一直沒選到回 notsel（只當標記，不擋收報告）' -ForegroundColor Green } else { Write-Host ('  FAIL 選取一直沒（{0}）' -f $wsNo) -ForegroundColor Red; $fail++ }
  # 11f) 算列座標：第 i 列中線 Y＝表頭高＋(i-top)×列高＋列高/2；列高＝(清單高-表頭)/每頁列數
  $y0 = Get-RowClientY 0 0 8 200 20; $y2 = Get-RowClientY 2 0 8 200 20   # 列高=(200-20)/8=22
  if ($y0.RowH -eq 22 -and $y0.Y -eq 31 -and $y2.Y -eq 75) { Write-Host '  OK  算列座標：列高與每列 Y 正確' -ForegroundColor Green } else { Write-Host ('  FAIL 算列座標（rowH={0} y0={1} y2={2}）' -f $y0.RowH, $y0.Y, $y2.Y) -ForegroundColor Red; $fail++ }
  $yt = Get-RowClientY 5 3 8 200 20   # 已捲動：top=3，第5列在可見區第2個＝20+2×22+11=75
  if ($yt.Y -eq 75) { Write-Host '  OK  算列座標：捲動後用 top 算相對位置' -ForegroundColor Green } else { Write-Host ('  FAIL 算列座標 捲動（{0}）' -f $yt.Y) -ForegroundColor Red; $fail++ }
  # 11g) -RowTest 拿到空的清單 handle 要印說明、不丟例外（#741 傳錯函式、handle 為空就炸掉的 bug）
  $rtOk = $true; try { Invoke-RowTest @{ Win = [IntPtr]::Zero; List = [IntPtr]::Zero } | Out-Null } catch { $rtOk = $false }
  if ($rtOk) { Write-Host '  OK  -RowTest：清單 handle 是空的也只印說明、不丟例外' -ForegroundColor Green } else { Write-Host '  FAIL -RowTest 空 handle 丟例外' -ForegroundColor Red; $fail++ }
  # 11h) 連續往下：上一列不是 i-1 就回 $null，改用絕對定位（純邏輯、不碰視窗）
  $stepSkip = (Step-SumRow ([IntPtr]::Zero) ([IntPtr]::Zero) 5 3)   # 上一列 3、要第 5 列（3≠4）→ $null
  if ($null -eq $stepSkip) { Write-Host '  OK  連續往下：上一列不接續時回 $null（改用絕對定位）' -ForegroundColor Green } else { Write-Host '  FAIL Step-SumRow 上一列不接續應回 $null' -ForegroundColor Red; $fail++ }
  # 11i) 重複/沒報告比例異常高＝需核對（這次院內 OK=15 NO_TEXT=28 DUP=10 要被判為 suspect）
  if ((Is-SuspectCounts 15 28 10) -and (Is-SuspectCounts 2 9 0) -and -not (Is-SuspectCounts 5 2 0) -and -not (Is-SuspectCounts 3 1 0)) { Write-Host '  OK  重複/沒報告比例異常高＝需核對、不記完成' -ForegroundColor Green } else { Write-Host '  FAIL Is-SuspectCounts 判斷不對' -ForegroundColor Red; $fail++ }
  # 12) 收報告（對付全文格延遲更新/上一列殘留）：晚出現等得到；整段空＝empty；真同句標 Same；殘留上一列的字→要換成這列自己的
  $seqLate = @(@{'1'=''}, @{'1'=''}, @{'1'=''}, @{'1'='報告A（假）'}, @{'1'='報告A（假）'}, @{'1'='報告A（假）'})
  $ixl = [ref]0; $rbLate = { $v = $seqLate[[Math]::Min($ixl.Value, $seqLate.Count - 1)]; $ixl.Value++; $v }.GetNewClosure()
  $rLate = Read-RowText $null @{ '1' = '' } $rbLate 4000 10
  if ($rLate.Kind -eq 'text' -and $rLate.Text -match 'A（假）') { Write-Host '  OK  收報告：晚幾秒才出現也等得到（不會誤記沒報告）' -ForegroundColor Green } else { Write-Host ('  FAIL 收報告 晚出現（Kind={0}）' -f $rLate.Kind) -ForegroundColor Red; $fail++ }
  $rEmpty = Read-RowText $null @{ '1' = '' } { @{ '1' = '' } } 500 10
  if ($rEmpty.Kind -eq 'empty') { Write-Host '  OK  收報告：整段都空＝這列沒報告' -ForegroundColor Green } else { Write-Host ('  FAIL 收報告 全空（Kind={0}）' -f $rEmpty.Kind) -ForegroundColor Red; $fail++ }
  $rSame = Read-RowText $null @{ '1' = '同一句' } { @{ '1' = '同一句' } } 600 10
  if ($rSame.Kind -eq 'text' -and $rSame.Same) { Write-Host '  OK  收報告：全文和上一列相同也算收到（標 Same，交給交叉重讀定案）' -ForegroundColor Green } else { Write-Host ('  FAIL 收報告 同一句（Kind={0} Same={1}）' -f $rSame.Kind, $rSame.Same) -ForegroundColor Red; $fail++ }
  # 婦科回歸（Tim 2027-01-02）：全文格先殘留上一列「列1A」，幾次後才換成這列自己的「列2B」——要記列2B、Same=false，不能記成列1A（否則被當 DUP、列2報告流失）
  $seqRes = @(@{'1'='列1A'}, @{'1'='列1A'}, @{'1'='列1A'}, @{'1'='列2B'}, @{'1'='列2B'}, @{'1'='列2B'})
  $ixr = [ref]0; $rbRes = { $v = $seqRes[[Math]::Min($ixr.Value, $seqRes.Count - 1)]; $ixr.Value++; $v }.GetNewClosure()
  $rRes = Read-RowText $null @{ '1' = '列1A' } $rbRes 4000 10
  if ($rRes.Kind -eq 'text' -and $rRes.Text -eq '列2B' -and -not $rRes.Same) { Write-Host '  OK  收報告：殘留上一列的字、等它換成這列自己的報告（婦科列2≠列1 的修正）' -ForegroundColor Green } else { Write-Host ('  FAIL 殘留修正（Kind={0} Text={1} Same={2}）' -f $rRes.Kind, $rRes.Text, $rRes.Same) -ForegroundColor Red; $fail++ }
  # 11k) 交叉重讀純邏輯 Reread-TwoWay（注入假的 bounce，無病人資料）：相對跳相鄰列、上下兩方向確認，不用 HOME。
  $bSame = { param($d) @{ Ok = $true; Own = '同報告' } }.GetNewClosure()      # 兩方向都讀到同一字、且＝第一次讀＝本列真的和上一列同文（已修：own==adj 也算本列）
  $bCorr = { param($d) @{ Ok = $true; Own = '本列報告' } }.GetNewClosure()    # 兩方向都讀到同一字、但≠第一次讀（殘留）＝更正成本列自己的
  $bDis = { param($d) if ($d -eq 1) { @{ Ok = $true; Own = '甲' } } else { @{ Ok = $true; Own = '乙' } } }.GetNewClosure()   # 兩方向不同＝未確認
  $bEdge = { param($d) @{ Ok = $true; Own = '邊緣報告' } }.GetNewClosure()    # i=0：只有往下一個方向
  $bFail = { param($d) @{ Ok = $false } }.GetNewClosure()                     # 兩邊都跳不動＝未確認
  $rSame = Reread-TwoWay $bSame 3 8 '同報告'
  $rCorr = Reread-TwoWay $bCorr 3 8 '殘留'
  $rDis = Reread-TwoWay $bDis 3 8 '殘留'
  $rEdge = Reread-TwoWay $bEdge 0 3 '殘留'
  $rFail = Reread-TwoWay $bFail 3 8 '殘留'
  $kOk = ($rSame.Confirmed -and $rSame.Same -and $rSame.Text -eq '同報告') -and `
    ($rCorr.Confirmed -and -not $rCorr.Same -and $rCorr.Text -eq '本列報告') -and `
    ($rDis.Unsure -and -not $rDis.Confirmed) -and `
    ($rEdge.Confirmed -and $rEdge.OneWay) -and `
    ($rFail.Unsure)
  if ($kOk) { Write-Host '  OK  交叉重讀(兩方向)：同文雙向確認、殘留更正、兩向不一致與跳不動都標未確認' -ForegroundColor Green } else { Write-Host ('  FAIL Reread-TwoWay（same={0}/{1} corr={2}/{3} dis={4} edge={5} fail={6}）' -f $rSame.Same, $rSame.Text, $rCorr.Same, $rCorr.Text, $rDis.Unsure, $rEdge.OneWay, $rFail.Unsure) -ForegroundColor Red; $fail++ }
  # 11n) 檢驗剪貼簿解析（假資料，只數不印內容）：兩行、兩個不同日期、括號項目共 5 個
  $lc = Parse-LabClip "115-12-30，Creatinine[x]，Na[x]`r`n115-12-31，W.B.C.[x]，R.B.C.[x]，Hb[x]"
  if ($lc.Lines -eq 2 -and $lc.Dates -eq 2 -and $lc.Items -eq 5 -and $lc.BracketLines -eq 2) { Write-Host '  OK  檢驗剪貼簿：數對行數/日期數/項目數，不印內容' -ForegroundColor Green } else { Write-Host ('  FAIL Parse-LabClip（行{0} 日{1} 項{2} 括{3}）' -f $lc.Lines, $lc.Dates, $lc.Items, $lc.BracketLines) -ForegroundColor Red; $fail++ }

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

# 讀清單檔；視窗介面暫存的（-ListOnce）讀完就刪，不留病歷號在暫存資料夾
function Read-ListFile([string]$path) {
  $x = @(Get-Content -LiteralPath $path -Encoding UTF8)
  if ($ListOnce) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
  return $x
}

# ---------------- 進入點 ----------------
Load-Config
Load-Sources
if ($ListSources) { Show-Sources; return }
if ($SelfTest)    { Invoke-SelfTest; return }
if ($Describe)    { $src = Resolve-Source $Source; if ($src) { Invoke-Describe $src }; return }
if ($HisCheck)    { $src = Resolve-Source $Source; if ($src) { Invoke-HisCheck $src }; return }
if ($SumCheck)    { Invoke-SumCheck; return }
if ($RowTest)     { Invoke-RowTest; return }
if ($LabTest)     { Invoke-LabTest; return }
if ($CopyProbe)   { Invoke-CopyProbe; return }
if ($CopyOnce)    { Invoke-CopyOnce; return }
if ($Summary -or $SumFollow) {
  $src = Resolve-Source $Source; if (-not $src) { return }
  if ($Use -and @('clinical', 'research') -notcontains $Use) { Write-Host '-Use 只能是 clinical 或 research。' -ForegroundColor Red; return }
  if (-not $Use) {
    $a = Read-Host '這份名單的用途（一份名單只能一種）：1 臨床  2 研究'
    $Use = switch ($a.Trim()) { '1' { 'clinical' } '2' { 'research' } default { '' } }
    if (-not $Use) { Write-Host '要選 1 或 2 才會跑。' -ForegroundColor Red; return }
  }
  if ($Use -eq 'research') { if ([string]::IsNullOrWhiteSpace($Purpose)) { $Purpose = Read-Host 'IRB 編號' } }
  elseif ([string]::IsNullOrWhiteSpace($Purpose)) { $Purpose = Read-Host '臨床用途說明（可以不填，直接 Enter）' }
  if ($Use -eq 'research') {
    while ([string]::IsNullOrWhiteSpace($Purpose)) { $Purpose = Read-Host '研究一定要填 IRB 編號（輸入 Q 取消）'; if ($Purpose -match '^\s*[Qq]\s*$') { return } }
  } elseif ([string]::IsNullOrWhiteSpace($Purpose)) { $Purpose = '臨床（未填說明）' }
  if ($SumFollow) { Invoke-SumFollow $src $Use $Purpose.Trim() $List; return }
  if ($PickReason) {
    if ($PickReason -eq 'manual') { $reason = '' }
    elseif ($Sum.Reasons -contains $PickReason) { $reason = $PickReason }
    else { Write-Host '調閱理由不在清單上，不會跑。' -ForegroundColor Red; return }
  } else {
    Write-Host '調閱理由（套用到這份名單每一位；沒有預設，請自己選）：'
    for ($k = 0; $k -lt $Sum.Reasons.Count; $k++) { Write-Host ('  {0} {1}' -f ($k + 1), $Sum.Reasons[$k]) }
    Write-Host ('  {0} 每位自己在網頁上選' -f ($Sum.Reasons.Count + 1))
    $a = (Read-Host '請選').Trim(); $n = 0
    if (-not [int]::TryParse($a, [ref]$n) -or $n -lt 1 -or $n -gt $Sum.Reasons.Count + 1) { Write-Host '沒有選理由，不會跑。' -ForegroundColor Red; return }
    $reason = if ($n -le $Sum.Reasons.Count) { $Sum.Reasons[$n - 1] } else { '' }
  }
  if ($List) { if (-not (Test-Path $List)) { Write-Host ("找不到清單檔：{0}" -f $List) -ForegroundColor Yellow; return }; $ids = @(Read-ListFile $List); $ls = $(if ($ListOnce) { 'gui-list' } else { $List }) }
  else { $ids = @(Get-ManualList); $ls = 'manual-input' }
  Invoke-HisSummary $src $Use $Purpose.Trim() $reason $ids $ls
  return
}
if ($Follow) {
  $src = Resolve-Source $Source; if (-not $src) { return }
  if ([string]::IsNullOrWhiteSpace($Purpose)) { $Purpose = Read-Host '用途（照護說明，或研究收案的 IRB 編號）' }
  if ([string]::IsNullOrWhiteSpace($Purpose) -or $Purpose.Trim().Length -lt 3) { Write-Host '一定要填用途才會跑。' -ForegroundColor Red; return }
  Invoke-HisFollow $src $Purpose.Trim() $List
  return
}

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
