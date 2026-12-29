param(
  [ValidateSet('Check', 'Fill', 'Suggest', 'Geo')]
  [string]$Mode = 'Check',  # Check＝只看不點；Fill＝一列一列選好（不存檔）；Suggest／Geo＝離線測試用
  [int]$Max = 0,            # Fill：最多選幾列（0＝全部）；train-item-one.bat 用 1
  [string]$Text = '',       # Suggest：要比對的手術名稱，多個用 || 隔開
  [string]$TsvPath = '',    # Suggest：改讀這個 Tab 分隔檔（格式和「匯出資料」的 Excel 一樣），列出每列的建議
  [string]$Lines = '',      # Geo：表格每條橫線的顏色（16 進位，逗號隔開）
  [int]$GeoRows = 0,        # Geo：匯出的列數
  [string]$RulesPath,
  [string]$MinePath       # 你在選單改過的對照（只有手術名稱和項目，存在這台電腦）
)
<#
  train-item.ps1 — 手術病摘資料查詢（ipo221）自動選「手術訓練項目」
  ------------------------------------------------------------------
  ipo221 的表格是外部讀不到字的元件（2026-12-29 院內實測），所以：
    ① 你按「查詢」、再按「匯出資料」（開出 Excel，留著不要關），然後點表格的「第一列」
    ② 工具從那份 Excel 讀每一列的手術名稱（只讀，不存檔），照 train-item-rules.txt 找出該選的訓練項目
    ③ 看表格畫面：選起來（藍色）的那一列要是第一列、表格列數要和 Excel 一樣，不然就停
    ④ Fill：一列一列點 → 確認藍色的正是那一列 → Step1 選「泌尿科」→ Step2 選對照的項目 → 讀回核對
    ⑤ 全部選完就停，「批次存檔」由你看過後自己按
  安全：
    - 不按任何按鈕（查詢、批次存檔、匯出資料、離開都不按），只點表格的列和選兩個下拉選單。
    - 不讀 HIS 程式的記憶體；表格只看畫面顏色。點了不是那一列、讀回不對、跳出沒看過的視窗、螢幕鎖定就停。
    - 不存帳密；畫面和紀錄不顯示姓名、病歷號（只顯示列號、手術名稱、大項細項，8 碼以上數字遮成 #）。
#>
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $RulesPath) { $RulesPath = Join-Path $Root 'train-item-rules.txt' }
$OutDir = Join-Path $Root 'out'
if (-not $MinePath) { $MinePath = Join-Path $Root 'train-item-mine.txt' }

