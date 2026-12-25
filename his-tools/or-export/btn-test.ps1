param(
  [string]$Method = 'all',   # all / bmclick / command / uia / space / mouse：只試某一種
  [int]$WaitSec = 8,
  [switch]$Describe          # 只列出主表單的控制項（給 Claude 對準科別、日期欄），不按任何東西
)
<#
  btn-test.ps1 — 「轉檔」按鈕按法測試（只做這一步）
  ------------------------------------------------------------------
  背景：or-export.ps1 用 PostMessage 送滑鼠按下／放開給按鈕，12/26 實跑時按不動、匯出檔沒更新。
        ope1100 2.0.42 外觀像 .NET WinForms（也可能是 VB6／C++），所以先印出視窗和按鈕的類別名稱；
        按鈕類別是 WindowsForms 開頭就先試 UI 自動化，Thunder 開頭（VB6）先試 BM_CLICK。
  這支只找「轉檔」鈕，依序換五種按法，哪一種讓「確定」視窗跳出來或匯出檔更新，就停下來（不再試下一種）並報告：
    1 bmclick  對按鈕送 BM_CLICK（標準按鈕點擊訊息）
    2 command  對父視窗送 WM_COMMAND/BN_CLICKED（等於按鈕通知父視窗「我被按了」）
    3 uia      Windows UI 自動化的 Invoke（無障礙介面按按鈕）
    4 space    把焦點放到按鈕上、按空白鍵（鍵盤按按鈕）
    5 mouse    真的移滑鼠到按鈕正中間點一下（先確認那一點就是「轉檔」鈕才點，點完滑鼠移回原位）
  用法：先在 ope1100 自己按「科別查詢」，讓名單和「轉檔」鈕出現，再雙擊 btn-test.bat。
  安全：只按標籤完全等於「轉檔」的按鈕（不看位置或順序）；跳出的新視窗要是只有一顆「確定」、文字含「Have write the file」的轉檔完成訊息才幫你按，
        其他（主畫面送出手術單的「確定」、是／否、取消…）一律不碰、停下來。
        不輸入任何帳密、不碰開單／修改／刪除／存檔。紀錄不含病歷號、姓名（數字 6 碼以上遮成 #，名單內容不讀）。
  結果：畫面最後一段（也存在 btn-test-result.txt）整段貼回給 Claude。
#>
$ErrorActionPreference = 'Stop'
$OutFile = 'C:\cm\bin\手術工作表.ods'
$Result = Join-Path $PSScriptRoot 'btn-test-result.txt'

Add-Type @"
using System;using System.Text;using System.Runtime.InteropServices;
public class W {
 public delegate bool EnumProc(IntPtr h,IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p,EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h,StringBuilder s,int m);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h,StringBuilder s,int m);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr m);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetMenuStringW(IntPtr m,int id,StringBuilder s,int max,int flags);
 [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint msg,IntPtr wp,IntPtr lp);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool f);
 [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,IntPtr e);
 [DllImport("user32.dll")] public static extern void keybd_event(byte vk,byte sc,uint f,IntPtr e);
 [StructLayout(LayoutKind.Sequential)] public struct RECT{public int Left,Top,Right,Bottom;}
 [StructLayout(LayoutKind.Sequential)] public struct POINT{public int X,Y;}
}
"@

