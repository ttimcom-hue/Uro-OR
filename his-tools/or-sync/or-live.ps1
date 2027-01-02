param(
  [switch]$Probe,         # 測試：只讀不傳，列出科別代碼、各回傳的「欄位名稱」與台數，和要上傳的內容（不含病人資料）
  [switch]$Once,          # 讀一次、上傳一次
  [switch]$Start,         # or-live-run.bat 用：有背景排程就交給它跑（沒有視窗、不怕被關），沒有才在這個視窗跑
  [switch]$Loop,          # 一直跑：上班時間每 LiveEvery 分鐘讀一次，有變才上傳（至少每 15 分鐘報一次平安）
  [string]$ConfigPath
)
<#
  or-live.ps1 — 智慧手術室 → 刀房調度板「📡 各房即時進度」（泌尿科當天）
  ------------------------------------------------------------------
  資訊室 2026-12-28 同意的範圍：唯讀、只取本科當天（和隔天）的房號、主刀、術式、預計／實際時間，
  不取病人姓名；病歷號只在這台電腦換成 4 位病人代碼（推不回病歷號，2026-12-30 資訊室同意）再上傳，用來和 HIS 刀表對同一台。結果顯示在要登入的科內調度網站。
  做的事：
    ① POST 院內智慧手術室 API（只用「查詢」：SysFormPara01、FormIccHomeDetail、ListIccChartPatiDetail、ListIccHomeCountDetail、ListOpSche 術房清單）
    ② 在這台電腦上「只挑」房號、主刀、術式、刀種、預計／實際起訖時間（白名單），其他欄位（姓名、病歷號、床號、生日、診斷…）直接丟掉，
       不寫檔、不進紀錄、不上傳
    ③ 有 UploadKey 才上傳到調度板後端（Code.gs orLive_，私人 key，只有核可帳號讀得到）
  安全：
    - 不呼叫任何會改資料的功能（EditRoomOpen、拖曳改排程、術房設定、術房互換…程式裡完全沒有）。
    - 文字裡 6 位以上的數字一律遮掉（避免病歷號混進術式或備註）。
    - 紀錄 out\or-live.log 只記時間、台數和錯誤，不記內容。
  用法：or-live-probe.bat（先跑一次，把畫面結果貼回來）→ or-live-once.bat（上傳一次）→ or-live-run.bat（開視窗一直跑）或 install-or-live.bat（登入就在背景跑，uninstall-or-live.bat 移除）
#>
$ErrorActionPreference = 'Stop'
$Self = $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $Self

$Cfg = @{
  UploadUrl = ''
  UploadKey = ''
  LiveApi   = 'http://192.168.15.33:1005/api'   # 智慧手術室 API
  LiveDept  = ''          # 智慧手術室的科別代碼；空白＝自動找名稱含「泌尿」的科別
  LiveDeptName = '泌尿'   # 用來挑本科的刀（科別名稱含這幾個字）
  LiveEvery = 5           # 幾分鐘讀一次
  LiveFrom  = '00:00'     # 幾點開始（2026-12-31 Tim：要 24 小時；以前 07:00 是因為醫院電腦半夜會自動關機）
  LiveTo    = '23:59'     # 幾點停
  AutoUpdate = 'true'     # 自動更新刀表同步程式（資訊室 2026-12-28 同意；要關寫 AutoUpdate = false）
  UpdateUrl = 'https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/his-tools/or-sync/'
  UpdateHours = 3         # （舊設定，留著相容；現在看 UpdateMin）
  UpdateMin = 10          # 幾分鐘檢查一次新版（2026-12-30 Tim：網站更新後院內電腦很快就跟上；只下載很小的 manifest.json 比對）
  ErRooms   = '00:00=2,08:00=2-4,16:00=4'   # 推估急診刀等候：各時段同時開急刀的房間數，可寫範圍（Tim 12/28：白天 2～4、小夜約 4、大夜約 2；白班 08、小夜 16、大夜 00 點起）
  ErEveTotal = 7          # 小夜總房數：當下小夜時用「7 − 正在開常規／小夜刀的房」當可接急刀的房數（讀不到就用上面的 4）
  ErTurn    = 20          # 每台之間的銜接（分鐘）
  ErCalPrior = 600        # 預估接刀校正：資料少時不大幅修正（相當於先假設有 600 分鐘「預估剛好準」的紀錄）
  ErNightSlow = 0.7       # 大夜接得特別慢：大夜的效率（0.7＝同樣房數只做 7 成）
  PastDays  = 3           # 過去幾天的術房清單也上傳（房號、主刀、術式、刀種、狀態；Tim 2026-12-29 同意讀過去日期），調度板拿來更新過去的刀表
  PastHours = 3           # 過去日期幾小時重讀一次
  ErDays    = 7           # 急診刀往前查幾天還沒開的（術房清單依手術日分開放，前幾天開單的要去那天查；2026-12-30 Tim：等兩三天以上是常態 → 3 改 7，最多 14）
  TmrFrom   = '12:00'     # 幾點開始每 10 分鐘查明天的術房清單（上線時間不固定）
  AutoSched = 'true'      # 傍晚 HIS 匯入（AutoTimes～AutoUntil，預設 16:30～21:00）：這台刀房程式開著、AutoIdleMin 分鐘沒人用，而且今天還沒有任何院內電腦成功，就跑一輪 or-auto（多台只跑一台）；要關寫 AutoSched = false
  AutoTimes = '16:30'
  AutoUntil = '21:00'
  AutoIdleMin = 3         # 幾分鐘沒人用才算「沒人用」（和 or-auto 一樣；HIS 放著 10～20 分鐘就會登出）
  RemoteRun = 'true'      # 調度板按「🔄 馬上從 HIS 更新」時，這台電腦跑一輪 or-auto（每分鐘問一次；照共用電腦規則：沒人用才跑、倒數可取消）；要關寫 RemoteRun = false
}
function Load-Ini([string]$p) {
  if (-not (Test-Path -LiteralPath $p)) { return }
  foreach ($line in Get-Content -LiteralPath $p -Encoding UTF8) {
    $t = $line.Trim(); if ($t -eq '' -or $t.StartsWith('#') -or $t.StartsWith('[')) { continue }
    $kv = $t -split '=', 2; if ($kv.Count -ne 2) { continue }
    $k = $kv[0].Trim(); $v = $kv[1].Trim()
    if (-not $Cfg.ContainsKey($k)) { continue }
    if ($Cfg[$k] -is [int]) { $n = 0; if ([int]::TryParse($v, [ref]$n)) { $Cfg[$k] = $n } } else { $Cfg[$k] = $v }
  }
}
# or-sync-key.ini＝院內小工具下載 ZIP 時附的上傳金鑰；和 or-sync-local.ini 比，較新的那份的 UploadKey 為準
if ($ConfigPath) { Load-Ini $ConfigPath } else {
  Load-Ini (Join-Path $Root 'or-sync-config.ini')
  @((Join-Path $Root 'or-sync-local.ini'), (Join-Path $Root 'or-sync-key.ini')) | Where-Object { Test-Path -LiteralPath $_ } | Sort-Object { (Get-Item -LiteralPath $_).LastWriteTimeUtc } | ForEach-Object { Load-Ini $_ }
}

