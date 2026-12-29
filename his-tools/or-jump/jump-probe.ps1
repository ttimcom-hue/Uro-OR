# jump-probe.ps1 — 手術室跳台申請「試跑」：只看畫面、列出按鈕和欄位，不送出任何申請
#
# 用法（院內電腦，先自己開 CMedLine 並登入）：
#   jump-probe.bat         現在讀一次畫面，列出看得到的按鈕、欄位、連結
#   jump-wait-probe.bat    停在選單畫面；時間到（預設 08:00:00）替你按「手術室跳台申請」打開那一頁
#                          （和你自己點選單一樣，只是打開頁面），接著連續讀 60 秒畫面、列出出現的按鈕和欄位。
#                          不按申請、不填任何欄位。
#   jump-watch.bat         斷線測試：每 20 秒讀一次畫面，連續 15 分鐘，只記錄讀不讀得到，什麼都不按。
#                          開始後把 Horizon 斷線幾分鐘再接回來，看紀錄中間有沒有斷。
# 紀錄寫在這個資料夾的 jump-probe-日期時間.txt。傳給 Claude 前請遮掉病人資料。
# 不碰帳號密碼、不讀程式的加密參數（網址只記路徑、不記 ? 後面）、不自己連線送申請。
#
# CMedLine 內嵌 IE 網頁，UI Automation 讀不到（12/29 院內實測 0 個元件），
# 所以用 IE 標準的 WM_HTML_GETOBJECT 取得網頁 DOM（和 report-batch 相同做法）。
param(
  [switch]$Wait,
  [string]$At = '08:00:00',   # -Wait 時按下選單的時間（這台電腦的時鐘）
  [int]$WatchSec = 60,
  [int]$WatchMin = 0          # 斷線測試：連續讀幾分鐘（0＝不做）
)
$ErrorActionPreference = 'Stop'
$MenuName = '手術室跳台申請'
$Log = Join-Path $PSScriptRoot ('jump-probe-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
function Log([string]$s) { $line = (Get-Date -Format 'HH:mm:ss.fff') + '  ' + $s; Write-Host $line; Add-Content -LiteralPath $Log -Value $line -Encoding UTF8 }

Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Text; using System.Runtime.InteropServices;
public static class JpWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint f, bool i, uint a);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
  // 有沒有可以接收輸入的桌面（斷線或鎖定時通常沒有，真實滑鼠鍵盤就不能用）
  public static bool InputDesktop() { IntPtr d = OpenInputDesktop(0, false, 0x0100); if (d == IntPtr.Zero) return false; CloseDesktop(d); return true; }
  [DllImport("oleacc.dll", PreserveSig=false)] [return: MarshalAs(UnmanagedType.Interface)] static extern object ObjectFromLresult(UIntPtr r, [MarshalAs(UnmanagedType.LPStruct)] Guid iid, IntPtr w);
  // 這個程序的所有 Internet Explorer_Server 子視窗
  public static IntPtr[] IeServers(uint pid) {
    List<IntPtr> tops = new List<IntPtr>(), list = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr l) { uint p; GetWindowThreadProcessId(h, out p); if (p == pid) tops.Add(h); return true; }, IntPtr.Zero);
    foreach (IntPtr t in tops) EnumChildWindows(t, delegate(IntPtr h, IntPtr l) {
      StringBuilder sb = new StringBuilder(64); GetClassName(h, sb, 64);
      if (sb.ToString() == "Internet Explorer_Server") list.Add(h); return true; }, IntPtr.Zero);
    return list.ToArray();
  }
  public static object HtmlDoc(IntPtr h) {
    uint msg = RegisterWindowMessage("WM_HTML_GETOBJECT"); IntPtr r;
    if (SendMessageTimeout(h, msg, IntPtr.Zero, IntPtr.Zero, 2, 3000, out r) == IntPtr.Zero || r == IntPtr.Zero) return null;
    try { return ObjectFromLresult((UIntPtr)(ulong)r.ToInt64(), new Guid("332C4425-26CB-11D0-B483-00C04FD90119"), IntPtr.Zero); } catch { return null; }
  }
}
'@

function P($o, [string]$n) { if ($null -eq $o) { return $null }; try { return , [System.__ComObject].InvokeMember($n, [Reflection.BindingFlags]::GetProperty, $null, $o, $null) } catch { return $null } }
function M($o, [string]$n, [object[]]$a) { if ($null -eq $o) { return $null }; try { return , [System.__ComObject].InvokeMember($n, [Reflection.BindingFlags]::InvokeMethod, $null, $o, $a) } catch { $script:ComErr = $_.Exception.Message; return $null } }
function Attr($e, [string]$a) { $v = M $e 'getAttribute' @($a); if ($null -eq $v) { '' } else { [string]$v } }
function Tags($d, [string]$t) {
  $c = M $d 'getElementsByTagName' @($t); $n = P $c 'length'; $out = @()
  if ($n) { for ($i = 0; $i -lt [Math]::Min([int]$n, 500); $i++) { $e = M $c 'item' @($i); if ($null -ne $e) { $out += , $e } } }
  $out
}
function Txt($e) { (([string](P $e 'innerText')) -replace '\s+', ' ').Trim() }
function Mask([string]$s) { $s = $s -replace '\d{6,}', '######'; if ($s.Length -gt 40) { $s = $s.Substring(0, 40) + '…' }; $s }

