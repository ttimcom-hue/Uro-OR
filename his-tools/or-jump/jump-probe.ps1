# jump-probe.ps1 — 手術室跳台申請「試跑」：只看畫面、列出按鈕和欄位，不送出任何申請
#
# 用法（院內電腦，先自己開 CMedLine 並登入）：
#   jump-probe.bat         現在讀一次畫面，列出看得到的按鈕、欄位、連結
#   jump-wait-probe.bat    停在選單畫面；時間到（預設 08:00:00）替你按「手術室跳台申請」打開那一頁
#                          （和你自己點選單一樣，只是打開頁面），接著連續讀 60 秒畫面、列出出現的按鈕和欄位。
#                          不按申請、不填任何欄位。
# 紀錄寫在這個資料夾的 jump-probe-日期時間.txt。傳給 Claude 前請遮掉病人資料。
# 不碰帳號密碼、不讀程式的加密參數、不自己連線送申請。
param(
  [switch]$Wait,
  [string]$At = '08:00:00',   # -Wait 時按下選單的時間（這台電腦的時鐘）
  [int]$WatchSec = 60
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]
$CT = [System.Windows.Automation.ControlType]
$MenuName = '手術室跳台申請'
$Log = Join-Path $PSScriptRoot ('jump-probe-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
function Log([string]$s) { $line = (Get-Date -Format 'HH:mm:ss.fff') + '  ' + $s; Write-Host $line; Add-Content -LiteralPath $Log -Value $line -Encoding UTF8 }

# 只動 CMedLine 自己的視窗
function Find-Win {
  $p = @(Get-Process | Where-Object { $_.ProcessName -match 'CMedLine' -and $_.MainWindowHandle -ne [IntPtr]::Zero })
  if ($p.Count -ne 1) { return $null }
  $AE::FromHandle($p[0].MainWindowHandle)
}
$Interactive = @('Button', 'Edit', 'ComboBox', 'CheckBox', 'RadioButton', 'Hyperlink', 'ListItem', 'MenuItem')
function Short($e) { $e.Current.ControlType.ProgrammaticName -replace '^ControlType\.', '' }
function Snap($win) {
  $out = @()
  foreach ($e in $win.FindAll($TS::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    try {
      $t = Short $e; if ($Interactive -notcontains $t) { continue }
      $n = ($e.Current.Name -replace '\s+', ' ').Trim(); if ($n.Length -gt 40) { $n = $n.Substring(0, 40) + '…' }
      $out += ('{0} | {1} | id={2} | {3}' -f $t, $n, $e.Current.AutomationId, $(if ($e.Current.IsEnabled) { '可按' } else { '灰色' }))
    } catch {}
  }
  $out
}
function Find-Named($win, [string]$name) {
  @($win.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $name))))
}

# 電腦時鐘和醫院伺服器差幾秒（只讀網頁回應的 Date 標頭，不登入）
function Clock-Offset {
  try {
    $r = Invoke-WebRequest -Uri 'https://apps.chimei.org.tw/Portal.Mobile/' -Method Head -UseBasicParsing -TimeoutSec 10
    $srv = [DateTime]::Parse($r.Headers['Date']).ToUniversalTime()
    Log ('伺服器時間比這台電腦 ' + [Math]::Round(($srv - (Get-Date).ToUniversalTime()).TotalSeconds, 1) + ' 秒（正數＝伺服器較快；誤差約 1 秒）')
  } catch { Log ('讀不到伺服器時間：' + $_.Exception.Message) }
}

Log ('試跑開始（不送出申請）。紀錄：' + $Log)
$win = Find-Win
if (-not $win) { Log '找不到 CMedLine 視窗（沒開或開了不只一個）。請先開啟並登入，只留一個。'; exit 2 }
Log ('視窗標題：' + $win.Current.Name)
Clock-Offset

if (-not $Wait) {
  $s = Snap $win
  Log ('看得到的按鈕／欄位／連結 ' + $s.Count + ' 個：'); $s | ForEach-Object { Log ('  ' + $_) }
  $m = Find-Named $win $MenuName
  Log ('選單「' + $MenuName + '」：找到 ' + $m.Count + ' 個' + $(if ($m.Count) { '（' + (Short $m[0]) + '）' } else { '' }))
  exit 0
}

# -Wait：等到指定時間，按選單打開申請頁，再看 60 秒
$target = [DateTime]::ParseExact((Get-Date -Format 'yyyy-MM-dd') + ' ' + $At, 'yyyy-MM-dd HH:mm:ss', $null)
if ($target -lt (Get-Date)) { Log ('現在已經過了 ' + $At + '，請在那之前開始。'); exit 2 }
$m = Find-Named $win $MenuName
if ($m.Count -ne 1) { Log ('現在畫面上找到「' + $MenuName + '」' + $m.Count + ' 個；請先停在選單畫面（看得到那顆按鈕）再跑。'); exit 2 }
Log ('已找到選單（' + (Short $m[0]) + '），等到 ' + $At + '…（可以按 Ctrl+C 取消）')
while ((Get-Date) -lt $target.AddMilliseconds(-300)) { Start-Sleep -Milliseconds 200 }
while ((Get-Date) -lt $target) { Start-Sleep -Milliseconds 10 }
$p = $null
if ($m[0].TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); Log '已按選單（只打開申請頁）。' }
else { Log '選單按不動（沒有 Invoke），試跑結束；請把這份紀錄給 Claude。'; exit 3 }

$seen = @{}; $end = (Get-Date).AddSeconds($WatchSec)
while ((Get-Date) -lt $end) {
  try { $w2 = Find-Win; if ($w2) { foreach ($x in (Snap $w2)) { if (-not $seen.ContainsKey($x)) { $seen[$x] = 1; Log ('出現：' + $x) } } } } catch { Log ('讀畫面失敗：' + $_.Exception.Message) }
  Start-Sleep -Milliseconds 500
}
Log ('看完 ' + $WatchSec + ' 秒，共 ' + $seen.Count + ' 個按鈕／欄位。沒有按申請、沒有填任何欄位。')
