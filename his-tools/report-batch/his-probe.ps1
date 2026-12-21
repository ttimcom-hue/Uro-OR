<#
  his-probe.ps1 — HIS 檢查報告查詢視窗偵測（去識別化），給 report-batch 接「送出查詢」用
  ============================================================================
  用法：
    1. 在 HIS 打開「檢查報告查詢」頁（自己登入；還沒輸入病歷號、還沒查任何病人）。
    2. 雙擊 probe.bat，5 秒內點一下 HIS 查詢視窗，讓它在最前面。
    3. 等它印完，把整段結果貼回給 Claude。
  它只讀控制項的種類、位置與介面字：不登入、不點任何東西、不輸入任何字。

  去識別：
    - 視窗標題、輸入框、清單／表格內容、一般文字一律遮蔽（只印字數）。
    - 只顯示按鈕、選項、分頁、群組框、下拉選單選項、冒號結尾的欄位標籤等介面字；數字一律遮成 #。
    - 介面字若是 2～4 個中文字、又不像介面用語（可能是人名），也遮蔽。
    - 不讀輸入框的值（不使用 ValuePattern 取值）。
  report-batch.ps1 -SelfTest 不涵蓋這支；這支用  his-probe.ps1 -SelfTest  離線測遮蔽規則。
#>
[CmdletBinding()]
param(
  [int]$Delay = 5,
  [int]$MaxNodes = 600,
  [int]$MaxDepth = 15,
  [switch]$SelfTest
)
$ErrorActionPreference = 'Stop'

$LabelTypes = @('Button','RadioButton','CheckBox','TabItem','Tab','MenuItem','Menu','MenuBar','Group',
                'HeaderItem','Header','Hyperlink','SplitButton','ToolBar','StatusBar')
# 人名幾乎不會用的介面字：2～4 個中文字的介面字含這些字才顯示，否則可能是人名，遮蔽（寧可多遮）
$UiChars = '查詢匯關閉確取消院區檢報告期間個年內週近昨迄擇清除頁列表設離刪搜尋影超波攝掃描驗斷層磁振腎膀胱護腺陰囊睪丸腹盆診碼執儲複製貼歷號'
function Test-UiWord([string]$n) {
  foreach ($ch in $n.ToCharArray()) { if ($UiChars.IndexOf($ch) -ge 0) { return $true } }
  return $false
}

function Get-SafeName([string]$type, [string]$name, [bool]$inCombo, [bool]$isTop) {
  if ([string]::IsNullOrWhiteSpace($name)) { return '' }
  $n = ($name -replace '\s+', ' ').Trim()
  if ($isTop) { return '（視窗標題已遮蔽）' }
  $show = $false
  if ($LabelTypes -contains $type) { $show = $true }
  elseif ($type -eq 'ListItem' -and $inCombo) { $show = $true }
  elseif ($type -eq 'Text' -and $n -match '[:：]\s*$') { $show = $true }      # 欄位標籤（冒號結尾）
  if (-not $show -or $n.Length -gt 20) { return ('（已遮蔽，{0} 字）' -f $n.Length) }
  $core = ($n -replace '[\s:：]', '')
  if ($core -match '^[\u4e00-\u9fff]{2,4}$' -and -not (Test-UiWord $core)) { return ('（可能是人名，已遮蔽，{0} 字）' -f $n.Length) }
  if ($n -match '[A-Za-z]' -and $n -match '\d{6,}') { return ('（已遮蔽，{0} 字）' -f $n.Length) }  # 英數混雜的長號碼（如病歷號 A123456789）
  return ($n -replace '\d', '#')
}

function Get-SafeId([string]$id) {
  if ([string]::IsNullOrWhiteSpace($id)) { return '' }
  if ($id.Length -gt 40 -or $id -match '\d{6,}') { return '（已遮蔽）' }
  return $id
}