$lines = New-Object System.Collections.Generic.List[string]
function Log($m) { $l = (Get-Date -Format 'HH:mm:ss') + '  ' + $m; Write-Host $l; $lines.Add($l) }
function Save { try { [IO.File]::WriteAllLines($Result, $lines, (New-Object Text.UTF8Encoding($true))) } catch { } }
function ClassOf([IntPtr]$h) { $sb = New-Object Text.StringBuilder 256; [void][W]::GetClassName($h, $sb, 256); $sb.ToString() }
function TextOf([IntPtr]$h) { $sb = New-Object Text.StringBuilder 512; [void][W]::GetWindowTextW($h, $sb, 512); $sb.ToString() }
function Norm($s) { ([string]$s -replace '\s', '') }
function Mask($s) { $t = [regex]::Replace([string]$s, '\d{6,}', { param($m) '#' * $m.Value.Length }); if ($t.Length -gt 24) { $t = $t.Substring(0, 24) + '…' }; $t }
function Tops { $script:tt = New-Object Collections.ArrayList; $cb = [W+EnumProc]{ param($h, $l); if ([W]::IsWindowVisible($h)) { [void]$script:tt.Add($h) }; $true }; [void][W]::EnumWindows($cb, [IntPtr]::Zero); $script:tt.ToArray() }
function Kids([IntPtr]$p) { $script:kk = New-Object Collections.ArrayList; $cb = [W+EnumProc]{ param($h, $l); [void]$script:kk.Add($h); $true }; [void][W]::EnumChildWindows($p, $cb, [IntPtr]::Zero); $script:kk.ToArray() }
function IsBtn([IntPtr]$h) { (ClassOf $h) -match '(?i)button' }
function FindBtn([IntPtr]$top, [string]$label) { foreach ($k in (Kids $top)) { if ((IsBtn $k) -and (Norm (TextOf $k)) -eq (Norm $label)) { return $k } }; [IntPtr]::Zero }
function MenuHas([IntPtr]$h, [string]$label) { $m = [W]::GetMenu($h); if ($m -eq [IntPtr]::Zero) { return $false }; $n = [W]::GetMenuItemCount($m); for ($i = 0; $i -lt $n; $i++) { $sb = New-Object Text.StringBuilder 256; [void][W]::GetMenuStringW($m, $i, $sb, 256, 0x400); if ((Norm $sb.ToString()) -eq (Norm $label)) { return $true } }; $false }
function FileTime { if (Test-Path -LiteralPath $OutFile) { (Get-Item -LiteralPath $OutFile).LastWriteTime } else { $null } }
function Center([IntPtr]$h) { $r = New-Object W+RECT; [void][W]::GetWindowRect($h, [ref]$r); @{ x = [int](($r.Left + $r.Right) / 2); y = [int](($r.Top + $r.Bottom) / 2); w = $r.Right - $r.Left; h = $r.Bottom - $r.Top } }

