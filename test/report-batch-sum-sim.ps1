# 病歷彙總（-Summary）模擬：假網頁從起始畫面走一遍（填病歷號 → 查詢 → 申請單選理由 → 確認 → 彙總表 → 檢驗），全部假資料
# 由 test/report-batch-sum-sim-test.js 呼叫（要 pwsh）。qrylab 用假的 RbHis 類別（種類選單、年份、列表、全文、病歷號欄、身分證號格）。
param([string]$Scenario = 'ok')
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot '..\his-tools\report-batch\report-batch.ps1'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($src, [ref]$null, [ref]$null)
# 只載入函式和最上層的設定（$Cfg、$Sources、$His、$Sum…），不跑進入點
foreach ($st in $ast.EndBlock.Statements) {
  if ($st -is [System.Management.Automation.Language.FunctionDefinitionAst]) { . ([ScriptBlock]::Create($st.Extent.Text)) }
  elseif ($st -is [System.Management.Automation.Language.AssignmentStatementAst] -and $st.Left.Extent.Text -match '^\$(Cfg|Sources|His|Inh|Sum|TwIdRe|SumLabels|script:DomErr)') { . ([ScriptBlock]::Create($st.Extent.Text)) }
}
$Cfg.OutDir = Join-Path ([IO.Path]::GetTempPath()) ('rbsim_' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $Cfg.OutDir | Out-Null; $Cats = ''; $Max = 0; $Deid = $false; $Yes = $true; $ListOnce = $false ; $Cfg.CatCatalog = Join-Path $Cfg.OutDir "cat.txt"; $Imaging = ($Scenario -eq 'branches')   # branches 情境才收影像類
$SkipNoText = '牙X'   # 本來就沒文字、只查列數的種類（branches 會有牙X；其他情境選單沒牙X，不受影響）
function Start-Sleep { }
function Write-Audit($f) { $script:Audit += , $f }
function Save-Rows($rows, $outCsv, $runId) { $script:Saved += @($rows); return $outCsv }
# 假 qrylab（RbHis 換成假的 C# 類別，報告種類、年份、列表、全文、病歷號欄、身分證號格都是假資料）
Add-Type -TypeDefinition @"
using System; using System.Collections.Generic;
public static class RbHis {
  public static string[] Cats = new string[0]; public static int CatSel = 0; public static string[] Times = new string[0]; public static int TimeSel = 0;
  public static Dictionary<string,int> Counts = new Dictionary<string,int>(); public static int Listed = 0; public static string Text = "";
  public static string Mrn = ""; public static bool MrnVisible = true; public static int StaleReads = 0; public static string OldMrn = "";
  public static int ReadLag = 0; public static string OldText = "";   // 全文格延遲更新：換列後頭幾次讀還殘留上一列的字(OldText)，之後才換成 Text（婦科回歸用）
  public static string IdCell = ""; public static string NameCell = ""; public static bool Visible = true; public static bool NoSelect = false;
  public static int TableRows = 0;   // 報告區「檢驗表格」列數（id 202），全文空時用來分辨 LAB_TABLE vs NO_TEXT
  public static string[] ComboItems(IntPtr h) { return h.ToInt32() == 64 ? Cats : Times; }
  public static int ComboSel(IntPtr h) { return h.ToInt32() == 64 ? CatSel : TimeSel; }
  public static void SelectCombo(IntPtr h, int k) { if (NoSelect) return; if (h.ToInt32() == 64) CatSel = k; else TimeSel = k; }
  public static void ClickButton(IntPtr h) { if (h.ToInt32() == 68) { int n; Listed = Counts.TryGetValue(Cats[CatSel] + "|" + Times[TimeSel], out n) ? n : 0; } }
  public static int ListCount(IntPtr h) { return h.ToInt32() == 202 ? TableRows : Listed; }
  public static string ClassOf(IntPtr h) { return h.ToInt32() == 202 ? "ListView20WndClass" : ""; }
  public static int GetDlgCtrlID(IntPtr h) { return h.ToInt32(); }
  public static void KeyToRow(IntPtr h, int i) { Text = "假報告 " + Cats[CatSel] + " " + Times[TimeSel] + " 第" + i + "份 Impression: normal"; }
  public static string GetText(IntPtr h) { int v = h.ToInt32(); if (v == 50) { if (ReadLag > 0) { ReadLag--; return OldText; } return Text; } if (v == 103) { if (StaleReads > 0) { StaleReads--; return OldMrn; } return Mrn; } if (v == 200) return IdCell; if (v == 201) return NameCell; return ""; }
  public static bool IsWindowVisible(IntPtr h) { return h.ToInt32() == 103 ? MrnVisible : Visible; }
  public static bool IsWindow(IntPtr h) { return true; }
  public static IntPtr[] Children(IntPtr h) { return new IntPtr[] { new IntPtr(200), new IntPtr(201), new IntPtr(202) }; }
  public static IntPtr FindByText(IntPtr h, string t) { return IntPtr.Zero; }
  public static bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l) { return true; }
}
"@
$script:OldOpen = ($Scenario -eq 'oldopen'); $script:Closed = 0
function Get-QryForms { if ($script:OldOpen) { return @([IntPtr]7) }; return @() }
function Close-Qry([IntPtr]$w = [IntPtr]::Zero) { $script:Closed++; $script:OldOpen = $false; return $true }
function Get-QryTextBoxes([IntPtr]$w) { return @([IntPtr]50) }
function Click-Row([IntPtr]$lv, [int]$i, [int]$x) { [RbHis]::KeyToRow($lv, $i); return $true }
# 選列（院內用 Win32 算座標＋真輸入）：模擬直接選到第 i 列、換成那一列的全文
function Sim-BranchRow([int]$i) {   # branches 情境：讓各種列況都真的走一遍（空白列、檢驗表格、同句、影像類重複）
  $cat = [RbHis]::Cats[[RbHis]::CatSel]; [RbHis]::TableRows = 0
  switch ($cat) {
    'Ｘ光'   { [RbHis]::Text = 'RPT-A' }                                                      # 第0列 OK、第1列同句→重讀→DUP
    '核醫'   { if ($i -eq 0) { [RbHis]::Text = ''; [RbHis]::TableRows = 3 } else { [RbHis]::Text = '' } }   # 第0列檢驗表格 LAB_TABLE、第1列真的沒報告 NO_TEXT
    '影像類' { [RbHis]::Text = 'RPT-A' }                                                      # 和 Ｘ光 第0列重複 → DUP_影像類
    default  { [RbHis]::Text = '假報告 ' + $cat + ' 第' + $i + '份' }
  }
}
function Select-SumRow($win, $lv, [int]$i, [int]$x) { if ($Scenario -eq 'branches') { Sim-BranchRow $i } elseif ($Scenario -eq 'residue') { [RbHis]::OldText = [RbHis]::Text; [RbHis]::Text = ('報告第' + $i + '份（假）'); [RbHis]::ReadLag = 3 } else { [RbHis]::KeyToRow($lv, $i) }; return @{ Ok = $true; Sel = $i; Method = 'sim'; Focus = $true } }
# 連續往下單步／相對移動：模擬不在這裡測（回 $null／Ok=$false 讓收取流程走上面的 Select-SumRow），真正的 Step-SumRow/Move-Rel 會用到真輸入＋ListSel，假 RbHis 沒有
function Step-SumRow($win, $lv, [int]$i, [int]$prevSel) { return $null }
function Move-Rel($win, $lv, [int]$target, [int]$fromSel) { return @{ Ok = $false; Sel = $target } }
# 交叉重讀需要真輸入相對跳相鄰列，假 RbHis 沒有 ListSel：直接回「兩方向確認、和上一列同文」，讓收取流程照走（真正的相對重讀由 node jumppath 測試＋院內驗證）
function Reread-SumRow($win, $lv, [int]$i, [int]$n, [string]$fallback) { return @{ Kind = 'text'; Text = $fallback; Confirmed = $true; Same = $true; Sel = $i } }
function Diag-List($lv, $rs, [int]$i) { return 'sim' }
# 模擬不測實際選單載入（那需要真的下拉）：直接回目前假 qrylab 的種類清單當選單，總列數留空
function Prime-Menu($c, [string[]]$times) { return @{ Totals = @{}; Menu = @([RbHis]::ComboItems($c.Category)) } }
function Wait-ListStable([IntPtr]$lv) { return [RbHis]::ListCount($lv) }
function Wait-QryOpen {
  if ($script:LabClicks -le 0) { return $null }
  $id = if ($script:PageMrn -eq '90000001') { 'A123456789' } else { 'B234567890' }
  [RbHis]::Cats = @('全部類別', '病理', 'Ｘ光', 'ECHO', '生化'); if ($Scenario -eq 'noall') { [RbHis]::Cats = @('病理', 'Ｘ光') }
  [RbHis]::CatSel = 1; [RbHis]::Times = @('本院區已完成', '所有院區已完成(2年內)', '所有院區已完成(2年以上)'); [RbHis]::TimeSel = 0
  [RbHis]::Counts.Clear(); [RbHis]::Counts['全部類別|所有院區已完成(2年內)'] = 2; [RbHis]::Counts['全部類別|所有院區已完成(2年以上)'] = 1; [RbHis]::Counts['病理|所有院區已完成(2年內)'] = 1; [RbHis]::Counts['Ｘ光|所有院區已完成(2年內)'] = 1; [RbHis]::Counts['Ｘ光|所有院區已完成(2年以上)'] = 1; [RbHis]::Counts['生化|所有院區已完成(2年內)'] = 5
  [RbHis]::Text = '上一位的假報告'; [RbHis]::Mrn = $script:PageMrn; [RbHis]::MrnVisible = $true; [RbHis]::IdCell = ''; [RbHis]::NameCell = ''; [RbHis]::NoSelect = ($Scenario -eq 'nosel')
  if ($Scenario -eq 'branches') {   # 整條收取流程都走到：單項收取、同句重讀、空白列、檢驗表格、影像類重複去重
    [RbHis]::Cats = @('全部類別', 'Ｘ光', '核醫', '牙X', '影像類'); [RbHis]::CatSel = 1
    [RbHis]::Counts.Clear()
    [RbHis]::Counts['Ｘ光|所有院區已完成(2年內)'] = 2
    [RbHis]::Counts['核醫|所有院區已完成(2年內)'] = 2
    [RbHis]::Counts['牙X|所有院區已完成(2年內)'] = 2
    [RbHis]::Counts['影像類|所有院區已完成(2年內)'] = 1
  }
  if ($Scenario -eq 'residue') {   # 全文格延遲更新：一類兩列，第2列會先殘留第1列的字，要記成第2列自己的、不是 DUP（婦科回歸）
    [RbHis]::Cats = @('全部類別', 'CT'); [RbHis]::CatSel = 1
    [RbHis]::Counts.Clear(); [RbHis]::Counts['CT|所有院區已完成(2年內)'] = 2
  }
  switch ($Scenario) {
    'stale' { [RbHis]::StaleReads = 3; [RbHis]::OldMrn = '90000099' }
    'other' { [RbHis]::Mrn = '90000099' }
    'zero'  { [RbHis]::Mrn = '00' + $script:PageMrn }
    'idname'    { [RbHis]::MrnVisible = $false; [RbHis]::IdCell = $id; [RbHis]::NameCell = '王小明 男 65歲' }
    'idwrong'   { [RbHis]::MrnVisible = $false; [RbHis]::IdCell = 'C187654321'; [RbHis]::NameCell = '王小明' }
    'namewrong' { [RbHis]::MrnVisible = $false; [RbHis]::IdCell = $id; [RbHis]::NameCell = '李大華' }
    'noid'      { [RbHis]::MrnVisible = $false; [RbHis]::IdCell = $id; [RbHis]::NameCell = '王小明' }
  }
  return @{ Win = [IntPtr]1; Mrn = [IntPtr]103; Category = [IntPtr]64; Time = [IntPtr]63; Query = [IntPtr]68; List = [IntPtr]70 }
}
if ($Scenario -eq 'cats') { $Cats = '病理,CT' }
function Read-Host { throw 'Read-Host 不應該被叫到（-Yes）' }
function Init-HisApi { }
$script:Audit = @(); $script:Saved = @(); $script:LabClicks = 0; $script:PageMrn = ''

