param(
  [string]$Mrn = '',          # 病歷號；沒給就問（剪貼簿有病歷號就預填）
  [switch]$Describe,          # 只列出 inh8470 視窗的控制項，不填、不按任何東西
  [switch]$Test,              # 只填病歷號＋按「查詢」，逐一試按法，問你清單有沒有換成這位病人（不按「病歷彙總」）
  [string]$Method = ''        # 指定按法：bmclick / command / uia / mouse（沒給就用 emr-open-local.ini 存的，再沒有用 bmclick）
)
<#
  emr-open.ps1 — 一鍵開舊版病歷（沿用你已登入的 HIS「inh8470 病人清單」）
  ------------------------------------------------------------------
  做法：在已開著、已登入的 inh8470 填入病歷號 → 按「查詢」→ 核對 → 按「病歷彙總」，讓 HIS 自己帶著登入打開舊版病歷。
  安全：
   - 只用你自己已經登入的 HIS；不輸入、不存帳密；不繞過登入或螢幕鎖定；不碰 cookie。
   - 只按文字完全等於「查詢」「病歷彙總」的按鈕；「住院醫囑」「檢驗檢查」「排程行事曆」「離開」等一律不碰。
   - 填完讀回病歷號核對；查詢後病歷號框不是這位就停。開出來的舊版病歷網址 ipatient 不是這位，跳出警告。
   - 病歷號不寫進任何紀錄檔；畫面輸出的視窗標題、輸入框、名單只列長度，不列內容。
  第一次用：雙擊 describe.bat（只列控制項）→ test.bat（只按查詢，找出有效按法，會存在 emr-open-local.ini）→ 之後用 emr-open.bat。
#>
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Local = Join-Path $Here 'emr-open-local.ini'
$Result = Join-Path $Here 'emr-open-result.txt'

Add-Type @"
using System;using System.Text;using System.Runtime.InteropServices;
public class EW {
 public delegate bool EnumProc(IntPtr h,IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p,EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h,StringBuilder s,int m);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h,StringBuilder s,int m);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageW")] public static extern IntPtr SendText(IntPtr h,uint msg,IntPtr wp,string lp);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageW")] public static extern IntPtr GetText(IntPtr h,uint msg,IntPtr wp,StringBuilder lp);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint msg,IntPtr wp,IntPtr lp);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,IntPtr e);
 [StructLayout(LayoutKind.Sequential)] public struct RECT{public int Left,Top,Right,Bottom;}
 [StructLayout(LayoutKind.Sequential)] public struct POINT{public int X,Y;}
}
"@

