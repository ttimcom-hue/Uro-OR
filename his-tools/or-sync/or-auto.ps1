param(
  [switch]$DryRun,        # 試跑：只找畫面上的選單、欄位，列出目前的值和下拉選項，不填、不按
  [switch]$Once,          # 跑一次：只查下一個上班日（週一到五）的科別刀表、轉檔一次（給你在旁邊看）
  [string]$Date = '',     # 配合 -Once 指定日期：1151228 或 2026-12-28
  [switch]$Run,           # 正式：逐日查今天 −DaysBefore ～ +DaysAfter，再查黃主任，最後合併上傳（沒加 -Now＝排程，只在 Times 的時間動作）
  [switch]$Wait,          # 配合 -Run：開著等（Horizon 遠端桌面登入後雙擊 or-auto-wait.bat）：等到 AutoTimes、刀房程式開著才照排程規則跑，最晚等到 AutoUntil
  [switch]$Now,           # 配合 -Run：手動或遠端「馬上從 HIS 更新」，不看排程時間
  [switch]$Ask,           # 配合 -Run -Now（or-auto-run.bat）：先問從哪天起、共幾天（記在 out\or-auto-days.txt，下次 Enter 照上次）；人就在電腦前，不等沒人用、不倒數
  [string]$FromDay = '',  # 配合 -Run -Now：從哪天起（1160103、2027-01-03、0103，或 0＝今天、1＝明天）
  [int]$NumDays = 0,      # 配合 -Run -Now：共幾天（1～10）
  [string]$ConfigPath
)
<#
  or-auto.ps1 — HIS 刀表全自動轉檔（ope1100 手術開單作業，2.0.42 新版系統）
  ------------------------------------------------------------------
  做的事：在你自己已登入的 ope1100 主畫面
    ① 檢查主畫面是空的（病歷號碼、手術單、手術單號都空白），不是空的就整輪跳過，不清畫面
    ② 「醫師科別」填 7530、「預定手術日」選日期，讀回核對 → 選單「科別查詢」
    ③ 等「瀏覽」名單視窗出現 → 用 UI 自動化按「轉檔」（2026-12-26 btn-test 測出這種按法有效）
    ④ 等轉檔完成訊息（文字含 Have write the file）→ 只按那個訊息框的「確定」
    ⑤ 匯出檔更新後交給 or-sync 存成本機快照；關掉這次新開的「瀏覽」視窗
    逐日查完再用「手術醫師」830805（黃主任）＋選單「醫師查詢」查一次，最後 or-sync 合併、去識別化、上傳。
  安全：
    - 只按選單「科別查詢」「醫師查詢」和名單的「轉檔」、轉檔完成訊息的「確定」。
      主畫面的確定（送出手術單）、禁食存檔、清除、升級緊急刀、離開、[Esc]清畫面一律不按。
    - 欄位用標籤文字找（醫師科別、預定手術日、手術醫師），不寫死位置或代碼；填完讀回不對就停。
    - 畫面和預期不同、跳出沒看過的視窗就停下來；不存、不輸入帳密；HIS 被登出或鎖定就停。
    - 固定間隔、每輪最多 MaxQueries 次查詢；紀錄不含病歷號、姓名（數字 6 碼以上遮成 #，名單內容不讀）。
    - 每次轉檔 HIS 會開一個 OpenOffice Calc 視窗：只關這次新開、標題是「無標題」、沒存過檔的那個：用 OpenOffice 自己的自動化介面「不存檔關閉」，不按任何鈕、不跳存檔詢問（你自己開的 Calc 不碰）；關不到就留著。
  用法：or-auto-dryrun.bat（試跑）→ or-auto-once.bat（跑一次，你在旁邊看）→ 沒問題再 or-auto-run.bat、install-or-auto.bat（排程）。
#>
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