# ---- 假網頁 ----
function New-Coll($items) { $o = [pscustomobject]@{ length = @($items).Count; _i = @($items) }; $o | Add-Member ScriptMethod item { param($i) $this._i[$i] }; return $o }
function New-El([string]$tag, [hashtable]$attr, [string]$text, $onclick) {
  $e = [pscustomobject]@{ tagName = $tag; value = [string]$attr['value']; id = [string]$attr['id']; innerText = $text; sourceIndex = 0; checked = $false; parentElement = $null; children = (New-Coll @()); _a = $attr; _click = $onclick }
  $e | Add-Member ScriptMethod getAttribute { param($n) if ($n -eq 'value') { return $this.value }; if ($n -eq 'checked') { return $this._a['checked'] }; return $this._a[$n] }
  $e | Add-Member ScriptMethod setAttribute { param($n, $v) if ($n -eq 'value') { $this.value = $v } else { $this._a[$n] = $v } }
  $e | Add-Member ScriptMethod click { if ($this._a['type'] -eq 'radio' -and $Scenario -ne 'nocheck') { foreach ($r in $script:Radios) { if ($r._a['name'] -eq $this._a['name']) { $r.checked = $false } }; $this.checked = $true }; if ($this._click) { & $this._click $this } }
  return $e
}
function New-Doc([string]$url, $els, [string]$text) {
  $i = 0; foreach ($e in $els) { $e.sourceIndex = $i++ }
  $d = [pscustomobject]@{ URL = $url; title = '假'; readyState = 'complete'; _els = @($els); documentElement = [pscustomobject]@{ innerText = $text }; body = $null; frames = [pscustomobject]@{ length = 0 } }
  $d | Add-Member ScriptMethod getElementsByTagName { param($t) New-Coll @($this._els | Where-Object { $_.tagName -eq $t.ToUpper() }) }
  return $d
}
$script:State = 'start'
function Build-Docs {
  $box = $script:Box
  $q = New-El 'INPUT' @{ type = 'submit'; value = '查詢'; id = 'sendvote' } '' { if ($script:Box.value -match '^\d{8}$') { $script:Asked = $script:Box.value; $script:State = 'form' } }
  $topEls = @($box, $q)
  if ($script:State -eq 'summary') { $topEls += New-El 'INPUT' @{ type = 'button'; value = '檢驗' } '' { $script:LabClicks++ } }
  if ($Scenario -eq 'twolab' -and $script:State -eq 'summary') { $topEls += New-El 'INPUT' @{ type = 'button'; value = '檢驗' } '' { } }
  $top = New-Doc 'https://x/EPR/top.asp' $topEls ''
  if ($script:State -eq 'form') {
    $els = @(); foreach ($r in '臨床業務', '教學研究', '病歷審查', '統計分析', '電子病歷查閱', '其它') {
      $rb = New-El 'INPUT' @{ type = 'radio'; name = 'reason'; value = [string]$els.Count } '' $null
      $rb.parentElement = [pscustomobject]@{ innerText = $r }; $els += $rb
    }
    if ($Scenario -eq 'preset') { $els[0].checked = $true; $els[0]._a['checked'] = 'checked' }
    $script:Radios = $els
    $els += New-El 'INPUT' @{ type = 'button'; value = '確認' } '' { $on = @($script:Radios | Where-Object { $_.checked }); if ($on.Count -eq 1 -and $on[0].parentElement.innerText -eq $script:Want) { $script:State = 'summary'; $script:PageMrn = $script:Asked } }
    $main = New-Doc 'https://x/EPR/reasons.asp' $els '病歷借閱申請單 請選擇調閱理由'
  } elseif ($script:State -eq 'summary') {
    $fakeId = if ($script:Asked -eq '90000001') { 'A123456789' } else { 'B234567890' }
    $pageTxt = if ($Scenario -eq 'noid') { '病歷彙總表 王小明 檢驗 藥' } else { "病歷彙總表 王小明 $fakeId 檢驗 藥" }
    $main = New-Doc 'https://x/EPR/main.asp' @((New-El 'TD' @{} '檢驗' $null)) $pageTxt
  } else { $main = New-Doc 'https://x/EPR/main.asp' @() '' }
  return @($top, $main)
}
$script:Box = New-El 'INPUT' @{ type = 'text'; id = 'T_ipatient' } '' $null
function Get-SumDocs { return (Build-Docs) }
# 病歷彙總視窗個數（twowin：開了兩個，要整批停）
function Get-SumServers { if ($Scenario -eq 'twowin') { return @(@{ Hwnd = [IntPtr]1 }, @{ Hwnd = [IntPtr]2 }) }; return @(@{ Hwnd = [IntPtr]1 }) }
$script:Want = '教學研究'