# 只找 CMedLine 程式自己的網頁
function Get-Docs {
  $p = @(Get-Process | Where-Object { $_.ProcessName -match 'CMedLine' })
  if ($p.Count -ne 1) { $script:DocErr = ('CMedLine 程式找到 ' + $p.Count + ' 個（要剛好 1 個）'); return @() }
  $out = @()
  foreach ($h in [JpWin]::IeServers([uint32]$p[0].Id)) {
    $top = [JpWin]::HtmlDoc($h); if (-not $top) { continue }
    $level = @($top); $out += , $top
    for ($k = 0; $k -lt 2; $k++) {
      $next = @()
      foreach ($d in $level) { $fr = P $d 'frames'; $n = P $fr 'length'; if ($n) { for ($i = 0; $i -lt [int]$n; $i++) { $fd = P (M $fr 'item' @($i)) 'document'; if ($fd) { $out += , $fd; $next += , $fd } } } }
      $level = $next
    }
  }
  if (-not $out.Count) { $script:DocErr = '讀不到 CMedLine 裡的網頁' }
  $out
}
function UrlPath($d) { (([string](P $d 'URL')) -split '\?')[0] }

# 可以按或填的元件，一行一個
function Snap($docs) {
  $out = @()
  foreach ($d in $docs) {
    $u = UrlPath $d
    foreach ($e in (Tags $d 'input')) {
      $ty = (Attr $e 'type').ToLower(); if ($ty -eq 'hidden') { $out += ('[' + $u + '] input hidden | name=' + (Attr $e 'name')); continue }
      $v = if (@('button', 'submit', 'image', 'reset', 'checkbox', 'radio') -contains $ty) { Attr $e 'value' } else { Mask (Attr $e 'value') }
      $out += ('[' + $u + '] input ' + $ty + ' | name=' + (Attr $e 'name') + ' id=' + (Attr $e 'id') + ' | value=' + $v + $(if ((P $e 'disabled') -eq $true) { ' | 灰色' } else { '' }))
    }
    foreach ($t in 'select', 'textarea', 'button', 'a') {
      foreach ($e in (Tags $d $t)) {
        $x = '[' + $u + '] ' + $t + ' | name=' + (Attr $e 'name') + ' id=' + (Attr $e 'id') + ' | ' + (Mask (Txt $e))
        if ($t -eq 'a') { $x += ' | href=' + ((Attr $e 'href') -split '\?')[0] }
        if ($t -eq 'select') { $x += ' | 選項 ' + (P (P $e 'options') 'length') + ' 個' }
        $out += $x
      }
    }
    foreach ($t in 'div', 'span', 'td', 'li', 'img') {
      foreach ($e in (Tags $d $t)) { $oc = Attr $e 'onclick'; if ($oc) { $out += ('[' + $u + '] ' + $t + ' onclick | id=' + (Attr $e 'id') + ' | ' + (Mask (Txt $e))) } }
    }
  }
  $out
}
# 文字剛好是 $label、可以按的元件（按鈕、連結，或沒有子元件的格子）
function Find-Clickable($docs, [string]$label) {
  $hits = @(); $key = $label -replace '\s', ''
  foreach ($d in $docs) {
    foreach ($e in (Tags $d 'input')) { if (@('button', 'submit', 'image') -contains (Attr $e 'type').ToLower() -and ((Attr $e 'value') -replace '\s', '') -eq $key) { $hits += , $e } }
    foreach ($t in 'button', 'a') { foreach ($e in (Tags $d $t)) { if (((Txt $e) -replace '\s', '') -eq $key) { $hits += , $e } } }
  }
  if (-not $hits.Count) {
    foreach ($d in $docs) { foreach ($t in 'div', 'span', 'td', 'li') { foreach ($e in (Tags $d $t)) { if (((Txt $e) -replace '\s', '') -eq $key -and -not [int](P (P $e 'children') 'length')) { $hits += , $e } } } }
  }
  $hits
}
function PageText($docs) { ($docs | ForEach-Object { [string](P (P $_ 'body') 'innerText') }) -join ' / ' -replace '\s+', ' ' -replace '\d{6,}', '######' }

