param(
  [int]$MenuCmd = 3,      # 3=科別查詢(泌尿科), 2=醫師查詢(黃主任)
  [switch]$DryRun,
  [int]$WaitSec = 15
)
# or-export.ps1 (v2) — 觸發 科別查詢/醫師查詢 → 點「轉檔」→ 關「確定」→ 驗證 .ods 更新。
# 用「選單指令 / 控制項訊息」精準操作，鎖定特定視窗與按鈕(非螢幕座標)，找不到就停，不盲點。匯出為唯讀。

$ErrorActionPreference='Stop'
$OutFile = 'C:\cm\bin\手術工作表.ods'
$LogFile = Join-Path $PSScriptRoot 'or-export.log'

Add-Type @"
using System;using System.Text;using System.Runtime.InteropServices;
public class U {
 public delegate bool EnumProc(IntPtr h,IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p,EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint wpid);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h,StringBuilder s,int m);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h,StringBuilder s,int m);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr m);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetMenuStringW(IntPtr m,int id,StringBuilder s,int max,int flags);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint msg,IntPtr wp,IntPtr lp);
 [StructLayout(LayoutKind.Sequential)] public struct RECT{public int Left,Top,Right,Bottom;}
}
"@

function Log($m){ $ts=Get-Date -Format 'yyyy-MM-dd HH:mm:ss'; $line="$ts  $m"; Write-Host $line; try{Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8}catch{} }
function ClassOf([IntPtr]$h){ $sb=New-Object System.Text.StringBuilder 256;[void][U]::GetClassName($h,$sb,256);return $sb.ToString() }
function TextOf([IntPtr]$h){ $sb=New-Object System.Text.StringBuilder 512;[void][U]::GetWindowTextW($h,$sb,512);return $sb.ToString() }
function Norm($s){ return ([string]$s -replace '\s','') }
function Mask($s){ if(-not $s){return ''}; return ([regex]::Replace([string]$s,'\d{8,}',{param($mm)('#'*$mm.Value.Length)})) }

# 掃「所有可見頂層視窗」(不預先過濾進程,避免漏掉查詢後才出現的視窗)
function Get-Tops {
 $script:tmpTops=New-Object System.Collections.ArrayList
 $cb=[U+EnumProc]{ param($h,$l); if([U]::IsWindowVisible($h)){ [void]$script:tmpTops.Add($h) }; return $true }
 [void][U]::EnumWindows($cb,[IntPtr]::Zero)
 return $script:tmpTops
}
function Get-Kids([IntPtr]$top){
 $script:tmpKids=New-Object System.Collections.ArrayList
 $cb=[U+EnumProc]{ param($h,$l); [void]$script:tmpKids.Add($h); return $true }
 [void][U]::EnumChildWindows($top,$cb,[IntPtr]::Zero)
 return $script:tmpKids
}
function Find-Button([IntPtr]$top,[string]$label){
 foreach($k in (Get-Kids $top)){
   if((ClassOf $k) -match '(?i)button'){ if((Norm (TextOf $k)) -eq (Norm $label)){ return $k } }
 }
 return [IntPtr]::Zero
}
function Window-WithButton([string]$label){
 foreach($t in (Get-Tops)){ $b=Find-Button $t $label; if($b -ne [IntPtr]::Zero){ return @{win=$t;btn=$b} } }
 return $null
}
function Menu-Has([IntPtr]$h,[string]$label){
 $m=[U]::GetMenu($h); if($m -eq [IntPtr]::Zero){ return $false }
 $n=[U]::GetMenuItemCount($m)
 for($i=0;$i -lt $n;$i++){ $sb=New-Object System.Text.StringBuilder 256; [void][U]::GetMenuStringW($m,$i,$sb,256,0x400); if((Norm $sb.ToString()) -eq (Norm $label)){ return $true } }
 return $false
}
function Click-Ctrl([IntPtr]$h){
 $r=New-Object U+RECT;[void][U]::GetWindowRect($h,[ref]$r)
 $x=[int](($r.Right-$r.Left)/2); $y=[int](($r.Bottom-$r.Top)/2)
 $lp=[IntPtr](($y -shl 16) -bor $x)
 [void][U]::PostMessage($h,0x0201,[IntPtr]1,$lp)   # WM_LBUTTONDOWN
 Start-Sleep -Milliseconds 60
 [void][U]::PostMessage($h,0x0202,[IntPtr]0,$lp)   # WM_LBUTTONUP
}
function Dump-Buttons($tag){
 Log ("[診斷] 目前有按鈕的頂層視窗（$tag）：")
 foreach($t in (Get-Tops)){
   $btns=@()
   foreach($k in (Get-Kids $t)){ if((ClassOf $k) -match '(?i)button'){ $tx=Norm (TextOf $k); if($tx){ $btns += (Mask $tx) } } }
   if($btns.Count -gt 0){ Log ("    視窗 {0}: {1}" -f $t, (($btns | Select-Object -First 20) -join ' | ')) }
 }
}