# 新跳出的視窗：只有一顆「確定」才按（BM_CLICK，不行再空白鍵）；有其他按鈕就停
function Handle-Popup($before) {
  foreach ($t in (Tops)) {
    if ($before.ContainsKey([string]$t)) { continue }
    $btns = @(); foreach ($k in (Kids $t)) { if (IsBtn $k) { $tx = Norm (TextOf $k); if ($tx) { $btns += @{ h = $k; t = $tx } } } }
    $stat = @(); foreach ($k in (Kids $t)) { if ((ClassOf $k) -match '(?i)static') { $tx = Norm (TextOf $k); if ($tx) { $stat += (Mask $tx) } } }
    Log ("  新視窗：標題「{0}」類別 {1}；按鈕：{2}；文字：{3}" -f (Mask (TextOf $t)), (ClassOf $t), (($btns | ForEach-Object { $_.t }) -join '|'), ($stat -join ' / '))
    $msgOk = (($stat -join ' ') -match 'Havewritethefile')   # 轉檔完成訊息：Have write the file to your computer…
    if ($btns.Count -eq 1 -and $btns[0].t -eq '確定' -and -not $msgOk) { Log '  ⚠ 這個「確定」視窗不是轉檔完成訊息（沒有 Have write the file），為了安全不按，停止測試。請看畫面。'; return 'stop' }
    if ($btns.Count -eq 1 -and $btns[0].t -eq '確定') {
      [void][W]::PostMessage($btns[0].h, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
      Start-Sleep -Milliseconds 800
      if ([W]::IsWindow($t) -and [W]::IsWindowVisible($t)) { Log '  「確定」用 BM_CLICK 沒關掉，請你手動按一下「確定」。' } else { Log '  已按「確定」。' }
    } elseif ($btns.Count) { Log '  ⚠ 不是只有「確定」的視窗，為了安全不按，停止測試。請看畫面。'; return 'stop' }
    return 'popup'
  }
  return $null
}

Log ("btn-test 開始；PowerShell {0}；匯出檔時間 {1}" -f $PSVersionTable.PSVersion, $(FileTime))
$main = [IntPtr]::Zero; foreach ($t in (Tops)) { if (MenuHas $t '科別查詢') { $main = $t; break } }
if ($main -eq [IntPtr]::Zero) { foreach ($t in (Tops)) { if ((TextOf $t) -match '^ope1100') { $main = $t; Log '（選單不是標準 Windows 選單，用視窗標題 ope1100 找到主表單）'; break } } }
Log ("主表單（選單有「科別查詢」）：{0}" -f $(if ($main -ne [IntPtr]::Zero) { "找到，類別 " + (ClassOf $main) } else { '找不到（ope1100 沒開？）' }))

if ($Describe) {
  if ($main -eq [IntPtr]::Zero) { Save; exit 2 }
  Log '主表單控制項（類別、位置、文字；輸入框、名單只列長度，不列內容）：'
  foreach ($k in (Kids $main)) {
    $c = ClassOf $k; $tx = TextOf $k; $p = Center $k
    $show = if ($c -match '(?i)text|edit|list|grid|flex|spread|combo|mask|date') { '[長度 ' + $tx.Length + $(if ($tx -match '^\d+$') { '，數字' } else { '' }) + ']' } else { Mask (Norm $tx) }
    Log ("  {0,-26} id={1,-5} 位置=({2},{3}) 大小={4}x{5} 可用={6} {7}" -f $c, [W]::GetDlgCtrlID($k), $p.x, $p.y, $p.w, $p.h, [W]::IsWindowEnabled($k), $show)
  }
  Save; exit 0
}

# 找「轉檔」鈕
$win = [IntPtr]::Zero; $btn = [IntPtr]::Zero
foreach ($t in (Tops)) { $b = FindBtn $t '轉檔'; if ($b -ne [IntPtr]::Zero) { $win = $t; $btn = $b; break } }
if ($btn -eq [IntPtr]::Zero) { Log '找不到「轉檔」鈕。請先在 ope1100 按「科別查詢」讓名單出現，再跑一次。'; Save; exit 3 }
$par = [W]::GetParent($btn)
Log ("轉檔鈕：類別 {0}，id={1}，可用={2}，看得到={3}；所在視窗類別 {4}，父視窗{5}" -f (ClassOf $btn), [W]::GetDlgCtrlID($btn), [W]::IsWindowEnabled($btn), [W]::IsWindowVisible($btn), (ClassOf $win), $(if ($par -eq $win) { '＝所在視窗' } else { '是另一層（' + (ClassOf $par) + '）' }))
if (-not [W]::IsWindowEnabled($btn)) { Log '⚠ 轉檔鈕目前是停用（灰色），程式按不動是正常的：可能名單還沒載完。' }

$methods = @(
  @{ k = 'bmclick'; n = '1 BM_CLICK'; f = { [void][W]::PostMessage($btn, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) } },
  @{ k = 'command'; n = '2 WM_COMMAND/BN_CLICKED 給父視窗'; f = { $id = [W]::GetDlgCtrlID($btn); [void][W]::PostMessage($par, 0x0111, [IntPtr]($id -band 0xFFFF), $btn) } },
  @{ k = 'uia'; n = '3 UI 自動化 Invoke'; f = {
      # 另開一個背景工作來按，免得「確定」視窗擋住這支程式
      $script:uiaJob = Start-Job -ArgumentList ([int64]$btn) -ScriptBlock { param($h)
        Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
        $e = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$h)
        $p = $null; if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); 'invoked' } else { 'no-invoke-pattern' } }
      Start-Sleep -Milliseconds 1500; $o = Receive-Job $script:uiaJob -ErrorAction SilentlyContinue; if ($o) { Log ('  UIA：' + ($o -join ',')) } } },
  @{ k = 'space'; n = '4 焦點＋空白鍵'; f = {
      $pid0 = 0; $tid = [W]::GetWindowThreadProcessId($btn, [ref]$pid0); $me = [W]::GetCurrentThreadId()
      [void][W]::SetForegroundWindow($win); Start-Sleep -Milliseconds 300
      [void][W]::AttachThreadInput($me, $tid, $true); [void][W]::SetFocus($btn); [void][W]::AttachThreadInput($me, $tid, $false)
      Start-Sleep -Milliseconds 200
      if ([W]::GetForegroundWindow() -ne $win) { Log '  ⚠ 沒辦法把轉檔視窗切到最前面，空白鍵可能按到別的程式，不按。'; return }
      [W]::keybd_event(0x20, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 60; [W]::keybd_event(0x20, 0, 2, [IntPtr]::Zero) } },
  @{ k = 'mouse'; n = '5 真的滑鼠點一下'; f = {
      [void][W]::SetForegroundWindow($win); Start-Sleep -Milliseconds 400
      $c = Center $btn; $pt = New-Object W+POINT; $pt.X = $c.x; $pt.Y = $c.y
      $at = [W]::WindowFromPoint($pt)
      if ($at -ne $btn -and [W]::GetParent($at) -ne $btn) { Log ('  ⚠ 按鈕正中間被別的東西蓋住（' + (ClassOf $at) + '），不點。'); return }
      $old = New-Object W+POINT; [void][W]::GetCursorPos([ref]$old)
      [void][W]::SetCursorPos($c.x, $c.y); Start-Sleep -Milliseconds 100
      [W]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 80; [W]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
      Start-Sleep -Milliseconds 200; [void][W]::SetCursorPos($old.X, $old.Y) } }
)
if ((ClassOf $btn) -match '(?i)^WindowsForms') { $methods = @($methods | Where-Object { $_.k -eq 'uia' }) + @($methods | Where-Object { $_.k -ne 'uia' }); Log '按鈕是 WinForms，先試 UI 自動化。' }
if ($Method -ne 'all') { $methods = @($methods | Where-Object { $_.k -eq $Method }) }

