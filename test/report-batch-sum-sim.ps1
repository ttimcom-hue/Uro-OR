# 病歷彙總（-Summary）模擬：假網頁從起始畫面走一遍（填病歷號 → 查詢 → 申請單選理由 → 確認 → 彙總表 → 檢驗），全部假資料
# 由 test/report-batch-sum-sim-test.js 呼叫（要 pwsh）。qrylab 那段用假的（另有測試），這裡只驗網頁流程。
param([string]$Scenario = 'ok')
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot '..\his-tools\report-batch\report-batch.ps1'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($src, [ref]$null, [ref]$null)
# 只載入函式和最上層的設定（$Cfg、$Sources、$His、$Sum…），不跑進入點
foreach ($st in $ast.EndBlock.Statements) {
  if ($st -is [System.Management.Automation.Language.FunctionDefinitionAst]) { . ([ScriptBlock]::Create($st.Extent.Text)) }
  elseif ($st -is [System.Management.Automation.Language.AssignmentStatementAst] -and $st.Left.Extent.Text -match '^\$(Cfg|Sources|His|Inh|Sum|TwIdRe|SumLabels|script:DomErr)') { . ([ScriptBlock]::Create($st.Extent.Text)) }
}
$Cfg.OutDir = [IO.Path]::GetTempPath(); $Max = 0; $Deid = $false; $Yes = $true; $ListOnce = $false
function Start-Sleep { }
function Write-Audit($f) { $script:Audit += , $f }
function Save-Rows($rows, $outCsv, $runId) { $script:Saved += @($rows); return $outCsv }
# 假 qrylab：已開著的視窗（oldopen）、剛打開時還留上一位的病歷號（stale）、別人（other）、前面補 0（zero）
$script:OldOpen = ($Scenario -eq 'oldopen'); $script:Reads = 0; $script:Closed = 0
function Get-QryForms { if ($script:OldOpen) { return @([IntPtr]7) }; return @() }
function Close-Qry([IntPtr]$w = [IntPtr]::Zero) { $script:Closed++; $script:OldOpen = $false; return $true }
function Wait-QryOpen { if ($script:LabClicks -gt 0) { return @{ Win = [IntPtr]1; Mrn = [IntPtr]2 } }; return $null }
function Read-QryMrn($c) {
  $script:Reads++
  switch ($Scenario) {
    'stale' { if ($script:Reads -le 3) { return '90000099' }; return $script:PageMrn }
    'other' { return '90000099' }
    'zero'  { return '00' + $script:PageMrn }
    default { return $script:PageMrn }
  }
}
function Get-QryIdName($w) { return @{ Id = ''; Name = '' } }
function Collect-SumPatient($c, $Src, $mrn, $page, $runId, $use, $fieldNames, $rows) { $script:CollectCut = $false; $script:Collected += , $mrn; return 2 }
function Read-Host { throw 'Read-Host 不應該被叫到（-Yes）' }
function Init-HisApi { }
$script:Audit = @(); $script:Saved = @(); $script:Collected = @(); $script:LabClicks = 0; $script:PageMrn = ''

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
    $main = New-Doc 'https://x/EPR/main.asp' @((New-El 'TD' @{} '檢驗' $null)) ("病歷彙總表 王小明 $fakeId 檢驗 藥")
  } else { $main = New-Doc 'https://x/EPR/main.asp' @() '' }
  return @($top, $main)
}
$script:Box = New-El 'INPUT' @{ type = 'text'; id = 'T_ipatient' } '' $null
function Get-SumDocs { return (Build-Docs) }
$script:Want = '教學研究'

$S = $Sources['exam-reports']; $S.Name = 'exam-reports'
$ids = if ($Scenario -eq 'two') { @('90000001', '90000002') } else { @('90000001') }
Invoke-HisSummary $S 'research' 'IRB-TEST-1' '教學研究' $ids 'sim' *>&1 | ForEach-Object { "$_" }
"RESULT collected=$($script:Collected -join ',') lab=$($script:LabClicks) closed=$($script:Closed) state=$($script:State) audit=$($script:Audit.Count)"