$lines = New-Object System.Collections.Generic.List[string]
function Log($m) { $l = (Get-Date -Format 'HH:mm:ss') + '  ' + $m; Write-Host $l; $lines.Add($l) }
function Save { try { [IO.File]::WriteAllLines($Result, $lines, (New-Object Text.UTF8Encoding($true))) } catch { } }
function Done($code) { Save; exit $code }
function ClassOf([IntPtr]$h) { $sb = New-Object Text.StringBuilder 256; [void][EW]::GetClassName($h, $sb, 256); $sb.ToString() }
function TextOf([IntPtr]$h) { $sb = New-Object Text.StringBuilder 512; [void][EW]::GetWindowTextW($h, $sb, 512); $sb.ToString() }
function BoxText([IntPtr]$h) { $sb = New-Object Text.StringBuilder 256; [void][EW]::GetText($h, 0x000D, [IntPtr]256, $sb); $sb.ToString() }   # WM_GETTEXT
function Norm($s) { (([string]$s) -replace '[\s&]', '') }
function Mask($s) { $t = [regex]::Replace([string]$s, '\d{4,}', { param($m) '#' * $m.Value.Length }); if ($t.Length -gt 20) { $t = $t.Substring(0, 20) + '…' }; $t }
function Tops { $script:tt = New-Object Collections.ArrayList; $cb = [EW+EnumProc]{ param($h, $l); if ([EW]::IsWindowVisible($h)) { [void]$script:tt.Add($h) }; $true }; [void][EW]::EnumWindows($cb, [IntPtr]::Zero); $script:tt.ToArray() }
function Kids([IntPtr]$p) { $script:kk = New-Object Collections.ArrayList; $cb = [EW+EnumProc]{ param($h, $l); [void]$script:kk.Add($h); $true }; [void][EW]::EnumChildWindows($p, $cb, [IntPtr]::Zero); $script:kk.ToArray() }
function IsBtn([IntPtr]$h) { (ClassOf $h) -match '(?i)button' }
function IsBox([IntPtr]$h) { $c = ClassOf $h; ($c -match '(?i)textbox|^edit$|RichEdit') -and -not ((ClassOf ([EW]::GetParent($h))) -match '(?i)combo') }
function Rect([IntPtr]$h) { $r = New-Object EW+RECT; [void][EW]::GetWindowRect($h, [ref]$r); $r }
function Center([IntPtr]$h) { $r = Rect $h; @{ x = [int](($r.Left + $r.Right) / 2); y = [int](($r.Top + $r.Bottom) / 2); w = $r.Right - $r.Left; h = $r.Bottom - $r.Top } }
function FindBtn([IntPtr]$top, [string]$label) { foreach ($k in (Kids $top)) { if ((IsBtn $k) -and [EW]::IsWindowVisible($k) -and (Norm (TextOf $k)) -eq $label) { return $k } }; [IntPtr]::Zero }
function ReadIni { $o = @{}; if (Test-Path -LiteralPath $Local) { foreach ($l in [IO.File]::ReadAllLines($Local)) { if ($l -match '^\s*(\w+)\s*=\s*(.*?)\s*$') { $o[$matches[1]] = $matches[2] } } }; $o }
function WriteIni($o) { $t = @('; emr-open 本機設定（test.bat 自動寫入；可用記事本改）'); foreach ($k in $o.Keys) { $t += ($k + ' = ' + $o[$k]) }; [IO.File]::WriteAllLines($Local, $t, (New-Object Text.UTF8Encoding($true))) }

# 只允許按這兩顆
$ALLOWED = @('查詢', '病歷彙總')
function Click([IntPtr]$btn, [IntPtr]$win, [string]$how) {
  $label = Norm (TextOf $btn)
  if ($ALLOWED -notcontains $label) { throw ('拒絕按「' + $label + '」') }
  switch ($how) {
    'command' { $id = [EW]::GetDlgCtrlID($btn); [void][EW]::PostMessage([EW]::GetParent($btn), 0x0111, [IntPtr]($id -band 0xFFFF), $btn) }
    'uia' {
      Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
      $e = [System.Windows.Automation.AutomationElement]::FromHandle($btn); $p = $null
      if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke() } else { throw '這顆按鈕不支援 UI 自動化' } }
    'mouse' {
      [void][EW]::SetForegroundWindow($win); Start-Sleep -Milliseconds 400
      $c = Center $btn; $pt = New-Object EW+POINT; $pt.X = $c.x; $pt.Y = $c.y; $at = [EW]::WindowFromPoint($pt)
      if ($at -ne $btn -and [EW]::GetParent($at) -ne $btn) { throw ('「' + $label + '」正中間被別的東西蓋住，不點') }
      $old = New-Object EW+POINT; [void][EW]::GetCursorPos([ref]$old)
      [void][EW]::SetCursorPos($c.x, $c.y); Start-Sleep -Milliseconds 100
      [EW]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 80; [EW]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
      Start-Sleep -Milliseconds 200; [void][EW]::SetCursorPos($old.X, $old.Y) }
    default { [void][EW]::PostMessage($btn, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) }   # BM_CLICK
  }
}

# 舊版病歷視窗（IE／Edge IE 模式）：讀網址裡的 ipatient，只比對、不記錄
function OldEmrPatients {
  $o = @(); try { foreach ($w in (New-Object -ComObject Shell.Application).Windows()) { try { $u = [string]$w.LocationURL; if ($u -match '(?i)ykmrs[^/]*/EPR/' -and $u -match '(?i)[?&]ipatient=([^&]*)') { $o += $matches[1] } } catch { } } } catch { }
  , $o
}

