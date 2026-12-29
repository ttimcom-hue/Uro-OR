param(
  [ValidateSet('Check', 'Fill', 'Suggest')]
  [string]$Mode = 'Check',  # Check＝只看不點；Fill＝一列一列選好（不存檔）；Suggest＝只比對 -Text 的手術名稱（測試用）
  [int]$Max = 0,            # Fill：最多選幾列（0＝全部）；train-item-one.bat 用 1
  [string]$Text = '',       # Suggest：要比對的手術名稱，多個用 || 隔開
  [string]$RulesPath
)
<#
  train-item.ps1 — 手術病摘資料查詢（ipo221）自動選「手術訓練項目」
  ------------------------------------------------------------------
  在你自己已登入、已按「查詢」的 ipo221 畫面：
    ① 讀表格每一列的「手術名稱」，照 train-item-rules.txt 找出該選的訓練項目
    ② Fill 時一列一列：點那一列 → Step1 選「泌尿科」→ Step2 選對照到的項目 → 讀回核對
    ③ 全部選完就停，「批次存檔」由你看過後自己按
  安全：
    - 不按任何按鈕（查詢、批次存檔、匯出資料、離開都不按），只點表格的列和選兩個下拉選單。
    - 讀回不對、跳出沒看過的視窗、列數變了、螢幕鎖定就停，不再動。
    - 不存帳密、不登入；畫面和紀錄不顯示姓名、病歷號（只顯示列號和手術名稱，8 碼以上數字遮成 #）。
#>
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $RulesPath) { $RulesPath = Join-Path $Root 'train-item-rules.txt' }
$OutDir = Join-Path $Root 'out'