$A = @{
  OutFile     = 'C:\cm\bin\手術工作表.ods'
  Dept        = '7530'       # 醫師科別（泌尿外科）
  HuangCode   = '830805'     # 黃主任的醫師代碼（醫師查詢）；空白＝不查
  DaysBefore  = 0            # 2026-12-30 Tim：今天、過去和急診刀改由智慧手術室提供；HIS 只查今天～未來兩天（今天留著給手動更新 R29 門診刀）
  DaysAfter   = 2
  MaxQueries  = 11           # 每輪最多查幾次（最多 10 天＋黃主任）
  GapSec      = 8            # 每次查詢之間固定等幾秒
  WaitList    = 180          # 等「瀏覽」名單最多幾秒（2026-12-26 實測約 60 秒）
  WaitExport  = 180          # 等轉檔完成最多幾秒（btn-test 量到約 35 秒）
  SheetSec    = 60           # 轉檔開了 Excel 後最多等幾秒的完成訊息或匯出檔
  ReactSec    = 15           # 按轉檔後幾秒內完全沒反應（沒新視窗、檔案沒動）就改用 BM_CLICK 再按一次（只一次）；補按後同樣秒數還是沒反應就停（手動按一兩秒就會出 Calc）
  Sched       = $false       # 2027-01-02 Tim：每天定時匯入改成手動開始 → 排程（-Run 沒加 -Now、or-auto-wait、已裝的 UroORAuto）都不動作；要恢復寫 AutoSched = true
  CloseCalc   = $true        # 關掉這次新開、標題「無標題」的 OpenOffice Calc 視窗
  Times       = '16:30'      # 排程從這個時間開始（2026-12-30 Tim：每天傍晚一次，其他時間用調度板「馬上從 HIS 更新」）；舊排程 07:30、12:30 照樣觸發，但到時間會自己跳過
  Until       = '21:00'      # 排程到這個時間為止：16:30 起哪台院內電腦刀房程式開著、剛好沒人用就由它跑（多台只跑一台，當天成功過就都不跑）
  IdleMin     = 3            # 排程（2026-12-30 改 3：HIS 放著 10～20 分鐘就會登出）：電腦要幾分鐘沒人動鍵盤滑鼠才開始（共用電腦，有人在用就延後）
  IdleWaitMin = 40           # 排程：最多等幾分鐘沒人用；等不到這輪就跳過
  CountSec    = 30           # 排程：開始前倒數幾秒（視窗可按「取消」）；0＝不倒數
}
function Load-Ini([string]$p) {
  if (-not (Test-Path -LiteralPath $p)) { return }
  foreach ($line in Get-Content -LiteralPath $p -Encoding UTF8) {
    $t = $line.Trim(); if ($t -eq '' -or $t.StartsWith('#') -or $t.StartsWith('[')) { continue }
    $kv = $t -split '=', 2; if ($kv.Count -ne 2) { continue }
    $k = 'Auto' ; $key = $kv[0].Trim(); $v = $kv[1].Trim()
    if ($key -notmatch '^Auto(.+)$') { continue }; $key = $Matches[1]
    if (-not $A.ContainsKey($key)) { continue }
    switch ($A[$key].GetType().Name) { 'Boolean' { $A[$key] = @('1','true','yes','on') -contains $v.ToLower() } 'Int32' { $n = 0; if ([int]::TryParse($v, [ref]$n)) { $A[$key] = $n } } default { $A[$key] = $v } }
  }
}
if ($ConfigPath) { Load-Ini $ConfigPath } else { Load-Ini (Join-Path $Root 'or-sync-config.ini'); Load-Ini (Join-Path $Root 'or-sync-local.ini') }

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System;using System.Text;using System.Runtime.InteropServices;
public class OA {
 [StructLayout(LayoutKind.Sequential)] struct LII { public uint cb; public uint t; }
 [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII p);
 // 最後一次真的鍵盤滑鼠輸入的時間（送給視窗的訊息、UI 自動化都不算）
 public static uint LastInput() { var p = new LII(); p.cb = 8; GetLastInputInfo(ref p); return p.t; }
 public static long IdleMs() { return (long)unchecked((uint)Environment.TickCount - LastInput()); }
 // 倒數視窗：0＝倒數完、沒人動；1＝按了取消（或關掉視窗）；2＝倒數中有人動鍵盤滑鼠
 public static int Countdown(int sec, string msg) {
  var f = new System.Windows.Forms.Form(); f.Text = "刀表自動匯入"; f.TopMost = true; f.Width = 460; f.Height = 190;
  f.FormBorderStyle = System.Windows.Forms.FormBorderStyle.FixedDialog; f.MinimizeBox = false; f.MaximizeBox = false;
  f.StartPosition = System.Windows.Forms.FormStartPosition.CenterScreen;
  var l = new System.Windows.Forms.Label(); l.Left = 16; l.Top = 14; l.Width = 420; l.Height = 80; l.Font = new System.Drawing.Font("Microsoft JhengHei", 11);
  var b = new System.Windows.Forms.Button(); b.Text = "取消（這次不跑）"; b.Left = 140; b.Top = 100; b.Width = 170; b.Height = 34;
  f.Controls.Add(l); f.Controls.Add(b); f.CancelButton = b;
  int left = sec, res = 0; bool done = false; uint t0 = LastInput();
  l.Text = left + msg;
  b.Click += (s, e) => { res = 1; f.Close(); };
  f.FormClosing += (s, e) => { if (!done) res = 1; };
  var tm = new System.Windows.Forms.Timer(); tm.Interval = 1000;
  tm.Tick += (s, e) => { left--; l.Text = left + msg; if (left <= 0) { tm.Stop(); done = true; f.Close(); } };
  tm.Start(); f.ShowDialog(); tm.Stop(); f.Dispose();
  if (res == 1) return 1;
  return LastInput() != t0 ? 2 : 0;
 }
 public delegate bool EnumProc(IntPtr h,IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p,EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h,StringBuilder s,int m);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h,StringBuilder s,int m);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint msg,IntPtr wp,IntPtr lp);
 [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr wp,IntPtr lp,uint flags,uint timeout,out IntPtr result);
 [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint f,bool i,uint a);
 [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr h);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint f);
 [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr p,POINT pt,uint f);
 [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h,ref POINT p);
 public struct POINT { public int X, Y; }
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p,IntPtr after,string cls,string title);
 [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h,uint id,ref Guid iid,[MarshalAs(UnmanagedType.IDispatch)] out object o);
 // Excel 主視窗（XLMAIN）→ 它的 Excel.Window 物件（只用來讀活頁簿；沒有開活頁簿時是 null）
 public static object Uno() { try { var t = Type.GetTypeFromProgID("com.sun.star.ServiceManager"); return t == null ? null : Activator.CreateInstance(t); } catch { return null; } }
 public static object ExcelWin(IntPtr xlmain) {
  IntPtr desk = FindWindowEx(xlmain, IntPtr.Zero, "XLDESK", null); if (desk == IntPtr.Zero) return null;
  IntPtr w = FindWindowEx(desk, IntPtr.Zero, "EXCEL7", null); if (w == IntPtr.Zero) return null;
  Guid g = new Guid("00020400-0000-0000-C000-000000000046"); object o;
  return AccessibleObjectFromWindow(w, 0xFFFFFFF0, ref g, out o) == 0 ? o : null;
 }
 public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
 // 從主視窗往下找螢幕座標 (sx,sy) 底下最深的子視窗（被別的視窗蓋住也找得到），回傳它和它自己的座標
 public static IntPtr Deepest(IntPtr top, int sx, int sy, out int cx, out int cy) {
  IntPtr cur = top;
  for (int i = 0; i < 20; i++) { POINT p; p.X = sx; p.Y = sy; ScreenToClient(cur, ref p); IntPtr ch = ChildWindowFromPointEx(cur, p, 1 | 4); if (ch == IntPtr.Zero || ch == cur) { cx = p.X; cy = p.Y; return cur; } cur = ch; }
  cx = -1; cy = -1; return IntPtr.Zero;
 }
}
"@
$AE = [System.Windows.Automation.AutomationElement]; $TS = [System.Windows.Automation.TreeScope]; $CT = [System.Windows.Automation.ControlType]
$Log = Join-Path $Root 'out\or-auto.log'
function Log($m) {
  $l = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m; Write-Host $l
  try { if (-not (Test-Path (Split-Path $Log))) { New-Item -ItemType Directory -Path (Split-Path $Log) | Out-Null }; Add-Content -LiteralPath $Log -Value $l -Encoding UTF8 } catch { }
}
function Mask($s) { $t = [regex]::Replace([string]$s, '\d{8,}', { param($m) '#' * $m.Value.Length }); if ($t.Length -gt 30) { $t = $t.Substring(0, 30) + '…' }; $t }
function ClassOf([IntPtr]$h) { $sb = New-Object Text.StringBuilder 256; [void][OA]::GetClassName($h, $sb, 256); $sb.ToString() }
function TextOf([IntPtr]$h) { $sb = New-Object Text.StringBuilder 512; [void][OA]::GetWindowTextW($h, $sb, 512); $sb.ToString() }
function Norm($s) { ([string]$s -replace '\s', '') }
function Tops { $script:tt = New-Object Collections.ArrayList; $cb = [OA+EnumProc]{ param($h, $l); if ([OA]::IsWindowVisible($h)) { [void]$script:tt.Add($h) }; $true }; [void][OA]::EnumWindows($cb, [IntPtr]::Zero); $script:tt.ToArray() }
function Kids([IntPtr]$p) { $script:kk = New-Object Collections.ArrayList; $cb = [OA+EnumProc]{ param($h, $l); [void]$script:kk.Add($h); $true }; [void][OA]::EnumChildWindows($p, $cb, [IntPtr]::Zero); $script:kk.ToArray() }
function FindBtn([IntPtr]$top, [string]$label) { foreach ($k in (Kids $top)) { if ((ClassOf $k) -match '(?i)button' -and (Norm (TextOf $k)) -eq (Norm $label)) { return $k } }; [IntPtr]::Zero }
function TopSet { $s = @{}; foreach ($t in (Tops)) { $s[[string]$t] = $true }; $s }
function FileInfo { if (Test-Path -LiteralPath $A.OutFile) { $f = Get-Item -LiteralPath $A.OutFile; return ($f.LastWriteTime.ToString('MM/dd HH:mm:ss') + '，' + $f.Length + ' bytes') }; '不存在' }
# ---------- 轉檔開 Excel 的電腦：直接從 Excel 讀出這次新開的活頁簿（只讀，不存檔）----------
# 回傳 @{ key＝程式代號|活頁簿名; wb＝活頁簿 }，列出所有 Excel 視窗裡開著的活頁簿
function Xl-Books {
  $out = @()
  foreach ($t in (Tops)) {
    if ((ClassOf $t) -ne 'XLMAIN') { continue }
    try { $xw = [OA]::ExcelWin($t); if (-not $xw) { continue }; foreach ($wb in $xw.Application.Workbooks) { $out += @{ key = ([string][OA]::Pid($t) + '|' + [string]$wb.Name); wb = $wb } } } catch { }
  }
  $seenK = @{}; @($out | Where-Object { if ($seenK.ContainsKey($_.key)) { $false } else { $seenK[$_.key] = $true; $true } })
}
function Xl-Rows($wb) { try { $n = 0; foreach ($ws in $wb.Worksheets) { $n += [int]$ws.UsedRange.Rows.Count }; $n } catch { -1 } }
# 活頁簿 → Tab 分隔文字（找有「病歷號」表頭的工作表；Excel 把日期變成序號、把 0830 變成 830 的都還原）
function Xl-Tsv($wb) {
  foreach ($ws in $wb.Worksheets) {
    $v = $ws.UsedRange.Value2
    if ($null -eq $v -or -not ($v -is [Array]) -or $v.Rank -ne 2) { continue }
    $r0 = $v.GetLowerBound(0); $r1 = $v.GetUpperBound(0); $c0 = $v.GetLowerBound(1); $c1 = $v.GetUpperBound(1)
    $hdr = -1; $kind = @{}
    for ($i = $r0; $i -le [Math]::Min($r1, $r0 + 9) -and $hdr -lt 0; $i++) {
      for ($j = $c0; $j -le $c1; $j++) { if ((Norm ([string]$v[$i, $j])) -match '病歷號') { $hdr = $i } }
    }
    if ($hdr -lt 0) { continue }
    for ($j = $c0; $j -le $c1; $j++) { $h = Norm ([string]$v[$hdr, $j]); $kind[$j] = if ($h -match '日') { 'date' } elseif ($h -eq '時') { 'time' } else { '' } }
    $sb = New-Object Text.StringBuilder
    for ($i = $r0; $i -le $r1; $i++) {
      $cells = for ($j = $c0; $j -le $c1; $j++) {
        $x = $v[$i, $j]
        if ($null -eq $x) { '' }
        elseif ($x -is [double]) {
          if ($i -gt $hdr -and $kind[$j] -eq 'date' -and $x -gt 20000 -and $x -lt 80000) { [DateTime]::FromOADate($x).ToString('MM/dd/yyyy') }
          elseif ($i -gt $hdr -and $kind[$j] -eq 'time' -and $x -ge 0 -and $x -lt 2400 -and [Math]::Floor($x) -eq $x) { ([int]$x).ToString('0000') }
          elseif ([Math]::Floor($x) -eq $x) { ([int64]$x).ToString() } else { $x.ToString([Globalization.CultureInfo]::InvariantCulture) }
        } else { ([string]$x) -replace "[`t`r`n]+", ' ' }
      }
      [void]$sb.Append((@($cells) -join "`t") + "`r`n")
    }
    return @{ text = $sb.ToString(); rows = ($r1 - $hdr); sheet = [string]$ws.Name }
  }
  $null
}
function Responsive([IntPtr]$h) { $res = [IntPtr]::Zero; [OA]::SendMessageTimeout($h, 0, [IntPtr]::Zero, [IntPtr]::Zero, 2, 2000, [ref]$res) -ne [IntPtr]::Zero }
function Stop-Run([string]$why) { Log ('停止：' + $why); Claim-End 'fail' $why; exit 3 }
# ---------- 多台院內電腦：每天傍晚只由一台跑（Code.gs orClaim_；只送日期、電腦名稱、狀態，不收指令） ----------
# 變數名不能和下面的 $up 撞名（PowerShell 不分大小寫）
$script:Claim = ''; $script:UpCfg = @{ UploadUrl = ''; UploadKey = '' }
function Read-Up {
  $fs = @((Join-Path $Root 'or-sync-config.ini'))
  $fs += @(@((Join-Path $Root 'or-sync-local.ini'), (Join-Path $Root 'or-sync-key.ini')) | Where-Object { Test-Path -LiteralPath $_ } | Sort-Object { (Get-Item -LiteralPath $_).LastWriteTimeUtc })
  if ($ConfigPath) { $fs = @($ConfigPath) }
  foreach ($f in $fs) { if (-not (Test-Path -LiteralPath $f)) { continue }; foreach ($l in Get-Content -LiteralPath $f -Encoding UTF8) { if ($l -match '^\s*(UploadUrl|UploadKey)\s*=\s*(\S+)\s*$') { $script:UpCfg[$Matches[1]] = $Matches[2] } } }
}
function Claim-Api([string]$op, [string]$st, [string]$msg) {
  if (-not $script:UpCfg.UploadKey -or -not $script:UpCfg.UploadUrl) { return $null }
  $o = [ordered]@{ action = 'orClaim'; token = ''; key = $script:UpCfg.UploadKey; op = $op; day = (Get-Date).ToString('yyyy-MM-dd'); pc = [string]$env:COMPUTERNAME }
  if ($st) { $o.st = $st; $o.msg = (([string]$msg) -replace '\d{6,}', '#') }
  $r = Invoke-RestMethod -Uri $script:UpCfg.UploadUrl -Method Post -ContentType 'text/plain; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes(($o | ConvertTo-Json -Compress))) -TimeoutSec 30
  if (-not $r.ok) { throw ('後端拒絕：' + [string]$r.err) }
  return $r.value
}
function Claim-End([string]$st, [string]$msg) {
  if (-not $script:Claim) { return }
  if ($st -ne 'run') { $script:Claim = '' }
  try { [void](Claim-Api 'end' $st $msg) } catch { Log ('回報給其他院內電腦失敗：' + $_.Exception.Message) }
}
function Locked { $d = [OA]::OpenInputDesktop(0, $false, 0x0100); if ($d -eq [IntPtr]::Zero) { return $true }; [void][OA]::CloseDesktop($d); $false }