Log ("emr-open 開始；PowerShell {0}；模式 {1}" -f $PSVersionTable.PSVersion, $(if ($Describe) { '只列控制項' } elseif ($Test) { '測試（只按查詢）' } else { '開病歷' }))
$main = [IntPtr]::Zero
foreach ($t in (Tops)) { $tx = TextOf $t; if ($tx -match '(?i)inh8470' -or $tx -match '病人清單') { if ((FindBtn $t '病歷彙總') -ne [IntPtr]::Zero) { $main = $t; break }; if ($main -eq [IntPtr]::Zero) { $main = $t } } }
if ($main -eq [IntPtr]::Zero) { foreach ($t in (Tops)) { if ((FindBtn $t '病歷彙總') -ne [IntPtr]::Zero -and (FindBtn $t '查詢') -ne [IntPtr]::Zero) { $main = $t; Log '（標題沒有 inh8470，用「查詢」「病歷彙總」兩顆按鈕找到視窗）'; break } } }
if ($main -eq [IntPtr]::Zero) { Log '找不到 inh8470 病人清單。請先從 HIS 打開病人清單（已登入），再跑一次。'; Done 2 }
Log ("病人清單視窗：類別 {0}，標題長度 {1}（不列內容）" -f (ClassOf $main), (TextOf $main).Length)

if ($Describe) {
  Log '控制項（類別、id、位置、大小、可用、看得到；按鈕列文字，輸入框、名單、下拉只列長度；看不到的也列）：'
  $mr = Rect $main
  foreach ($k in (Kids $main)) {
    $c = ClassOf $k; $p = Center $k
    if (IsBox $k) { $v = BoxText $k; $show = '[輸入框，長度 ' + $v.Length + $(if ($v -match '^\d+$') { '，數字' } else { '' }) + ']' }
    elseif ($c -match '(?i)list|grid|flex|spread|combo|mask|date|tree|view') { $show = '[長度 ' + (TextOf $k).Length + ']' }
    else { $show = Mask (Norm (TextOf $k)) }
    Log ("  {0,-28} id={1,-5} 位置=({2},{3}) 大小={4}x{5} 可用={6} 看得到={7} {8}" -f $c, [EW]::GetDlgCtrlID($k), ($p.x - $mr.Left), ($p.y - $mr.Top), $p.w, $p.h, [EW]::IsWindowEnabled($k), [EW]::IsWindowVisible($k), $show)
  }
  Log ('名單：' + $(if (@(Kids $main | Where-Object { (ClassOf $_) -match '(?i)listview' -and [EW]::IsWindowVisible($_) }).Count) { '有' } else { '沒有' }) + ' ListView（筆數不列）')
  Log '列完了（沒有填、沒有按任何東西）。請把這整段（也存在 emr-open-result.txt）貼回給 Claude。'
  Done 0
}

# 找病歷號輸入框：emr-open-local.ini 的 MrnBoxId，沒有就找視窗上半部唯一一個可用的輸入框
$ini = ReadIni
$boxes = @(); foreach ($k in (Kids $main)) { if ((IsBox $k) -and [EW]::IsWindowVisible($k) -and [EW]::IsWindowEnabled($k)) { $boxes += $k } }
$box = [IntPtr]::Zero
if ($ini['MrnBoxId']) { foreach ($k in $boxes) { if ([string][EW]::GetDlgCtrlID($k) -eq $ini['MrnBoxId']) { $box = $k } } ; if ($box -eq [IntPtr]::Zero) { Log ('找不到 emr-open-local.ini 指定的輸入框（MrnBoxId=' + $ini['MrnBoxId'] + '）。請跑 describe.bat 貼回給 Claude。'); Done 3 } }
else {
  $mr = Rect $main; $top = @($boxes | Where-Object { $r = Rect $_; ($r.Top - $mr.Top) -lt (($mr.Bottom - $mr.Top) * 0.35) })
  if ($top.Count -eq 1) { $box = $top[0] } else { Log ('視窗上方有 ' + $top.Count + ' 個輸入框，認不出哪個是病歷號。請跑 describe.bat 貼回給 Claude。'); Done 3 }
}
$qBtn = FindBtn $main '查詢'; $sBtn = FindBtn $main '病歷彙總'
if ($qBtn -eq [IntPtr]::Zero) { Log '找不到「查詢」按鈕。請跑 describe.bat 貼回給 Claude。'; Done 3 }
if ($sBtn -eq [IntPtr]::Zero -and -not $Test) { Log '找不到「病歷彙總」按鈕（可能要查到病人後才出現，或不是一般按鈕）。請先查一位病人，再跑 describe.bat 貼回給 Claude。'; Done 3 }
Log ("病歷號框 id={0}（{1}）；查詢鈕 {2}；病歷彙總鈕 {3}" -f [EW]::GetDlgCtrlID($box), (ClassOf $box), (ClassOf $qBtn), $(if ($sBtn -ne [IntPtr]::Zero) { ClassOf $sBtn } else { "找不到" }))

