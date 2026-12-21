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
  [switch]$SelfTest,
  [switch]$Pick
)
$ErrorActionPreference = 'Stop'

$LabelTypes = @('OcxCtl','Button','RadioButton','CheckBox','TabItem','Tab','MenuItem','Menu','MenuBar','Group',
                'HeaderItem','Header','Hyperlink','SplitButton','ToolBar','StatusBar')
# 人名幾乎不會用的介面字：2～4 個中文字的介面字含這些字才顯示，否則可能是人名，遮蔽（寧可多遮）
$UiChars = '查詢匯關閉確取消院區檢報告期間個年內週近昨迄擇清除頁列表設離刪搜尋影超波攝掃描驗斷層磁振腎膀胱護腺陰囊睪丸腹盆診碼執儲複製貼歷號印以'
function Test-UiWord([string]$n) {
  foreach ($ch in $n.ToCharArray()) { if ($UiChars.IndexOf($ch) -ge 0) { return $true } }
  return $false
}

# 逐詞遮蔽：病歷號這類英數長號碼整段遮；每一段中文若不像介面用語（可能是人名）遮成 ○；其餘數字遮成 #
function Mask-Tokens([string]$n) {
  $n = [regex]::Replace($n, '[A-Za-z]{0,2}\d{6,}', { param($m) '#' * $m.Value.Length })
  $n = [regex]::Replace($n, '[\u4e00-\u9fff]+', {
    param($m)
    $v = $m.Value
    $ui = 0; foreach ($ch in $v.ToCharArray()) { if ($UiChars.IndexOf($ch) -ge 0) { $ui++ } }
    # 1～2 字要全是介面字；3～4 字至少 2 個；更長要六成以上（寧可多遮：人名常剛好含一個介面字）
    $keep = if ($v.Length -le 2) { $ui -eq $v.Length } elseif ($v.Length -le 4) { $ui -ge 2 } else { ($ui / $v.Length) -ge 0.6 }
    if ($keep) { $v } else { '○' * $v.Length }
  })
  return ($n -replace '\d', '#')
}

# 舊式 Win32／VB6 程式在 UI Automation 都顯示成 Pane，改用類別名稱判斷實際種類
function Get-EffectiveType([string]$type, [string]$cls) {
  if ($type -ne 'Pane' -and $type -ne 'Custom') { return $type }
  switch -regex ($cls) {
    'CommandButton|^Button$'      { return 'Button' }
    'OptionButton'                { return 'RadioButton' }
    'CheckBox'                    { return 'CheckBox' }
    'Frame'                       { return 'Group' }
    'ComboBox'                    { return 'ComboBox' }
    'TextBox|^Edit$|RichText'     { return 'Edit' }
    'ListView|ListBox'            { return 'List' }
    'header'                      { return 'Header' }
    'TabStrip|SSTab|TabCtl'       { return 'Tab' }
  }
  return $type
}