# 背景工作按 UI 自動化 Invoke（按鈕或選單可能開出對話框，會卡住呼叫的程式，所以另開一個工作來按）
function Invoke-Async([int64]$hwnd, [string]$name, [string]$kind) {
  Start-Job -ArgumentList $hwnd, $name, $kind -ScriptBlock { param($h, $n, $k)
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $AE = [System.Windows.Automation.AutomationElement]
    $e = $AE::FromHandle([IntPtr]$h)
    if ($n) {
      $ctype = if ($k -eq 'menu') { [System.Windows.Automation.ControlType]::MenuItem } else { [System.Windows.Automation.ControlType]::Button }
      $c = New-Object System.Windows.Automation.AndCondition((New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $ctype)), (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $n)))
      $all = $e.FindAll([System.Windows.Automation.TreeScope]::Descendants, $c)
      if ($all.Count -ne 1) { return ('found:' + $all.Count) }
      $e = $all[0]
    }
    $p = $null
    if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return 'invoked' }
    if ($e.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) { $p.Expand(); return 'expanded' }
    'no-pattern' }
}
function Wait-Job2($j, [int]$sec) { $r = Wait-Job $j -Timeout $sec; $o = if ($r) { Receive-Job $j -ErrorAction SilentlyContinue } else { 'running' }; if ($j.State -eq 'Failed') { $o = @($o) + ('錯誤：' + $j.JobStateInfo.Reason.Message) }; ($o -join ',') }