# ---------- 對照表 ----------
function Load-Rules([string]$p) {
  $r = @{ Step1 = '泌尿科'; Items = @(); Names = @() }
  foreach ($line in Get-Content -LiteralPath $p -Encoding UTF8) {
    $t = $line.Trim(); if ($t -eq '' -or $t.StartsWith('#')) { continue }
    $kv = $t -split '=', 2; if ($kv.Count -ne 2) { continue }
    $k = $kv[0].Trim(); $v = $kv[1].Trim()
    if ($k -eq 'Step1') { $r.Step1 = $v; continue }
    if ($k -eq '項目') { $r.Names = @($v -split '\|' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' }); continue }
    if ($k -notmatch '^\d+-\d+$') { continue }
    $kws = @($v -split '\|' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
    $r.Items += , @{ Code = $k; Kws = $kws }
  }
  $r
}
# 你在選單選過的：手術名稱（去空白、不分大小寫）→ 項目代碼；空字串＝你選了「不選」
function Mine-Key([string]$n) { (Norm $n).ToLowerInvariant() }
function Load-Mine([string]$p) {
  $m = @{}
  if (Test-Path -LiteralPath $p) { foreach ($line in Get-Content -LiteralPath $p -Encoding UTF8) { $kv = $line -split "`t", 2; if ($kv.Count -eq 2 -and $kv[0] -match '^(\d+-\d+|-)$') { $m[(Mine-Key $kv[1])] = $(if ($kv[0] -eq '-') { '' } else { $kv[0] }) } } }
  $m
}
function Save-Mine([string]$p, $m, $names) {
  $old = @(); if (Test-Path -LiteralPath $p) { $old = @(Get-Content -LiteralPath $p -Encoding UTF8) }
  $keep = @($old | Where-Object { $kv = $_ -split "`t", 2; -not ($kv.Count -eq 2 -and $names.ContainsKey((Mine-Key $kv[1]))) })
  $add = @($names.Keys | ForEach-Object { $(if ($names[$_].Code) { $names[$_].Code } else { '-' }) + "`t" + $names[$_].Name })
  [IO.File]::WriteAllLines($p, [string[]]($keep + $add), (New-Object Text.UTF8Encoding($true)))
}
function Suggest($rules, [string]$name) {
  $script:hitKw = ''
  $k = Mine-Key $name
  if ($script:Mine -and $script:Mine.ContainsKey($k)) { $script:hitKw = '上次你選的'; return $script:Mine[$k] }
  foreach ($it in $rules.Items) {
    foreach ($kw in $it.Kws) { $m = [regex]::Match($name, $kw, 'IgnoreCase'); if ($m.Success) { $script:hitKw = $m.Value; return $it.Code } }
  }
  ''
}
function Norm($s) { ([string]$s -replace '\s', '') }
$Rules = Load-Rules $RulesPath
$Mine = Load-Mine $MinePath
# ---------- 本人帳號的術式對照（科務網站，下載 ZIP 時附的 train-item-key.ini）；連不上就先用這台電腦記的 ----------
function Cloud-Cfg {
  $p = Join-Path $Root 'train-item-key.ini'; if (-not (Test-Path -LiteralPath $p)) { return $null }
  $c = @{}; foreach ($line in Get-Content -LiteralPath $p -Encoding UTF8) { $kv = $line -split '=', 2; if ($kv.Count -eq 2 -and -not $line.TrimStart().StartsWith('#')) { $c[$kv[0].Trim()] = $kv[1].Trim() } }
  if ($c.Key -and $c.Url -match '^https://script\.google\.com/') { return $c }; $null
}
function Cloud-Call($cfg, $body) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $body.token = ''; $body.key = $cfg.Key
  $json = $body | ConvertTo-Json -Compress -Depth 5
  Invoke-RestMethod -Uri $cfg.Url -Method Post -ContentType 'text/plain; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 20
}
$CloudMsg = ''; $Cloud = $null
if ($Mode -eq 'Check' -or $Mode -eq 'Fill') {
  $Cloud = Cloud-Cfg
  if (-not $Cloud) { $CloudMsg = '沒有對照金鑰（train-item-key.ini），選過的只記在這台電腦' }
  else {
    try {
      $r = Cloud-Call $Cloud @{ action = 'tiGet' }
      if ($r.ok) { $nc = 0; if ($r.value) { foreach ($pp in $r.value.PSObject.Properties) { $Mine[(Mine-Key $pp.Name)] = $(if ([string]$pp.Value -eq '-') { '' } else { [string]$pp.Value }); $nc++ } }; $CloudMsg = '讀到你帳號裡的術式對照 ' + $nc + ' 筆' }
      else { $CloudMsg = $(if ($r.err -eq 'auth') { '對照金鑰失效（請到院內小工具重新下載 ZIP），先用這台電腦記的' } else { '讀帳號對照失敗：' + $r.err }); $Cloud = $null }
    } catch { $CloudMsg = '連不到科務網站，先用這台電腦記的'; $Cloud = $null }
  }
}

# ---------- 匯出的表格 → 每一列的手術名稱、大項、細項 ----------
# $cell＝{ param($r,$c) 回傳文字 }（從 0 算）；找有「手術名稱」的欄名列，往下讀到空白列
function Export-Rows([scriptblock]$cell, [int]$nr, [int]$nc) {
  $hdr = -1; $col = @{}
  for ($i = 0; $i -lt [Math]::Min($nr, 10) -and $hdr -lt 0; $i++) {
    for ($j = 0; $j -lt $nc; $j++) { if ((Norm (& $cell $i $j)) -eq '手術名稱') { $hdr = $i } }
  }
  if ($hdr -lt 0) { return $null }
  for ($j = 0; $j -lt $nc; $j++) { $h = Norm (& $cell $hdr $j); if ($h -and -not $col.ContainsKey($h)) { $col[$h] = $j } }
  $out = @()
  for ($i = $hdr + 1; $i -lt $nr; $i++) {
    $any = $false; for ($j = 0; $j -lt [Math]::Min($nc, 5); $j++) { if ((Norm (& $cell $i $j)) -ne '') { $any = $true } }
    if (-not $any) { break }
    $g = { param($n) if ($col.ContainsKey($n)) { ([string](& $cell $i $col[$n])).Trim() } else { '' } }
    $out += , @{ Name = (& $g '手術名稱'); Big = (& $g '大項'); Small = (& $g '細項') }
  }
  , $out
}

# ---------- 表格畫面 → 列的位置 ----------
# $lc＝表格每條橫線最多的顏色（0xRRGGBB）。回傳 @{ Ok; Why; Top; H; Pitch; Sel }
function Rgb([int]$c) { , @((($c -shr 16) -band 255), (($c -shr 8) -band 255), ($c -band 255)) }
function Is-Blue([int]$c) { $x = Rgb $c; ($x[2] -ge 150 -and $x[0] -le 130 -and ($x[2] - $x[0]) -ge 70) }
function Is-Gray([int]$c) { $x = Rgb $c; ([Math]::Max([Math]::Abs($x[0] - $x[1]), [Math]::Abs($x[1] - $x[2])) -le 12 -and $x[0] -le 225) }
function Is-Light([int]$c) { $x = Rgb $c; ([Math]::Min([Math]::Min($x[0], $x[1]), $x[2]) -ge 200) }
function Blue-Bands([int[]]$lc) {
  $b = @(); $s = -1
  for ($y = 0; $y -le $lc.Count; $y++) {
    $on = ($y -lt $lc.Count) -and (Is-Blue $lc[$y])
    if ($on -and $s -lt 0) { $s = $y } elseif (-not $on -and $s -ge 0) { if ($y - $s -ge 6) { $b += , @($s, ($y - 1)) }; $s = -1 }
  }
  , $b
}
function Geometry([int[]]$lc, [int]$n) {
  $r = @{ Ok = $false; Why = '' }
  $bands = Blue-Bands $lc
  if ($bands.Count -ne 1) { $r.Why = '表格上選起來（藍色）的列有 ' + $bands.Count + ' 條，要剛好 1 條（請先點表格的第一列）'; return $r }
  $top = $bands[0][0]; $h = $bands[0][1] - $bands[0][0] + 1
  if ($n -lt 1) { $r.Why = '匯出的 Excel 沒有資料列'; return $r }
  # 表格下面沒有資料的空白區：藍色以下「同一種灰色連續最長」的那一段（資料列裡的淺灰格 E0E0E0 不算，2026-12-29 院內實測）
  $end = -1; $best = 0; $s0 = -1
  for ($y = $bands[0][1] + 1; $y -le $lc.Count; $y++) {
    if ($y -lt $lc.Count -and $s0 -ge 0 -and $lc[$y] -eq $lc[$s0]) { continue }
    if ($s0 -ge 0 -and ($y - $s0) -gt $best -and (Is-Gray $lc[$s0])) { $best = $y - $s0; $end = $s0 }
    $s0 = $y
  }
  if ($end -lt 0 -or $best -lt 12) { $r.Why = '表格下面沒有空白的灰色區（列太多塞滿了表格？請一次查少一點天數，或把視窗拉高）'; return $r }
  # 列距：藍色那列的頂端到下一列的頂端（下一列＝藍色以下第一段連續 3 條以上同色、不是藍色的線；格線只有 1～2 條）
  $pitch = $end - $top
  for ($y = $bands[0][1] + 1; $y + 2 -lt $end; $y++) { if ($lc[$y] -eq $lc[$y + 1] -and $lc[$y] -eq $lc[$y + 2] -and -not (Is-Blue $lc[$y])) { $pitch = $y - $top; break } }
  $cnt = ($end - $top) / $pitch
  if ($pitch -lt $h -or $pitch -gt $h + 4 -or [Math]::Abs($cnt - $n) -gt 0.3) {
    $r.Why = '從藍色那列往下看到約 ' + [Math]::Round($cnt, 1) + ' 列，但 Excel 有 ' + $n + ' 列：藍色的不是第一列，或 Excel 和畫面不是同一次查詢'; return $r
  }
  $r.Ok = $true; $r.Top = $top; $r.H = $h; $r.Pitch = $pitch; $r.End = $end
  $r
}
# 除錯用：顏色一段一段（第幾條線到第幾條線是什麼顏色），只有顏色沒有字
function Runs([int[]]$lc) {
  $o = @(); $s = 0
  for ($y = 1; $y -le $lc.Count; $y++) { if ($y -eq $lc.Count -or $lc[$y] -ne $lc[$s]) { if ($y - $s -ge 2) { $o += ('' + $s + '-' + ($y - 1) + ':' + $lc[$s].ToString('X6')) }; $s = $y } }
  ($o | Select-Object -First 40) -join ' '
}
# 現在藍色的是第幾列（從 0 算）；不是剛好一條、位置對不上整數列就回 -1
function Sel-Row([int[]]$lc, $geo) {
  $bands = Blue-Bands $lc
  if ($bands.Count -ne 1) { return -1 }
  $k = ($bands[0][0] - $geo.Top) / $geo.Pitch; $i = [Math]::Round($k)
  if ([Math]::Abs($bands[0][0] - ($geo.Top + $i * $geo.Pitch)) -gt 3) { return -1 }
  [int]$i
}

if ($Mode -eq 'Suggest') {
  if ($TsvPath) {
    $tsv = @(Get-Content -LiteralPath $TsvPath -Encoding UTF8 | ForEach-Object { , ($_ -split "`t") })
    $nc = 0; foreach ($t in $tsv) { $nc = [Math]::Max($nc, $t.Count) }
    $rows = Export-Rows { param($r, $c) if ($c -lt $tsv[$r].Count) { $tsv[$r][$c] } else { '' } } $tsv.Count $nc
    if ($null -eq $rows) { Write-Output 'ROWS none'; exit 0 }
    Write-Output ('ROWS ' + $rows.Count)
    foreach ($x in $rows) { Write-Output ('SUGGEST ' + $x.Name + ' => ' + (Suggest $Rules $x.Name) + ' | ' + $x.Small) }
  } else {
    foreach ($n in ($Text -split '\|\|')) { Write-Output ('SUGGEST ' + $n.Trim() + ' => ' + (Suggest $Rules $n.Trim())) }
  }
  exit 0
}
if ($Mode -eq 'Geo') {
  $lc = [int[]]@($Lines -split ',' | ForEach-Object { [Convert]::ToInt32($_.Trim(), 16) })
  $g = Geometry $lc $GeoRows
  if ($g.Ok) { Write-Output ('GEO ok top=' + $g.Top + ' h=' + $g.H + ' pitch=' + $g.Pitch + ' sel=' + (Sel-Row $lc $g)) } else { Write-Output ('GEO fail ' + $g.Why) }
  exit 0
}

# ---------- Windows 視窗操作 ----------
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class TiWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsChild(IntPtr p, IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, int m, IntPtr w, IntPtr l, int f, int t, out IntPtr r);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(int f, bool inh, int acc);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleBitmap(IntPtr dc, int w, int h);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, int rop);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [StructLayout(LayoutKind.Sequential)] public struct BMIH { public uint Size; public int Width, Height; public ushort Planes, BitCount; public uint Compression, SizeImage; public int XPels, YPels; public uint ClrUsed, ClrImportant; }
  [DllImport("gdi32.dll")] static extern int GetDIBits(IntPtr dc, IntPtr bmp, uint start, uint lines, [Out] int[] bits, ref BMIH bi, uint usage);
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint id, ref Guid iid, [MarshalAs(UnmanagedType.IDispatch)] out object o);

  public static string Text(IntPtr h) { StringBuilder sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
  public static string Class(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetClassName(h, sb, 256); return sb.ToString(); }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static IntPtr[] Tops() { List<IntPtr> l = new List<IntPtr>(); EnumWindows(delegate(IntPtr h, IntPtr x) { if (IsWindowVisible(h)) l.Add(h); return true; }, IntPtr.Zero); return l.ToArray(); }
  public static IntPtr[] Kids(IntPtr p) { List<IntPtr> l = new List<IntPtr>(); EnumChildWindows(p, delegate(IntPtr h, IntPtr x) { l.Add(h); return true; }, IntPtr.Zero); return l.ToArray(); }
  public static int[] Rect(IntPtr h) { RECT r; GetWindowRect(h, out r); return new int[] { r.Left, r.Top, r.Right, r.Bottom }; }
  public static bool Locked() { IntPtr d = OpenInputDesktop(0, false, 0x0100); if (d == IntPtr.Zero) return true; CloseDesktop(d); return false; }
  public static bool Responsive(IntPtr h) { IntPtr r; return SendMessageTimeout(h, 0, IntPtr.Zero, IntPtr.Zero, 2, 3000, out r) != IntPtr.Zero; }

  // 回傳值只取低 32 位元：還沒選時是 -1（CB_ERR），32 位元的 HIS 傳回來是 0xFFFFFFFF，直接轉 int 會溢位（2026-12-29 院內實測）
  public static int R(IntPtr v) { return unchecked((int)v.ToInt64()); }
  // 下拉選單（VB6 ComboBox）：讀選項、目前選哪個；選擇＝CB_SETCURSEL＋通知父視窗 CBN_SELCHANGE（觸發 VB6 的 Click，和用滑鼠選一樣）
  public static string[] ComboItems(IntPtr h) {
    int cnt = R(SendMessage(h, 0x146, IntPtr.Zero, IntPtr.Zero));
    List<string> l = new List<string>();
    for (int k = 0; k < cnt; k++) {
      int len = R(SendMessage(h, 0x149, (IntPtr)k, IntPtr.Zero));
      StringBuilder sb = new StringBuilder(Math.Max(16, len * 2 + 4));
      SendMessage(h, 0x148, (IntPtr)k, sb); l.Add(sb.ToString());
    }
    return l.ToArray();
  }
  public static int ComboSel(IntPtr h) { return R(SendMessage(h, 0x147, IntPtr.Zero, IntPtr.Zero)); }
  public static void SelectCombo(IntPtr h, int idx) {
    SendMessage(h, 0x14E, (IntPtr)idx, IntPtr.Zero);
    IntPtr p = GetParent(h); int id = GetDlgCtrlID(h);
    SendMessage(p, 0x0111, (IntPtr)((1 << 16) | (id & 0xFFFF)), h);
  }

  // 表格畫面：每一條橫線最多的顏色（0xRRGGBB），只看顏色、不認字
  public static int[] LineColors(IntPtr h) {
    RECT r; GetWindowRect(h, out r); int w = r.Right - r.Left, ht = r.Bottom - r.Top;
    int[] o = new int[Math.Max(0, ht)];
    if (w < 40 || ht < 10) return o;
    // 從螢幕複製表格那一塊（GDI BitBlt），只看顏色
    IntPtr scr = GetDC(IntPtr.Zero), mem = CreateCompatibleDC(scr), bmp = CreateCompatibleBitmap(scr, w, ht);
    int[] px = new int[w * ht];
    try {
      IntPtr old = SelectObject(mem, bmp);
      BitBlt(mem, 0, 0, w, ht, scr, r.Left, r.Top, 0x00CC0020 | 0x40000000);
      SelectObject(mem, old);
      BMIH bi = new BMIH(); bi.Size = 40; bi.Width = w; bi.Height = -ht; bi.Planes = 1; bi.BitCount = 32;
      GetDIBits(mem, bmp, 0, (uint)ht, px, ref bi, 0);
    } finally { DeleteObject(bmp); DeleteDC(mem); ReleaseDC(IntPtr.Zero, scr); }
    for (int y = 0; y < ht; y++) {
      Dictionary<int, int> cnt = new Dictionary<int, int>(); int best = 0, bc = -1;
      for (int x = 4; x < w - 24; x += 2) { int c = px[y * w + x] & 0xFFFFFF; int v; cnt.TryGetValue(c, out v); v++; cnt[c] = v; if (v > bc) { bc = v; best = c; } }
      o[y] = best;
    }
    return o;
  }
  // 表格上 (x,y)（表格左上角算起）底下的視窗；要是表格自己或它裡面的才算
  public static IntPtr At(IntPtr grid, int x, int y, out int cx, out int cy) {
    RECT r; GetWindowRect(grid, out r); POINT p; p.X = r.Left + x; p.Y = r.Top + y;
    IntPtr w = WindowFromPoint(p); cx = -1; cy = -1;
    if (w != grid && !IsChild(grid, w)) return IntPtr.Zero;
    ScreenToClient(w, ref p); cx = p.X; cy = p.Y; return w;
  }
  // 用滑鼠訊息點一下（和你用滑鼠點那一列一樣，不移動你的滑鼠）
  public static void ClickClient(IntPtr h, int x, int y) {
    IntPtr lp = (IntPtr)(((y & 0xFFFF) << 16) | (x & 0xFFFF));
    PostMessage(h, 0x0201, (IntPtr)1, lp); PostMessage(h, 0x0202, IntPtr.Zero, lp);
  }
  // Excel 主視窗（XLMAIN）→ Excel.Window 物件（只讀活頁簿）
  public static object ExcelWin(IntPtr xlmain) {
    IntPtr desk = FindWindowEx(xlmain, IntPtr.Zero, "XLDESK", null); if (desk == IntPtr.Zero) return null;
    IntPtr w = FindWindowEx(desk, IntPtr.Zero, "EXCEL7", null); if (w == IntPtr.Zero) return null;
    Guid g = new Guid("00020400-0000-0000-C000-000000000046"); object o;
    return AccessibleObjectFromWindow(w, 0xFFFFFFF0, ref g, out o) == 0 ? o : null;
  }
  public static object Uno() { try { Type t = Type.GetTypeFromProgID("com.sun.star.ServiceManager"); return t == null ? null : Activator.CreateInstance(t); } catch { return null; } }
}
"@