# ================= -SelfTest（離線，只測遮蔽規則）=================
if ($SelfTest) {
  $fail = 0
  $cases = @(
    @('Window','奇美醫院 HIS - 王小明 A123456789', $false, $true,  '（視窗標題已遮蔽）'),
    @('Edit',  '9000000123',                     $false, $false, '（已遮蔽，10 字）'),
    @('Text',  '王小明',                          $false, $false, '（已遮蔽，3 字）'),
    @('Text',  '病歷號：',                        $false, $false, '病歷號：'),
    @('RadioButton','三個月',                     $false, $false, '三個月'),
    @('RadioButton','兩年以上',                   $false, $false, '兩年以上'),
    @('RadioButton','6個月',                      $false, $false, '#個月'),
    @('CheckBox','所有院區',                      $false, $false, '所有院區'),
    @('Button','查詢',                            $false, $false, '查詢'),
    @('TabItem','王小明',                         $false, $false, '（可能是人名，已遮蔽，3 字）'),
    @('TabItem','陳美',                           $false, $false, '（可能是人名，已遮蔽，2 字）'),
    @('ListItem','Scrotal US',                    $true,  $false, 'Scrotal US'),
    @('ListItem','Scrotal US 2026/12/01',         $false, $false, '（已遮蔽，21 字）'),
    @('DataItem','2026/12/01 Impression',         $false, $false, '（已遮蔽，21 字）'),
    @('Button','林秋月',                          $false, $false, '（可能是人名，已遮蔽，3 字）'),
    @('RadioButton','一年',                       $false, $false, '一年'),
    @('Button','A123456789',                      $false, $false, '（已遮蔽，10 字）')
  )
  foreach ($c in $cases) {
    $got = Get-SafeName $c[0] $c[1] $c[2] $c[3]
    if ($got -eq $c[4]) { Write-Host ("  OK   [{0}] → {1}" -f $c[0], $got) -ForegroundColor Green }
    else { Write-Host ("  FAIL [{0}] 期望 {1}，實際 {2}" -f $c[0], $c[4], $got) -ForegroundColor Red; $fail++ }
  }
  if ((Get-SafeId '1001') -eq '1001' -and (Get-SafeId 'x9000000123') -eq '（已遮蔽）') { Write-Host '  OK   AutomationId 規則' -ForegroundColor Green } else { Write-Host '  FAIL AutomationId 規則' -ForegroundColor Red; $fail++ }
  Write-Host ''
  if ($fail -eq 0) { Write-Host '全部通過 PASS' -ForegroundColor Green } else { Write-Host ("有 $fail 項失敗 FAIL") -ForegroundColor Red }
  return
}

# ================= 偵測（只在 Windows）=================
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class RbProbeWin { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); }
'@

Write-Host ("請在 {0} 秒內點一下 HIS「檢查報告查詢」視窗（不要查病人）…" -f $Delay) -ForegroundColor Cyan
for ($i = $Delay; $i -gt 0; $i--) { Write-Host ("  {0}" -f $i); Start-Sleep -Seconds 1 }

$h = [RbProbeWin]::GetForegroundWindow()
$root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
$procName = '?'
try { $procName = [System.Diagnostics.Process]::GetProcessById($root.Current.ProcessId).ProcessName } catch { }
if ($procName -match '^(powershell|pwsh|cmd|conhost|WindowsTerminal|OpenConsole|explorer)$') {
  Write-Host ("最前面的是 {0}，不是 HIS。請重跑，倒數時點一下 HIS 視窗。" -f $procName) -ForegroundColor Yellow
  return
}
$rr = $root.Current.BoundingRectangle

Write-Host ''
Write-Host '=== HIS 視窗偵測（去識別化，可安全貼回來給 Claude）===' -ForegroundColor Cyan
Write-Host ("程式：{0}.exe   視窗類別：{1}   框架：{2}   大小：{3}x{4}" -f $procName, $root.Current.ClassName, $root.Current.FrameworkId, [int]$rr.Width, [int]$rr.Height)
Write-Host '格式：[種類] 介面字 | id=AutomationId | class=類別 | @相對位置 寬x高 | 可操作'
Write-Host ''

$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
$script:count = 0
function Walk($el, [int]$depth, [bool]$inCombo, [bool]$isTop) {
  if ($script:count -ge $MaxNodes -or $depth -gt $MaxDepth) { return }
  $script:count++
  try { $c = $el.Current } catch { return }
  $type = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
  $nm   = Get-SafeName $type $c.Name $inCombo $isTop
  $id   = Get-SafeId $c.AutomationId
  $b    = $c.BoundingRectangle
  $pos  = if ($b.IsEmpty) { '' } else { '@{0},{1} {2}x{3}' -f [int]($b.X - $rr.X), [int]($b.Y - $rr.Y), [int]$b.Width, [int]$b.Height }
  $pats = ''
  try { $pats = ($el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName -replace 'PatternIdentifiers\.Pattern$', '' -replace 'Pattern$', '' }) -join ',' } catch { }
  $flag = if (-not $c.IsEnabled) { ' (停用)' } else { '' }
  $line = ('  ' * $depth) + "[$type] $nm | id=$id | class=$($c.ClassName) | $pos | $pats$flag"
  Write-Host $line
  $child = $walker.GetFirstChild($el)
  $nextCombo = $inCombo -or ($type -eq 'ComboBox')
  while ($child -ne $null -and $script:count -lt $MaxNodes) {
    Walk $child ($depth + 1) $nextCombo $false
    $child = $walker.GetNextSibling($child)
  }
}
Walk $root 0 $false $true
Write-Host ''
if ($script:count -ge $MaxNodes) { Write-Host ("（只列前 {0} 個控制項）" -f $MaxNodes) -ForegroundColor DarkYellow }
Write-Host '下拉選單的選項有些要展開才看得到：可以手動把「檢查種類」下拉選單點開，再跑一次 probe.bat。' -ForegroundColor DarkCyan
Write-Host '把上面整段貼回給 Claude（已去識別）；貼之前請掃一眼沒有人名或病歷號。' -ForegroundColor Green