# ---------- 主畫面與欄位（用標籤文字找，旁邊同一列最近的輸入框）----------
# 新版（2.0.42，WinForms）的主畫面；舊版 VB6（ThunderRT6…）同時開著時不要抓錯（12/27 實測抓到舊版）
function Find-Main {
  $all = @(Tops | Where-Object { (TextOf $_) -match '^ope1100' -and (TextOf $_) -match '手術開單' })
  $new = @($all | Where-Object { (ClassOf $_) -match '^WindowsForms10\.' })
  $script:mainNote = '標題符合 ' + $all.Count + ' 個（' + ((@($all | ForEach-Object { ClassOf $_ }) | Select-Object -Unique) -join '、') + '），新版 ' + $new.Count + ' 個'
  if ($new.Count -eq 1) { return $new[0] }
  [IntPtr]::Zero
}
function Rect($e) { $e.Current.BoundingRectangle }
function Field($main, [string]$label, [string[]]$types) {
  $me = $AE::FromHandle($main)
  $labs = @($me.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $label))) | Where-Object { $_.Current.ControlType -eq $CT::Text -or $_.Current.ControlType -eq $CT::Button })
  if ($labs.Count -ne 1) { return $null }
  $lr = Rect $labs[0]; $cy = $lr.Y + $lr.Height / 2
  $best = $null; $bx = 1e9
  foreach ($ty in $types) {
    foreach ($c in $me.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::$ty)))) {
      $r = Rect $c; if ($r.IsEmpty) { continue }
      $y = $r.Y + $r.Height / 2
      if ([Math]::Abs($y - $cy) -le 8 -and $r.X -ge $lr.Right - 4 -and $r.X - $lr.Right -lt $bx) { $bx = $r.X - $lr.Right; $best = $c }
    }
  }
  $best
}
function ValueOf($e) {
  if (-not $e) { return $null }
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { return [string]$p.Current.Value }
  if ($e.TryGetCurrentPattern([System.Windows.Automation.SelectionPattern]::Pattern, [ref]$p)) { $s = $p.Current.GetSelection(); if ($s.Count) { return [string]$s[0].Current.Name } ; return '' }
  [string]$e.Current.Name
}
function Items($combo) {
  $out = @(); $p = $null
  try { if ($combo.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) { $p.Expand(); Start-Sleep -Milliseconds 400 } } catch { }
  foreach ($i in $combo.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::ListItem)))) { $out += ,$i }
  try { if ($p) { $p.Collapse() } } catch { }
  , $out
}
# 選下拉選項：選項文字符合 $match（regex）的那一個；沒有選項就直接填字。讀回核對。
function Set-Combo($combo, [string]$match, $typed, [string]$what) {
  if (-not $combo) { Stop-Run ("找不到「$what」欄位") }
  $its = Items $combo
  $hit = @($its | Where-Object { (Norm $_.Current.Name) -match $match })
  if ($hit.Count -ge 1) {
    $sp = $null
    if ($hit[0].TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$sp)) { $sp.Select() } else { Stop-Run ("「$what」的選項不能選") }
  } elseif ($typed -ne $null) {
    $vp = $null
    if ($combo.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp) -and -not $vp.Current.IsReadOnly) { $vp.SetValue($typed) }
    else { Stop-Run ("「$what」沒有符合的選項，也不能直接填字（選項 " + $its.Count + ' 個）') }
  } else { Stop-Run ("「$what」沒有符合的選項") }
  Start-Sleep -Milliseconds 500
  $v = Norm (ValueOf $combo)
  if ($typed -eq '' -and $v -eq '') { return }
  if ($v -notmatch $match) { Stop-Run ("「$what」讀回來是「" + (Mask $v) + '」，和要填的不符') }
}
# 清成空白：有空白選項就選它，不然能填字就填空字串；讀回是空的才算成功（失敗不停整輪）
function Try-Clear($combo) {
  if (-not $combo) { return $false }
  try {
    $blank = @((Items $combo) | Where-Object { (Norm $_.Current.Name) -eq '' })
    $sp = $null; $vp = $null
    if ($blank.Count -and $blank[0].TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$sp)) { $sp.Select() }
    elseif ($combo.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp) -and -not $vp.Current.IsReadOnly) { $vp.SetValue('') }
    Start-Sleep -Milliseconds 500
    return ((Norm (ValueOf $combo)) -eq '')
  } catch { return $false }
}
function Date-Rx([datetime]$d) {
  $roc = '{0:000}{1:00}{2:00}' -f ($d.Year - 1911), $d.Month, $d.Day
  '(' + (@($roc, ('{0:000}/{1:00}/{2:00}' -f ($d.Year - 1911), $d.Month, $d.Day), $d.ToString('yyyy/MM/dd'), $d.ToString('MM/dd/yyyy'), $d.ToString('yyyy-MM-dd')) -join '|') + ')'
}
function Form-Empty($main) {
  foreach ($lab in @('病歷號碼', '手術單號：')) {
    $f = Field $main $lab @('Edit')
    if ($f -and (Norm (ValueOf $f)) -ne '') { return "「$lab」有內容" }
  }
  $me = $AE::FromHandle($main)
  $zhu = @($me.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, '主'))))
  if ($zhu.Count -eq 1) {
    $f = Field $main '主' @('Edit'); if ($f -and (Norm (ValueOf $f)) -ne '') { return '手術單有內容' }
  }
  $null
}
# 選單的位置與底下的視窗（只讀，不按）
function Menu-Target($main, [string]$name) {
  $me = $AE::FromHandle($main)
  $c = New-Object System.Windows.Automation.AndCondition((New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::MenuItem)), (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $name)))
  $all = $me.FindAll($TS::Descendants, $c)
  if ($all.Count -ne 1) { return @{ err = ("選單「$name」找到 " + $all.Count + ' 個，不是剛好 1 個') } }
  $rc = $all[0].Current.BoundingRectangle
  if ($rc.IsEmpty -or $rc.Width -lt 2 -or $rc.Height -lt 2) { return @{ err = "選單「$name」看不到位置（HIS 縮到最小，或選單收在下拉裡）" } }
  $sx = [int]($rc.X + $rc.Width / 2); $sy = [int]($rc.Y + $rc.Height / 2); $cx = 0; $cy = 0
  $h = [OA]::Deepest($main, $sx, $sy, [ref]$cx, [ref]$cy)
  if ($h -eq [IntPtr]::Zero -or $h -eq $main -or [OA]::GetAncestor($h, 2) -ne $main) { return @{ err = "選單「$name」底下找不到選單列（找到 " + (ClassOf $h) + '）' } }
  @{ h = $h; x = $cx; y = $cy; info = ('位置 ' + [int]$rc.X + ',' + [int]$rc.Y + '，選單列 ' + (ClassOf $h) + '，點 ' + $cx + ',' + $cy) }
}
# 按選單：像滑鼠點一下那樣把訊息送給選單列（不用 UI 自動化 Invoke：那樣會一直卡住，HIS 在卡住的狀態下轉檔不會出檔，12/27 實測）
function Click-Menu($main, [string]$name) {
  $t = Menu-Target $main $name
  if ($t.err) { Stop-Run $t.err }
  $lp = [IntPtr](($t.y -shl 16) -bor ($t.x -band 0xFFFF))
  [void][OA]::PostMessage($t.h, 0x0200, [IntPtr]::Zero, $lp); Start-Sleep -Milliseconds 150
  [void][OA]::PostMessage($t.h, 0x0201, [IntPtr]1, $lp); Start-Sleep -Milliseconds 80
  [void][OA]::PostMessage($t.h, 0x0202, [IntPtr]::Zero, $lp)
  $t.info
}
function Menu-Exists($main, [string]$name) {
  $me = $AE::FromHandle($main)
  $c = New-Object System.Windows.Automation.AndCondition((New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::MenuItem)), (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $name)))
  $me.FindAll($TS::Descendants, $c).Count
}