# 病歷號：參數 → 問（剪貼簿是病歷號就預填）
if (-not $Mrn) {
  $clip = ''; try { Add-Type -AssemblyName System.Windows.Forms; $clip = ([string][System.Windows.Forms.Clipboard]::GetText()).Trim() } catch { }
  if ($clip -notmatch '^\d{6,10}$') { $clip = '' }
  $q = '病歷號' + $(if ($clip) { '（直接按 Enter 用剪貼簿的 ' + $clip + '）' } else { '' })
  $Mrn = (Read-Host $q).Trim(); if (-not $Mrn) { $Mrn = $clip }
}
$Mrn = ($Mrn -replace '\s', '')
if ($Mrn -notmatch '^\d{6,10}$') { Log '病歷號要是 6–10 位數字，沒有動作。'; Done 4 }

function FillAndQuery([string]$how) {
  [void][EW]::SendText($box, 0x000C, [IntPtr]::Zero, $Mrn)   # WM_SETTEXT
  Start-Sleep -Milliseconds 200
  if ((BoxText $box) -ne $Mrn) { Log '填進去的病歷號讀回來不一樣，停止（沒有按任何按鈕）。'; Done 5 }
  Click $qBtn $main $how
  Start-Sleep -Milliseconds 1500
  if (-not [EW]::IsWindow($box)) { Log '查詢後病歷號框不見了，停止。'; Done 5 }
  if ((BoxText $box) -ne $Mrn) { Log '查詢後病歷號框不是這位病人，停止（不按病歷彙總）。'; Done 5 }
}

if ($Test) {
  $ways = @('bmclick', 'command', 'uia', 'mouse'); if ($Method) { $ways = @($Method) }
  foreach ($w in $ways) {
    Log ('試按法 ' + $w + '：填病歷號、按「查詢」…')
    try { FillAndQuery $w } catch { Log ('  出錯：' + $_.Exception.Message); continue }
    $a = (Read-Host '清單換成這位病人了嗎？（y＝有，n＝沒有，換下一種按法）').Trim().ToLower()
    if ($a -eq 'y') { $ini['Method'] = $w; $ini['MrnBoxId'] = [string][EW]::GetDlgCtrlID($box); WriteIni $ini; Log ('有效的按法是 ' + $w + '，已存到 emr-open-local.ini。之後用 emr-open.bat 就會開病歷彙總。請把這整段貼回給 Claude。'); Done 0 }
  }
  Log '試過的按法都沒讓清單換成這位病人。請把這整段貼回給 Claude，也說一下畫面上有沒有跳出什麼。'; Done 6
}

$how = $(if ($Method) { $Method } elseif ($ini['Method']) { $ini['Method'] } else { 'bmclick' })
$before = OldEmrPatients
FillAndQuery $how
Click $sBtn $main $how
Log '已按「病歷彙總」，等舊版病歷打開…'
$seen = $null
for ($i = 0; $i -lt 20 -and $null -eq $seen; $i++) {
  Start-Sleep -Milliseconds 500
  $now = OldEmrPatients
  if ($now.Count -gt $before.Count -or (($now -join ',') -ne ($before -join ','))) { $seen = @($now | Where-Object { $before -notcontains $_ }) ; if (-not $seen.Count) { $seen = $now } }
}
if ($null -eq $seen) { Log '看不到新開的舊版病歷視窗（可能還在開，或不是用 IE 開的），請看畫面確認是不是這位病人。'; Done 0 }
if ($seen -contains $Mrn) { Log '舊版病歷已打開，病歷號核對相符。'; Done 0 }
Log '⚠ 打開的舊版病歷不是這位病人！請關掉那個視窗。'
try { Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show('打開的舊版病歷不是你輸入的病人，請關掉那個視窗。', 'emr-open') } catch { }
Done 7