$S = $Sources['exam-reports']; $S.Name = 'exam-reports'
if ($Scenario -eq 'resume') { Set-Content -LiteralPath (Join-Path $Cfg.OutDir 'exam-reports_summary_research_IRB-TEST-1_done_v8_all.txt') -Value '90000001' -Encoding UTF8 }
$ids = if ($Scenario -eq 'two' -or $Scenario -eq 'resume') { @('90000001', '90000002') } else { @('90000001') }
Invoke-HisSummary $S 'research' 'IRB-TEST-1' '教學研究' $ids 'sim' *>&1 | ForEach-Object { "$_" }
$okRows = @($script:Saved | Where-Object { $_.Status -eq 'OK' })
$collected = @($okRows | ForEach-Object { $_.PatientId } | Select-Object -Unique) -join ','
"ROWS ok=$($okRows.Count) full=$(@($okRows | Where-Object { $_.ReportText -like '假報告*' }).Count) nocat=$(@($script:Saved | Where-Object { $_.Status -eq 'NO_CATEGORY' }).Count) lab=$(@($script:Saved | Where-Object { $_.Status -eq 'LAB_SKIP' }).Count) cats=$((@($okRows | ForEach-Object { $_.Category } | Select-Object -Unique)) -join '/')"
$doneNow = @(Get-Content -LiteralPath (Join-Path $Cfg.OutDir 'exam-reports_summary_research_IRB-TEST-1_done_v8_all.txt') -ErrorAction SilentlyContinue) -join ','
Remove-Item -LiteralPath $Cfg.OutDir -Recurse -Force
"DONE $doneNow"
$byStat = @{}; foreach ($r in $script:Saved) { $s = ([string]$r.Status) -replace '[（(｜].*$', ''; if ($s) { $byStat[$s] = 1 + [int]$byStat[$s] } }
"STAT " + (($byStat.GetEnumerator() | Sort-Object Name | ForEach-Object { $_.Key + '=' + $_.Value }) -join ' ')
"RESULT collected=$collected lab=$($script:LabClicks) closed=$($script:Closed) state=$($script:State) audit=$($script:Audit.Count)"