# ---------- 共用 ----------
$Log = New-Object Collections.ArrayList
function Say([string]$m, [string]$color = '') {
  [void]$Log.Add($m)
  if ($color) { Write-Host $m -ForegroundColor $color } else { Write-Host $m }
}
function Mask([string]$s, [int]$len = 60) { $t = [regex]::Replace([string]$s, '\d{8,}', { param($x) '#' * $x.Value.Length }); if ($t.Length -gt $len) { $t = $t.Substring(0, $len) + '…' }; $t }
function Save-Log {
  try {
    if (-not (Test-Path -LiteralPath $OutDir)) { [void](New-Item -ItemType Directory -Path $OutDir) }
    $f = Join-Path $OutDir ('train-item-' + $Mode.ToLower() + '.txt')
    [IO.File]::WriteAllLines($f, [string[]]$Log, (New-Object Text.UTF8Encoding($true)))
    Write-Host ('紀錄：' + $f) -ForegroundColor DarkGray
  } catch { }
}
function Stop-Run([string]$why) { Say ('停止：' + $why) 'Red'; Save-Log; exit 3 }
# 去掉標題裡「登入者」以後的部分（不印出帳號）
function Short([string]$t) { $t = [string]$t; $i = $t.IndexOf('登入者'); if ($i -ge 0) { $t = $t.Substring(0, $i) }; Mask $t.Trim() }