$good = $null; $res = $null
foreach ($m in $methods) {
  if (-not [W]::IsWindow($btn)) { Log '轉檔鈕不見了（視窗被關掉？），停止。'; break }
  $before = @{}; foreach ($t in (Tops)) { $before[[string]$t] = $true }
  $t0 = FileTime
  Log ("試 {0} …" -f $m.n)
  try { & $m.f } catch { Log ('  出錯：' + $_.Exception.Message) }
  $res = $null
  for ($i = 0; $i -lt ($WaitSec * 2) -and -not $res; $i++) {
    Start-Sleep -Milliseconds 500
    $p = Handle-Popup $before
    if ($p -eq 'stop') { Save; exit 5 }
    $t1 = FileTime; $changed = ($t1 -and (-not $t0 -or $t1 -gt $t0))
    if ($p -or $changed) {
      for ($j = 0; $j -lt 10 -and -not $changed; $j++) { Start-Sleep -Milliseconds 500; $t1 = FileTime; $changed = ($t1 -and (-not $t0 -or $t1 -gt $t0)) }
      $res = @{ popup = [bool]$p; file = [bool]$changed }
    }
  }
  if ($script:uiaJob) { Remove-Job $script:uiaJob -Force -ErrorAction SilentlyContinue; $script:uiaJob = $null }
  if ($res) {
    Log ("  → 有反應：跳出新視窗={0}，匯出檔更新={1}" -f $res.popup, $res.file)
    if ($res.file) { $good = $m }
    break   # 有反應就停，不再試別的按法（避免重複轉檔）
  } else { Log '  → 沒反應' }
}
Log ''
if ($good) { Log ("結果：有效的按法是「{0}」（method={1}）。請把這整段貼回給 Claude。" -f $good.n, $good.k) }
elseif ($res) { Log ("結果：「{0}」有反應（跳出視窗）但匯出檔沒更新。請把這整段貼回給 Claude。" -f $m.n) }
else { Log '結果：試過的按法都沒讓匯出檔更新。請把這整段貼回給 Claude，也說一下畫面上有沒有跳出什麼。' }
Save