# 找主表單：選單含「科別查詢」那個視窗
$mainForm=[IntPtr]::Zero
foreach($t in (Get-Tops)){ if(Menu-Has $t '科別查詢'){ $mainForm=$t; break } }
if($mainForm -eq [IntPtr]::Zero){ Log '找不到主表單(選單沒有科別查詢)。ope1100 沒開或沒登入？中止。'; exit 2 }

$preTime=$null
if(Test-Path -LiteralPath $OutFile){ $preTime=(Get-Item -LiteralPath $OutFile).LastWriteTime }
Log ("主表單 hwnd={0}；匯出檔現有時間={1}" -f $mainForm, ($(if($preTime){$preTime}else{'(不存在)'})))

if($DryRun){
 Log ("[DryRun] 會送出選單指令 WM_COMMAND id={0}（3=科別查詢 / 2=醫師查詢）" -f $MenuCmd)
 $hit=Window-WithButton '轉檔'
 if($hit){ Log ("[DryRun] 已偵測到含「轉檔」鈕的視窗 hwnd={0}" -f $hit.win) } else { Log '[DryRun] 目前沒有開著的「轉檔」視窗（正常）。' }
 Dump-Buttons 'DryRun'
 Log '[DryRun] 結束，未動作。'; exit 0
}

# 1) 觸發查詢
[void][U]::SetForegroundWindow($mainForm); Start-Sleep -Milliseconds 200
Log ("送出選單指令 id={0}" -f $MenuCmd)
[void][U]::PostMessage($mainForm,0x0111,[IntPtr]$MenuCmd,[IntPtr]::Zero)

# 2) 等含「轉檔」的視窗(掃所有頂層視窗)
$hit=$null
for($i=0;$i -lt ($WaitSec*2);$i++){ Start-Sleep -Milliseconds 500; $hit=Window-WithButton '轉檔'; if($hit){ break } }
if(-not $hit){ Log '等不到「轉檔」視窗。已停，未亂點。以下列出目前看得到的視窗按鈕供 Claude 診斷：'; Dump-Buttons '找不到轉檔時'; exit 3 }
Log ("找到轉檔鈕 視窗hwnd={0} 鈕hwnd={1}" -f $hit.win,$hit.btn)

# 3) 記下現有頂層視窗，點轉檔
$before=@{}; foreach($t in (Get-Tops)){ $before[[string]$t]=$true }
Log '點「轉檔」…'; Click-Ctrl $hit.btn

# 4) 等「確定」popup(新視窗)按掉
$confirmed=$false
for($i=0;$i -lt ($WaitSec*2);$i++){
 Start-Sleep -Milliseconds 500
 foreach($t in (Get-Tops)){
   if(-not $before.ContainsKey([string]$t)){
     $ok=Find-Button $t '確定'
     if($ok -ne [IntPtr]::Zero){
       # 只按轉檔完成訊息（Have write the file…）的「確定」；其他視窗的確定（例如送出手術單）一律不按
       $msg=(@(Get-Kids $t | Where-Object { (ClassOf $_) -match '(?i)static' } | ForEach-Object { Norm (TextOf $_) }) -join '')
       if($msg -notmatch 'Havewritethefile'){ Log '跳出的「確定」視窗不是轉檔完成訊息，為了安全不按，停止。'; exit 5 }
       Log ("找到轉檔完成訊息 hwnd={0}，按確定" -f $t); Click-Ctrl $ok; $confirmed=$true; break }
   }
 }
 if($confirmed){ break }
}
if(-not $confirmed){ Log '沒抓到「確定」視窗(可能沒跳或文字不同)。以下診斷：'; Dump-Buttons '找確定時' }

# 5) 驗證檔案更新
$ok=$false
for($i=0;$i -lt 10;$i++){
 Start-Sleep -Milliseconds 500
 if(Test-Path -LiteralPath $OutFile){ $t=(Get-Item -LiteralPath $OutFile).LastWriteTime; if((-not $preTime) -or ($t -gt $preTime)){ Log ("成功：匯出檔已更新，時間={0}" -f $t); $ok=$true; break } }
}
if(-not $ok){ Log '匯出檔時間沒變化——可能沒真的寫出。請看畫面並回報。'; exit 4 }
Log '完成。'; exit 0