# ipo221 視窗：標題含 ipo221 的頂層視窗，或包在主程式裡的子視窗（MDI）；不算 VB6 背後看不見的 ThunderRT6Main
function Find-Main {
  $rx = '(?i)ipo\s*221'
  $c = New-Object Collections.ArrayList
  foreach ($t in [TiWin]::Tops()) {
    if ([TiWin]::Text($t) -match $rx) { [void]$c.Add($t); continue }
    foreach ($k in [TiWin]::Kids($t)) { if ([TiWin]::IsWindowVisible($k) -and [TiWin]::Text($k) -match $rx -and [TiWin]::Class($k) -match '^ThunderRT6Form') { [void]$c.Add($k) } }
  }
  $c = @($c | Where-Object { [TiWin]::Class($_) -notmatch '^(ThunderRT6Main|#32770)$' })
  $script:mainSeen = $c
  if ($c.Count -le 1) { if ($c.Count) { return $c[0] }; return [IntPtr]::Zero }
  $f = @($c | Where-Object { [TiWin]::Class($_) -match '^ThunderRT6Form' })
  if ($f.Count -eq 1) { return $f[0] }
  [IntPtr]::Zero
}
function Show-Near {
  $n = 0
  foreach ($t in [TiWin]::Tops()) {
    $ti = [TiWin]::Text($t); $cl = [TiWin]::Class($t)
    if ($cl -match '(?i)^Thunder|RAIL|Citrix|Transparent' -or $ti -match '(?i)手術|ipo|病摘|查詢|221|HIS') { Say ('  ' + $cl + '　' + (Short $ti)); $n++ }
    if ($n -ge 20) { break }
  }
  Say ('  （共 ' + @([TiWin]::Tops()).Count + ' 個看得到的視窗）')
}
# 表格：最大的那個不是框架、按鈕、下拉、文字框的元件（2026-12-29 院內是 ATL:xxxxxxxx）
function Find-Grid([IntPtr]$main) {
  $best = [IntPtr]::Zero; $area = 0
  foreach ($k in [TiWin]::Kids($main)) {
    if (-not [TiWin]::IsWindowVisible($k)) { continue }
    if ([TiWin]::Class($k) -match '(?i)Frame|Form|Picture|Button|Combo|Edit|Text|Label|Static|DTPicker|Scroll') { continue }
    $r = [TiWin]::Rect($k); $a = ($r[2] - $r[0]) * ($r[3] - $r[1])
    if ($a -gt $area) { $area = $a; $best = $k }
  }
  $best
}
# 下方「手術訓練項目」的兩個下拉選單：表格下面、看得到的 ComboBox，由左到右＝Step1、Step2
function Find-Steps([IntPtr]$main, [IntPtr]$grid) {
  $gb = ([TiWin]::Rect($grid))[3]
  $cs = @([TiWin]::Kids($main) | Where-Object { [TiWin]::IsWindowVisible($_) -and [TiWin]::Class($_) -match '(?i)Combo' -and ([TiWin]::Rect($_))[1] -ge $gb } | Sort-Object { ([TiWin]::Rect($_))[0] })
  , $cs
}
function Others([uint32]$procId, $known) {
  @([TiWin]::Tops() | Where-Object { [TiWin]::Pid($_) -eq $procId -and -not $known.ContainsKey([string]$_) -and [TiWin]::Class($_) -notmatch '^ThunderRT6Main$' })
}
function Combo-Text([IntPtr]$c) { $i = [TiWin]::ComboSel($c); if ($i -lt 0) { return '' }; $its = [TiWin]::ComboItems($c); if ($i -lt $its.Count) { return $its[$i] }; '' }
function Code-Rx([string]$code) { '^\s*' + [regex]::Escape($code) + '(\s|$)' }