# ---------- 一次查詢＋轉檔 ----------
function Query-Export($main, [string]$menu, [string]$tag) {
  if (Locked) { Stop-Run '螢幕鎖定中' }
  if (-not [OA]::IsWindow($main)) { Stop-Run 'ope1100 主畫面不見了（被登出？）' }
  $before = TopSet
  $t0 = if (Test-Path -LiteralPath $A.OutFile) { (Get-Item -LiteralPath $A.OutFile).LastWriteTime } else { $null }
  Log ("[$tag] 選單「$menu」")
  Log ("[$tag] 已點選單（" + (Click-Menu $main $menu) + '）')
  $hisPid = [OA]::Pid($main)
  # 等「瀏覽」名單（含「轉檔」鈕的新視窗）
  $win = [IntPtr]::Zero; $btn = [IntPtr]::Zero
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $A.WaitList -and $btn -eq [IntPtr]::Zero) {
    Start-Sleep -Milliseconds 500
    foreach ($t in (Tops)) {
      if ($before.ContainsKey([string]$t)) { continue }   # 只認這次新開的名單視窗
      if ([OA]::Pid($t) -ne $hisPid) { continue }          # 別的程式（瀏覽器、系統快顯）的視窗不管
      $b = FindBtn $t '轉檔'; if ($b -ne [IntPtr]::Zero) { $win = $t; $btn = $b; break }
      if (-not $before.ContainsKey([string]$t) -and (ClassOf $t) -eq '#32770') { Stop-Run ('查詢後跳出訊息視窗「' + (Mask (TextOf $t)) + '」，請看畫面（可能是查無資料）') }
    }
  }
  if ($btn -eq [IntPtr]::Zero) { Stop-Run ("等 $($A.WaitList) 秒沒有出現「轉檔」名單") }
  Log ("[$tag] 等了 " + [int]$sw.Elapsed.TotalSeconds + ' 秒')
  Log ("[$tag] 名單視窗「" + (Mask (TextOf $win)) + '」出現')
  # 等名單載入完、畫面有回應再按（btn-test 是名單完全打開後才按）
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $A.WaitList -and -not (Responsive $win)) { Start-Sleep -Milliseconds 500 }
  Start-Sleep -Seconds 3
  Log ("[$tag] 名單有回應（再等 " + [int]$sw.Elapsed.TotalSeconds + ' 秒）；轉檔鈕可按=' + [OA]::IsWindowEnabled($btn) + '；匯出檔：' + (FileInfo))
  if (-not [OA]::IsWindowEnabled($btn)) { Stop-Run ("[$tag] 轉檔鈕是灰的，不能按") }
  $before2 = TopSet
  $xlBase = @{}; foreach ($x in (Xl-Books)) { $xlBase[$x.key] = $true }
  Log ("[$tag] 按「轉檔」（UI 自動化）")
  $j = Invoke-Async ([int64]$btn) '' 'button'
  # 等轉檔完成訊息（Have write the file）→ 只按那個「確定」；記下新開的 Calc
  $done = $false; $calc = @(); $seen = @{}; $other = @{}; $tSheet = $null; $xlNew = $null; $xlRows = @(); $xlFile = $null; $tXl = 0; $retried = $false; $jr = $null
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $A.WaitExport -and -not $done) {
    Start-Sleep -Milliseconds 500
    if ($null -eq $jr -and $sw.Elapsed.TotalSeconds -ge 5) { $jr = Wait-Job2 $j 1; Log ("[$tag] UI 自動化回報：" + $(if ($jr) { $jr } else { '（沒有回傳）' })) }
    foreach ($t in (Tops)) {
      if ($before2.ContainsKey([string]$t)) { continue }
      $c = ClassOf $t
      $sheet = ($c -eq 'SALFRAME' -or $c -eq 'XLMAIN')   # 轉檔會開試算表：OpenOffice Calc 或 Excel（12/27 有台電腦開的是 Excel）
      if ([OA]::Pid($t) -ne $hisPid -and -not $sheet) { if (-not $other.ContainsKey([string]$t)) { $other[[string]$t] = $true; Log ("[$tag] （別的程式的新視窗，不算：$c）") }; continue }
      if (-not $seen.ContainsKey([string]$t)) { $seen[[string]$t] = $true; Log ("[$tag] 新視窗：類別 $c，標題「" + (Mask (TextOf $t)) + '」') }
      if ($c -eq 'XLMAIN') { if ($null -eq $tSheet) { $tSheet = $sw.Elapsed.TotalSeconds }; continue }   # Excel 不自動關（關了會問存檔）
      if ($c -eq 'SALFRAME') { if ($calc -notcontains [string]$t) { $calc += [string]$t }; continue }
      $ok = FindBtn $t '確定'
      if ($ok -ne [IntPtr]::Zero) {
        $msg = (@(Kids $t | Where-Object { (ClassOf $_) -match '(?i)static' } | ForEach-Object { Norm (TextOf $_) }) -join '')
        if ($msg -notmatch 'Havewritethefile') { Stop-Run ('跳出的「確定」視窗不是轉檔完成訊息（' + (Mask $msg) + '），不按') }
        [void][OA]::PostMessage($ok, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
        Start-Sleep -Milliseconds 800
        if ([OA]::IsWindow($t) -and [OA]::IsWindowVisible($t)) { $jj = Invoke-Async ([int64]$ok) '' 'button'; [void](Wait-Job2 $jj 5); Remove-Job $jj -Force -ErrorAction SilentlyContinue }
        Log ("[$tag] 轉檔完成訊息，已按確定（轉檔 " + [int]$sw.Elapsed.TotalSeconds + " 秒）"); $done = $true; break
      }
    }
    # 這台電腦轉檔開 Excel：找這次新開的活頁簿，等列數穩定（HIS 填完）再讀出來
    if (-not $done -and $sw.Elapsed.TotalSeconds -ge $tXl + 2) {
      $tXl = $sw.Elapsed.TotalSeconds
      if (-not $xlNew) { $nb = @(Xl-Books | Where-Object { -not $xlBase.ContainsKey($_.key) }); if ($nb.Count -ge 1) { $xlNew = $nb[0]; if ($null -eq $tSheet) { $tSheet = $sw.Elapsed.TotalSeconds }; Log ("[$tag] Excel 新開活頁簿「" + (Mask $xlNew.wb.Name) + '」，等它填完') } }
      if ($xlNew) {
        $xlRows += (Xl-Rows $xlNew.wb)
        $k = $xlRows.Count
        if ($k -ge 3 -and $xlRows[$k - 1] -gt 1 -and $xlRows[$k - 1] -eq $xlRows[$k - 2] -and $xlRows[$k - 2] -eq $xlRows[$k - 3]) {
          $tv = $null; try { $tv = Xl-Tsv $xlNew.wb } catch { Log ("[$tag] 讀 Excel 出錯：" + $_.Exception.Message) }
          if ($tv) {
            $xlFile = Join-Path $Root 'out\or-auto-excel.txt'
            if (-not (Test-Path (Split-Path $xlFile))) { New-Item -ItemType Directory -Path (Split-Path $xlFile) | Out-Null }
            [IO.File]::WriteAllText($xlFile, $tv.text, (New-Object Text.UTF8Encoding($false)))
            Log ("[$tag] 從 Excel 讀到工作表「" + (Mask $tv.sheet) + '」' + $tv.rows + ' 列（存在本機 out，只給 or-sync 用）')
            $done = $true; break
          } elseif ($k -ge 6) { Log ("[$tag] Excel 活頁簿裡找不到有「病歷號」表頭的工作表"); break }
        }
      }
    }
    if (-not $done -and $null -ne $tSheet -and -not $xlNew -and $sw.Elapsed.TotalSeconds -ge $tSheet + $A.SheetSec) {
      $tn = if (Test-Path -LiteralPath $A.OutFile) { (Get-Item -LiteralPath $A.OutFile).LastWriteTime } else { $null }
      if (-not ($tn -and (-not $t0 -or $tn -gt $t0))) { Log ("[$tag] Excel 開了 " + $A.SheetSec + " 秒，沒有轉檔完成訊息、匯出檔也沒更新"); break }
    }
    # 完全沒反應（沒有新視窗、檔案沒動）→ 改用按鈕訊息 BM_CLICK 再按一次，只一次
    if (-not $done -and -not $retried -and $sw.Elapsed.TotalSeconds -ge $A.ReactSec -and $seen.Count -eq 0 -and -not $xlNew) {
      $tn = if (Test-Path -LiteralPath $A.OutFile) { (Get-Item -LiteralPath $A.OutFile).LastWriteTime } else { $null }
      if (-not ($tn -and (-not $t0 -or $tn -gt $t0))) {
        $retried = $true
        if (-not [OA]::IsWindow($btn)) { Stop-Run ("[$tag] 轉檔鈕不見了") }
        Log ("[$tag] 按了 " + [int]$sw.Elapsed.TotalSeconds + ' 秒沒反應，改用按鈕訊息（BM_CLICK）再按一次「轉檔」；名單有回應=' + (Responsive $win))
        [void][OA]::PostMessage($btn, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero); $tRetry = $sw.Elapsed.TotalSeconds
      }
    }
    if (-not $done -and $retried -and $seen.Count -eq 0 -and -not $xlNew -and $sw.Elapsed.TotalSeconds -ge $tRetry + $A.ReactSec) {
      if ($null -eq $jr) { Log ("[$tag] UI 自動化回報：" + (Wait-Job2 $j 1)) }
      Stop-Run ("[$tag] 兩種按法都沒反應（沒有新視窗、匯出檔：" + (FileInfo) + '）；名單有回應=' + (Responsive $win) + '。名單視窗留著，請手動按轉檔')
    }
  }
  if ($null -eq $jr) { Log ("[$tag] UI 自動化回報：" + (Wait-Job2 $j 1)) }
  if (-not $done) { Log ("[$tag] 等了 " + [int]$sw.Elapsed.TotalSeconds + ' 秒沒看到轉檔完成訊息；新視窗 ' + $seen.Count + ' 個；匯出檔：' + (FileInfo)) }
  Remove-Job $j -Force -ErrorAction SilentlyContinue
  if ($xlFile) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'or-sync.ps1') -SnapOnly -InFile $xlFile | ForEach-Object { Log ("[$tag] " + $_) }
    $script:lastIn = $xlFile
    # 關掉這次 HIS 新開的活頁簿，不存檔（只關這一本，你自己開的 Excel 不碰）
    try { if ($A.CloseCalc) { $xlNew.wb.Close($false); Log ("[$tag] 已關掉這次新開的 Excel 活頁簿（不存檔）") } } catch { Log ("[$tag] 關 Excel 活頁簿失敗：" + $_.Exception.Message) }
    if ([OA]::IsWindow($win) -and (Norm (TextOf $win)) -eq '瀏覽') { [void][OA]::PostMessage($win, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero); Start-Sleep -Seconds 1 }
    return
  }
  $t1 = if (Test-Path -LiteralPath $A.OutFile) { (Get-Item -LiteralPath $A.OutFile).LastWriteTime } else { $null }
  for ($i = 0; $i -lt 20 -and -not ($t1 -and (-not $t0 -or $t1 -gt $t0)); $i++) { Start-Sleep -Milliseconds 500; $t1 = if (Test-Path -LiteralPath $A.OutFile) { (Get-Item -LiteralPath $A.OutFile).LastWriteTime } else { $null } }
  if (-not ($t1 -and (-not $t0 -or $t1 -gt $t0))) {
    # 診斷：匯出檔那個資料夾最近 15 分鐘改過的檔（只列檔名、大小、時間，不讀內容）
    $dir = Split-Path -Parent $A.OutFile
    if (Test-Path -LiteralPath $dir) {
      $rec = @(Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt (Get-Date).AddMinutes(-15) } | Sort-Object LastWriteTime -Descending | Select-Object -First 8)
      Log ("[$tag] $dir 最近 15 分鐘改過的檔：" + $(if ($rec.Count) { ($rec | ForEach-Object { (Mask $_.Name) + '（' + $_.Length + ' bytes，' + $_.LastWriteTime.ToString('HH:mm:ss') + '）' }) -join '、' } else { '沒有' }))
    } else { Log ("[$tag] 資料夾 $dir 不存在") }
    Stop-Run ("[$tag] 匯出檔沒有更新（設定的匯出檔：" + $A.OutFile + '）')
  }
  Log ("[$tag] 匯出檔已更新 " + $t1.ToString('HH:mm:ss'))
  # 交給 or-sync 存快照（含病歷號只留本機），並列出刀別欄的值
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'or-sync.ps1') -SnapOnly | ForEach-Object { Log ("[$tag] " + $_) }
  # 關掉這次新開的 Calc（只關這次新開、標題「無標題」、沒存過檔的）：用 OpenOffice 的自動化介面標成未修改再關，
  # 不送 WM_CLOSE（HIS 填過資料的文件會跳「要不要存檔」，排程沒人按會卡住）；關不到就留著，不按任何鈕
  if ($A.CloseCalc -and $calc.Count) {
    $mine = @()
    foreach ($h in $calc) {
      $hp = [IntPtr][int64]$h; if (-not [OA]::IsWindow($hp)) { continue }
      $ti = TextOf $hp
      if ($ti -match '^(無標題|Untitled)\s*\d+\s*-\s*OpenOffice') { $mine += $ti } else { Log ("[$tag] Calc 視窗標題「" + (Mask $ti) + '」不是無標題，不關') }
    }
    if ($mine.Count) {
      $left = @($mine)
      try {
        $sm = [OA]::Uno()
        if ($null -eq $sm) { throw '這台電腦找不到 OpenOffice 的自動化介面' }
        $en = $sm.createInstance('com.sun.star.frame.Desktop').getComponents().createEnumeration()
        while ($en.hasMoreElements() -and $left.Count) {
          $doc = $en.nextElement()
          try {
            if ([string]$doc.getURL() -ne '') { continue }   # 存過檔的（你自己的檔）不碰
            $ft = [string]$doc.getCurrentController().getFrame().getTitle()
            if (-not $ft) { continue }
            $hit = @($left | Where-Object { $_ -eq $ft -or $_.StartsWith($ft + ' -') })
            if ($hit.Count -ne 1) { continue }
            $doc.setModified($false); $doc.close($true)
            $left = @($left | Where-Object { $_ -ne $hit[0] })
            Log ("[$tag] 已關掉這次新開的 Calc（不存檔）")
          } catch { }
        }
      } catch { Log ("[$tag] 沒辦法自動關 Calc：" + $_.Exception.Message) }
      if ($left.Count) { Log ("[$tag] 這次新開的 Calc 有 " + $left.Count + ' 個沒關到，留著不動（有空再手動關，按「不儲存」）') }
    }
  }
  # 關「瀏覽」名單（只關這次的；名單視窗關掉不影響資料）
  if ([OA]::IsWindow($win) -and (Norm (TextOf $win)) -eq '瀏覽') { [void][OA]::PostMessage($win, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero); Start-Sleep -Seconds 1 }
}