# 電腦時鐘和醫院伺服器差幾秒（只讀網頁回應的 Date 標頭，不登入）
function Clock-Offset {
  try {
    $r = Invoke-WebRequest -Uri 'https://apps.chimei.org.tw/Portal.Mobile/' -Method Head -UseBasicParsing -TimeoutSec 10
    $srv = [DateTime]::Parse($r.Headers['Date']).ToUniversalTime()
    Log ('伺服器時間比這台電腦 ' + [Math]::Round(($srv - (Get-Date).ToUniversalTime()).TotalSeconds, 1) + ' 秒（正數＝伺服器較快；誤差約 1 秒）')
  } catch { Log ('讀不到伺服器時間：' + $_.Exception.Message) }
}

Log ('試跑開始（不送出申請）。紀錄：' + $Log)
if ($WatchMin -gt 0) {
  # 斷線測試：只讀，不按任何東西
  Log ('斷線測試：每 20 秒讀一次，共 ' + $WatchMin + ' 分鐘。現在可以把 Horizon 斷線，幾分鐘後再接回來。')
  $end = (Get-Date).AddMinutes($WatchMin)
  while ((Get-Date) -lt $end) {
    try {
      $d = @(Get-Docs); $err = if ($d.Count) { '' } else { '（' + $script:DocErr + '）' }
      $t = if ($d.Count) { PageText $d } else { '' }
      $mc = if ($d.Count) { @(Find-Clickable $d $MenuName).Count } else { 0 }
      Log ('桌面可輸入=' + $(if ([JpWin]::InputDesktop()) { '是' } else { '否' }) + ' | 網頁 ' + $d.Count + ' 份' + $err + ' | 文字 ' + $t.Length + ' 字 | 選單找到 ' + $mc + ' 個')
    } catch { Log ('讀畫面失敗：' + $_.Exception.Message) }
    Start-Sleep -Seconds 20
  }
  Log '斷線測試結束，請把這份紀錄給 Claude。沒有按任何東西。'
  exit 0
}
$docs = @(Get-Docs)
if (-not $docs.Count) { Log ($script:DocErr + '。請先開啟 CMedLine 並登入，只開一個。'); exit 2 }
Log ('讀到網頁 ' + $docs.Count + ' 份：' + (($docs | ForEach-Object { UrlPath $_ }) -join '、'))
Clock-Offset

if (-not $Wait) {
  $s = @(Snap $docs)
  Log ('可以按或填的元件 ' + $s.Count + ' 個：'); $s | ForEach-Object { Log ('  ' + $_) }
  $t = PageText $docs; if ($t.Length -gt 1500) { $t = $t.Substring(0, 1500) + '…' }
  Log ('頁面文字（長數字已遮）：' + $t)
  $m = @(Find-Clickable $docs $MenuName)
  Log ('選單「' + $MenuName + '」：找到 ' + $m.Count + ' 個' + $(if ($m.Count) { '（' + (P $m[0] 'tagName') + '）' } else { '' }))
  exit 0
}

# -Wait：等到指定時間，按選單打開申請頁，再看 60 秒
$target = [DateTime]::ParseExact((Get-Date -Format 'yyyy-MM-dd') + ' ' + $At, 'yyyy-MM-dd HH:mm:ss', $null)
if ($target -lt (Get-Date)) { Log ('現在已經過了 ' + $At + '，請在那之前開始。'); exit 2 }
$m = @(Find-Clickable $docs $MenuName)
if ($m.Count -ne 1) { Log ('現在畫面上找到「' + $MenuName + '」' + $m.Count + ' 個（要剛好 1 個）；請先停在選單畫面再跑，或先跑 jump-probe.bat 把紀錄給 Claude。'); exit 2 }
Log ('已找到選單（' + (P $m[0] 'tagName') + '），等到 ' + $At + '…（可以按 Ctrl+C 取消）')
while ((Get-Date) -lt $target.AddMilliseconds(-300)) { Start-Sleep -Milliseconds 200 }
while ((Get-Date) -lt $target) { Start-Sleep -Milliseconds 10 }
$script:ComErr = ''
[void](M $m[0] 'click' @())
if ($script:ComErr) { Log ('選單按不動：' + $script:ComErr + '。試跑結束，請把這份紀錄給 Claude。'); exit 3 }
Log '已按選單（只打開申請頁）。'

$seen = @{}; $end = (Get-Date).AddSeconds($WatchSec); $lastText = ''
while ((Get-Date) -lt $end) {
  try {
    $d2 = @(Get-Docs)
    foreach ($x in (Snap $d2)) { if (-not $seen.ContainsKey($x)) { $seen[$x] = 1; Log ('出現：' + $x) } }
    $t = PageText $d2; if ($t -ne $lastText) { $lastText = $t; Log ('頁面文字：' + $(if ($t.Length -gt 800) { $t.Substring(0, 800) + '…' } else { $t })) }
  } catch { Log ('讀畫面失敗：' + $_.Exception.Message) }
  Start-Sleep -Milliseconds 500
}
Log ('看完 ' + $WatchSec + ' 秒，共 ' + $seen.Count + ' 個元件。沒有按申請、沒有填任何欄位。')