# ---------- 對照表 ----------
function Load-Rules([string]$p) {
  $r = @{ Step1 = '泌尿科'; Items = @() }
  foreach ($line in Get-Content -LiteralPath $p -Encoding UTF8) {
    $t = $line.Trim(); if ($t -eq '' -or $t.StartsWith('#')) { continue }
    $kv = $t -split '=', 2; if ($kv.Count -ne 2) { continue }
    $k = $kv[0].Trim(); $v = $kv[1].Trim()
    if ($k -eq 'Step1') { $r.Step1 = $v; continue }
    if ($k -notmatch '^\d+-\d+$') { continue }
    $kws = @($v -split '\|' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
    $r.Items += , @{ Code = $k; Kws = $kws }
  }
  $r
}
function Suggest($rules, [string]$name) {
  foreach ($it in $rules.Items) {
    foreach ($kw in $it.Kws) { if ([regex]::IsMatch($name, $kw, 'IgnoreCase')) { return $it.Code } }
  }
  ''
}
$Rules = Load-Rules $RulesPath

if ($Mode -eq 'Suggest') {
  foreach ($n in ($Text -split '\|\|')) { Write-Output ('SUGGEST ' + $n.Trim() + ' => ' + (Suggest $Rules $n.Trim())) }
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
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, int m, IntPtr w, IntPtr l, int f, int t, out IntPtr r);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(int f, bool inh, int acc);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int acc, bool inh, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualAllocEx(IntPtr p, IntPtr a, int size, int type, int prot);
  [DllImport("kernel32.dll")] static extern bool VirtualFreeEx(IntPtr p, IntPtr a, int size, int type);
  [DllImport("kernel32.dll")] static extern bool WriteProcessMemory(IntPtr p, IntPtr a, byte[] b, int n, out IntPtr w);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr p, IntPtr a, byte[] b, int n, out IntPtr r);
  [DllImport("kernel32.dll")] static extern bool IsWow64Process(IntPtr p, out bool w);

  public static string Text(IntPtr h) { StringBuilder sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
  public static string Class(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetClassName(h, sb, 256); return sb.ToString(); }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static IntPtr[] Tops() { List<IntPtr> l = new List<IntPtr>(); EnumWindows(delegate(IntPtr h, IntPtr x) { if (IsWindowVisible(h)) l.Add(h); return true; }, IntPtr.Zero); return l.ToArray(); }
  public static IntPtr[] Kids(IntPtr p) { List<IntPtr> l = new List<IntPtr>(); EnumChildWindows(p, delegate(IntPtr h, IntPtr x) { l.Add(h); return true; }, IntPtr.Zero); return l.ToArray(); }
  public static int[] Rect(IntPtr h) { RECT r; GetWindowRect(h, out r); return new int[] { r.Left, r.Top, r.Right, r.Bottom }; }
  public static bool Locked() { IntPtr d = OpenInputDesktop(0, false, 0x0100); if (d == IntPtr.Zero) return true; CloseDesktop(d); return false; }
  public static bool Responsive(IntPtr h) { IntPtr r; return SendMessageTimeout(h, 0, IntPtr.Zero, IntPtr.Zero, 2, 3000, out r) != IntPtr.Zero; }

  // 下拉選單（VB6 ComboBox）：讀選項、目前選哪個；選擇＝CB_SETCURSEL＋通知父視窗 CBN_SELCHANGE（觸發 VB6 的 Click，和用滑鼠選一樣）
  public static string[] ComboItems(IntPtr h) {
    int cnt = (int)SendMessage(h, 0x146, IntPtr.Zero, IntPtr.Zero);
    List<string> l = new List<string>();
    for (int k = 0; k < cnt; k++) {
      int len = (int)SendMessage(h, 0x149, (IntPtr)k, IntPtr.Zero);
      StringBuilder sb = new StringBuilder(Math.Max(16, len * 2 + 4));
      SendMessage(h, 0x148, (IntPtr)k, sb); l.Add(sb.ToString());
    }
    return l.ToArray();
  }
  public static int ComboSel(IntPtr h) { return (int)SendMessage(h, 0x147, IntPtr.Zero, IntPtr.Zero); }
  public static void SelectCombo(IntPtr h, int idx) {
    SendMessage(h, 0x14E, (IntPtr)idx, IntPtr.Zero);
    IntPtr p = GetParent(h); int id = GetDlgCtrlID(h);
    SendMessage(p, 0x0111, (IntPtr)((1 << 16) | (id & 0xFFFF)), h);
  }

  // 表格（ListView）：文字在 HIS 程式的記憶體裡，要借一塊它的記憶體來讀（只讀表格文字，不改任何資料）
  static IntPtr Open(IntPtr h, out bool is32) {
    IntPtr p = OpenProcess(0x0438, false, Pid(h));   // VM_OPERATION|VM_READ|VM_WRITE|QUERY_INFORMATION
    if (p == IntPtr.Zero) throw new Exception("讀不到表格（OpenProcess 失敗）");
    bool wow = false;
    is32 = IntPtr.Size == 4 || (IsWow64Process(p, out wow) && wow);
    return p;
  }
  static void PutInt(byte[] b, int off, long v, int size) { for (int i = 0; i < size; i++) b[off + i] = (byte)((v >> (8 * i)) & 0xFF); }
  static string Decode(byte[] b, bool wide) {
    if (wide) { string s = Encoding.Unicode.GetString(b); int z = s.IndexOf('\0'); return z >= 0 ? s.Substring(0, z) : s; }
    int n = Array.IndexOf(b, (byte)0); if (n < 0) n = b.Length;
    Encoding e; try { e = Encoding.GetEncoding(950); } catch { e = Encoding.Default; }
    return e.GetString(b, 0, n);
  }
  public static int LvCount(IntPtr lv) { return (int)SendMessage(lv, 0x1004, IntPtr.Zero, IntPtr.Zero); }
  public static bool LvSelected(IntPtr lv, int i) { return ((int)SendMessage(lv, 0x102C, (IntPtr)i, (IntPtr)2) & 2) != 0; }
  public static void LvEnsure(IntPtr lv, int i) { SendMessage(lv, 0x1013, (IntPtr)i, IntPtr.Zero); }
  // 一列的文字（cols 欄）；wide＝先試 Unicode，讀不到再試 Big5
  public static string[] LvRow(IntPtr lv, int item, int cols) {
    bool is32; IntPtr p = Open(lv, out is32);
    IntPtr mem = VirtualAllocEx(p, IntPtr.Zero, 4096, 0x3000, 0x04);
    try {
      string[] o = new string[cols];
      for (int c = 0; c < cols; c++) o[c] = LvCell(p, mem, is32, lv, item, c);
      return o;
    } finally { VirtualFreeEx(p, mem, 0, 0x8000); CloseHandle(p); }
  }
  static string LvCell(IntPtr p, IntPtr mem, bool is32, IntPtr lv, int item, int sub) {
    for (int pass = 0; pass < 2; pass++) {
      bool wide = pass == 0;
      byte[] it = new byte[80]; IntPtr txt = (IntPtr)((long)mem + 512); IntPtr w;
      PutInt(it, 0, 1, 4); PutInt(it, 4, item, 4); PutInt(it, 8, sub, 4);       // mask=LVIF_TEXT, iItem, iSubItem
      if (is32) { PutInt(it, 20, (long)txt, 4); PutInt(it, 24, 1024, 4); }
      else { PutInt(it, 24, (long)txt, 8); PutInt(it, 32, 1024, 4); }
      WriteProcessMemory(p, mem, it, it.Length, out w);
      WriteProcessMemory(p, txt, new byte[2048], 2048, out w);
      int n = (int)SendMessage(lv, wide ? 0x1073 : 0x102D, (IntPtr)item, mem);   // LVM_GETITEMTEXTW / A
      if (n <= 0) continue;
      byte[] buf = new byte[2048]; ReadProcessMemory(p, txt, buf, buf.Length, out w);
      string s = Decode(buf, wide); if (s.Length > 0) return s;
    }
    return "";
  }
  public static string[] LvHeaders(IntPtr lv) {
    IntPtr hd = SendMessage(lv, 0x101F, IntPtr.Zero, IntPtr.Zero);   // LVM_GETHEADER
    if (hd == IntPtr.Zero) return new string[0];
    int cnt = (int)SendMessage(hd, 0x1200, IntPtr.Zero, IntPtr.Zero);
    bool is32; IntPtr p = Open(lv, out is32);
    IntPtr mem = VirtualAllocEx(p, IntPtr.Zero, 4096, 0x3000, 0x04);
    try {
      string[] o = new string[Math.Max(0, cnt)];
      for (int c = 0; c < cnt; c++) {
        o[c] = "";
        for (int pass = 0; pass < 2 && o[c] == ""; pass++) {
          bool wide = pass == 0;
          byte[] hi = new byte[80]; IntPtr txt = (IntPtr)((long)mem + 512); IntPtr w;
          PutInt(hi, 0, 2, 4);                                              // mask=HDI_TEXT
          if (is32) { PutInt(hi, 8, (long)txt, 4); PutInt(hi, 16, 1024, 4); }
          else { PutInt(hi, 8, (long)txt, 8); PutInt(hi, 24, 1024, 4); }
          WriteProcessMemory(p, mem, hi, hi.Length, out w);
          WriteProcessMemory(p, txt, new byte[2048], 2048, out w);
          SendMessage(hd, wide ? 0x120B : 0x1203, (IntPtr)c, mem);          // HDM_GETITEMW / A
          byte[] buf = new byte[2048]; ReadProcessMemory(p, txt, buf, buf.Length, out w);
          o[c] = Decode(buf, wide);
        }
      }
      return o;
    } finally { VirtualFreeEx(p, mem, 0, 0x8000); CloseHandle(p); }
  }
  // 這一列在表格裡的位置（表格內座標）
  public static int[] LvItemRect(IntPtr lv, int item) {
    bool is32; IntPtr p = Open(lv, out is32);
    IntPtr mem = VirtualAllocEx(p, IntPtr.Zero, 64, 0x3000, 0x04);
    try {
      IntPtr w; WriteProcessMemory(p, mem, new byte[16], 16, out w);        // left=LVIR_BOUNDS
      if (SendMessage(lv, 0x100E, (IntPtr)item, mem) == IntPtr.Zero) return null;
      byte[] b = new byte[16]; ReadProcessMemory(p, mem, b, 16, out w);
      return new int[] { BitConverter.ToInt32(b, 0), BitConverter.ToInt32(b, 4), BitConverter.ToInt32(b, 8), BitConverter.ToInt32(b, 12) };
    } finally { VirtualFreeEx(p, mem, 0, 0x8000); CloseHandle(p); }
  }
  // 用滑鼠點表格內某一點（和你用滑鼠點那一列一樣）
  public static void ClickClient(IntPtr h, int x, int y) {
    IntPtr lp = (IntPtr)(((y & 0xFFFF) << 16) | (x & 0xFFFF));
    PostMessage(h, 0x0201, (IntPtr)1, lp); PostMessage(h, 0x0202, IntPtr.Zero, lp);
  }
}
"@