function Get-SafeName([string]$type, [string]$name, [bool]$inCombo, [bool]$isTop) {
  if ([string]::IsNullOrWhiteSpace($name)) { return '' }
  $n = ($name -replace '\s+', ' ').Trim()
  if ($isTop) { return '（視窗標題已遮蔽）' }
  $show = $false
  if ($LabelTypes -contains $type) { $show = $true }
  elseif ($type -eq 'ListItem' -and $inCombo) { $show = $true }
  elseif ($type -eq 'ComboBox') { $show = $true }                            # 下拉選單目前選的項目（逐詞遮蔽）
  elseif ($type -eq 'Text' -and $n -match '[:：]\s*$') { $show = $true }      # 欄位標籤（冒號結尾）
  if (-not $show -or $n.Length -gt 30) { return ('（已遮蔽，{0} 字）' -f $n.Length) }
  return (Mask-Tokens $n)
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
    @('RadioButton','三個月',                     $false, $false, '○○○'),
    @('RadioButton','兩年以上',                   $false, $false, '兩年以上'),
    @('RadioButton','6個月內',                    $false, $false, '#個月內'),
    @('ComboBox','000123 林建清',                 $false, $false, '###### ○○○'),
    @('ComboBox','000124 王清',                   $false, $false, '###### ○○'),
    @('ComboBox','99 所有院區(2年以上)',          $false, $false, '## 所有院區(#年以上)'),
    @('CheckBox','所有院區',                      $false, $false, '所有院區'),
    @('Button','查詢',                            $false, $false, '查詢'),
    @('TabItem','王小明',                         $false, $false, '○○○'),
    @('TabItem','陳美',                           $false, $false, '○○'),
    @('ComboBox','A123456789 王小明',             $false, $false, '########## ○○○'),
    @('ComboBox','兩年以上',                      $false, $false, '兩年以上'),
    @('ComboBox','所有院區',                      $false, $false, '所有院區'),
    @('ListItem','陰囊超音波',                    $true,  $false, '陰囊超音波'),
    @('Button','王小明的檢查報告',                $false, $false, '○○○○○○○○'),
    @('ListItem','Scrotal US',                    $true,  $false, 'Scrotal US'),
    @('ListItem','Scrotal US 2026/12/01',         $false, $false, '（已遮蔽，21 字）'),
    @('DataItem','2026/12/01 Impression',         $false, $false, '（已遮蔽，21 字）'),
    @('Button','林秋月',                          $false, $false, '○○○'),
    @('RadioButton','一年',                       $false, $false, '○○'),
    @('OcxCtl','檢驗檢查',                         $false, $false, '檢驗檢查'),
    @('Button','A123456789',                      $false, $false, '##########')
  )
  foreach ($c in $cases) {
    $got = Get-SafeName $c[0] $c[1] $c[2] $c[3]
    if ($got -eq $c[4]) { Write-Host ("  OK   [{0}] → {1}" -f $c[0], $got) -ForegroundColor Green }
    else { Write-Host ("  FAIL [{0}] 期望 {1}，實際 {2}" -f $c[0], $c[4], $got) -ForegroundColor Red; $fail++ }
  }
  if ((Get-EffectiveType 'Pane' 'ThunderRT6CommandButton') -eq 'Button' -and (Get-EffectiveType 'Pane' 'ThunderRT6ComboBox') -eq 'ComboBox' -and
      (Get-EffectiveType 'Pane' 'ThunderRT6TextBox') -eq 'Edit' -and (Get-EffectiveType 'Pane' 'RichTextWndClass') -eq 'Edit' -and (Get-EffectiveType 'Pane' 'ThunderRT6PictureBoxDC') -eq 'Pane') {
    Write-Host '  OK   VB6 類別判斷' -ForegroundColor Green } else { Write-Host '  FAIL VB6 類別判斷' -ForegroundColor Red; $fail++ }
  if ((Get-SafeId '1001') -eq '1001' -and (Get-SafeId 'x9000000123') -eq '（已遮蔽）') { Write-Host '  OK   AutomationId 規則' -ForegroundColor Green } else { Write-Host '  FAIL AutomationId 規則' -ForegroundColor Red; $fail++ }
  Write-Host ''
  if ($fail -eq 0) { Write-Host '全部通過 PASS' -ForegroundColor Green } else { Write-Host ("有 $fail 項失敗 FAIL") -ForegroundColor Red }
  return
}

# ================= 偵測（只在 Windows）=================
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class RbProbeWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr w, System.Text.StringBuilder l);
}
'@

# ================= -Pick：指認兩個控制項（病歷號輸入框、檢驗檢查按鈕）=================
if ($Pick) {
  Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class RbPick {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO { public int cbSize; public int flags; public IntPtr hwndActive; public IntPtr hwndFocus; public IntPtr hwndCapture; public IntPtr hwndMenuOwner; public IntPtr hwndMoveSize; public IntPtr hwndCaret; public RECT rcCaret; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint tid, ref GUITHREADINFO g);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  public static IntPtr Focused() {
    uint pid; uint tid = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    GUITHREADINFO g = new GUITHREADINFO(); g.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    return GetGUIThreadInfo(tid, ref g) ? g.hwndFocus : IntPtr.Zero;
  }
  public static IntPtr UnderMouse() { POINT p; GetCursorPos(out p); return WindowFromPoint(p); }
  public static string Cls(IntPtr h) { StringBuilder sb = new StringBuilder(128); GetClassName(h, sb, 128); return sb.ToString(); }
  public static string Text(IntPtr h) { int n = (int)SendMessage(h, 0x000E, IntPtr.Zero, IntPtr.Zero); StringBuilder sb = new StringBuilder(n * 2 + 4); SendMessage(h, 0x000D, (IntPtr)sb.Capacity, sb); return sb.ToString(); }
}
'@
  function Show-Picked([string]$label, [IntPtr]$h, [bool]$isInput) {
    if ($h -eq [IntPtr]::Zero) { Write-Host ("{0}：沒有抓到" -f $label) -ForegroundColor Yellow; return }
    $root = [RbPick]::GetAncestor($h, 2)
    $r = New-Object RbPick+RECT; $rr = New-Object RbPick+RECT
    [void][RbPick]::GetWindowRect($h, [ref]$r); [void][RbPick]::GetWindowRect($root, [ref]$rr)
    $pid2 = [uint32]0; [void][RbPick]::GetWindowThreadProcessId($h, [ref]$pid2)
    $proc = '?'; try { $proc = (Get-Process -Id $pid2).ProcessName } catch { }
    $t = [RbPick]::Text($h)
    $shown = if ($isInput) { '（內容已遮蔽，{0} 字）' -f $t.Length } else { Get-SafeName 'Button' $t $false $false }
    Write-Host ("{0}：程式 {1}.exe | id={2} | class={3} | @{4},{5} {6}x{7} | 字：{8}" -f $label, $proc, [RbPick]::GetDlgCtrlID($h), [RbPick]::Cls($h), ($r.Left - $rr.Left), ($r.Top - $rr.Top), ($r.Right - $r.Left), ($r.Bottom - $r.Top), $shown)
  }
  $d = [Math]::Max($Delay, 8)
  Write-Host ("請在 {0} 秒內：" -f $d) -ForegroundColor Cyan
  Write-Host '  1) 在刀表程式點一下「病歷號」輸入框（不要打字）'
  Write-Host '  2) 再把滑鼠移到「檢驗檢查」按鈕上停住（不要按），等倒數結束'
  for ($i = $d; $i -gt 0; $i--) { Write-Host ("  {0}" -f $i); Start-Sleep -Seconds 1 }
  Write-Host ''
  Write-Host '=== 指認結果（去識別化，可安全貼回來給 Claude）===' -ForegroundColor Cyan
  Show-Picked '病歷號輸入框' ([RbPick]::Focused()) $true
  Show-Picked '滑鼠下的按鈕' ([RbPick]::UnderMouse()) $false
  Write-Host ''
  Write-Host '把上面兩行貼回給 Claude。' -ForegroundColor Green
  return
}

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