$OutDir = Join-Path $Root 'out'
if (-not (Test-Path -LiteralPath $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
$LogFile = Join-Path $OutDir 'or-live.log'
function Log([string]$m) {
  $m = Mask $m
  $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m
  Write-Host $line
  try { if ((Test-Path -LiteralPath $LogFile) -and (Get-Item -LiteralPath $LogFile).Length -gt 1MB) { Move-Item -LiteralPath $LogFile -Destination ($LogFile + '.old') -Force } } catch {}
  try { Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8 } catch {}
}
# 6 位以上的數字遮成 #（病歷號 8 碼、身分證後 9 碼都會被遮；時間、房號、人事號 6 碼以下不受影響）
function Mask($s) { if ($null -eq $s) { return '' }; return ([string]$s -replace '\d{6,}', '#') }
function Clean($s, [int]$max = 60) {
  if ($null -eq $s) { return '' }
  $t = (Mask $s) -replace '[\r\n\t]+', ' '
  $t = $t.Trim(); if ($t.Length -gt $max) { $t = $t.Substring(0, $max) }
  return $t
}
# 時間只留「時:分」（不留日期），例：2026-12-28 08:30:00 → 08:30；0830 → 08:30
function HM($s) {
  if ($null -eq $s) { return '' }
  $t = [string]$s
  $m = [regex]::Matches($t, '(\d{1,2}):(\d{2})')
  if ($m.Count) { $x = $m[$m.Count - 1]; return ('{0:D2}:{1}' -f [int]$x.Groups[1].Value, $x.Groups[2].Value) }
  if ($t.Trim() -match '^(\d{2})(\d{2})$') { return $Matches[1] + ':' + $Matches[2] }
  if ($t.Trim() -match '^(\d{1,2})(\d{2})(\d{2})$' -and [int]$Matches[1] -lt 24 -and [int]$Matches[2] -lt 60) { return ('{0:D2}:{1}' -f [int]$Matches[1], $Matches[2]) }   # 術房清單 time_apply 是 6 位 HHmmss（2026-12-31 probe：送單時間一直是空的）
  return ''
}
# 申請日期 → yyyy-MM-dd（民國 1151229、2026/12/29、2026-12-29 都收；看不懂就空白）。急診刀表用「送單日＋送單時＋主治」辨識同一台
function Ymd($v) { $t = [string]$v; if ($t -match '^(\d{3})(\d{2})(\d{2})$') { return ('{0}-{1}-{2}' -f ([int]$Matches[1] + 1911), $Matches[2], $Matches[3]) }; if ($t -match '^(\d{4})[-/](\d{1,2})[-/](\d{1,2})') { return ('{0}-{1:D2}-{2:D2}' -f $Matches[1], [int]$Matches[2], [int]$Matches[3]) }; return '' }
function Prop($o, [string]$k) { if ($null -eq $o) { return $null }; $p = $o.PSObject.Properties[$k]; if ($p) { return $p.Value }; return $null }
# 病人代碼（2026-12-30 Tim：資訊室同意）：病歷號只在這台電腦換成 99＋4 位代碼（和 or-sync／調度板 ptag 同一套 FNV-1a 12 bits，約 4 千種、推不回病歷號），只上傳代碼，病歷號本身不存、不上傳、不印
function Mrn-Code([string]$mrn) {
  [uint64]$h = 2166136261
  foreach ($ch in $mrn.Trim().ToCharArray()) { $h = $h -bxor [uint64][int]$ch; $h = ($h * 16777619) % 4294967296 }
  return ('99{0:D4}' -f [int]($h % 4096))
}
$script:PKey = $null
function Ptag-Of($x) {
  if ($null -eq $x) { return '' }
  $ks = @(); if ($script:PKey) { $ks += $script:PKey }
  $ks += @($x.PSObject.Properties | ForEach-Object { $_.Name } | Where-Object { $_ -match '^(no_?rec_?pati(ent)?|rec_?no|no_?rec|chart_?no|no_?chart|chartno|id_?chart|chr_?no|no_?chr|pati_?no|no_?pati|id_?pati|pati_?id|patient_?id|mrn|patino|chno)$' })
  foreach ($k in $ks) { $v = ([string](Prop $x $k)).Trim(); if ($v -match '^[A-Za-z]?\d{6,10}$') { $script:PKey = $k; return (Mrn-Code $v) } }
  return ''
}
function Keys($o) { if ($null -eq $o) { return '(無)' }; return (($o.PSObject.Properties | ForEach-Object { $_.Name }) -join ', ') }

# 只讀的 POST（院內直連，不走 proxy）；回傳 Data。失敗丟出例外（訊息不含資料內容）
# 唯一送請求到院內系統的地方（只 POST 查詢）；病患手術資訊（imedtac IDB patientFindByParams）只在 -Probe 的來源比較用
function IccRaw([string]$url, [string]$qs, $body) {
  if ($url -notmatch '/(SysFormPara01|FormIccHomeDetail|ListIccChartPatiDetail|ListIccHomeCountDetail|ListOpSche|ListOpBooking|moreOpEquip|imedtac/IDB/patientFindByParams)$') { throw '不在允許的查詢清單' }
  $wc = New-Object System.Net.WebClient
  $wc.Proxy = $null
  $wc.Encoding = [Text.Encoding]::UTF8
  $wc.Headers['Content-Type'] = 'application/json;charset=UTF-8'
  $json = $body | ConvertTo-Json -Compress
  return $wc.UploadString($(if ($qs) { $url + '?' + $qs } else { $url }), 'POST', $json)
}
function Icc([string]$path, $body) {
  $r = (IccRaw ($Cfg.LiveApi.TrimEnd('/') + $path) '' $body) | ConvertFrom-Json
  if ((Prop $r 'Result') -ne 'T') { throw ($path + ' 回傳失敗：' + (Clean (Prop $r 'Message') 80)) }
  return (Prop $r 'Data')
}

$script:Dept = $Cfg.LiveDept
function Find-Dept([switch]$Show) {
  $d = Icc '/SysFormPara01' @{ para = 'type_med'; code_stat = 'Y' }
  $list = @(); foreach ($x in @($d)) { $list += @(Prop $x 'detail') }
  if ($Show) { Write-Host ('科別清單（' + $list.Count + ' 個）：' + (($list | ForEach-Object { (Prop $_ 'id_code02') + '=' + (Prop $_ 'name_code02') }) -join '、')) }
  $hit = $list | Where-Object { [string](Prop $_ 'name_code02') -like ('*' + $Cfg.LiveDeptName + '*') } | Select-Object -First 1
  if ($hit) { return [string](Prop $hit 'id_code02') }
  return ''
}

$script:Chart = @{}   # scheduleid → 只留白名單欄位（術式、主刀、刀種、科別）；姓名病歷號根本不存
$script:ChartAt = @{}
function Chart-Of([string]$date, $sid, [switch]$Show, [int]$MaxAge = 0) {
  $k = $date + '|' + $sid
  if ($script:Chart.ContainsKey($k) -and -not ($MaxAge -gt 0 -and $script:ChartAt.ContainsKey($k) -and ((Get-Date) - $script:ChartAt[$k]).TotalMinutes -ge $MaxAge)) { return $script:Chart[$k] }
  $c = $null
  try {
    $d = @(Icc '/ListIccChartPatiDetail' @{ date_op = $date; scheduleid = $sid })
    if ($d.Count) {
      $x = $d[0]
      if ($Show) { Write-Host ('  每台細節的欄位：' + (Keys $x)); $null = Ptag-Of $x; Write-Host ('  病人代碼來源欄位：' + $(if ($script:PKey) { $script:PKey + '（只上傳 4 位代碼）' } else { '找不到' })) }
      $ops = @(); foreach ($on in @('operationName1', 'operationName2', 'operationName3', 'operation')) { $v = Clean (Prop $x $on) 60; if ($v -and $ops -notcontains $v) { $ops += $v } }
      $c = @{ p = (Ptag-Of $x); op = Clean ($ops -join ' + ') 80; s = Clean (Prop $x 'name_med') 12; vs = Clean (Prop $x 'name_vs') 12; t = Clean (Prop $x 'type_op') 10; med = Clean (Prop $x 'type_med') 20; icu = ([string](Prop $x 'is_ICU_booking') -eq 'Y') }
    }
  } catch { if ($Show) { Write-Host ('  每台細節讀不到：' + (Clean $_.Exception.Message 120)) } }
  $script:Chart[$k] = $c; $script:ChartAt[$k] = Get-Date
  return $c
}

# 術前準備（2026-12-31 Tim：資訊室同意六項；只讀泌尿科、不寫入）：器材清單與短缺、特殊器械備註、術前檢查未完成、ICU 訂床、癌症註記、麻醉方式。
# 伺服器只給登入的核可帳號（orLiveGet_ 沒登入時拿掉 pr）。自由文字（特殊器械備註）先遮電話、6 位以上數字、「某某醫師／護理師」這類稱呼前的名字。
$script:EqC = @{}; $script:EqAt = @{}
function Eq-Of([string]$date, [string]$sid) {
  $k = $date + '|' + $sid
  if ($script:EqC.ContainsKey($k) -and ((Get-Date) - $script:EqAt[$k]).TotalMinutes -lt 30) { return ,$script:EqC[$k] }
  $o = @()
  try { foreach ($e in @(Icc '/moreOpEquip' @{ date_op = $date; scheduleid = $sid })) { $n = Clean (Prop $e 'name_equip') 40; if (-not $n) { continue }; $q = 1; try { $q = [Math]::Max(1, [int](Prop $e 'num_equip')) } catch {}; $o += [ordered]@{ n = $n; q = $q; l = ([string](Prop $e 'is_lack') -eq 'Y') }; if ($o.Count -ge 20) { break } } } catch { if ($script:EqC.ContainsKey($k)) { return ,$script:EqC[$k] } }
  $script:EqC[$k] = $o; $script:EqAt[$k] = Get-Date
  return ,$o
}
function Rm-Clean($v) {
  $t = Clean $v 160
  $t = $t -replace '\d{2,4}[-\s]?\d{3,4}[-\s]?\d{3,4}', '…'
  $t = $t -replace '[\u4e00-\u9fff]{2,3}(?=\s*(醫師|醫生|護理師|專師|先生|小姐|太太))', '…'
  $t = $t.Trim().Trim('/').Trim()
  if ($t -match '^[/\s…]*$') { return '' }
  if ($t.Length -gt 100) { $t = $t.Substring(0, 100) }
  return $t
}
function Pre-Of($x, [string]$date) {
  $o = [ordered]@{}
  $ck = @(([string](Prop $x 'sign_cont')) -split '[、,，;；]' | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '未完成$' } | ForEach-Object { $_ -replace '\s*未完成$', '' } | Where-Object { $_ -match '^[A-Za-z\u4e00-\u9fff ]{1,8}$' })
  if ($ck.Count) { $o.ck = $ck }
  if ([string](Prop $x 'is_cancer') -eq 'Y') { $o.ca = $true }
  $an = [string](Prop $x 'type_anaes'); if ($an -match '^[A-Za-z]{1,6}$') { $o.an = $an.ToUpper() }
  $rm = Rm-Clean (Prop $x 'remark_equit'); if ($rm) { $o.rm = $rm }
  $pm = [string](Prop $x 'mins_op_plan'); if ($pm -match '^(\d{1,2}):(\d{2})') { $m = [int]$Matches[1] * 60 + [int]$Matches[2]; if ($m -ge 5 -and $m -le 900) { $o.pm = $m } } elseif ($pm -match '^\d{1,3}$' -and [int]$pm -ge 5 -and [int]$pm -le 900) { $o.pm = [int]$pm }
  $sid = [string](Prop $x 'scheduleid')
  if ($sid) {
    $eq = Eq-Of $date $sid; if (@($eq).Count) { $o.eq = @($eq) }
    $c = Chart-Of $date $sid; if ($c -and $c.icu) { $o.icu = $true }
  }
  if ($o.Count) { return $o }; return $null
}

function Collect([switch]$Show) {
  $date = Get-Date -Format 'yyyy-MM-dd'
  if (-not $script:Dept) { $script:Dept = Find-Dept -Show:$Show }
  if ($Show) { Write-Host ('泌尿科代碼：' + $(if ($script:Dept) { $script:Dept } else { '（找不到，先讀全部再用科別名稱挑）' })) }
  $roomsRaw = @(Icc '/FormIccHomeDetail' @{ id_type_med = $script:Dept; stat_room = '' })
  if ($Show) { Write-Host ('房間數：' + $roomsRaw.Count); if ($roomsRaw.Count) { Write-Host ('  房間的欄位：' + (Keys $roomsRaw[0])) } }
  $rooms = @(); $sids = @(); $first = $true; $old = 0
  foreach ($rm in $roomsRaw) {
    $rn = Clean (Prop $rm 'name_room') 12
    foreach ($it in @(Prop $rm 'detail_sche')) {
      if ($null -eq $it) { continue }
      $tp = [string](Prop $it 'time_plan_s'); if ($tp -match '(\d{4})[-/](\d{1,2})[-/](\d{1,2})' -and ('{0}-{1:D2}-{2:D2}' -f $Matches[1], [int]$Matches[2], [int]$Matches[3]) -ne $date) { $old++; continue }   # 不是今天的刀
      if ($Show -and $first) { Write-Host ('  每台（時間軸）的欄位：' + (Keys $it)) }
      $sid = Prop $it 'scheduleid'
      $c = $null; if ($sid) { $c = Chart-Of $date $sid -Show:($Show -and $first) }
      $first = $false
      $med = if ($c) { $c.med } else { Clean (Prop $it 'type_med') 20 }
      if ($med -and $Cfg.LiveDeptName -and ($med -notlike ('*' + $Cfg.LiveDeptName + '*'))) { continue }   # 不是本科的刀
      if (-not $med -and -not $script:Dept) { continue }   # 沒科別又沒用科別查 → 不確定是本科，不收
      $s = ''; $op = ''; $t = ''
      if ($c) { $s = $c.s; if (-not $s) { $s = $c.vs }; $op = $c.op; $t = $c.t }
      if (-not $s) { $s = Clean (Prop $it 'name_vs') 12 }
      if (-not $t) { $t = Clean (Prop $it 'type_op') 10 }
      $p = ''; if ($c) { $p = $c.p }; if (-not $p) { $p = Ptag-Of $it }
      $sids += [string]$sid
      $rooms += [ordered]@{ r = $rn; p = $p; s = $s; op = $op; t = $t; ps = (HM (Prop $it 'time_plan_s')); pe = (HM (Prop $it 'time_plan_e')); as = (HM (Prop $it 'time_act_s')); ae = (HM (Prop $it 'time_act_e')) }
    }
  }
  # 急診刀等待超過 24／48 小時（全院名單 → 只留本科，只取房號、主刀、預計時間）
  $er = @(); $seen = @{}
  foreach ($ct in @('C', 'B')) {
    try {
      $L = @(Icc '/ListIccHomeCountDetail' @{ date_op = $date; code_type = $ct })
      if ($Show) { Write-Host ('急診等待 ' + $(if ($ct -eq 'C') { '48' } else { '24' }) + ' 小時名單（全院）：' + $L.Count + ' 筆'); if ($L.Count) { Write-Host ('  欄位：' + (Keys $L[0])) } }
      foreach ($x in $L) {
        if ([string](Prop $x 'type_med') -notlike ('*' + $Cfg.LiveDeptName + '*')) { continue }
        $e = [ordered]@{ w = $(if ($ct -eq 'C') { 48 } else { 24 }); r = Clean (Prop $x 'name_room') 12; s = (Pick $x @('name_med', 'name_vs') 12); op = (Op-Of $x); t = (Pick $x @('type_op') 10); ad = (Ymd (Pick $x @('date_apply', 'date_op') 20)); ps = HM (Prop $x 'time_plan_s') }   # 主治、術式、刀種、申請日：讓調度板寫出是哪一台（2026-12-30 Tim：等太久找不到是哪台）
        $key = $e.r + '|' + $e.s + '|' + $e.ps
        if ($seen.ContainsKey($key)) { continue }; $seen[$key] = 1; $er += $e
      }
    } catch { if ($Show) { Write-Host ('急診等待名單讀不到：' + (Clean $_.Exception.Message 120)) } }
  }
  # 一大早首頁可能還是昨天的進度（2026-12-30 Tim：早就結束的刀還顯示手術中）：有刀的開始／結束比現在晚 → 先不上傳各房，等今天開刀
  $lim = (Get-Date).AddMinutes(15); $late = @($rooms | Where-Object { ($_.as -and $_.as -gt $lim.ToString('HH:mm')) -or ($_.ae -and $_.ae -gt $lim.ToString('HH:mm')) }).Count
  if ($lim.Date -ne (Get-Date).Date) { $late = 0 }
  if ($late -or $old) { $msg = '首頁有 ' + ($late + $old) + ' 台不是今天的進度（開始／結束比現在晚或日期不同），' + $(if ($late) { '這次不上傳各房' } else { '那幾台不上傳' }); if ($Show) { Write-Host $msg } else { Log $msg } }
  if ($late) { $rooms = @() }
  $erq = @(); try { $erq = Er-Of $date -Show:$Show } catch { if ($Show) { Write-Host (Clean $_.Exception.Message 160) } }
  # 確認是今天的刀（2026-12-30 Tim：自動加的刀是昨天的常規和小夜刀）：首頁沒有日期參數，用今天的術房清單（依日期查）核對 scheduleid 或病人代碼＋主治，對到才標 td；核對不了整批不標，調度板就不自動加
  $tdv = $false
  try {
    $T = @(Sche-Raw $date); $ks = @{}
    if (-not @($T | Where-Object { (Pick $_ @('type_op') 10) -notmatch '急|777' }).Count) { $tdv = $true }   # 今天術房清單查得到、但沒有常規刀（假日，只有急刀或全空）→ 首頁剩的都是前幾天的，全部不算今天（2027-01-01 Tim：假日沒刀卻顯示門診刀）
    foreach ($x in $T) {
      foreach ($pn in @($x.PSObject.Properties | Where-Object { $_.Name -match '^(scheduleid|id_?sche(dule)?|sche(dule)?_?id)$' })) { if ($pn.Value) { $ks['s|' + [string]$pn.Value] = 1 } }
      $pp = Ptag-Of $x; $ss = Pick $x @('name_med', 'name_vs') 12; if ($pp -and $ss) { $ks['p|' + $pp + '|' + $ss] = 1 }
    }
    for ($i = 0; $i -lt $rooms.Count; $i++) {
      $rw = $rooms[$i]
      if (($sids[$i] -and $ks.ContainsKey('s|' + $sids[$i])) -or ($rw.p -and $ks.ContainsKey('p|' + $rw.p + '|' + $rw.s))) { $rw['td'] = $true; $tdv = $true }
    }
    # 首頁時間軸只列部分的刀（2026-12-31 Tim：6 房應該 4 台、調度板只有 1 台）：今天術房清單有、首頁沒有的常規刀也補上（標 td；沒有實際時間）
    #   同一位病人＋主治首頁已經有就不重複；急刀、777、還沒排房（ER）的交給急診刀，不放進各房
    $have = @{}; foreach ($rw in $rooms) { if ($rw.p) { $k0 = $rw.p + '|' + $rw.s; $have[$k0] = 1 + [int]$have[$k0] } }
    $sset = @{}; foreach ($q in $sids) { if ($q) { $sset[$q] = 1 } }
    $add = 0
    foreach ($x in $T) {
      $sid = [string](Prop $x 'scheduleid'); if ($sid -and $sset.ContainsKey($sid)) { continue }
      $tt = Pick $x @('type_op') 10; if ($tt -match '急|777') { continue }
      $rr = Pick $x @('name_room', 'room') 12; if (-not $rr -or $rr -match '^(ER|急)') { continue }
      $pp = Ptag-Of $x; $ss = Pick $x @('name_med', 'name_vs') 12; if (-not $ss) { continue }
      if ($pp -and [int]$have[$pp + '|' + $ss] -gt 0) { $have[$pp + '|' + $ss]--; continue }
      $rooms += [ordered]@{ r = $rr; p = $pp; s = $ss; op = (Op-Of $x); t = $tt; ps = (HM (Prop $x 'time_plan_s')); pe = ''; as = ''; ae = ''; td = $true }; $sids += $sid; $add++; $tdv = $true
    }
    $preS = @{}; foreach ($x in $T) { $q = [string](Prop $x 'scheduleid'); if ($q) { try { $pr = Pre-Of $x $date; if ($pr) { $preS[$q] = $pr } } catch {} } }
    for ($i = 0; $i -lt $rooms.Count; $i++) { if ($sids[$i] -and $preS.ContainsKey([string]$sids[$i])) { $rooms[$i]['pr'] = $preS[[string]$sids[$i]] } }
    if ($Show) { Write-Host ('今天術房清單核對：' + $T.Count + ' 筆；確認是今天的 ' + @($rooms | Where-Object { $_['td'] }).Count + '／' + $rooms.Count + ' 台（首頁沒有、從術房清單補 ' + $add + ' 台）') }
  } catch { if ($Show) { Write-Host ('今天術房清單核對失敗：' + (Clean $_.Exception.Message 120)) } }
  return [ordered]@{ date = $date; tdv = $tdv; rooms = $rooms; er = $er; erq = $erq; hq = $script:HQ; tk = $script:TK; cal = $script:CalO }
}

# 術房清單（ListOpSche，可選日期）：明天的泌尿科名單。欄位名稱還沒實測，各欄位依序試幾個可能的名稱（-Probe 會列出真正的欄位名稱）
function Pick($x, [string[]]$names, [int]$max) { foreach ($n in $names) { $v = Clean (Prop $x $n) $max; if ($v) { return $v } }; return '' }
function Op-Of($x) {
  $ops = @(); foreach ($on in @('operationName1', 'operationName2', 'operationName3', 'operationName', 'operation', 'name_op')) { $v = Clean (Prop $x $on) 60; if ($v -and $ops -notcontains $v) { $ops += $v } }
  return (Clean ($ops -join ' + ') 80)
}
function Sche-Raw([string]$date, [switch]$Show) {
  if (-not $script:Dept) { $script:Dept = Find-Dept }
  if (-not $script:Dept) { throw '找不到泌尿科代碼' }
  $L = @(Icc '/ListOpSche' ([ordered]@{ date_op = $date; name_op = ''; name_op_firm = ''; id_type_med = $script:Dept; id_med = ''; type_op = ''; id_emergency_wait_24 = ''; id_emergency_wait_48 = '' }))
  if ($Show) { Write-Host ('術房清單 ' + $date + '：' + $L.Count + ' 筆'); if ($L.Count) { Write-Host ('  欄位：' + (Keys $L[0])) } }
  $out = @()
  foreach ($x in $L) {
    $med = Pick $x @('type_med', 'name_type_med') 20
    if ($med -and $Cfg.LiveDeptName -and ($med -notlike ('*' + $Cfg.LiveDeptName + '*'))) { continue }
    $out += $x
  }
  return $out   # 呼叫端用 @( ) 包起來
}
function Sche-Of([string]$date, [switch]$Show) {
  $rows = @()
  foreach ($x in @(Sche-Raw $date -Show:$Show)) {
    $rw = [ordered]@{ r = (Pick $x @('name_room', 'room') 12); s = (Pick $x @('name_med', 'name_vs') 12); op = (Op-Of $x); t = (Pick $x @('type_op') 10); ps = (HM (Prop $x 'time_plan_s')) }
    if (-not $Show) { $pp = Ptag-Of $x; if ($pp) { $rw.p = $pp }; try { $pr = Pre-Of $x $date; if ($pr) { $rw.pr = $pr } } catch {} }   # 明天的術前準備（調度板用病人代碼＋主治對）
    $rows += $rw
  }
  return ,$rows
}
# 今天的急診刀：術房清單（ListOpSche）今天、刀種含急／777 的（2026-12-28 實測：還沒排房的急刀也在這裡，術房顯示 ER）
# 只取房號、主治、術式、刀種、狀態、開單時間；特殊器械備註、診斷、姓名病歷號都不讀
$script:ErT = @{}   # 日期|scheduleid → 第一次看到的刀種（看出「急刀 → 緊急刀」升級）；只在記憶體
# 估計要等多久：全院（含其他科）還沒開始的急診刀，只用刀種、申請時間、術式（Tim 2026-12-28 同意），在這台電腦算完就丟，不存、不上傳
function Rooms-At([datetime]$t, [switch]$Hi) {   # 這個時間同時開急刀的房間數；範圍取低（-Hi 取高）；大夜乘效率
  $hm = $t.ToString('HH:mm'); $v = '2'; $best = ''
  foreach ($p in ([string]$Cfg.ErRooms -split ',')) { $kv = $p.Trim() -split '='; if ($kv.Count -eq 2 -and $kv[0] -match '^\d{2}:\d{2}$' -and $kv[0] -le $hm -and $kv[0] -ge $best) { $best = $kv[0]; $v = $kv[1].Trim() } }
  $ab = $v -split '-'; $n = [double]$(if ($Hi) { $ab[-1] } else { $ab[0] })
  if ($hm -ge '16:00' -and $script:EveFree -gt 0 -and $t.Date -eq $script:EveDay) { $n = $script:EveFree }   # 今天小夜：用 7 − 被占用的房
  if ($hm -lt '08:00') { $n = $n * [double]$Cfg.ErNightSlow }
  return [Math]::Max(0.5, $n)
}
function Eta-Min([double]$work, [datetime]$from, [switch]$Hi) {   # 前面各台加起來的「房間‧分鐘」，依各時段房間數一分鐘一分鐘消化；跨時段房間數會變
  $t = $from; $min = 0
  while ($work -gt 0 -and $min -lt 2880) { $work -= (Rooms-At $t -Hi:$Hi); $t = $t.AddMinutes(1); $min++ }
  return $min
}
# 今天小夜還能接急刀的房：全院時間軸（只看各房時間，不看病人、不存不上傳），有刀已開始、沒結束、而且 6 小時內開始的房算被占用
$script:EveFree = 0; $script:EveDay = [datetime]::MinValue
function Eve-Free {
  $script:EveFree = 0
  try {
    $now = Get-Date; $hm = $now.ToString('HH:mm'); $busy = 0
    foreach ($rm in @(Icc '/FormIccHomeDetail' @{ id_type_med = ''; stat_room = '' })) {
      $b = $false
      foreach ($it in @(Prop $rm 'detail_sche')) { $as = HM (Prop $it 'time_act_s'); $ae = HM (Prop $it 'time_act_e'); if ($as -and -not $ae -and ($now - [datetime]($now.ToString('yyyy-MM-dd') + ' ' + $as)).TotalHours -lt 6 -and $as -le $hm) { $b = $true } }
      if ($b) { $busy++ }
    }
    $script:EveFree = [Math]::Max(2, [int]$Cfg.ErEveTotal - $busy); $script:EveDay = $now.Date
  } catch {}
}
# 刀種分類（2026-12-30 Tim：全院緊急 10 台卻顯示 0，刀種要都認對）：先看 Tim 在調度板選的對照（上傳時伺服器回傳 tmap），再用內建規則；認不出來回 '?'
# s＝777（比插刀更緊急的最優先刀，2026-12-30 Tim）、i＝插刀、u＝緊急、g＝一般急、r＝常規、e＝小夜（r、e 不算急診刀）
$script:TMap = @{}
# 不能叫 Cls：PowerShell 內建 cls＝清除畫面（別名比函式優先），2026-12-30 probe 跑到一半整個畫面清空、刀種全部認不出來就是這個
function Op-Kind([string]$t) {
  $t = Clean $t 20
  if ($script:TMap.ContainsKey($t)) { return [string]$script:TMap[$t] }
  if ($t -match '777') { return 's' }
  if ($t -match '插刀') { return 'i' }
  if ($t -match '(?i)緊急|特急|超急|STAT|emergent') { return 'u' }
  if ($t -match '^(急刀|急診刀?|急診手術|一般急(刀|診)?|急)$') { return 'g' }
  if ($t -match '小夜') { return 'e' }
  if ($t -match '常規|排刀|門診|自費') { return 'r' }
  if ($t -match '急') { return '?' }
  return 'r'
}
function IsEr([string]$t) { $c = Op-Kind $t; return ($c -eq 's' -or $c -eq 'i' -or $c -eq 'u' -or $c -eq 'g' -or $c -eq '?') }
function Pri([string]$t) { switch (Op-Kind $t) { 's' { return 0 } 'i' { return 1 } 'u' { return 2 } default { return 3 } } }   # 排隊順序：777 → 插刀 → 緊急 → 一般急
function Mins([string]$op) {   # 依術式粗估一台幾分鐘
  if ($op -match '(?i)transplant|移植|liver|aort|dissection') { return 360 }
  if ($op -match '(?i)davinci|robot|PCNL|craniotomy|laparotomy|whipple|nephrectomy|cystectomy|CABG') { return 150 }
  if ($op -match '(?i)cysto|double|DJ\b|I&D|debrid|incision|drain|removal|biopsy|reduction') { return 40 }
  return 75
}
function Pending($x) { $r = Pick $x @('name_room') 12; $st = Pick $x @('status_op') 10; $fin = ($st -match '完成|結束|取消|刪除|停刀|作廢|退單|退回|改期|撤') -and ($st -notmatch '未'); return (($st -match '未') -or $r -eq 'ER' -or -not $r) -and -not $fin }   # 「未完成」不算完成（2026-12-30）
# 預估接刀校正（2026-12-30 Tim：預估接刀太樂觀，依實際接刀時間慢慢調整）：全院每台等候中的急診刀每小時記一次「當時估要等幾分」（只在記憶體），
# 接刀（叫刀、排進房開始或完成）時算實際等了幾分。out\er-cal.json 只存日期、時段（d 白班、e 小夜、n 大夜）和兩個分鐘數，不存哪一台、哪一科；只上傳各時段的倍數與台數。
# 倍數＝(實際總分 + ErCalPrior) ÷ (預估總分 + ErCalPrior)：台數少時接近 1，不會一兩台就大幅修正；限制在 1～4 倍。
# 2027-01-01 Tim：預估還是太快。白班算出 0.54（把預估再縮短一半）是偏差：只記得到「已經接了」的刀，還在等的、等很久的都沒算進來（越慢的越晚才進紀錄）→ 不再讓校正把預估變得更早，只會往後調。
$script:CalSnap = @{}
$CalFile = Join-Path $OutDir 'er-cal.json'
$script:Cal = @()
try { if (Test-Path -LiteralPath $CalFile) { $j = Get-Content -LiteralPath $CalFile -Raw -Encoding UTF8 | ConvertFrom-Json; $script:Cal = @($j | ForEach-Object { $_ } | Where-Object { $null -ne $_ -and $_.b }) } } catch {}
function Shift-Of([datetime]$t) { if ($t.Hour -lt 8) { return 'n' }; if ($t.Hour -lt 16) { return 'd' }; return 'e' }
function Cal-Ratio([string]$b) {
  $p = 0.0; $a = 0.0; $n = 0
  foreach ($r in $script:Cal) { if ($r.b -eq $b) { $p += [double]$r.p; $a += [double]$r.a; $n++ } }
  $K = 600.0; try { $K = [Math]::Max(0, [double]$Cfg.ErCalPrior) } catch {}
  if ($p + $K -le 0) { return @{ r = 1.0; n = 0 } }
  return @{ r = [Math]::Round([Math]::Max(1.0, [Math]::Min(4.0, ($a + $K) / ($p + $K))), 2); n = $n }
}
function Cal-Out {
  $o = [ordered]@{ c = @($script:Cal).Count; r = [ordered]@{}; k = [ordered]@{} }
  foreach ($b in 'd', 'e', 'n') { $x = Cal-Ratio $b; $o.r[$b] = [double]$x.r; $o.k[$b] = [int]$x.n }
  return $o
}
function Cal-Done($state, [datetime]$now) {
  $add = $false
  foreach ($sid in @($script:CalSnap.Keys)) {
    $st = $state[$sid]; $sn = @($script:CalSnap[$sid])
    if ($st -eq 'wait') { continue }
    if ($st -eq 'start') { foreach ($q in $sn) { $a = [int]($now - $q.at).TotalMinutes; if ($q.p -ge 10 -and $a -ge 0 -and $a -lt 4320) { $script:Cal += [pscustomobject]@{ d = $now.ToString('yyyy-MM-dd'); b = $q.b; p = [int]$q.p; a = $a }; $add = $true } } }
    if ($st -or ($sn.Count -and ($now - $sn[0].at).TotalHours -gt 48)) { $script:CalSnap.Remove($sid) }   # 接了、取消了，或兩天都沒消息就丟掉
  }
  if ($add) {
    $cut = $now.AddDays(-30).ToString('yyyy-MM-dd'); $script:Cal = @($script:Cal | Where-Object { $_.d -ge $cut } | Select-Object -Last 400)
    try { (ConvertTo-Json -InputObject @($script:Cal) -Compress) | Set-Content -LiteralPath $CalFile -Encoding UTF8 } catch {}
  }
}
function Er-Of([string]$date, [switch]$Show) {
  # 2026-12-30 院內比較：術房清單（ListOpSche）依手術日分開放，前幾天開單還沒開的急診刀要去那天查 → 今天～前 ErDays 天一起排；
  # 術房清單的刀種只寫「急刀」，首頁細節（ListIccChartPatiDetail）才寫得出「緊急刀」→ 還沒開的急診刀每 10 分鐘問一次細節的刀種（看得出升級）
  $rows = @(); $uro = @(); $wait = @(); $seen = @{}; $tk = @{}; $state = @{}
  $nd = 7; try { $nd = [Math]::Max(0, [Math]::Min(14, [int]$Cfg.ErDays)) } catch {}
  if (-not $script:ErDay) { $script:ErDay = @{} }   # 前 2 天以前的清單 10 分鐘才重查一次（很少變，少打幾次）
  $script:HQ = $null; $script:TK = @()
  if ((Get-Date).ToString('HH:mm') -ge '16:00') { Eve-Free }
  $ok = $false
  for ($i = 0; $i -le $nd; $i++) {
    $dd = ([datetime]$date).AddDays(-$i).ToString('yyyy-MM-dd')
    $all = @(); $cc = $script:ErDay[$dd]
    if ($i -ge 2 -and $cc -and ((Get-Date) - $cc.at).TotalMinutes -lt 10) { $all = $cc.v } else {
    try { $all = @(Icc '/ListOpSche' ([ordered]@{ date_op = $dd; name_op = ''; name_op_firm = ''; id_type_med = ''; id_med = ''; type_op = ''; id_emergency_wait_24 = ''; id_emergency_wait_48 = '' })); if ($i -eq 0) { $ok = $true } } catch { if ($Show) { Write-Host ('  術房清單 ' + $dd + ' 讀不到：' + (Clean $_.Exception.Message 120)) }; continue }
    if ($i -ge 2) { $script:ErDay[$dd] = @{ at = (Get-Date); v = $all } } }
    foreach ($x in $all) {
      $t = Clean ([string](Prop $x 'type_op')) 20; $pend = Pending $x
      if (-not (IsEr $t)) { if ($i -eq 0) { $t0 = $(if ($t) { $t } else { '（空白）' }); if ($tk.ContainsKey($t0)) { $tk[$t0]++ } else { $tk[$t0] = 1 } }; continue }
      $sid = [string](Prop $x 'scheduleid')
      if ($sid -and -not $state.ContainsKey($sid)) { $st0 = Pick $x @('status_op') 10; $state[$sid] = $(if ($pend) { if ($st0 -match '叫刀') { 'start' } else { 'wait' } } elseif ($st0 -match '取消|刪除|停刀|作廢|退單|退回|改期|撤') { 'cx' } else { 'start' }) }   # 給預估接刀校正
      if ($i -gt 0 -and -not $pend) { continue }
      if ($sid) { if ($seen.ContainsKey($sid)) { continue }; $seen[$sid] = 1 }
      $c2 = $null; if ($pend -and $sid) { $c2 = Chart-Of $dd $sid -MaxAge 10; if ($c2 -and $c2.t -and (IsEr $c2.t)) { $t = $c2.t } }
      if ($tk.ContainsKey($t)) { $tk[$t]++ } else { $tk[$t] = 1 }
      $key = ([string](Prop $x 'date_apply') + ' ' + [string](Prop $x 'time_apply')).Trim()
      $st = Pick $x @('status_op') 10; $called = ($st -match '叫刀')   # 已叫刀＝正在接，不算在前面排隊
      if ($pend) { $wait += [pscustomobject]@{ sid = $sid; p = (Pri $t); c = (Op-Kind $t); key = $key; k = $called; m = (Mins ([string](Prop $x 'operationName'))); f = [bool](-not ($c2 -and $c2.t)) } }
      if ([string](Prop $x 'type_med') -notlike ('*' + $Cfg.LiveDeptName + '*')) { continue }   # 下面只留泌尿科的（其他科只算台數，不上傳）
      $k = $date + '|' + $sid
      if ($sid -and -not $script:ErT.ContainsKey($k)) { $script:ErT[$k] = $t }
      $up = [bool]($sid -and (Op-Kind $t) -eq 'u' -and (Op-Kind $script:ErT[$k]) -ne 'u')
      # b＝床號（2026-12-31 Tim：資訊室同意讀泌尿科急診刀床號）；註解不能寫在雜湊表那一行中間（# 後面整行都被當註解，少了 } 整支程式解析失敗）
      $e = [ordered]@{ r = (Pick $x @('name_room') 12); s = (Pick $x @('name_med', 'name_vs') 12); op = (Op-Of $x); t = $t; st = (Pick $x @('status_op') 10); b = (Pick $x @('no_bed', 'bed_no', 'name_bed') 12); ps = (HM (Prop $x 'time_apply')); ad = (Ymd (Prop $x 'date_apply')); c = (Op-Kind $t); up = $up; q = -1; eta = -1; eta2 = -1 }
      if ($called) { $e.k = $true }
      if ($pend -and $i -ge 1 -and -not $called -and ($i -ge 2 -or -not $c2)) { $e.ck = $true }   # 放超過一天、細節也查不到 → 可能取消或開完沒改狀態，請人確認
      $rows += $e; if ($pend -and -not $called) { $uro += [pscustomobject]@{ e = $e; sid = $sid; key = $key; mid = $null } }
    }
    $all = $null
  }
  if (-not $ok) { throw '今天的術房清單讀不到' }
  $script:TK = @($tk.Keys | Sort-Object | Select-Object -First 40 | ForEach-Object { [ordered]@{ t = $_; n = [int]$tk[$_]; c = (Op-Kind $_) } })   # 全院刀種原文＋台數（只有刀種文字，不含病人資料），給調度板「刀種對照」
  $now = Get-Date; $cr = Cal-Ratio (Shift-Of $now)
  foreach ($u in $uro) {
    if (-not $u.key) { continue }   # 沒有申請時間 → 無法推估
    $p = Pri $u.e.t; $n = 0; $m = 0
    foreach ($w in $wait) { if ($w.sid -eq $u.sid -or -not $w.key -or $w.k) { continue }; if ($w.p -lt $p -or ($w.p -eq $p -and $w.key -lt $u.key)) { $n++; $m += $w.m + [int]$Cfg.ErTurn } }
    $u.e.q = $n; $hi = Eta-Min $m $now -Hi; $lo = Eta-Min $m $now
    $u.e.eta = [int][Math]::Round($hi * $cr.r); $u.e.eta2 = [int][Math]::Round($lo * $cr.r)   # 已乘上這個時段的校正倍數
    if ($u.sid) { $u.mid = [int](($hi + $lo) / 2) }
  }
  # 校正用：全院每台等候中的急診刀每小時記一次當時估要等幾分（未校正的中間值；其他科也只在記憶體，不上傳）
  $um = @{}; foreach ($u in $uro) { if ($u.sid -and $u.mid -ne $null) { $um[$u.sid] = $u.mid } }
  foreach ($w in $wait) {
    if (-not $w.sid -or -not $w.key -or $w.k) { continue }
    $sn = @(); if ($script:CalSnap.ContainsKey($w.sid)) { $sn = @($script:CalSnap[$w.sid]) }
    if ($sn.Count -and ($now - $sn[-1].at).TotalMinutes -lt 60) { continue }
    if ($sn.Count -ge 24) { continue }
    $mid = $null
    if ($um.ContainsKey($w.sid)) { $mid = $um[$w.sid] }
    else { $m = 0; foreach ($v in $wait) { if ($v.sid -eq $w.sid -or -not $v.key -or $v.k) { continue }; if ($v.p -lt $w.p -or ($v.p -eq $w.p -and $v.key -lt $w.key)) { $m += $v.m + [int]$Cfg.ErTurn } }; $mid = [int]((Eta-Min $m $now -Hi) + (Eta-Min $m $now)) / 2 }
    $script:CalSnap[$w.sid] = @($sn + @([pscustomobject]@{ at = $now; p = [int]$mid; b = (Shift-Of $now) }))
  }
  Cal-Done $state $now
  $script:CalO = Cal-Out
  $script:HQ = [ordered]@{ u = @($wait | Where-Object { $_.p -eq 2 }).Count; g = @($wait | Where-Object { $_.p -eq 3 }).Count; x = @($wait | Where-Object { $_.c -eq '?' }).Count; s = @($wait | Where-Object { $_.p -eq 0 }).Count; i = @($wait | Where-Object { $_.p -eq 1 }).Count; y = @($wait | Where-Object { $_.p -eq 3 -and $_.f }).Count }
  # y＝一般急裡細節查不到、看不出有沒有升級緊急刀的台數（2027-01-02 Tim：紙本緊急 20 張、網站 11）
  if ($Show) { Write-Host ('  全院等候中的急診刀（今天～前 ' + $nd + ' 天）：緊急 ' + $script:HQ.u + '、一般急 ' + $script:HQ.g + ' 台（只上傳台數）') }
  $wait = $null
  if ($Show) { Write-Host ('今天泌尿科急診刀（術房清單，含前 ' + $nd + ' 天還沒開的）：' + $rows.Count + ' 台') }
  return ,$rows
}

# 名單第一次出現的時間記在 out\or-live-first.txt（只有日期、時間、台數），確認明天刀表幾點上線
$FirstFile = Join-Path $OutDir 'or-live-first.txt'
function First-Seen([string]$date, [int]$n) {
  $have = @{}; if (Test-Path -LiteralPath $FirstFile) { foreach ($l in Get-Content -LiteralPath $FirstFile -Encoding UTF8) { $p = $l -split '\s+'; if ($p.Count -ge 3) { $have[$p[0]] = $p[1] + ' ' + $p[2] } } }
  if ($have.ContainsKey($date)) { return $have[$date] }
  if ($n -le 0) { return '' }
  $t = Get-Date -Format 'yyyy-MM-dd HH:mm'
  Add-Content -LiteralPath $FirstFile -Value ($date + ' ' + $t + ' ' + $n + '台') -Encoding UTF8
  Log ($date + ' 的術房清單第一次出現：' + $n + ' 台')
  return $t
}
$script:TmrN = @{}   # 日期 → 上次台數（連兩次一樣才算完整）
# 排程狀態（ListOpScheDetail）不用：2026-12-29 院內實測選明天時回的是今天的刀，不能當明天刀表（明天仍以 HIS 為準）。
# 過去日期（Tim 2026-12-29：過去的日期也可以讀；只讀、不取姓名病歷號）：術房清單 ListOpSche 依日期查，只留房號、主刀、術式、刀種、狀態
$script:Past = @{}; $script:PastAt = $null
function Past([switch]$Show) {
  $n = 0; try { $n = [int]$Cfg.PastDays } catch {}
  if ($n -le 0) { return @() }
  $out = @()
  for ($k = 1; $k -le [Math]::Min(7, $n); $k++) {
    $d = (Get-Date).AddDays(-$k).ToString('yyyy-MM-dd'); $rows = @()
    foreach ($x in @(Sche-Raw $d -Show:$Show)) { $rows += [ordered]@{ r = (Pick $x @('name_room', 'room') 12); p = (Ptag-Of $x); s = (Pick $x @('name_med', 'name_vs') 12); op = (Op-Of $x); t = (Pick $x @('type_op') 10); st = (Pick $x @('status_op') 10) } }
    $out += [ordered]@{ date = $d; rows = $rows }
  }
  return $out
}
function Tmr([switch]$Show) {
  $d = (Get-Date).AddDays(1).ToString('yyyy-MM-dd')
  $rows = Sche-Of $d -Show:$Show; $src = '術房清單'
  $n = $rows.Count
  $stable = ($n -gt 0 -and $script:TmrN.ContainsKey($d) -and $script:TmrN[$d] -eq $n)
  $script:TmrN[$d] = $n
  $first = ''; if (-not $Show) { $first = First-Seen $d $n }
  return [ordered]@{ date = $d; n = $n; stable = $stable; first = $first; src = $src; rows = $rows }
}

# ---------- 自動更新（AutoUpdate = true 才做；只更新 manifest.json 列的檔，個人設定 or-sync-local.ini／or-sync-key.ini 不動） ----------
# 下載 manifest.json（每個檔的 SHA-256）→ 和本機不同的檔先下載到 out\update，全部核對 SHA-256 都對才覆蓋（舊檔先備份到 out\backup）；
# 任何一個下載失敗或雜湊不符就整批放棄、保留舊版，下次再試。覆蓋後 or-live 自己發現檔案變了會重新啟動。
function Sha([byte[]]$b) { $h = [Security.Cryptography.SHA256]::Create(); return (($h.ComputeHash($b) | ForEach-Object { $_.ToString('x2') }) -join '') }
function Get-Bytes([string]$u) {
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
  $wc = New-Object System.Net.WebClient; $wc.Headers['Cache-Control'] = 'no-cache'
  return $wc.DownloadData($u + '?t=' + [DateTime]::UtcNow.Ticks)
}
# HIS 匯入（or-auto）正在跑就先不更新、不重新啟動，等它跑完
function Auto-Busy {
  if ($script:Job -and $script:Job.p -and -not $script:Job.p.HasExited) { return $true }
  try { return [bool](@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction Stop | Where-Object { $_.CommandLine -like '*or-auto.ps1*' }).Count) } catch { return $false }
}
function Self-Update {
  if (@('1', 'true', 'yes', 'on') -notcontains ([string]$Cfg.AutoUpdate).ToLower()) { return }
  if (Auto-Busy) { $script:UpdAt = (Get-Date).AddMinutes(-[Math]::Max(5, [int]$Cfg.UpdateMin) + 2); return }
  $base = $Cfg.UpdateUrl.TrimEnd('/') + '/'
  $man = [Text.Encoding]::UTF8.GetString((Get-Bytes ($base + 'manifest.json'))) | ConvertFrom-Json
  $todo = @()
  foreach ($p in $man.files.PSObject.Properties) {
    $n = $p.Name; $want = [string]$p.Value
    if ($n -notmatch '^[\w.-]+$' -or $n -match 'local|key') { continue }   # 只收同一個資料夾的一般檔名；個人設定不碰
    $f = Join-Path $Root $n
    $have = if (Test-Path -LiteralPath $f) { Sha ([IO.File]::ReadAllBytes($f)) } else { '' }
    if ($have -ne $want) { $todo += [pscustomobject]@{ n = $n; want = $want } }
  }
  if (-not $todo.Count) { return }
  $tmp = Join-Path $OutDir 'update'; if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force }; New-Item -ItemType Directory -Path $tmp | Out-Null
  foreach ($t in $todo) {
    $b = Get-Bytes ($base + $t.n)
    if ((Sha $b) -ne $t.want) { Log ('自動更新：' + $t.n + ' 核對不符（可能還在同步），這次不更新'); return }
    [IO.File]::WriteAllBytes((Join-Path $tmp $t.n), $b)
  }
  $bak = Join-Path $OutDir 'backup'; if (-not (Test-Path -LiteralPath $bak)) { New-Item -ItemType Directory -Path $bak | Out-Null }
  foreach ($t in $todo) {
    $f = Join-Path $Root $t.n
    if (Test-Path -LiteralPath $f) { Copy-Item -LiteralPath $f -Destination (Join-Path $bak $t.n) -Force }
    Copy-Item -LiteralPath (Join-Path $tmp $t.n) -Destination $f -Force
  }
  Log ('自動更新：已更新 ' + $todo.Count + ' 個檔（' + (($todo | ForEach-Object { $_.n }) -join '、') + '）')
}