# ================= 進入點 =================
if (-not ($DryRun -or $Once -or $Run)) { $DryRun = $true }
Log ('or-auto 開始（' + $(if ($DryRun) { '試跑：只偵測，不填不按' } elseif ($Once) { '跑一次：一天的科別查詢' } else { '正式' }) + '）')
# 排程（-Run）要等「跑一次」成功上傳過才動作：還沒在這台電腦實測成功前，排程什麼都不做
# 同時只跑一輪（排程和遠端要求撞在一起時，後來的跳過）
if ($Run -and -not $Now -and -not $A.Sched) { Log '每天定時匯入已經關掉（2027-01-02 改成手動）：要更新請雙擊 or-auto-run.bat（可選天數），或在調度板按「🔄 馬上從 HIS 更新」。已裝的排程可以跑 uninstall-or-auto.bat 移除。'; exit 0 }
# 手動選天數：從哪天起、共幾天（記住上次；調度板「馬上從 HIS 更新」也照上次選的）
$DaysFile = Join-Path $Root 'out\or-auto-days.txt'
function Days-Last { $o = @{ off = 0; n = 3 }; if (Test-Path -LiteralPath $DaysFile) { foreach ($l in Get-Content -LiteralPath $DaysFile -Encoding UTF8) { if ($l -match '^\s*(off|n)\s*=\s*(-?\d+)\s*$') { $o[$Matches[1]] = [int]$Matches[2] } } }; $o.off = [Math]::Max(0, [Math]::Min(30, $o.off)); $o.n = [Math]::Max(1, [Math]::Min(10, $o.n)); return $o }
function Day-Of([string]$t, [datetime]$t0) {
  $t = $t.Trim(); if ($t -eq '') { return $null }
  if ($t -match '^\d{1,2}$' -and [int]$t -le 30) { return $t0.AddDays([int]$t) }
  if ($t -match '^(\d{3})/?(\d{2})/?(\d{2})$') { try { return (Get-Date -Year (1911 + [int]$Matches[1]) -Month ([int]$Matches[2]) -Day ([int]$Matches[3])).Date } catch { return $null } }
  if ($t -match '^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$') { try { return (Get-Date -Year ([int]$Matches[1]) -Month ([int]$Matches[2]) -Day ([int]$Matches[3])).Date } catch { return $null } }
  if ($t -match '^(\d{1,2})/?(\d{2})$') { try { $d = (Get-Date -Year $t0.Year -Month ([int]$Matches[1]) -Day ([int]$Matches[2])).Date; if ($d -lt $t0.AddDays(-60)) { $d = $d.AddYears(1) }; return $d } catch { return $null } }
  return $null
}
$script:Pick = $null
if ($Run -and $Now) {
  $t0 = (Get-Date).Date; $lp = Days-Last; $f = $t0.AddDays($lp.off); $nd = $lp.n; $given = $false
  if ($FromDay) { $x = Day-Of $FromDay $t0; if (-not $x) { Log ('看不懂日期「' + $FromDay + '」，請寫 0103、1160103 或 2027-01-03'); exit 2 }; $f = $x; $given = $true }
  if ($NumDays -gt 0) { $nd = [Math]::Min(10, $NumDays); $given = $true }
  if ($Ask) {
    Write-Host ''
    Write-Host ('上次：從「' + $(if ($lp.off -eq 0) { '今天' } elseif ($lp.off -eq 1) { '明天' } else { $lp.off.ToString() + ' 天後' }) + '」起共 ' + $lp.n + ' 天。直接按 Enter＝照上次。')
    Write-Host 'HIS 的預定手術日下拉通常只列今天起 8 天（今天～7 天後）；下拉沒有的會直接填日期試，HIS 不收就跳過那天並寫出來。'
    while ($true) { $a1 = Read-Host '從哪天開始？（0＝今天、1＝明天，或打日期 0103／2027-01-03）'; if (-not $a1.Trim()) { break }; $x = Day-Of $a1 $t0; if ($x) { $f = $x; break }; Write-Host '看不懂，請再打一次。' }
    while ($true) { $a2 = Read-Host ('共幾天？（1～10，Enter＝' + $nd + '）'); if (-not $a2.Trim()) { break }; if ($a2.Trim() -match '^\d{1,2}$' -and [int]$a2 -ge 1 -and [int]$a2 -le 10) { $nd = [int]$a2; break }; Write-Host '請打 1～10。' }
    $given = $true
  }
  if ($given -or (Test-Path -LiteralPath $DaysFile)) {
    $script:Pick = @(0..($nd - 1) | ForEach-Object { $f.AddDays($_) })
    if ($given) { $off = [int]($f - $t0).TotalDays; if ($off -ge 0 -and $off -le 30) { [void](New-Item -ItemType Directory -Force -Path (Split-Path -Parent $DaysFile)); [IO.File]::WriteAllText($DaysFile, "off=$off`r`nn=$nd`r`n", (New-Object Text.UTF8Encoding($false))) } }
    Log ('這次查 ' + $f.ToString('MM/dd') + ' 起共 ' + $nd + ' 天（到 ' + $f.AddDays($nd - 1).ToString('MM/dd') + '），再查黃主任。')
  }
}
$mxA = New-Object System.Threading.Mutex($false, 'Local\UroORAuto'); $gotA = $false
try { $gotA = $mxA.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $gotA = $true }
if (-not $gotA) { Log '另一輪 or-auto 正在跑（排程或遠端要求），這次跳過。'; exit 0 }
$OkFile = Join-Path $Root 'out\or-auto-ok.txt'
if ($Run -and $Wait -and -not $Now) {
  # 開著等：每分鐘看一次時間和刀房程式，不動任何東西；到 Until 還等不到就結束
  $said = ''
  while ($true) {
    $nm = (Get-Date).Hour * 60 + (Get-Date).Minute; $st0 = 16 * 60 + 30; $en0 = 21 * 60
    if (($A.Times -split ',')[0].Trim() -match '^(\d{1,2}):(\d{2})$') { $st0 = [int]$Matches[1] * 60 + [int]$Matches[2] }
    if ($A.Until -match '^(\d{1,2}):(\d{2})$') { $en0 = [int]$Matches[1] * 60 + [int]$Matches[2] }
    if ($nm -gt $en0) { Log ('已經過了 ' + $A.Until + '，今天不等了。'); exit 0 }
    $w0 = if ($nm -lt $st0 - 5) { '等到 ' + $A.Times + ' 再跑' } elseif ((Find-Main) -eq [IntPtr]::Zero) { '等刀房程式（ope1100 新版主畫面）開好' } else { '' }
    if (-not $w0) { break }
    if ($w0 -ne $said) { $said = $w0; Log ('開著等：' + $w0 + '（這段時間什麼都不按；關掉這個視窗就停）') }
    Start-Sleep -Seconds 60
  }
}
if ($Run -and -not $Now) {
  # 排程（沒加 -Now）只在 Times ～ Until 之間動作（前 5 分鐘起算）：已裝的舊排程（07:30、12:30）不用重裝，到時間會自己跳過
  $nowM = (Get-Date).Hour * 60 + (Get-Date).Minute; $hit = $false; $endM = 21 * 60
  if ($A.Until -match '^(\d{1,2}):(\d{2})$') { $endM = [int]$Matches[1] * 60 + [int]$Matches[2] }
  foreach ($t in ($A.Times -split ',')) { if ($t.Trim() -match '^(\d{1,2}):(\d{2})$') { $m = [int]$Matches[1] * 60 + [int]$Matches[2]; if ($nowM -ge $m - 5 -and $nowM -le [Math]::Max($endM, $m + 50)) { $hit = $true } } }
  if (-not $hit) { Log ('現在不在排程時間（' + $A.Times + '～' + $A.Until + '），這輪跳過；要馬上更新請用調度板「馬上從 HIS 更新」或 or-auto-run.bat。'); exit 0 }
}
if ($Run -and -not $Ask -and -not (Test-Path -LiteralPath $OkFile)) { Log '這台電腦還沒有成功跑完一次 or-auto-once（含上傳），排程先不動作。'; exit 0 }
if (Locked) { Stop-Run '螢幕鎖定中' }
# 排程（共用電腦）：ope1100 沒開就跳過；要一段時間沒人動鍵盤滑鼠才開始，先倒數（可取消）；有人在用就延後
if ($Run -and $Ask -and (Find-Main) -eq [IntPtr]::Zero) { Log ('ope1100 新版主畫面沒開（' + $script:mainNote + '）：請先登入 HIS、打開刀房程式（ope1100）再雙擊一次。不會自動開、不輸入帳密。'); exit 0 }
if ($Run -and -not $Ask) {
  if ((Find-Main) -eq [IntPtr]::Zero) { Log ('ope1100 新版主畫面沒開（' + $script:mainNote + '），這輪跳過；不會自動開、不輸入帳密。'); exit 0 }
  if (-not $Now) { Read-Up }
  $go = $false; $saidBusy = ''
  for ($w = 0; $w -lt $A.IdleWaitMin; $w++) {   # 約每分鐘看一次
    if (-not $Now -and $script:UpCfg.UploadKey) {   # 排程：別台今天已經成功就不動（也不跳倒數）
      $c = $null; try { $c = Claim-Api 'peek' } catch { Log ('問不到其他院內電腦的狀態（' + $_.Exception.Message + '），照這台自己的判斷跑') }
      if ($c -and $c.done) { Log ('今天 ' + $c.done + ' 已經從 HIS 更新好了，這台不用跑。'); exit 0 }
      if ($c -and $c.busy -and $saidBusy -ne $c.busy) { $saidBusy = [string]$c.busy; Log ($c.busy + ' 正在跑，這台先等（它沒跑成才換這台）。') }
    }
    $idle = [OA]::IdleMs() / 60000
    if ($idle -ge $A.IdleMin -and -not ($c -and $c.busy)) {
      if (-not $Now -and $script:UpCfg.UploadKey) {
        $c = $null; try { $c = Claim-Api 'take' } catch { Log ('認領失敗（' + $_.Exception.Message + '），照這台自己的判斷跑'); $c = [pscustomobject]@{ go = 1 } }
        if ($c -and $c.done) { Log ('今天 ' + $c.done + ' 已經從 HIS 更新好了，這台不用跑。'); exit 0 }
        if ($c -and -not $c.go) { Start-Sleep -Seconds 60; continue }   # 沒回值＝後端還是舊版：照這台自己的判斷跑
        $script:Claim = 'x'; Log '這台認領今天的 HIS 匯入（其他院內電腦不會再跑）。'
      }
      if ($A.CountSec -le 0) { $go = $true; break }
      $cr = [OA]::Countdown($A.CountSec, ' 秒後自動查 HIS 刀表（約 10 分鐘），期間請不要操作 ope1100。' + "`n" + '要用電腦請按「取消」；直接開始用也可以，這輪會延後。')
      if ($cr -eq 1) { Log '倒數時有人按了取消，這輪不跑。'; Claim-End 'skip' '倒數時有人按了取消'; exit 0 }
      if ($cr -eq 0) { $go = $true; break }
      Log '倒數時有人在用電腦，延後。'; Claim-End 'skip' '倒數時有人在用電腦'
    }
    Start-Sleep -Seconds 60
  }
  if (-not $go) { Log ('等了 ' + $A.IdleMin + '～' + $A.IdleWaitMin + ' 分鐘一直有人在用電腦，這輪跳過。'); exit 0 }
  if (Locked) { Stop-Run '螢幕鎖定中' }
}
$tIn = [OA]::LastInput()   # 開始之後有人動鍵盤滑鼠就在下一個查詢前停下
$main = Find-Main
if ($main -eq [IntPtr]::Zero) { Stop-Run ('找不到剛好一個新版 ope1100 手術開單作業主畫面（' + $script:mainNote + '；沒開、沒登入，或開了兩個新版）') }
Log $script:mainNote
Log ('主畫面類別 ' + (ClassOf $main))
$dept = Field $main '醫師科別' @('ComboBox', 'Edit'); $dateBox = Field $main '預定手術日' @('ComboBox', 'Edit'); $doc = Field $main '手術醫師' @('ComboBox', 'Edit')
foreach ($x in @(@('醫師科別', $dept), @('預定手術日', $dateBox), @('手術醫師', $doc))) {
  if (-not $x[1]) { Log ("欄位「" + $x[0] + "」：找不到"); continue }
  $its = Items $x[1]
  $sample = @($its | Select-Object -First 12 | ForEach-Object { Mask $_.Current.Name })
  $vp = $null; $canType = $x[1].TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp) -and -not $vp.Current.IsReadOnly
  Log ("欄位「{0}」：{1}，目前值「{2}」，可直接填字={3}，選項 {4} 個：{5}" -f $x[0], $x[1].Current.ControlType.ProgrammaticName, (Mask (ValueOf $x[1])), $canType, $its.Count, ($sample -join ' | '))
}
$open = @(Tops | Where-Object { (FindBtn $_ '轉檔') -ne [IntPtr]::Zero })
Log ('開著的「瀏覽」名單：' + $open.Count + ' 個')
foreach ($mn in @('科別查詢', '醫師查詢')) { $mt = Menu-Target $main $mn; Log ("選單「$mn」：找到 " + (Menu-Exists $main $mn) + ' 個；' + $(if ($mt.err) { $mt.err } else { $mt.info })) }
$fe = Form-Empty $main
Log ('主畫面是否空白：' + $(if ($fe) { '否，' + $fe } else { '是' }))
if ($DryRun) { Log '試跑結束，什麼都沒填、沒按。請把這段貼回給 Claude。'; exit 0 }
if ($fe) { Log ('主畫面不是空的（' + $fe + '），你可能正在開單，這輪跳過、不清畫面。'); Claim-End 'skip' '主畫面不是空的'; exit 0 }
if ($open.Count) { Log '已經開著「瀏覽」名單視窗，分不出哪個是這次查的，這輪跳過。請先關掉名單視窗。'; Claim-End 'skip' '開著瀏覽名單視窗'; exit 0 }
if (-not $dept -or -not $dateBox) { Stop-Run '找不到醫師科別或預定手術日欄位' }