# ---------- 共用 ----------
$Log = New-Object Collections.ArrayList
function Say([string]$m, [string]$color = '') {
  [void]$Log.Add($m)
  if ($color) { Write-Host $m -ForegroundColor $color } else { Write-Host $m }
}
function Mask([string]$s) { $t = [regex]::Replace([string]$s, '\d{8,}', { param($x) '#' * $x.Value.Length }); if ($t.Length -gt 60) { $t = $t.Substring(0, 60) + '…' }; $t }
function Save-Log {
  try {
    if (-not (Test-Path -LiteralPath $OutDir)) { [void](New-Item -ItemType Directory -Path $OutDir) }
    $f = Join-Path $OutDir ('train-item-' + $Mode.ToLower() + '.txt')
    [IO.File]::WriteAllLines($f, [string[]]$Log, (New-Object Text.UTF8Encoding($true)))
    Write-Host ('紀錄：' + $f) -ForegroundColor DarkGray
  } catch { }
}
function Stop-Run([string]$why) { Say ('停止：' + $why) 'Red'; Save-Log; exit 3 }
function Norm($s) { ([string]$s -replace '\s', '') }

# 去掉標題裡「登入者」以後的部分（不印出帳號）
function Short([string]$t) { $t = [string]$t; $i = $t.IndexOf('登入者'); if ($i -ge 0) { $t = $t.Substring(0, $i) }; Mask $t.Trim() }
function Has-Grid([IntPtr]$h) { foreach ($k in [TiWin]::Kids($h)) { if ([TiWin]::IsWindowVisible($k) -and [TiWin]::Class($k) -match '(?i)ListView|SysListView') { return $true } }; $false }
# ipo221 視窗：標題含 ipo221 的頂層視窗，或包在主程式裡的子視窗（MDI）；有好幾個時只留有表格的
function Find-Main {
  $rx = '(?i)ipo\s*221'
  $c = New-Object Collections.ArrayList
  foreach ($t in [TiWin]::Tops()) {
    if ([TiWin]::Text($t) -match $rx) { [void]$c.Add($t); continue }
    foreach ($k in [TiWin]::Kids($t)) { if ([TiWin]::IsWindowVisible($k) -and [TiWin]::Text($k) -match $rx -and [TiWin]::Class($k) -notmatch '(?i)Edit|Static|Label|Button|Combo') { [void]$c.Add($k) } }
  }
  # VB6 程式都有一個看不到內容的 ThunderRT6Main（標題一樣），不算（2026-12-29 院內實測）
  $c = @($c | Where-Object { [TiWin]::Class($_) -notmatch '^ThunderRT6Main$' })
  $script:mainSeen = $c
  if ($c.Count -le 1) { if ($c.Count) { return $c[0] }; return [IntPtr]::Zero }
  $g = @($c | Where-Object { Has-Grid $_ })
  if ($g.Count -eq 1) { return $g[0] }
  $f = @($c | Where-Object { [TiWin]::Class($_) -match '^ThunderRT6Form' })
  if ($f.Count -eq 1) { return $f[0] }
  [IntPtr]::Zero
}
# 找不到時列出看起來像 HIS 的視窗（類別＋標題，不含登入者）
function Show-Near {
  $n = 0
  foreach ($t in [TiWin]::Tops()) {
    $ti = [TiWin]::Text($t); $cl = [TiWin]::Class($t)
    if ($cl -match '(?i)^Thunder|RAIL|Citrix|Transparent' -or $ti -match '(?i)手術|ipo|病摘|查詢|221|HIS') { Say ('  ' + $cl + '　' + (Short $ti)); $n++ }
    if ($n -ge 20) { break }
  }
  Say ('  （共 ' + @([TiWin]::Tops()).Count + ' 個看得到的視窗）')
  if (-not $n) { Say '  （沒有看到 VB6 程式的視窗；HIS 是不是用「以系統管理員身分執行」打開的？這時請用同樣方式執行 bat）' }
}
function Find-Grid([IntPtr]$main) {
  $best = [IntPtr]::Zero; $area = 0
  foreach ($k in [TiWin]::Kids($main)) {
    if (-not [TiWin]::IsWindowVisible($k)) { continue }
    if ([TiWin]::Class($k) -notmatch '(?i)ListView|SysListView') { continue }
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
  @([TiWin]::Tops() | Where-Object { [TiWin]::Pid($_) -eq $procId -and -not $known.ContainsKey([string]$_) })
}
function Combo-Text([IntPtr]$c) { $i = [TiWin]::ComboSel($c); if ($i -lt 0) { return '' }; $its = [TiWin]::ComboItems($c); if ($i -lt $its.Count) { return $its[$i] }; '' }
function Code-Rx([string]$code) { '^\s*' + [regex]::Escape($code) + '(\s|$)' }

# ---------- 找畫面 ----------
Say ('手術訓練項目小幫手　' + (Get-Date -Format 'yyyy/MM/dd HH:mm') + '　模式：' + $Mode)
if ([TiWin]::Locked()) { Stop-Run '螢幕鎖定中' }
$main = Find-Main
if ($main -eq [IntPtr]::Zero) {
  if ($script:mainSeen.Count -gt 1) {
    Say ('標題含 ipo221 的視窗有 ' + $script:mainSeen.Count + ' 個：') 'Yellow'
    foreach ($h in $script:mainSeen) { Say ('  ' + [TiWin]::Class($h) + '　' + (Short ([TiWin]::Text($h))) + $(if (Has-Grid $h) { '（有表格）' } else { '' })) }
    Stop-Run 'ipo221 開了不只一個，請只留一個再跑；或把上面這段貼給 Claude'
  }
  Say '看得到的相近視窗：' 'Yellow'
  Show-Near
  Stop-Run '找不到標題含 ipo221 的視窗（要先打開並按「查詢」）。請把上面這段貼給 Claude'
}
Say ('視窗：' + (Short ([TiWin]::Text($main))) + '（' + [TiWin]::Class($main) + '）')
$procId = [TiWin]::Pid($main)
$grid = Find-Grid $main
if ($grid -eq [IntPtr]::Zero) {
  Say '找不到 ListView 表格。畫面上的元件（類別、位置、按鈕和標籤的字）：' 'Yellow'
  $big = [IntPtr]::Zero; $area = 0
  foreach ($k in [TiWin]::Kids($main)) {
    if (-not [TiWin]::IsWindowVisible($k)) { continue }
    $r = [TiWin]::Rect($k); $cl = [TiWin]::Class($k)
    $tx = if ($cl -match '(?i)Button|Label|Frame|Command|Static') { '　「' + (Mask ([TiWin]::Text($k))) + '」' } else { '' }
    Say ('  ' + $cl + '　' + ($r -join ',') + $tx)
    $a = ($r[2] - $r[0]) * ($r[3] - $r[1])
    if ($cl -notmatch '(?i)Frame|Form|Picture' -and $a -gt $area) { $area = $a; $big = $k }
  }
  # 最大的元件大概就是表格：看無障礙介面讀不讀得到格子（只印格子的種類和數量、欄名，不印內容）
  if ($big -ne [IntPtr]::Zero) {
    try {
      Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
      $ae = [System.Windows.Automation.AutomationElement]::FromHandle($big)
      $all = $ae.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
      $kinds = @{}; $hd = @()
      foreach ($e in $all) {
        $ty = $e.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''; $kinds[$ty] = 1 + [int]$kinds[$ty]
        $nm = Norm $e.Current.Name; if (@('姓名', '病歷號', '手術名稱', '大項', '指導VS', '主刀') -contains $nm) { $hd += $nm }
      }
      Say ('  最大的元件 ' + [TiWin]::Class($big) + '：無障礙介面看到 ' + $all.Count + ' 個（' + (($kinds.Keys | ForEach-Object { $_ + ' ' + $kinds[$_] }) -join '、') + '）；認得的欄名：' + $(if ($hd.Count) { $hd -join '、' } else { '沒有' }))
    } catch { Say ('  無障礙介面讀不到：' + $_.Exception.Message) }
  }
  Stop-Run '表格不是 ListView，請把上面這段貼給 Claude'
}
$heads = @([TiWin]::LvHeaders($grid))
$count = [TiWin]::LvCount($grid)
Say ('表格：' + [TiWin]::Class($grid) + '，' + $count + ' 列；欄位：' + ($heads -join '、'))
$nameCol = [array]::IndexOf($heads, '手術名稱'); if ($nameCol -lt 0) { $nameCol = 4; Say '讀不到「手術名稱」欄名，先用第 5 欄' 'Yellow' }
$bigCol = [array]::IndexOf($heads, '大項')
$cols = [Math]::Max($heads.Count, $nameCol + 1)
$steps = Find-Steps $main $grid
Say ('表格下方的下拉選單：' + $steps.Count + ' 個')
if ($steps.Count -lt 2) { Stop-Run '找不到 Step1、Step2 兩個下拉選單' }
$s1 = $steps[0]; $s2 = $steps[1]
$s1Items = @([TiWin]::ComboItems($s1))
Say ('Step1 選項 ' + $s1Items.Count + ' 個：' + (($s1Items | ForEach-Object { Norm $_ }) -join '、'))
Say ('Step1 目前：' + (Combo-Text $s1) + '　Step2 目前：' + (Combo-Text $s2) + '（選項 ' + ([TiWin]::ComboItems($s2)).Count + ' 個）')
$s1Idx = -1; for ($i = 0; $i -lt $s1Items.Count; $i++) { if ((Norm $s1Items[$i]) -match [regex]::Escape($Rules.Step1)) { $s1Idx = $i; break } }
if ($s1Idx -lt 0) { Stop-Run ('Step1 沒有含「' + $Rules.Step1 + '」的選項') }

# ---------- 每一列的建議 ----------
$plan = @()
for ($i = 0; $i -lt $count; $i++) {
  $row = [TiWin]::LvRow($grid, $i, $cols)
  $nm = [string]$row[$nameCol]
  $big = if ($bigCol -ge 0) { [string]$row[$bigCol] } else { '' }
  $code = Suggest $Rules $nm
  $plan += , @{ Row = $i; Name = $nm; Code = $code; Big = $big }
  $show = '第 ' + ($i + 1) + ' 列｜' + (Mask $nm) + '｜' + $(if ($code) { '→ ' + $code } else { '→ 沒有符合，留給你選' })
  if ($bigCol -ge 0) { $show += '｜大項：' + (Mask $big) }
  Say $show $(if ($code) { '' } else { 'Yellow' })
}

if ($Mode -eq 'Check') {
  Say '只看不點：什麼都沒選、沒按。確認上面的建議沒問題，再雙擊 train-item-one.bat 先選一列試試。' 'Green'
  Save-Log; exit 0
}

# ---------- Fill：一列一列選 ----------
$known = @{}; foreach ($t in [TiWin]::Tops()) { $known[[string]$t] = $true }
$done = 0; $todo = @($plan | Where-Object { $_.Code })
if ($Max -gt 0 -and $todo.Count -gt $Max) { $todo = $todo[0..($Max - 1)] }
foreach ($p in $todo) {
  if ([TiWin]::Locked()) { Stop-Run '螢幕鎖定了' }
  if (-not [TiWin]::IsWindow($main) -or -not [TiWin]::Responsive($main)) { Stop-Run 'ipo221 視窗關掉或沒有回應' }
  if ([TiWin]::LvCount($grid) -ne $count) { Stop-Run '表格列數變了（有人重新查詢？）' }
  $now = [TiWin]::LvRow($grid, $p.Row, $cols)
  if ([string]$now[$nameCol] -ne $p.Name) { Stop-Run ('第 ' + ($p.Row + 1) + ' 列的手術名稱和剛才讀的不同') }
  $tag = '第 ' + ($p.Row + 1) + ' 列（' + (Mask $p.Name) + '）'
  # 點這一列
  [TiWin]::LvEnsure($grid, $p.Row); Start-Sleep -Milliseconds 200
  $rc = [TiWin]::LvItemRect($grid, $p.Row)
  if (-not $rc) { Stop-Run ($tag + '找不到位置') }
  [TiWin]::ClickClient($grid, $rc[0] + 6, [int](($rc[1] + $rc[3]) / 2)); Start-Sleep -Milliseconds 600
  if (-not [TiWin]::LvSelected($grid, $p.Row)) { Stop-Run ($tag + '點了沒有選到') }
  # Step1
  if ([TiWin]::ComboSel($s1) -ne $s1Idx) { [TiWin]::SelectCombo($s1, $s1Idx); Start-Sleep -Milliseconds 600 }
  if ([TiWin]::ComboSel($s1) -ne $s1Idx) { Stop-Run ($tag + 'Step1 讀回不是「' + $Rules.Step1 + '」') }
  # Step2
  $its = @([TiWin]::ComboItems($s2)); $j = -1
  for ($k = 0; $k -lt $its.Count; $k++) { if ($its[$k] -match (Code-Rx $p.Code)) { $j = $k; break } }
  if ($j -lt 0) { Stop-Run ($tag + 'Step2 沒有「' + $p.Code + '」這個選項（選項 ' + $its.Count + ' 個）') }
  [TiWin]::SelectCombo($s2, $j); Start-Sleep -Milliseconds 600
  $got = Combo-Text $s2
  if ($got -notmatch (Code-Rx $p.Code)) { Stop-Run ($tag + 'Step2 讀回是「' + $got + '」，和要選的不同') }
  $pop = Others $procId $known
  if ($pop.Count) { Stop-Run ('跳出沒看過的視窗「' + (Mask ([TiWin]::Text($pop[0]))) + '」，什麼都沒按，請自己看一下') }
  $done++
  $msg = $tag + '：已選 ' + (Norm $got)
  if ($bigCol -ge 0) { $msg += '｜大項現在：' + (Mask ([string]([TiWin]::LvRow($grid, $p.Row, $cols))[$bigCol])) }
  Say $msg 'Green'
  Start-Sleep -Milliseconds 400
}
$skip = @($plan | Where-Object { -not $_.Code }).Count
Say ('選好 ' + $done + ' 列' + $(if ($skip) { '，' + $skip + ' 列沒有符合的項目要你自己選' } else { '' }) + '。還沒存檔：請看過後自己按「批次存檔」。') 'Cyan'
Save-Log