# 開著的「匯出資料」：Excel（或 OpenOffice Calc）裡第一格含「手術病摘資料」的那一份；有好幾份就停
function Read-Export {
  $found = @()
  foreach ($t in [TiWin]::Tops()) {
    if ([TiWin]::Class($t) -ne 'XLMAIN') { continue }
    try {
      $xw = [TiWin]::ExcelWin($t); if (-not $xw) { continue }
      foreach ($wb in $xw.Application.Workbooks) {
        foreach ($ws in $wb.Worksheets) {
          $v = $ws.UsedRange.Value2
          if ($null -eq $v -or -not ($v -is [Array]) -or $v.Rank -ne 2) { continue }
          if ([string]$v[$v.GetLowerBound(0), $v.GetLowerBound(1)] -notmatch '手術病摘') { continue }
          $r0 = $v.GetLowerBound(0); $c0 = $v.GetLowerBound(1)
          $rows = Export-Rows { param($r, $c) [string]$v[($r0 + $r), ($c0 + $c)] } ($v.GetUpperBound(0) - $r0 + 1) ($v.GetUpperBound(1) - $c0 + 1)
          if ($null -ne $rows) { $found += , @{ From = 'Excel'; Rows = $rows } }
        }
      }
    } catch { }
  }
  if (-not $found.Count) {
    try {
      $sm = [TiWin]::Uno()
      if ($null -ne $sm) {
        $en = $sm.createInstance('com.sun.star.frame.Desktop').getComponents().createEnumeration()
        while ($en.hasMoreElements()) {
          $doc = $en.nextElement()
          try {
            $sh = $doc.getSheets().getByIndex(0)
            if ([string]$sh.getCellByPosition(0, 0).getString() -notmatch '手術病摘') { continue }
            $rows = Export-Rows { param($r, $c) [string]$sh.getCellByPosition($c, $r).getString() } 400 14
            if ($null -ne $rows) { $found += , @{ From = 'OpenOffice'; Rows = $rows } }
          } catch { }
        }
      }
    } catch { }
  }
  , $found
}
# 把 ipo221 叫到最前面，確定表格沒被蓋住，再看畫面
function Grid-Lines([IntPtr]$main, [IntPtr]$grid) {
  if ([TiWin]::IsIconic($main)) { [void][TiWin]::ShowWindow($main, 9) }
  [void][TiWin]::SetForegroundWindow($main); Start-Sleep -Milliseconds 400
  $r = [TiWin]::Rect($grid); $cx = 0; $cy = 0
  if ([TiWin]::At($grid, [int](($r[2] - $r[0]) / 2), [int](($r[3] - $r[1]) / 2), [ref]$cx, [ref]$cy) -eq [IntPtr]::Zero) { Stop-Run '表格被別的視窗蓋住了（請把 ipo221 移到最前面、Excel 移開，再跑一次）' }
  , [TiWin]::LineColors($grid)
}