$today = (Get-Date).Date
$od = $today.AddDays(1); while ($od.DayOfWeek -eq 'Saturday' -or $od.DayOfWeek -eq 'Sunday') { $od = $od.AddDays(1) }
if ($Date -match '^(\d{3})(\d{2})(\d{2})$') { $od = Get-Date -Year (1911 + [int]$Matches[1]) -Month ([int]$Matches[2]) -Day ([int]$Matches[3]) -Hour 0 -Minute 0 -Second 0 }
elseif ($Date) { try { $od = [datetime]::ParseExact($Date, 'yyyy-MM-dd', $null) } catch { Log "日期「$Date」看不懂，請寫 1151228 或 2026-12-28"; exit 2 } }
$days = if ($Once) { @($od.Date) } elseif ($script:Pick) { $script:Pick } else { @(-$A.DaysBefore..$A.DaysAfter | ForEach-Object { $today.AddDays($_) }) }
$n = 0; $script:Skip = @()
if ($doc -and (Norm (ValueOf $doc)) -ne '') { Set-Combo $doc '^$' '' '手術醫師（清空）' }
Set-Combo $dept ('^' + $A.Dept) $A.Dept '醫師科別'
$cut = $false
foreach ($d in $days) {
  if (++$n -gt $A.MaxQueries) { Log '已達每輪查詢上限'; break }
  if ($Run -and [OA]::LastInput() -ne $tIn) { Log '有人開始用電腦，這輪先停（已查完的照常上傳，下一輪再補）。'; $cut = $true; break }
  Claim-End 'run' ('查 ' + $d.ToString('MM/dd'))
  $its = @(Items $dateBox)
  if ($its.Count -and -not @($its | Where-Object { (Norm $_.Current.Name) -match (Date-Rx $d) }).Count) {
    # 下拉沒有這天（通常只列今天起 8 天）：能直接填字就填民國日期、讀回核對；填不進去或讀回不對就跳過這天，不停整輪
    $ds = @($its | ForEach-Object { Norm $_.Current.Name } | Where-Object { $_ -match '^\d{7}' } | ForEach-Object { $_.Substring(3, 2) + '/' + $_.Substring(5, 2) })
    $vp = $null; $okT = $false
    if ($dateBox.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp) -and -not $vp.Current.IsReadOnly) { try { $vp.SetValue(('{0:000}{1:00}{2:00}' -f ($d.Year - 1911), $d.Month, $d.Day)); Start-Sleep -Milliseconds 500; $okT = (Norm (ValueOf $dateBox)) -match (Date-Rx $d) } catch { $okT = $false } }
    if (-not $okT) { Log ('HIS 預定手術日選不到 ' + $d.ToString('MM/dd') + '，這天跳過' + $(if ($ds.Count) { '（下拉只有 ' + $ds[0] + '～' + $ds[-1] + '）' } else { '' })); $script:Skip += @($d.ToString('MM/dd')); $n--; continue }
    Log ('預定手術日 ' + $d.ToString('MM/dd') + '：下拉沒有，直接填日期')
  } else {
  Set-Combo $dateBox (Date-Rx $d) ('{0:000}{1:00}{2:00}' -f ($d.Year - 1911), $d.Month, $d.Day) ('預定手術日 ' + $d.ToString('MM/dd'))
  }
  Query-Export $main '科別查詢' ($d.ToString('MM/dd') + ' 科別')
  Start-Sleep -Seconds $A.GapSec
}
if (-not $cut -and $Run -and $A.HuangCode -and [OA]::LastInput() -ne $tIn) { Log '有人開始用電腦，黃主任這輪不查。'; $cut = $true }
if (-not $cut -and $Run -and $A.HuangCode -and $doc -and $n -lt $A.MaxQueries) {
  # 黃主任：預定手術日空白＝未來全部
  if (-not (Try-Clear $dateBox)) { Log '預定手術日沒辦法清成空白（未來全部），這輪不查黃主任' }
  else {
  Set-Combo $doc ('^' + $A.HuangCode) $A.HuangCode '手術醫師'
  Query-Export $main '醫師查詢' '黃主任'
  Set-Combo $doc '^$' '' '手術醫師（清空）'
  }
}
$up = $false
$fin = @('-Force'); if ($script:lastIn) { $fin += @('-InFile', $script:lastIn) }
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'or-sync.ps1') @fin | ForEach-Object { if ([string]$_ -match '已自動上傳') { $up = $true }; Log $_ }
if ($up -and $Once -and -not (Test-Path -LiteralPath $OkFile)) {
  [void](New-Item -ItemType Directory -Force -Path (Split-Path -Parent $OkFile))
  [IO.File]::WriteAllText($OkFile, (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' or-auto-once 成功上傳', (New-Object Text.UTF8Encoding($false)))
  Log '第一次成功上傳：之後排程（install-or-auto）才會自動跑。'
}
if ($Now -and $up -and -not $cut) { Read-Up; try { [void](Claim-Api 'done') } catch {} }   # 手動／遠端在 16:30 後成功也算今天成功，別台傍晚就不再跑
if ($up -and -not $cut) { Claim-End 'done' '完成' } elseif ($up) { Claim-End 'skip' '有人開始用電腦，查到一半' } else { Claim-End 'fail' '沒有上傳成功' }
if ($script:Skip.Count) { Log ('選不到、沒查的日期：' + ($script:Skip -join '、') + '（HIS 下拉沒有這幾天）') }
Log '完成。'
exit 0
