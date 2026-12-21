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
  [switch]$Pick,
  [switch]$Dom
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

# 網址只留主機與路徑（數字遮成 #、查詢參數只留名稱）；onclick 只留函式名
function Get-SafeUrl([string]$u) {
  if (-not $u) { return '' }
  $m = [regex]::Match($u, '^(\w+://[^/?#]+)([^?#]*)(\?[^#]*)?')
  if (-not $m.Success) { return '（網址已遮蔽）' }
  $q = ''
  if ($m.Groups[3].Success) { $q = '?' + ((($m.Groups[3].Value.TrimStart('?') -split '&') | ForEach-Object { ($_ -split '=', 2)[0] + '=…' }) -join '&') }
  return (($m.Groups[1].Value + $m.Groups[2].Value) -replace '\d', '#') + $q
}
function Get-FnName([string]$js) {
  if (-not $js) { return '' }
  $m = [regex]::Match($js, '([A-Za-z_$][\w$\.]*)\s*\(')
  if ($m.Success) { return $m.Groups[1].Value + '(…)' } else { return '（有）' }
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
  if ((Get-SafeUrl 'http://his.example/emr/q123.aspx?chartNo=0012345678&x=1') -eq 'http://his.example/emr/q###.aspx?chartNo=…&x=…' -and (Get-FnName "openLab('0012345678')") -eq 'openLab(…)') {
    Write-Host '  OK   網址與 onclick 去識別' -ForegroundColor Green } else { Write-Host '  FAIL 網址與 onclick 去識別' -ForegroundColor Red; $fail++ }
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

# ================= -Dom：IE 網頁（病歷查詢等）的欄位與按鈕（只讀、去識別）=================
# 只讀 DOM：不點、不打字、不送出。輸入框的值一律遮蔽；網址只留主機與路徑（數字遮成 #、查詢參數只留名稱）。
# 讀 COM 屬性：先用 PowerShell 原生方式，不行再用 InvokeMember（不同電腦的 mshtml 註冊情況不同）
function Get-ComProp($o, [string]$name) {
  if ($null -eq $o) { return $null }
  $v = $null
  try { $v = $o.$name } catch { }
  if ($null -ne $v) { return $v }
  try { return [System.__ComObject].InvokeMember($name, [Reflection.BindingFlags]::GetProperty, $null, $o, $null) } catch { return $null }
}
function Invoke-ComMethod($o, [string]$name, [object[]]$a) {
  if ($null -eq $o) { return $null }
  try { return [System.__ComObject].InvokeMember($name, [Reflection.BindingFlags]::InvokeMethod, $null, $o, $a) } catch { return $null }
}
# 取集合第 i 項：原生 .item(i) → 索引 → InvokeMember(item, i, 0)
function Get-ComItem($coll, [int]$i) {
  $e = $null
  try { $e = $coll.item($i) } catch { }
  if ($null -eq $e) { try { $e = $coll[$i] } catch { } }
  if ($null -eq $e) { $e = Invoke-ComMethod $coll 'item' @($i, 0) }
  if ($null -eq $e) { $e = Invoke-ComMethod $coll 'item' @($i) }
  return $e
}
function Show-DomDoc($doc, [string]$indent, [ref]$count, $active) {
  $all = Get-ComProp $doc 'all'
  if (-not $all) { Write-Host "$indent（讀不到 document.all）" -ForegroundColor DarkYellow; return }
  $n = 0; try { $n = [int](Get-ComProp $all 'length') } catch { }
  $fr = Get-ComProp $doc 'frames'; $fn0 = 0; try { $fn0 = [int](Get-ComProp $fr 'length') } catch { }
  Write-Host ("{0}（元素 {1} 個；框架 {2} 個）" -f $indent, $n, $fn0) -ForegroundColor DarkGray
  $got = 0
  for ($i = 0; $i -lt $n -and $count.Value -lt 400; $i++) {
    $e = Get-ComItem $all $i
    if (-not $e) { continue }
    $got++
    $tag = [string](Get-ComProp $e 'tagName')
    $id = Get-SafeId ([string](Get-ComProp $e 'id')); $nm = Get-SafeId ([string](Get-ComProp $e 'name'))
    $onclick = $null; try { $onclick = Invoke-ComMethod $e 'getAttribute' @('onclick') } catch { }
    $fn = Get-FnName ([string]$onclick)
    $mark = if ($active -and [object]::ReferenceEquals($e, $active)) { '   ← 游標在這裡' } else { '' }
    $line = $null
    switch ($tag) {
      'INPUT' {
        $tp = ([string](Get-ComProp $e 'type')).ToLower()
        $v = [string](Get-ComProp $e 'value')
        $shown = if ($tp -in @('button','submit','reset','image')) { Get-SafeName 'Button' $v $false $false } elseif ($tp -in @('radio','checkbox')) { '' } else { '（值已遮蔽，{0} 字）' -f $v.Length }
        $line = "[INPUT type=$tp] id=$id name=$nm | $shown"
      }
      'BUTTON' { $line = "[BUTTON] id=$id name=$nm | " + (Get-SafeName 'Button' ([string](Get-ComProp $e 'innerText')) $false $false) }
      'SELECT' {
        $line = "[SELECT] id=$id name=$nm"
        $opts = Get-ComProp $e 'options'; $on = [int](Get-ComProp $opts 'length')
        $ol = @(); for ($k = 0; $k -lt [Math]::Min($on, 40); $k++) { $op = Invoke-ComMethod $opts 'item' @($k); $ol += (Get-SafeName 'ListItem' ([string](Get-ComProp $op 'text')) $true $false) }
        if ($ol.Count) { $line += ' | 選項：' + ($ol -join '／') }
      }
      'TEXTAREA' { $line = "[TEXTAREA] id=$id name=$nm | （值已遮蔽）" }
      'A' { $line = "[A] id=$id | " + (Get-SafeName 'Button' ([string](Get-ComProp $e 'innerText')) $false $false) + $(if ($fn) { " | onclick=$fn" } else { '' }) + ' | href=' + (Get-SafeUrl ([string](Get-ComProp $e 'href'))) }
      { $_ -in @('IFRAME','FRAME') } {
        Write-Host ("$indent[$tag] id=$id name=$nm | src=" + (Get-SafeUrl ([string](Get-ComProp $e 'src')))); $count.Value++
        $sub = $null; try { $sub = Get-ComProp (Get-ComProp $e 'contentWindow') 'document' } catch { }
        if ($sub) { $sa = Get-ComProp $sub 'activeElement'; Show-DomDoc $sub ($indent + '    ') $count $sa } else { Write-Host "$indent    （讀不到框架內容）" }
        continue
      }
      default {
        if ($fn -and $tag -in @('TD','DIV','SPAN','IMG','LI','TH','FONT','B','P','LABEL')) {
          $line = "[$tag onclick=$fn] id=$id | " + (Get-SafeName 'Button' ([string](Get-ComProp $e 'innerText')) $false $false)
        }
      }
    }
    if ($line) { Write-Host ($indent + $line + $mark); $count.Value++ }
  }
  if ($n -gt 0 -and $got -eq 0) { Write-Host "$indent（元素一個都讀不到）" -ForegroundColor DarkYellow }
  # 框架另外從 window.frames 走一次（FRAME 元素的 contentWindow 讀不到時）
  for ($j = 0; $j -lt $fn0 -and $count.Value -lt 400; $j++) {
    $fw = Get-ComItem $fr $j
    $fd = $null; try { $fd = Get-ComProp $fw 'document' } catch { }
    if ($fd -and -not $script:seenDocs.ContainsKey([string](Get-ComProp $fd 'URL') + "#$j")) {
      $script:seenDocs[[string](Get-ComProp $fd 'URL') + "#$j"] = $true
      Write-Host ("{0}[window.frames[{1}]] 網址 {2}" -f $indent, $j, (Get-SafeUrl ([string](Get-ComProp $fd 'URL'))))
      Show-DomDoc $fd ($indent + '    ') $count (Get-ComProp $fd 'activeElement')
    }
  }
}

if ($Dom) {
  $d = [Math]::Max($Delay, 8)
  Write-Host ("請在 {0} 秒內：在病歷查詢網頁點一下「病歷號」輸入框（不要打字），然後不要動。" -f $d) -ForegroundColor Cyan
  for ($i = $d; $i -gt 0; $i--) { Write-Host ("  {0}" -f $i); Start-Sleep -Seconds 1 }
  Write-Host ''
  Write-Host '=== IE 網頁欄位偵測（去識別化，可安全貼回來給 Claude）===' -ForegroundColor Cyan
  # 從每個 Internet Explorer_Server 視窗直接取網頁（IE 與 Edge 的 IE 模式都適用）
  Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class RbIe {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  [DllImport("oleacc.dll")] static extern int ObjectFromLresult(IntPtr l, ref Guid riid, IntPtr w, [MarshalAs(UnmanagedType.IDispatch)] out object o);
  public static List<IntPtr> Servers() {
    List<IntPtr> list = new List<IntPtr>();
    EnumWindows(delegate(IntPtr top, IntPtr l1) {
      EnumChildWindows(top, delegate(IntPtr h, IntPtr l2) {
        StringBuilder sb = new StringBuilder(64); GetClassName(h, sb, 64);
        if (sb.ToString() == "Internet Explorer_Server") list.Add(h);
        return true; }, IntPtr.Zero);
      return true; }, IntPtr.Zero);
    return list;
  }
  public static object Doc(IntPtr h) {
    uint msg = RegisterWindowMessage("WM_HTML_GETOBJECT"); IntPtr r;
    SendMessageTimeout(h, msg, IntPtr.Zero, IntPtr.Zero, 2, 2000, out r);
    if (r == IntPtr.Zero) return null;
    Guid iid = new Guid("626FC520-A41E-11CF-A731-00A0C9082637"); object o;
    return ObjectFromLresult(r, ref iid, IntPtr.Zero, out o) == 0 ? o : null;
  }
}
'@
  $k = 0
  $script:seenDocs = @{}
  foreach ($h in [RbIe]::Servers()) {
    $doc = $null; try { $doc = [RbIe]::Doc($h) } catch { }
    if (-not $doc -or -not (Get-ComProp $doc 'all')) { continue }
    $k++
    Write-Host ("--- IE 網頁 {0}：網址 {1}（標題已遮蔽）" -f $k, (Get-SafeUrl ([string](Get-ComProp $doc 'URL')))) -ForegroundColor Yellow
    $cnt = 0
    Show-DomDoc $doc '  ' ([ref]$cnt) (Get-ComProp $doc 'activeElement')
    if ($cnt -ge 400) { Write-Host '  （只列前 400 項）' -ForegroundColor DarkYellow }
  }
  if ($k -eq 0) { Write-Host '找不到開著的 IE 網頁。請先在 IE 打開病歷查詢。' -ForegroundColor Yellow }
  Write-Host ''
  Write-Host '把上面整段貼回給 Claude；貼之前請掃一眼沒有人名或病歷號。' -ForegroundColor Green
  return
}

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