function Upload($data) {
  if (-not $Cfg.UploadKey -or -not $Cfg.UploadUrl) { Log '沒有 UploadKey／UploadUrl，不上傳（在調度板「📥 匯入刀表 › 🤖 自動匯入」產生金鑰，貼到 or-sync-local.ini）'; return $false }
  $json = [ordered]@{ token = ''; action = 'orLive'; key = $Cfg.UploadKey; data = $data } | ConvertTo-Json -Compress -Depth 10
  $r = Invoke-RestMethod -Uri $Cfg.UploadUrl -Method Post -ContentType 'text/plain; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 60
  # 伺服器忙（別人在存檔佔住鎖）：20 秒後重傳一次；再不行下一輪自動補
  if (($r.ok -and $r.value -and $r.value.skip -eq 'busy') -or (-not $r.ok -and [string]$r.err -match '鎖定|(?i)lock')) { Log '伺服器忙，20 秒後重傳'; Start-Sleep -Seconds 20; $r = Invoke-RestMethod -Uri $Cfg.UploadUrl -Method Post -ContentType 'text/plain; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 60 }
  if (-not $r.ok) { Log ('上傳被拒：' + (Clean $r.err 60)); return $false }
  if ($r.value -and $r.value.tmap) { $m = @{}; foreach ($p in $r.value.tmap.PSObject.Properties) { if ([string]$p.Value -match '^[siugre]$') { $m[(Clean $p.Name 20)] = [string]$p.Value } }; $script:TMap = $m }   # Tim 在調度板選的刀種對照
  if ($r.value -and $r.value.skip -eq 'busy') { Log '伺服器還是忙，下一輪自動補傳' } elseif ($r.value -and $r.value.skip) { Log ('別台剛傳過比較完整的資料，這次沒蓋掉（' + $r.value.skip + '）') }
  return $true
}

# 急診刀來源比較（2026-12-30 Tim：術房清單只寫急刀、病患手術資訊才有緊急刀、未排刀也有 ER，昨天開單的可能要查昨天）：只在 -Probe 跑，只讀。
# 每個來源今天～前 6 天各查一次，只印欄位名稱、筆數、刀種／狀態文字的台數、彼此重疊台數；不印姓名、病歷號、床號等任何病人資料的值，其他科只有台數。
function Kinds($L, [string]$ind) {
  $h = @{}
  foreach ($x in @($L)) {
    foreach ($o in @($x, (Prop $x 'operationInfo'))) {
      if ($null -eq $o -or -not ($o -is [pscustomobject])) { continue }
      foreach ($p in $o.PSObject.Properties) { if ($p.Name -match '(?i)type_op|operationType|operation_type|kind|level|emerg|urgen|status|grade|prio' -and $p.Name -notmatch '(?i)pat|chart|rec|bed|birth|sex|name|diag' -and ($p.Value -is [string] -or $p.Value -is [int] -or $p.Value -is [bool])) { $v = Clean ([string]$p.Value) 20; $k = $p.Name + '＝' + $v; if ($h.ContainsKey($k)) { $h[$k]++ } else { $h[$k] = 1 } } }
    }
  }
  $out = @(); foreach ($k in ($h.Keys | Sort-Object)) { $out += ($k + ' ' + $h[$k]) }; if ($out.Count) { Write-Host ($ind + ($out -join '、')) }
}
function Sid($x) { foreach ($o in @($x, (Prop $x 'operationInfo'))) { foreach ($n in @('scheduleid', 'scheduleId', 'id_schedule', 'schedule_id')) { $v = [string](Prop $o $n); if ($v) { return $v } } }; return '' }
function Idb-Try([string]$date) {   # 病患手術資訊（imedtac IDB），格式還沒確定：幾種網址和日期寫法都試，回傳 @{ list; how }
  $base = $Cfg.LiveApi.TrimEnd('/'); $root = $base -replace '/api$', ''
  foreach ($u in @(($base + '/imedtac/IDB/patientFindByParams'), ($root + '/imedtac/IDB/patientFindByParams'))) {
    foreach ($body in @(@{ date = $date }, @{ date = ($date -replace '-', '/') }, @{ date_op = $date })) {
      try {
        $r = (IccRaw $u ('pageNum=1&pageSize=200') $body) | ConvertFrom-Json
        foreach ($path in @('data.result.list', 'data.list', 'Data', 'data', 'result.list', 'list')) { $o = $r; foreach ($seg in $path -split '\.') { $o = Prop $o $seg }; if ($o -is [array]) { return @{ list = $o; how = (($u -replace '^https?://[^/]+', '') + ' ' + ($body | ConvertTo-Json -Compress) + ' → ' + $path); top = (Keys $r) } } }
        return @{ list = @(); how = (($u -replace '^https?://[^/]+', '') + ' ' + ($body | ConvertTo-Json -Compress) + '：找不到名單，回傳欄位 ' + (Keys $r)); top = '' }
      } catch {}
    }
  }
  return $null
}
$script:IdbType = @{}
function Probe-Remark {   # 2027-01-02 Tim：資訊室同意讀全院急診刀的手術備註，只為了看能不能分辨升級緊急刀；只印台數，不印原文
  Write-Host '--- 急診刀手術備註（全院，只有台數，不印內容）---'
  $tot = 0; $has = 0; $kw = @{}; $seen = @{}
  $K = [ordered]@{ '緊急' = '緊急'; '升級' = '升級|升緊急|改緊急|轉緊急'; '急字' = '急'; 'emerg' = '(?i)emerg'; 'urgent' = '(?i)urgen'; 'STAT' = '(?i)\bstat\b'; '優先' = '優先|先做|先接' }
  foreach ($k in $K.Keys) { $kw[$k] = 0 }
  for ($i = 0; $i -le 7; $i++) {
    $d = (Get-Date).AddDays(-$i).ToString('yyyy-MM-dd')
    try { $all = @(Icc '/ListOpSche' ([ordered]@{ date_op = $d; name_op = ''; name_op_firm = ''; id_type_med = ''; id_med = ''; type_op = ''; id_emergency_wait_24 = ''; id_emergency_wait_48 = '' })) } catch { continue }
    foreach ($x in $all) {
      if (-not (IsEr ([string](Prop $x 'type_op'))) -or -not (Pending $x)) { continue }
      $sid = [string](Prop $x 'scheduleid'); if ($sid) { if ($seen.ContainsKey($sid)) { continue }; $seen[$sid] = 1 }
      $tot++; $r = [string](Prop $x 'remark_op'); if (-not $r.Trim()) { continue }; $has++
      foreach ($k in $K.Keys) { if ($r -match $K[$k]) { $kw[$k]++ } }
    }
    $all = $null
  }
  Write-Host ('  等候中的急診刀 ' + $tot + ' 台，手術備註有寫字 ' + $has + ' 台')
  Write-Host ('  備註含關鍵字的台數：' + (($K.Keys | ForEach-Object { $_ + ' ' + $kw[$_] }) -join '、'))
}
function Probe-Er {
  Write-Host '--- 急診刀來源比較 v2（含未排刀手術；只有欄位名稱、刀種文字、台數）---'
  $today = Get-Date; $S = @{}   # 來源 → scheduleid 集合（等候中）
  foreach ($k in 'list', 'idb', 'wait', 'book') { $S[$k] = @{} }
  for ($i = 0; $i -le 6; $i++) {
    $d = $today.AddDays(-$i).ToString('yyyy-MM-dd')
    try {
      $all = @(Icc '/ListOpSche' ([ordered]@{ date_op = $d; name_op = ''; name_op_firm = ''; id_type_med = ''; id_med = ''; type_op = ''; id_emergency_wait_24 = ''; id_emergency_wait_48 = '' }))
      $er = @($all | Where-Object { IsEr ([string](Prop $_ 'type_op')) }); $pd = @($er | Where-Object { Pending $_ })
      Write-Host ('術房清單 ' + $d + '：全院 ' + $all.Count + ' 筆、急診類 ' + $er.Count + '、還沒開 ' + $pd.Count + '（泌尿 ' + @($pd | Where-Object { [string](Prop $_ 'type_med') -like ('*' + $Cfg.LiveDeptName + '*') }).Count + '）')
      if ($i -eq 0 -and $all.Count) { Write-Host ('  欄位：' + (Keys $all[0])) }
      Kinds $er '  急診類：'
      foreach ($x in $pd) { $v = Sid $x; if ($v) { $S['list'][$v] = (Op-Kind ([string](Prop $x 'type_op'))) } }
    } catch { Write-Host ('術房清單 ' + $d + '：讀不到 ' + (Clean $_.Exception.Message 80)) }
    # 未排刀手術（ListOpBooking，2026-12-30 Tim 提供參數；no_rec_patient＝病歷號篩選，保持空白）
    try {
      $B = @(Icc '/ListOpBooking' ([ordered]@{ date_op = $d; id_type_med = ''; id_med = ''; no_rec_patient = '' }))
      $be = @($B | Where-Object { IsEr ([string](Prop $_ 'type_op')) })
      Write-Host ('未排刀手術 ' + $d + '：全院 ' + $B.Count + ' 筆、急診類 ' + $be.Count + '（泌尿 ' + @($be | Where-Object { [string](Prop $_ 'type_med') -like ('*' + $Cfg.LiveDeptName + '*') }).Count + '）')
      if ($i -eq 0 -and $B.Count) { Write-Host ('  欄位：' + (Keys $B[0])) }
      Kinds $B '  '
      foreach ($x in $be) { $v = Sid $x; if ($v) { $S['book'][$v] = (Op-Kind ([string](Prop $x 'type_op'))) } }
    } catch { Write-Host ('未排刀手術 ' + $d + '：讀不到 ' + (Clean $_.Exception.Message 80)) }
    $g = Idb-Try $d
    if ($null -eq $g) { Write-Host ('病患手術資訊 ' + $d + '：讀不到') }
    else {
      $L = @($g.list); Write-Host ('病患手術資訊 ' + $d + '：' + $L.Count + ' 筆（' + $g.how + '）')
      if ($i -eq 0 -and $L.Count) { Write-Host ('  回傳：' + $g.top); Write-Host ('  每筆欄位：' + (Keys $L[0])); $oi = Prop $L[0] 'operationInfo'; if ($oi) { Write-Host ('  operationInfo 欄位：' + (Keys $oi)) } }
      Kinds $L '  '
      foreach ($x in $L) { $v = Sid $x; $oi = Prop $x 'operationInfo'; if (-not $oi) { $oi = $x }; $t = Pick $oi @('operationType') 10; $t2 = Pick $oi @('operation_type') 20; if ($v) { $script:IdbType[$v] = ($t + $(if ($t2) { '/' + $t2 } else { '' })); if ($t -and $t -ne '1') { $S['idb'][$v] = '' } } }
    }
  }
  foreach ($ct in @('C', 'B')) {
    try { $L = @(Icc '/ListIccHomeCountDetail' @{ date_op = $today.ToString('yyyy-MM-dd'); code_type = $ct }); Write-Host ('首頁等待 ' + $(if ($ct -eq 'C') { '48' } else { '24' }) + ' 小時：' + $L.Count + ' 筆'); Kinds $L '  '; foreach ($x in $L) { $v = Sid $x; if ($v) { $S['wait'][$v] = (Op-Kind ([string](Prop $x 'type_op'))) } } } catch { Write-Host ('首頁等待名單讀不到：' + (Clean $_.Exception.Message 80)) }
  }
  $u = @{}; foreach ($k in $S.Keys) { foreach ($v in $S[$k].Keys) { $c0 = $S[$k][$v]; if ($c0 -eq 'r' -or -not $c0) { $c0 = '' }; if (-not $u.ContainsKey($v) -or ($c0 -and ($u[$v] -eq '' -or $c0 -eq 'u'))) { $u[$v] = $c0 } } }   # 首頁等待名單沒有刀種，不能蓋掉
  # 病患手術資訊的 operationType 是代碼：用同一台在首頁細節的刀種文字對照，看哪一碼是緊急刀
  $map = @{}; foreach ($v in $script:IdbType.Keys) { foreach ($ck in @($script:Chart.Keys | Where-Object { $_ -like ('*|' + $v) })) { $c = $script:Chart[$ck]; if ($c -and $c.t) { $mk = 'operationType ' + $script:IdbType[$v] + ' ↔ ' + $c.t; if ($map.ContainsKey($mk)) { $map[$mk]++ } else { $map[$mk] = 1 } } } }
  if ($map.Count) { Write-Host ('病患手術資訊代碼對照（同一台）：' + (($map.Keys | Sort-Object | ForEach-Object { $_ + ' ' + $map[$_] + ' 台' }) -join '、')) } else { Write-Host '病患手術資訊代碼對照：對不到同一台' }
  Write-Host ('有 scheduleid 的等候中：術房清單 ' + $S['list'].Count + '、病患手術資訊 ' + $S['idb'].Count + '、首頁等待 ' + $S['wait'].Count + '、未排刀 ' + $S['book'].Count + '；術房∩病患 ' + @($S['list'].Keys | Where-Object { $S['idb'].ContainsKey($_) }).Count + '、只在病患手術資訊 ' + @($S['idb'].Keys | Where-Object { -not $S['list'].ContainsKey($_) }).Count + '、只在未排刀 ' + @($S['book'].Keys | Where-Object { -not $S['list'].ContainsKey($_) -and -not $S['idb'].ContainsKey($_) }).Count)
  Write-Host ('合併去重後：緊急 ' + @($u.Values | Where-Object { $_ -eq 'u' }).Count + '、一般急 ' + @($u.Values | Where-Object { $_ -eq 'g' }).Count + '、認不出來 ' + @($u.Values | Where-Object { $_ -eq '?' }).Count)
}

# 新欄位盤點（2026-12-30 Tim：資訊室同意六項都做＝器材、預估／清房時間、麻醉與刷手流動人員、ICU 訂床、癌症註記、同意書簽署）：只在 -Probe 跑，只讀、不上傳。
# 只印各欄位「有值幾台」與去識別化樣式（數字→9、中文字→字、英文字母→a），不印內容；只有六項相關或旗標類欄位的短代碼（Y/N、GA、已簽這種）才印原值與台數，人員欄位只印樣式和指紋。只看泌尿科。
function Shape([string]$v) {
  $s = $v.Trim(); if ($s.Length -gt 40) { $s = $s.Substring(0, 40) + '…' }
  $s = [regex]::Replace($s, '\d', '9'); $s = [regex]::Replace($s, '[\u3400-\u9fff\uf900-\ufaff]', '字'); $s = [regex]::Replace($s, '[A-Za-z]', 'a')
  return [regex]::Replace($s, '(.)\1{2,}', [System.Text.RegularExpressions.MatchEvaluator] { param($m) $m.Groups[1].Value + '{' + $m.Length + '}' })
}
function Flat-Into($o, [string]$pre, $acc) {
  foreach ($p in $o.PSObject.Properties) {
    $n = $pre + $p.Name; $v = $p.Value
    if ($v -is [pscustomobject]) { Flat-Into $v ($n + '.') $acc }
    elseif ($v -is [array]) { $acc[$n + '[#]'] = @([string]$v.Count); foreach ($e in $v) { if ($e -is [pscustomobject]) { Flat-Into $e ($n + '[].') $acc } elseif ($null -ne $e) { if (-not $acc.ContainsKey($n + '[]')) { $acc[$n + '[]'] = @() }; $acc[$n + '[]'] += [string]$e } } }
    elseif ($null -ne $v) { if (-not $acc.ContainsKey($n)) { $acc[$n] = @() }; $acc[$n] += [string]$v }
  }
}
$script:FieldHot = '(?i)equi|instr|device|remark|memo|note|mins|plan|clean|turn|anae|anes|nurse|scrub|circ|wash|icu|cancer|sign|consent|agree|book|special|shift|duty|class|staff|emp|doc|班|detail|eqList|help|knife|role|job|title|position|member|team'
$script:FieldFlag = '(?i)^is_|_yn$|flag|sign|consent|agree|icu|cancer|type|stat|kind|level|class|role|title|job|position'   # 只有這類旗標欄位才印中文短值（例：已簽、全麻）；人員欄位一律不印值
$script:FieldStaff = '(?i)nurse|scrub|circ|wash|anae|anes|staff|emp|doc|med|vs|member|team|ValueList|help\d'
function H4([string]$t) { [uint32]$h = 2166136261; foreach ($ch in $t.ToCharArray()) { $h = [uint32]((([uint64]($h -bxor [uint32][int]$ch)) * 16777619) % 4294967296) }; return ('{0:x4}' -f ($h -band 0xffff)) }
$script:FieldPii = '(?i)name|ValueList|help\d|pati|^pt|_pt|mrn|ident|card|chart|rec|bed|birth|sex|gender|age|diag|idno|ssn|tel|phone|mobile|addr|^name|\.name|_name|name_|memo|remark|note|text|desc'
function Field-Stats($rows, [string]$label, [string]$Only = '') {
  $L = @($rows | Where-Object { $null -ne $_ }); Write-Host ($label + '：' + $L.Count + ' 筆')
  if (-not $L.Count) { return }
  $G = [ordered]@{}
  foreach ($x in $L) {
    $acc = @{}; Flat-Into $x '' $acc
    foreach ($k in $acc.Keys) {
      if ($Only -and $k -notmatch $Only) { continue }   # 全院：只看人員、房號、時間欄位，其他科病人資料連樣式都不印
      if (-not $G.Contains($k)) { $G[$k] = @{ n = 0; sh = @{}; cat = @{}; all = @{} } }
      $vs = @($acc[$k] | Where-Object { $_ -ne $null -and $_.Trim() -ne '' -and $_ -ne 'null' })
      if ($k.EndsWith('[#]')) { $vs = @($vs | Where-Object { $_ -ne '0' }) }
      if (-not $vs.Count) { continue }
      $G[$k].n++
      foreach ($v in $vs) {
        $G[$k].all[$v.Trim()] = 1
        $sh = Shape $v; if ($G[$k].sh.Count -lt 4 -or $G[$k].sh.ContainsKey($sh)) { $G[$k].sh[$sh] = 1 + [int]$G[$k].sh[$sh] }
        $c = $v.Trim(); if ($k -match '(?i)ContentType$' -and $c -match '^[A-Za-z_]{1,16}$') { $G[$k].cat[$c] = 1 + [int]$G[$k].cat[$c] } elseif (($k -match $script:FieldHot -or $k -match $script:FieldFlag) -and ($k -notmatch $script:FieldPii -or ($k -match '(?i)role|title|job|position|type|status|kind' -and $k -notmatch '(?i)pati|diag')) -and ($k -notmatch $script:FieldStaff -or $k -match '(?i)type|kind|method|mode') -and $k -notmatch '(?i)list|value|content|help' -and $c.Length -le $(if ($k -match '(?i)^sign_') { 20 } else { 6 }) -and $c -notmatch '\d{4}' -and ($c -match '^[A-Za-z0-9 ._:/+-]*$' -or $k -match $script:FieldFlag)) { $G[$k].cat[$c] = 1 + [int]$G[$k].cat[$c] } else { $G[$k].cat['…'] = 99 }
      }
    }
  }
  $hot = @(); $cold = @()
  foreach ($k in $G.Keys) {
    $fs = $G[$k]; $line = $k + ' 有值 ' + $fs.n + '/' + $L.Count
    if ($fs.n) {
      if ($fs.cat.Count -le 8 -and -not $fs.cat.ContainsKey('…')) { $line += ' 值：' + (($fs.cat.Keys | Sort-Object | ForEach-Object { $_ + '×' + $fs.cat[$_] }) -join '、') }
      else { $line += ' 樣式：' + (($fs.sh.Keys | Sort-Object { -$fs.sh[$_] } | Select-Object -First 4 | ForEach-Object { $_ + '×' + $fs.sh[$_] }) -join '、') }
    }
    if ($fs.n -and $k -match $script:FieldStaff -and $k -match $script:FieldPii) { $line += '（' + $fs.all.Count + ' 種不同的值，指紋 ' + (H4 ((@($fs.all.Keys) | Sort-Object) -join '|')) + '：隔幾小時再跑一次，指紋變了＝有隨換班更新）' }
    if ($k -match $script:FieldHot) { $hot += ('  ★ ' + $line) } else { $cold += $line }
  }
  foreach ($h in ($hot | Sort-Object)) { Write-Host $h }
  if ($cold.Count) { Write-Host ('  其他欄位：' + ($cold -join '；')) }
}
function Probe-Fields {
  Write-Host '--- 新欄位盤點 v4（只看泌尿科；只有有值台數、樣式與短代碼，沒有內容）---'
  $today = (Get-Date).ToString('yyyy-MM-dd')
  try {
    $S = @(Sche-Raw $today)
    Field-Stats $S ('術房清單 ' + $today)
    $T = @(Sche-Raw ((Get-Date).AddDays(1).ToString('yyyy-MM-dd'))); if ($T.Count) { Field-Stats $T '術房清單 明天' } else { Write-Host '術房清單 明天：0 筆' }
    $sids = @($S | ForEach-Object { [string](Prop $_ 'scheduleid') } | Where-Object { $_ } | Select-Object -First 30)
    $D = @(); $E = @(); $eqErr = ''
    foreach ($sid in $sids) {
      try { $D += @(Icc '/ListIccChartPatiDetail' @{ date_op = $today; scheduleid = $sid }) } catch {}
      if (-not $eqErr) { try { $E += @(Icc '/moreOpEquip' @{ date_op = $today; scheduleid = $sid }) } catch { $eqErr = Clean $_.Exception.Message 100 } }
    }
    Field-Stats $D ('每台細節（ListIccChartPatiDetail）今天')
    if ($eqErr) { Write-Host ('器材清單（moreOpEquip）：讀不到 ' + $eqErr) } else { Field-Stats $E '器材清單（moreOpEquip）今天，每筆＝一項器材' }
  } catch { Write-Host ('術房清單讀不到：' + (Clean $_.Exception.Message 120)) }
  try {
    if (-not $script:Dept) { $script:Dept = Find-Dept }
    $R = @(Icc '/FormIccHomeDetail' @{ id_type_med = $script:Dept; stat_room = '' }); $it = @()
    foreach ($rm in $R) { $it += @(Prop $rm 'detail_sche' | Where-Object { $null -ne $_ }) }
    Field-Stats $it '首頁各房時間軸（detail_sche）'
    Field-Stats @($R | ForEach-Object { $o = $_ | Select-Object * -ExcludeProperty detail_sche; $o }) '首頁各房（房間本身）'
  } catch { Write-Host ('首頁讀不到：' + (Clean $_.Exception.Message 120)) }
  # 加班可以問誰（2026-12-30 Tim：資訊室同意全院各房的刷手、流動護理師、麻護姓名、房號、預估結束；其他科病人資料不讀）：只統計人員／房號／時間欄位
  try {
    $only = '(?i)nurse|scrub|circ|wash|anae|anes|staff|emp|room|time|plan|act_|stat|shift|duty|班'
    $A = @(Icc '/FormIccHomeDetail' @{ id_type_med = ''; stat_room = '' }); $ai = @()
    foreach ($rm in $A) { $ai += @(Prop $rm 'detail_sche' | Where-Object { $null -ne $_ }) }
    Field-Stats @($A | ForEach-Object { $_ | Select-Object * -ExcludeProperty detail_sche }) ('全院各房（房間本身，只看人員／房號／時間欄位）') $only
    Field-Stats $ai '全院各房時間軸（只看人員／房號／時間欄位）' $only
  } catch { Write-Host ('全院首頁讀不到：' + (Clean $_.Exception.Message 120)) }
  # 病患手術資訊（imedtac IDB）：operationInfo 有麻醉醫師、麻護；detailList／help／knife_sequence／operationRoom 可能有刷手、流動（2026-12-31 v2 結果還沒盤點）
  try {
    $g = Idb-Try (Get-Date).ToString('yyyy-MM-dd')
    if ($null -eq $g) { Write-Host '病患手術資訊：讀不到' }
    else {
      $L = @($g.list)
      $U = @($L | Where-Object { $oi = Prop $_ 'operationInfo'; ([string](Prop $oi 'departmentName')) -like ('*' + $Cfg.LiveDeptName + '*') -or [string](Prop $oi 'departmentCode') -eq [string]$script:Dept })
      Field-Stats $U '病患手術資訊（泌尿科，全部欄位）'
      $only2 = '(?i)nurse|scrub|circ|wash|anae|anes|staff|emp|room|time|start|end|shift|duty|班|role|job|title|position|member|team|detailList|help|knife|operationRoom|operationStatus|operationType|expect'
      Field-Stats $L '病患手術資訊（全院，只看人員／房號／時間欄位）' $only2
    }
  } catch { Write-Host ('病患手術資訊盤點失敗：' + (Clean $_.Exception.Message 120)) }
}

if ($Probe) {
  # 邊跑邊存到 out\or-live-probe.txt（中途斷掉也留得住；內容和畫面一樣，沒有姓名、病歷號），跑完用記事本打開方便複製
  $ProbeFile = Join-Path $OutDir 'or-live-probe.txt'; $tr = $false
  try { if (-not (Test-Path -LiteralPath $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null } } catch {}
  try { Start-Transcript -LiteralPath $ProbeFile -Force | Out-Null; $tr = $true } catch {}
  $pv = ''; try { $pv = (Get-Item -LiteralPath $PSCommandPath).LastWriteTime.ToString('MM/dd HH:mm') } catch {}
  Write-Host ('=== 智慧手術室測試（只讀、不上傳）=== 程式版本 ' + $pv + '（含新欄位盤點 v4）')
  Write-Host ('API：' + $Cfg.LiveApi)
  try {
    $d = Collect -Show
    Write-Host ''
    Write-Host ('泌尿科今天：' + $d.rooms.Count + ' 台、急診等待 ' + $d.er.Count + ' 筆、急診刀 ' + $d.erq.Count + ' 台。會上傳的內容（只有房號、主刀、術式、刀種、時間）：')
    Write-Host ($d | ConvertTo-Json -Compress -Depth 6)
    Write-Host ''
    try { $p = @(Past -Show); foreach ($q in $p) { Write-Host ('過去 ' + $q.date + ' 泌尿科：' + $q.rows.Count + ' 台') }; if ($p.Count) { Write-Host ($p[0] | ConvertTo-Json -Compress -Depth 6) } } catch { Write-Host ('過去日期讀不到：' + (Clean $_.Exception.Message 160)) }
    Write-Host ''
    try { $t = Tmr -Show; Write-Host ('明天（' + $t.date + '）泌尿科（' + $t.src + '）：' + $t.n + ' 台。會上傳的內容：'); Write-Host ($t | ConvertTo-Json -Compress -Depth 6) } catch { Write-Host ('術房清單讀不到：' + (Clean $_.Exception.Message 160)) }
  } catch { Write-Host ('失敗：' + (Clean $_.Exception.Message 160)) }
  Write-Host ''
  try { Probe-Er } catch { Write-Host ('急診刀來源比較失敗：' + (Clean $_.Exception.Message 160)) }
  try { Probe-Remark } catch { Write-Host ('手術備註統計失敗：' + (Clean $_.Exception.Message 160)) }
  Write-Host ''
  try { Probe-Fields } catch { Write-Host ('新欄位盤點失敗：' + (Clean $_.Exception.Message 160)) }
  Write-Host ''
  Write-Host ('=== 測試完成（程式版本 ' + $pv + '）===')
  if ($tr) { try { Stop-Transcript | Out-Null } catch {}; try { Start-Process notepad.exe -ArgumentList ('"' + $ProbeFile + '"') } catch {} }
  Write-Host ('結果也存在 ' + $ProbeFile + '（已用記事本打開）。')
  Write-Host '請把上面這段（從 === 開始）複製貼回對話。裡面不會有病人姓名或病歷號；若看到，請不要貼，直接告訴我。'
  exit 0
}

$script:TmrAt = $null; $script:TmrLast = $null; $script:TodAt = $null
# 最近幾天的術房清單第一次出現時間（or-live-first.txt 最後 7 筆，只有日期、時間、台數），調度板「明天刀房檢查」顯示，不用去翻檔案
function First-List {
  $o = @(); if (-not (Test-Path -LiteralPath $FirstFile)) { return ,$o }
  foreach ($l in @(Get-Content -LiteralPath $FirstFile -Encoding UTF8 | Select-Object -Last 7)) { $p = $l -split '\s+'; if ($p.Count -ge 3 -and $p[0] -match '^\d{4}-\d{2}-\d{2}$') { $o += [ordered]@{ d = $p[0]; t = ($p[1] + ' ' + $p[2]); n = $(if ($p.Count -ge 4 -and $p[3] -match '^(\d+)') { [int]$Matches[1] } else { 0 }) } } }
  return ,$o
}
function Run-One {
  $d = Collect
  $now0 = Get-Date
  if ($now0.ToString('HH:mm') -ge $Cfg.TmrFrom -and (-not $script:TmrAt -or ($now0 - $script:TmrAt).TotalMinutes -ge 9)) {
    try { $script:TmrLast = Tmr; $script:TmrAt = $now0 } catch { Log ('明天術房清單讀不到：' + (Clean $_.Exception.Message 120)) }
  }
  # 半夜後（TmrFrom 之前）明天變成今天：今天的名單還沒記過第一次出現就每 10 分鐘查一次（2026-12-30 Tim：明天刀表幾點更新；可能半夜才上線）
  if ($now0.ToString('HH:mm') -lt $Cfg.TmrFrom -and (-not $script:TodAt -or ($now0 - $script:TodAt).TotalMinutes -ge 9)) {
    $script:TodAt = $now0
    try { $td = $now0.ToString('yyyy-MM-dd'); $null = First-Seen $td (@(Sche-Raw $td).Count) } catch { Log ('今天術房清單讀不到：' + (Clean $_.Exception.Message 120)) }
  }
  if ($script:TmrLast) { $d.tmr = $script:TmrLast; if ($script:TmrAt) { $d.tmr['at'] = $script:TmrAt.ToString('HH:mm') } }
  try { $d.fs = First-List } catch {}
  $ph = 3; try { $ph = [Math]::Max(1, [double]$Cfg.PastHours) } catch {}
  if (-not $script:PastAt -or ($now0 - $script:PastAt).TotalHours -ge $ph) { try { $script:Past = @(Past); $script:PastAt = $now0 } catch { Log ('過去日期的術房清單讀不到：' + (Clean $_.Exception.Message 120)) } }
  if ($script:Past.Count) { $d.past = $script:Past }
  try { $d.his = His-Ready } catch {}
  $d.pc = [string]$env:COMPUTERNAME   # 哪台電腦傳的（可以多台同時裝，調度板寫出最後是哪台）
  try { $d.ver = (Get-Item -LiteralPath $PSCommandPath).LastWriteTime.ToString('MM/dd HH:mm') } catch {}   # 院內程式最後更新時間（自動更新後會變）
  $j = $d | ConvertTo-Json -Compress -Depth 10
  $now = Get-Date
  # 沒變也照傳（約 5 分鐘一次），調度板才分得出「沒變化」和「院內電腦停了」
  if (Upload $d) { $script:LastJ = $j; $script:LastAt = $now; Log ('已上傳：泌尿科 ' + $d.rooms.Count + ' 台、急診等待 ' + $d.er.Count + ' 筆') }
}
$script:LastJ = ''; $script:LastAt = $null; $script:UpdAt = $null

# ---------- 遠端「馬上從 HIS 更新」：只拿請求的 id（後端不給任何指令或參數），只會跑固定的 or-auto.ps1 -Run ----------
$script:Job = $null; $script:ReqSeen = ''; $script:SchedAt = $null
# 這台能不能跑 HIS 匯入（給後端挑電腦、調度板「院內電腦」清單）：0＝不能（沒成功跑過 or-auto-once／ope1100 沒開／螢幕鎖定）、1＝能跑但有人在用、2＝能跑且沒人用
#   只看視窗標題和鍵盤滑鼠閒置時間，不讀 HIS 畫面內容、不動任何東西
if (-not ('OLv' -as [type])) { Add-Type @'
using System; using System.Runtime.InteropServices;
public static class OLv {
 [StructLayout(LayoutKind.Sequential)] struct LII { public uint cbSize; public uint dwTime; }
 [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII p);
 [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint f, bool i, uint a);
 [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr h);
 public static long IdleMs() { LII l = new LII(); l.cbSize = (uint)Marshal.SizeOf(l); if (!GetLastInputInfo(ref l)) return 0; return (long)unchecked((uint)Environment.TickCount - l.dwTime); }
}
'@ }
function His-Ready {
  if (-not (Test-Path -LiteralPath (Join-Path $Root 'out\or-auto-ok.txt'))) { return @{ r = 0; w = '還沒成功跑過 or-auto-once' } }
  $d = [OLv]::OpenInputDesktop(0, $false, 0x0100); if ($d -eq [IntPtr]::Zero) { return @{ r = 0; w = '螢幕鎖定' } }; [void][OLv]::CloseDesktop($d)
  $w = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -match '^ope1100' -and $_.MainWindowTitle -match '手術開單' })
  if (-not $w.Count) { return @{ r = 0; w = '刀房程式（ope1100）沒開' } }
  $im = 3; try { $im = [Math]::Max(0, [int]$Cfg.AutoIdleMin) } catch {}
  if ([OLv]::IdleMs() / 60000 -lt $im) { return @{ r = 1; w = '有人在用' } }
  return @{ r = 2; w = '' }
}
function In-Sched {
  $n = (Get-Date).Hour * 60 + (Get-Date).Minute; $a = 16 * 60 + 30; $b = 21 * 60
  if ([string]$Cfg.AutoTimes -match '^(\d{1,2}):(\d{2})') { $a = [int]$Matches[1] * 60 + [int]$Matches[2] }
  if ([string]$Cfg.AutoUntil -match '^(\d{1,2}):(\d{2})$') { $b = [int]$Matches[1] * 60 + [int]$Matches[2] }
  return ($n -ge $a -and $n -le $b)
}
function Req-Api($o) {
  $o.token = ''; $o.key = $Cfg.UploadKey
  $json = $o | ConvertTo-Json -Compress
  $r = Invoke-RestMethod -Uri $Cfg.UploadUrl -Method Post -ContentType 'text/plain; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 30
  if (-not $r.ok) { throw ('後端拒絕：' + (Clean $r.err 40)) }
  return $r.value
}
function Req-Post([string]$id, [string]$st, [string]$msg) { if (-not $id) { return }; try { [void](Req-Api ([ordered]@{ action = 'orReqSt'; id = $id; st = $st; msg = (Clean $msg 120); pc = [string]$env:COMPUTERNAME })) } catch { Log ('回報進度失敗：' + (Clean $_.Exception.Message 80)) } }
function Auto-Lines([long]$from) {   # or-auto 這輪寫的紀錄（不含病歷號、姓名）
  $f = Join-Path $Root 'out\or-auto.log'
  if (-not (Test-Path -LiteralPath $f)) { return @() }
  $fs = [IO.File]::Open($f, 'Open', 'Read', 'ReadWrite'); try { if ($from -gt $fs.Length) { $from = 0 }; [void]$fs.Seek($from, 'Begin'); $t = (New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)).ReadToEnd() } finally { $fs.Close() }
  return @($t -split "`r?`n" | Where-Object { $_.Trim() } | ForEach-Object { ($_ -replace '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\s+', '').Trim() })
}
function Req-Tick {
  if (-not $Cfg.UploadKey -or -not $Cfg.UploadUrl) { return }
  if ($script:Job) {
    $j = $script:Job; $ls = @(Auto-Lines $j.from); $last = if ($ls.Count) { $ls[-1] } else { '' }
    if ($j.p.HasExited) {
      $script:Job = $null
      $why = @($ls | Where-Object { $_ -match '跳過|取消|不跑|不動作|延後' }) | Select-Object -Last 1
      $stop = @($ls | Where-Object { $_ -match '^停止：' }) | Select-Object -Last 1
      if ($stop) { Req-Post $j.id 'fail' $stop }
      elseif ($ls -contains '完成。') { Req-Post $j.id 'done' ((@($ls | Where-Object { $_ -match '合併後' }) | Select-Object -Last 1) + '') }
      elseif ($why) { Req-Post $j.id 'skip' $why }
      else { Req-Post $j.id 'fail' ('結束碼 ' + $j.p.ExitCode + '：' + $last) }
      Log ($(if ($j.id) { '遠端更新結束：' } else { '傍晚 HIS 匯入結束：' }) + (Clean $last 80))
    } elseif ($last -and $last -ne $j.sent) { $j.sent = $last; Req-Post $j.id 'run' $last }
    return
  }
  $hr = try { His-Ready } catch { @{ r = 1; w = '' } }   # 讀不到狀態就照舊（先等 2 分鐘讓沒人用的電腦先拿）
  if ($Cfg.RemoteRun -notmatch '^(1|true|yes|on)$') { Sched-Tick $hr; return }
  $q = Req-Api ([ordered]@{ action = 'orReqPoll'; pc = [string]$env:COMPUTERNAME; rdy = $hr.r; why = $hr.w })
  if (-not $q -or -not $q.id) { Sched-Tick $hr; return }
  $id = [string]$q.id
  if ($id -notmatch '^[A-Za-z0-9]{6,40}$' -or $id -eq $script:ReqSeen) { return }
  $script:ReqSeen = $id
  $f = Join-Path $Root 'out\or-auto.log'; $from = if (Test-Path -LiteralPath $f) { (Get-Item -LiteralPath $f).Length } else { 0 }
  $a = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $Root 'or-auto.ps1') + '" -Run -Now'
  if ($ConfigPath) { $a += ' -ConfigPath "' + $ConfigPath + '"' }
  $p = Start-Process -FilePath 'powershell.exe' -ArgumentList $a -WindowStyle Hidden -PassThru
  $script:Job = @{ id = $id; p = $p; from = $from; sent = '' }
  Log '遠端要求馬上更新刀表：開始跑 or-auto（沒人用才跑、倒數可取消）'
  Req-Post $id 'got' '院內電腦收到，等沒人用時開始（會先倒數，可取消）'
}
# 傍晚的 HIS 匯入：時段內、這台能跑且沒人用、今天還沒有任何院內電腦成功（後端 peek，5 分鐘問一次）才開 or-auto -Run；
#   or-auto 自己再認領一次（兩台同時開也只有一台跑），不是這台的就安靜結束。刀房程式沒開的電腦完全不動、不跳視窗。
function Sched-Tick($hr) {
  if ($Cfg.AutoSched -notmatch '^(1|true|yes|on)$' -or $script:Job -or $hr.r -ne 2 -or -not (In-Sched)) { return }
  $now = Get-Date; if ($script:SchedAt -and ($now - $script:SchedAt).TotalMinutes -lt 5) { return }; $script:SchedAt = $now
  $c = Req-Api ([ordered]@{ action = 'orClaim'; op = 'peek'; day = $now.ToString('yyyy-MM-dd'); pc = [string]$env:COMPUTERNAME })
  if (-not $c -or -not $c.free) { return }
  $f = Join-Path $Root 'out\or-auto.log'; $from = if (Test-Path -LiteralPath $f) { (Get-Item -LiteralPath $f).Length } else { 0 }
  $a = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $Root 'or-auto.ps1') + '" -Run'
  if ($ConfigPath) { $a += ' -ConfigPath "' + $ConfigPath + '"' }
  $p = Start-Process -FilePath 'powershell.exe' -ArgumentList $a -WindowStyle Hidden -PassThru
  $script:Job = @{ id = ''; p = $p; from = $from; sent = '' }
  Log '傍晚 HIS 匯入：今天還沒有院內電腦成功，這台沒人用，開始跑 or-auto（會先倒數，可取消）'
}