# ---------- 找畫面 ----------
Say ('手術訓練項目小幫手　' + (Get-Date -Format 'yyyy/MM/dd HH:mm') + '　模式：' + $Mode)
if ($CloudMsg) { Say $CloudMsg 'DarkGray' }
if ([TiWin]::Locked()) { Stop-Run '螢幕鎖定中' }
# 按「匯出資料」會先跳「請記得先將手術訓練項目批次存檔後再轉檔喔！」（只有確定）；開著就停，不幫你按
$dlg = @([TiWin]::Tops() | Where-Object { [TiWin]::Class($_) -eq '#32770' -and ([TiWin]::Text($_) -match '(?i)ipo\s*221|手術|病摘' -or @([TiWin]::Kids($_) | Where-Object { [TiWin]::Text($_) -match '批次存檔|轉檔' }).Count) })
if ($dlg.Count) { Stop-Run '有一個提醒視窗還開著（「請記得先將手術訓練項目批次存檔後再轉檔」之類），請先自己按「確定」再跑' }
$main = Find-Main
if ($main -eq [IntPtr]::Zero) {
  if ($script:mainSeen.Count -gt 1) {
    Say ('標題含 ipo221 的視窗有 ' + $script:mainSeen.Count + ' 個：') 'Yellow'
    foreach ($h in $script:mainSeen) { Say ('  ' + [TiWin]::Class($h) + '　' + (Short ([TiWin]::Text($h)))) }
    Stop-Run 'ipo221 開了不只一個，請只留一個再跑；或把上面這段貼給 Claude'
  }
  Say '看得到的相近視窗：' 'Yellow'
  Show-Near
  Stop-Run '找不到標題含 ipo221 的視窗（要先打開並按「查詢」）。請把上面這段貼給 Claude'
}
Say ('視窗：' + (Short ([TiWin]::Text($main))) + '（' + [TiWin]::Class($main) + '）')
$procId = [TiWin]::Pid($main)
# 螢幕縮放不是 100% 時，畫面的位置和點的位置會對不上：先比較開了「高 DPI」前後的視窗大小
$before = [TiWin]::Rect($main) -join ','; [void][TiWin]::SetProcessDPIAware()
if (([TiWin]::Rect($main) -join ',') -ne $before) { Stop-Run 'Windows 的螢幕縮放不是 100%（設定 › 顯示器 › 縮放），請改成 100% 再跑' }
$grid = Find-Grid $main
if ($grid -eq [IntPtr]::Zero) { Stop-Run '找不到表格' }
$gr = [TiWin]::Rect($grid)
Say ('表格：' + [TiWin]::Class($grid) + '　' + ($gr -join ','))
$steps = Find-Steps $main $grid
if ($steps.Count -lt 2) { Stop-Run ('表格下面找到 ' + $steps.Count + ' 個下拉選單，要有 Step1、Step2 兩個') }
$s1 = $steps[0]; $s2 = $steps[1]
$s1Items = @([TiWin]::ComboItems($s1))
$s1Idx = -1; for ($i = 0; $i -lt $s1Items.Count; $i++) { if ((Norm $s1Items[$i]) -match [regex]::Escape($Rules.Step1)) { $s1Idx = $i; break } }
# 項目代碼的科別（9-5 → 9）在 Step1 的第幾個：Step1 選項開頭是科別號碼（例如「9 泌尿科」）
function Dept-Idx([string]$code) { $d = ($code -split '-')[0]; for ($k = 0; $k -lt $s1Items.Count; $k++) { if ($s1Items[$k] -match ('^\s*' + [regex]::Escape($d) + '(\s|$)')) { return $k } }; -1 }
Say ('Step1 選項 ' + $s1Items.Count + ' 個，「' + $Rules.Step1 + '」' + $(if ($s1Idx -ge 0) { '在第 ' + ($s1Idx + 1) + ' 個' } else { '找不到' }) + '；目前選：' + (Combo-Text $s1) + '　Step2 目前：' + (Combo-Text $s2))
if ($s1Idx -lt 0) { Stop-Run ('Step1 沒有含「' + $Rules.Step1 + '」的選項') }

# ---------- 匯出資料 → 每一列的建議 ----------
$ex = Read-Export
if ($ex.Count -eq 0) { Stop-Run '找不到「匯出資料」開的 Excel（按「查詢」後再按「匯出資料」，Excel 留著不要關）' }
if ($ex.Count -gt 1) { Stop-Run ('開著 ' + $ex.Count + ' 份「手術病摘資料」的 Excel，請只留這次匯出的那一份') }
$plan = @(); $i = 0
foreach ($x in $ex[0].Rows) {
  $code = Suggest $Rules $x.Name
  $done = ($x.Small -ne '')
  $why = $script:hitKw
  $plan += , @{ Row = $i; Name = $x.Name; Code = $code; Done = $done; Why = $why }
  $show = '第 ' + ($i + 1) + ' 列｜' + (Mask $x.Name 160) + '｜' + $(if ($done) { '已選過，跳過' } elseif ($code) { '→ ' + $code + $(if ($why -eq '上次你選的') { '（上次你選的）' } else { '（因為有「' + $why + '」）' }) } elseif ($why -eq '上次你選的') { '→ 上次你選不選' } else { '→ 沒有符合，留給你選' }) + '｜大項：' + (Mask $x.Big) + '　細項：' + (Mask $x.Small)
  Say $show $(if ($code -or $done) { '' } else { 'Yellow' })
  $i++
}
Say ('匯出資料（' + $ex[0].From + '）共 ' + $plan.Count + ' 列')

# ---------- 表格畫面：藍色的是第一列、列數一樣 ----------
$lc = Grid-Lines $main $grid
$geo = Geometry $lc $plan.Count
if (-not $geo.Ok) { Say ('表格顏色：' + (Runs $lc)) 'DarkGray'; Stop-Run ($geo.Why + '。點了還是不行就把上面整段貼給 Claude') }
Say ('表格畫面：每列高 ' + $geo.H + '，間距 ' + [Math]::Round($geo.Pitch, 1) + '，' + $plan.Count + ' 列和 Excel 一樣，藍色的是第 1 列') 'Green'