# 讀下拉選單（Win32 ComboBox）的全部選項，不用展開、不改選擇（CB_GETCOUNT / CB_GETLBTEXT 只讀）
function Get-ComboItems([IntPtr]$hwnd) {
  $items = @()
  if ($hwnd -eq [IntPtr]::Zero) { return $items }
  $cnt = [int][RbProbeWin]::SendMessage($hwnd, 0x146, [IntPtr]::Zero, [IntPtr]::Zero)
  if ($cnt -le 0) { return $items }
  for ($k = 0; $k -lt [Math]::Min($cnt, 80); $k++) {
    $len = [int][RbProbeWin]::SendMessage($hwnd, 0x149, [IntPtr]$k, [IntPtr]::Zero)
    if ($len -lt 0) { continue }
    $sb = New-Object System.Text.StringBuilder ([Math]::Max(16, $len * 2 + 2))
    [void][RbProbeWin]::SendMessage($hwnd, 0x148, [IntPtr]$k, $sb)
    $items += $sb.ToString()
  }
  if ($cnt -gt 80) { $items += ('…另有 {0} 項' -f ($cnt - 80)) }
  return $items
}

$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
$script:count = 0
function Walk($el, [int]$depth, [bool]$inCombo, [bool]$isTop) {
  if ($script:count -ge $MaxNodes -or $depth -gt $MaxDepth) { return }
  $script:count++
  try { $c = $el.Current } catch { return }
  $type = Get-EffectiveType ($c.ControlType.ProgrammaticName -replace '^ControlType\.', '') $c.ClassName
  $b0 = $c.BoundingRectangle
  if ($type -eq 'Pane' -and $c.ClassName -match '^AfxWnd' -and -not $b0.IsEmpty -and $b0.Width -le 400 -and $b0.Height -le 80) { $type = 'OcxCtl' }   # OCX 按鈕／標籤（Threed 等）
  $nm   = Get-SafeName $type $c.Name $inCombo $isTop
  $id   = Get-SafeId $c.AutomationId
  $b    = $c.BoundingRectangle
  $pos  = if ($b.IsEmpty) { '' } else { '@{0},{1} {2}x{3}' -f [int]($b.X - $rr.X), [int]($b.Y - $rr.Y), [int]$b.Width, [int]$b.Height }
  $pats = ''
  try { $pats = ($el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName -replace 'PatternIdentifiers\.Pattern$', '' -replace 'Pattern$', '' }) -join ',' } catch { }
  $flag = if (-not $c.IsEnabled) { ' (停用)' } else { '' }
  $line = ('  ' * $depth) + "[$type] $nm | id=$id | class=$($c.ClassName) | $pos | $pats$flag"
  Write-Host $line
  if ($type -eq 'ComboBox') {
    $opts = Get-ComboItems ([IntPtr]$c.NativeWindowHandle)
    $j = 0
    foreach ($o in $opts) { Write-Host (('  ' * ($depth + 1)) + ('  選項{0}: {1}' -f $j, (Get-SafeName 'ListItem' $o $true $false))); $j++ }
  }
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
Write-Host '下拉選單的選項已直接讀出（不用展開，也不會改到選擇）。' -ForegroundColor DarkCyan
Write-Host '把上面整段貼回給 Claude（已去識別）；貼之前請掃一眼沒有人名或病歷號。' -ForegroundColor Green