if ($Once) { try { Run-One } catch { Log ('失敗：' + (Clean $_.Exception.Message 160)) }; exit 0 }
if ($Start) {
  $tk = $null; try { $tk = Get-ScheduledTask -TaskName 'UroORLive' -ErrorAction Stop } catch {}
  if ($tk) {
    try { Start-ScheduledTask -TaskName 'UroORLive'; Write-Host 'or-live 已交給背景排程在跑（沒有視窗、關掉這個視窗也不會停）。可以關掉這個視窗了。'; exit 0 } catch { Write-Host ('背景排程開不起來：' + (Clean $_.Exception.Message 80) + '，改在這個視窗跑。') }
  } else { Write-Host '還沒裝背景排程：先在這個視窗跑（關掉就停）。建議雙擊 install-or-live.bat 改成背景跑。' }
  $Loop = $true
}
if ($Loop) {
  # 同時只跑一份（排程、自己重新啟動、手動 or-live-run 不會重複）；重新啟動時等舊的結束
  $mx = New-Object System.Threading.Mutex($false, 'Local\UroORLive')
  $got = $false; try { $got = $mx.WaitOne(60000) } catch [System.Threading.AbandonedMutexException] { $got = $true }
  # 卡住偵測：正在跑的那份每分鐘寫 out\or-live.beat（內容＝它的 PID）。超過 15 分鐘沒寫＝卡住 → 只結束那個 or-live（確認指令列是 or-live.ps1），自己接手
  $Beat = Join-Path $OutDir 'or-live.beat'
  if (-not $got -and (Test-Path -LiteralPath $Beat) -and ((Get-Date) - (Get-Item -LiteralPath $Beat).LastWriteTime).TotalMinutes -gt 15) {
    try {
      $op = [int]((Get-Content -LiteralPath $Beat -Raw).Trim())
      $pr = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $op) -ErrorAction Stop
      if ($pr -and $pr.CommandLine -match 'or-live\.ps1' -and $op -ne $PID) {
        Stop-Process -Id $op -Force -ErrorAction Stop
        Log ('上一份 or-live 超過 15 分鐘沒動作（卡住），已結束它、重新開始')
        try { $got = $mx.WaitOne(60000) } catch [System.Threading.AbandonedMutexException] { $got = $true }
      }
    } catch { Log ('上一份 or-live 卡住，但結束不了：' + (Clean $_.Exception.Message 80)) }
  }
  if (-not $got) { Write-Host 'or-live 已經在跑了（背景排程），不用再開。'; exit 0 }
  function Beat { try { Set-Content -LiteralPath $Beat -Value $PID -Encoding ASCII } catch {} }
  Beat
  Log ('開始：每 ' + $Cfg.LiveEvery + ' 分鐘讀一次（' + $Cfg.LiveFrom + '–' + $Cfg.LiveTo + '）')
  # 舊版排程沒有「每 15 分鐘檢查」→ 自己補上（只改這台電腦自己帳號的 UroORLive，不需要系統管理員；意外停了 15 分鐘內會再開）
  try {
    $tk = Get-ScheduledTask -TaskName 'UroORLive' -ErrorAction Stop
    if (-not @($tk.Triggers | Where-Object { $_.Repetition -and $_.Repetition.Interval -and $_.Repetition.Duration -eq 'P1D' })) {   # 沒有每 15 分鐘檢查，或只到半夜（舊版 17 小時）→ 改成 24 小時
      $ip = Join-Path $Root 'install-or-live.ps1'
      if (Test-Path -LiteralPath $ip) { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ip -NoStart | Out-Null; Log '背景排程改成 24 小時每 15 分鐘檢查一次（停了會自己再開）' }
    }
  } catch {}
  # 重新下載程式或改設定（例如 UploadKey）後自己重新啟動，不用移除再安裝排程
  $watch = @($Self, (Join-Path $Root 'or-sync-config.ini'), (Join-Path $Root 'or-sync-local.ini'), (Join-Path $Root 'or-sync-key.ini'))
  if ($ConfigPath) { $watch += $ConfigPath }
  function Stamp { ($watch | ForEach-Object { if (Test-Path -LiteralPath $_) { (Get-Item -LiteralPath $_).LastWriteTimeUtc.Ticks } else { 0 } }) -join ',' }
  $stamp0 = Stamp
  while ($true) {
   try {
    if ((Stamp) -ne $stamp0) {
      Log '程式或設定有更新，重新啟動'
      $args2 = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $Self + '" -Loop'
      if ($ConfigPath) { $args2 += ' -ConfigPath "' + $ConfigPath + '"' }
      Start-Process -FilePath 'powershell.exe' -ArgumentList $args2 -WindowStyle Hidden
      exit 0
    }
    $um = 10; try { $um = [Math]::Max(5, [int]$Cfg.UpdateMin) } catch {}
    if (-not $script:UpdAt -or ((Get-Date) - $script:UpdAt).TotalMinutes -ge $um) {
      $script:UpdAt = Get-Date
      try { Self-Update } catch { Log ('自動更新失敗（保留舊版）：' + (Clean $_.Exception.Message 120)) }
      if ((Stamp) -ne $stamp0) { continue }   # 有更新 → 回到上面重新啟動
    }
    $hm = Get-Date -Format 'HH:mm'
    if ($hm -ge $Cfg.LiveFrom -and $hm -le $Cfg.LiveTo) {
      try { Run-One } catch { Log ('失敗：' + (Clean $_.Exception.Message 160)) }
      if ($script:Chart.Count -gt 500) { $script:Chart = @{}; $script:ChartAt = @{} }
    }
    # 每分鐘問一次有沒有遠端「馬上更新」的要求
    for ($k = 0; $k -lt [Math]::Max(1, $Cfg.LiveEvery); $k++) {
      Beat
      try { Req-Tick } catch { Log ('遠端更新：' + (Clean $_.Exception.Message 120)) }
      Start-Sleep -Seconds 60
    }
   } catch { Log ('意外錯誤（1 分鐘後繼續）：' + (Clean $_.Exception.Message 160)); Start-Sleep -Seconds 60 }
  }
}
Write-Host '用法：or-live-probe.bat（測試）、or-live-once.bat（上傳一次）、or-live-run.bat（一直跑）'