if ($Mode -eq 'Check') {
  Say '只看不點：什麼都沒選、沒按。確認上面的建議沒問題，再雙擊 train-item-one.bat 先選一列試試。' 'Green'
  Save-Log; exit 0
}

# ---------- Fill：先開對照選單讓你確認每台刀的項目 ----------
function Pick-Items($plan, $names) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $none = '（不選）'
  $f = New-Object Windows.Forms.Form
  $f.Text = '手術訓練項目：確認每台刀要選的項目（按「開始點選」後才會動 ipo221）'; $f.Width = 980; $f.Height = 460; $f.StartPosition = 'CenterScreen'; $f.TopMost = $true
  $g = New-Object Windows.Forms.DataGridView
  $g.Dock = 'Fill'; $g.AllowUserToAddRows = $false; $g.AllowUserToDeleteRows = $false; $g.RowHeadersVisible = $false; $g.AutoSizeColumnsMode = 'Fill'; $g.EditMode = 'EditOnEnter'; $g.SelectionMode = 'CellSelect'
  $c0 = New-Object Windows.Forms.DataGridViewTextBoxColumn; $c0.HeaderText = '列'; $c0.ReadOnly = $true; $c0.FillWeight = 6
  $c1 = New-Object Windows.Forms.DataGridViewTextBoxColumn; $c1.HeaderText = '手術名稱'; $c1.ReadOnly = $true; $c1.FillWeight = 64
  $c2 = New-Object Windows.Forms.DataGridViewComboBoxColumn; $c2.HeaderText = '訓練項目（點一下可以改，也能選別科）'; $c2.FillWeight = 30; $c2.FlatStyle = 'Flat'
  $c2.MaxDropDownItems = 30
  [void]$c2.Items.Add($none); foreach ($nm in $names) { [void]$c2.Items.Add($nm) }
  [void]$g.Columns.Add($c0); [void]$g.Columns.Add($c1); [void]$g.Columns.Add($c2)
  foreach ($p in $plan) {
    $val = $none
    if (-not $p.Done -and $p.Code) { $hit = @($names | Where-Object { $_ -match (Code-Rx $p.Code) }); if ($hit.Count) { $val = $hit[0] } }
    $k = $g.Rows.Add(@([string]($p.Row + 1), ($p.Name + $(if ($p.Done) { '　〔已選過，跳過〕' } else { '' })), $val))
    if ($p.Done) { $g.Rows[$k].ReadOnly = $true; $g.Rows[$k].DefaultCellStyle.ForeColor = [Drawing.Color]::Gray }
    elseif ($val -eq $none) { $g.Rows[$k].DefaultCellStyle.BackColor = [Drawing.Color]::LightYellow }
  }
  $bar = New-Object Windows.Forms.FlowLayoutPanel; $bar.Dock = 'Bottom'; $bar.Height = 44; $bar.FlowDirection = 'RightToLeft'
  $ok = New-Object Windows.Forms.Button; $ok.Text = '開始點選'; $ok.Width = 120; $ok.Height = 32; $ok.DialogResult = 'OK'
  $no = New-Object Windows.Forms.Button; $no.Text = '取消'; $no.Width = 90; $no.Height = 32; $no.DialogResult = 'Cancel'
  $tip = New-Object Windows.Forms.Label; $tip.Text = '黃色＝沒有對到，請選一下。選過的對照會記在這台電腦，下次同樣的手術自動帶入。批次存檔還是你自己按。'; $tip.AutoSize = $true; $tip.Padding = New-Object Windows.Forms.Padding(0, 10, 20, 0)
  $bar.Controls.AddRange(@($ok, $no, $tip)); $f.AcceptButton = $ok; $f.CancelButton = $no
  $f.Controls.Add($g); $f.Controls.Add($bar)
  if ($f.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { return $null }
  $g.EndEdit() | Out-Null
  $out = @()
  for ($i = 0; $i -lt $plan.Count; $i++) { $v = [string]$g.Rows[$i].Cells[2].Value; $out += $(if ($v -eq $none -or $v -eq '') { '' } else { ($v -split '\s+')[0] }) }
  , $out
}
# 各科的 Step2 項目：存在 train-item-lists.txt（只有科別和項目名稱）；沒有或 Step1 選項變了才重讀。
# 重讀＝Step1 逐一選每一科、讀 Step2 的選項，讀完把兩個下拉選單改回原本的樣子（還沒存檔，不會寫進紀錄）
$ListPath = Join-Path $Root 'train-item-lists.txt'
function Load-Lists {
  if (-not (Test-Path -LiteralPath $ListPath)) { return $null }
  $l = @(Get-Content -LiteralPath $ListPath -Encoding UTF8)
  if (-not $l.Count -or $l[0] -ne ('#Step1 ' + (($s1Items | ForEach-Object { Norm $_ }) -join '|'))) { return $null }
  , @($l | Select-Object -Skip 1 | Where-Object { $_ -match '^\d+-\d+\s' })
}
function Read-Lists {
  $o1 = [TiWin]::ComboSel($s1); $o2 = [TiWin]::ComboSel($s2); $all = @()
  for ($k = 0; $k -lt $s1Items.Count; $k++) {
    if ((Norm $s1Items[$k]) -eq '') { continue }
    [TiWin]::SelectCombo($s1, $k); Start-Sleep -Milliseconds 500
    if ([TiWin]::ComboSel($s1) -ne $k) { Say ('讀不到「' + (Norm $s1Items[$k]) + '」的項目') 'Yellow'; continue }
    $all += @([TiWin]::ComboItems($s2) | ForEach-Object { ([string]$_).Trim() } | Where-Object { $_ -match '^\d+-\d+\s' })
  }
  [TiWin]::SelectCombo($s1, $o1); Start-Sleep -Milliseconds 500; [TiWin]::SelectCombo($s2, $o2); Start-Sleep -Milliseconds 300
  try { [IO.File]::WriteAllLines($ListPath, [string[]](@('#Step1 ' + (($s1Items | ForEach-Object { Norm $_ }) -join '|')) + $all), (New-Object Text.UTF8Encoding($true))) } catch { }
  Say ('讀到 ' + $all.Count + ' 個訓練項目（各科），存在 ' + $ListPath) 'DarkGray'
  , $all
}
$names = Load-Lists
if ($null -eq $names -or -not $names.Count) { $names = Read-Lists }
if (-not $names.Count) { $names = $Rules.Names }
if (-not $names.Count) { Stop-Run '讀不到 Step2 的項目，train-item-rules.txt 也沒有「項目 = …」那一行' }
$picked = Pick-Items $plan $names
if ($null -eq $picked) { Stop-Run '你按了取消，什麼都沒點' }
$save = @{}
for ($i = 0; $i -lt $plan.Count; $i++) {
  if ($plan[$i].Done) { continue }
  $plan[$i].Code = $picked[$i]
  $save[(Mine-Key $plan[$i].Name)] = @{ Name = (($plan[$i].Name -replace "[`t`r`n]", ' ').Trim()); Code = $picked[$i] }
}
try { Save-Mine $MinePath $Mine $save; Say ('對照已記在 ' + $MinePath + '（只有手術名稱和項目）') 'DarkGray' } catch { Say ('對照沒記下來：' + $_.Exception.Message) 'Yellow' }
if ($Cloud -and $save.Count) {
  $set = @{}; foreach ($k in $save.Keys) { if ($save[$k].Name -notmatch '\d{8,}') { $set[$save[$k].Name] = $(if ($save[$k].Code) { $save[$k].Code } else { '-' }) } }
  try { $r = Cloud-Call $Cloud @{ action = 'tiSet'; set = $set }; if ($r.ok) { Say ('也存進你的帳號了（' + $set.Count + ' 筆）') 'DarkGray' } else { Say ('存進帳號失敗：' + $r.err + '（這台電腦有記）') 'Yellow' } } catch { Say '連不到科務網站，這次只記在這台電腦' 'Yellow' }
}

# ---------- Fill：一列一列選 ----------
$known = @{}; foreach ($t in [TiWin]::Tops()) { $known[[string]$t] = $true }
$n = 0; $todo = @($plan | Where-Object { $_.Code -and -not $_.Done })
if ($Max -gt 0 -and $todo.Count -gt $Max) { $todo = $todo[0..($Max - 1)] }
foreach ($p in $todo) {
  if ([TiWin]::Locked()) { Stop-Run '螢幕鎖定了' }
  if (-not [TiWin]::IsWindow($main) -or -not [TiWin]::Responsive($main)) { Stop-Run 'ipo221 視窗關掉或沒有回應' }
  if ((([TiWin]::Rect($grid)) -join ',') -ne ($gr -join ',')) { Stop-Run 'ipo221 視窗移動或改了大小，請不要動它，再跑一次' }
  $tag = '第 ' + ($p.Row + 1) + ' 列（' + (Mask $p.Name) + '）'
  # 點這一列（點在列的左邊、往下半列高的位置），再看藍色的是不是這一列
  $y = [int]($geo.Top + $p.Row * $geo.Pitch + $geo.H / 2); $cx = 0; $cy = 0
  $w = [TiWin]::At($grid, 12, $y, [ref]$cx, [ref]$cy)
  if ($w -eq [IntPtr]::Zero) { Stop-Run ($tag + '的位置被別的視窗蓋住') }
  [TiWin]::ClickClient($w, $cx, $cy); Start-Sleep -Milliseconds 700
  $sel = Sel-Row (Grid-Lines $main $grid) $geo
  if ($sel -ne $p.Row) { Stop-Run ($tag + '點了以後選起來的是' + $(if ($sel -lt 0) { '看不出哪一列' } else { '第 ' + ($sel + 1) + ' 列' }) + '，不是這一列') }
  # Step1
  $di = Dept-Idx $p.Code
  if ($di -lt 0) { Stop-Run ($tag + 'Step1 沒有「' + $p.Code + '」的科別') }
  if ([TiWin]::ComboSel($s1) -ne $di) { [TiWin]::SelectCombo($s1, $di); Start-Sleep -Milliseconds 600 }
  if ([TiWin]::ComboSel($s1) -ne $di) { Stop-Run ($tag + 'Step1 讀回不是「' + (Norm $s1Items[$di]) + '」') }
  # Step2
  $its = @([TiWin]::ComboItems($s2)); $j = -1
  for ($k = 0; $k -lt $its.Count; $k++) { if ($its[$k] -match (Code-Rx $p.Code)) { $j = $k; break } }
  if ($j -lt 0) { Stop-Run ($tag + 'Step2 沒有「' + $p.Code + '」這個選項（選項 ' + $its.Count + ' 個）') }
  [TiWin]::SelectCombo($s2, $j); Start-Sleep -Milliseconds 600
  $got = Combo-Text $s2
  if ($got -notmatch (Code-Rx $p.Code)) { Stop-Run ($tag + 'Step2 讀回是「' + $got + '」，和要選的不同') }
  $pop = Others $procId $known
  if ($pop.Count) { Stop-Run ('跳出沒看過的視窗「' + (Mask ([TiWin]::Text($pop[0]))) + '」，什麼都沒按，請自己看一下') }
  # 選完藍色還要在這一列
  if ((Sel-Row (Grid-Lines $main $grid) $geo) -ne $p.Row) { Stop-Run ($tag + '選完以後表格選起來的列變了，請自己看一下') }
  $n++
  Say ($tag + '：已選 ' + (Norm $got)) 'Green'
  Start-Sleep -Milliseconds 300
}
$skip = @($plan | Where-Object { -not $_.Code -and -not $_.Done }).Count
Say ('選好 ' + $n + ' 列' + $(if ($skip) { '，' + $skip + ' 列沒有符合的項目要你自己選' } else { '' }) + '。還沒存檔：請看過後自己按「批次存檔」；存完可以再按一次「匯出資料」看細項對不對。') 'Cyan'
Save-Log
