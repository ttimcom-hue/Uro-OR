param(
  [switch]$Probe,         # 測試：只讀不傳，列出科別代碼、各回傳的「欄位名稱」與台數，和要上傳的內容（不含病人資料）
  [switch]$Once,          # 讀一次、上傳一次
  [switch]$Loop,          # 一直跑：上班時間每 LiveEvery 分鐘讀一次，有變才上傳（至少每 15 分鐘報一次平安）
  [string]$ConfigPath
)
<#
  or-live.ps1 — 智慧手術室 → 刀房調度板「📡 各房即時進度」（泌尿科當天）
  ------------------------------------------------------------------
  資訊室 2026-12-28 同意的範圍：唯讀、只取本科當天（和隔天）的房號、主刀、術式、預計／實際時間，
  不取病人姓名和病歷號，結果顯示在要登入的科內調度網站。
  做的事：
    ① POST 院內智慧手術室 API（只用「查詢」：SysFormPara01、FormIccHomeDetail、ListIccChartPatiDetail、ListIccHomeCountDetail、ListOpSche 術房清單、imedtac IDB patientFindByParams 病患手術資訊）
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
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

$Cfg = @{
  UploadUrl = ''
  UploadKey = ''
  LiveApi   = 'http://192.168.15.33:1005/api'   # 智慧手術室 API
  LiveDept  = ''          # 智慧手術室的科別代碼；空白＝自動找名稱含「泌尿」的科別
  LiveDeptName = '泌尿'   # 用來挑本科的刀（科別名稱含這幾個字）
  LiveEvery = 5           # 幾分鐘讀一次
  LiveFrom  = '07:00'     # 幾點開始
  LiveTo    = '23:59'     # 幾點停（醫院電腦半夜會自動關機）
  TmrFrom   = '12:00'     # 幾點開始每 10 分鐘查明天的術房清單（上線時間不固定）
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
if ($ConfigPath) { Load-Ini $ConfigPath } else { Load-Ini (Join-Path $Root 'or-sync-config.ini'); Load-Ini (Join-Path $Root 'or-sync-local.ini') }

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
  return ''
}
function Prop($o, [string]$k) { if ($null -eq $o) { return $null }; $p = $o.PSObject.Properties[$k]; if ($p) { return $p.Value }; return $null }
function Keys($o) { if ($null -eq $o) { return '(無)' }; return (($o.PSObject.Properties | ForEach-Object { $_.Name }) -join ', ') }

# 只讀的 POST（院內直連，不走 proxy）；回傳 Data。失敗丟出例外（訊息不含資料內容）
function Icc([string]$path, $body) {
  $wc = New-Object System.Net.WebClient
  $wc.Proxy = $null
  $wc.Encoding = [Text.Encoding]::UTF8
  $wc.Headers['Content-Type'] = 'application/json;charset=UTF-8'
  $json = $body | ConvertTo-Json -Compress
  $raw = $wc.UploadString(($Cfg.LiveApi.TrimEnd('/') + $path), 'POST', $json)
  $r = $raw | ConvertFrom-Json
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
function Chart-Of([string]$date, $sid, [switch]$Show) {
  $k = $date + '|' + $sid
  if ($script:Chart.ContainsKey($k)) { return $script:Chart[$k] }
  $c = $null
  try {
    $d = @(Icc '/ListIccChartPatiDetail' @{ date_op = $date; scheduleid = $sid })
    if ($d.Count) {
      $x = $d[0]
      if ($Show) { Write-Host ('  每台細節的欄位：' + (Keys $x)) }
      $ops = @(); foreach ($on in @('operationName1', 'operationName2', 'operationName3', 'operation')) { $v = Clean (Prop $x $on) 60; if ($v -and $ops -notcontains $v) { $ops += $v } }
      $c = @{ op = Clean ($ops -join ' + ') 80; s = Clean (Prop $x 'name_med') 12; vs = Clean (Prop $x 'name_vs') 12; t = Clean (Prop $x 'type_op') 10; med = Clean (Prop $x 'type_med') 20 }
    }
  } catch { if ($Show) { Write-Host ('  每台細節讀不到：' + (Clean $_.Exception.Message 120)) } }
  $script:Chart[$k] = $c
  return $c
}

function Collect([switch]$Show) {
  $date = Get-Date -Format 'yyyy-MM-dd'
  if (-not $script:Dept) { $script:Dept = Find-Dept -Show:$Show }
  if ($Show) { Write-Host ('泌尿科代碼：' + $(if ($script:Dept) { $script:Dept } else { '（找不到，先讀全部再用科別名稱挑）' })) }
  $roomsRaw = @(Icc '/FormIccHomeDetail' @{ id_type_med = $script:Dept; stat_room = '' })
  if ($Show) { Write-Host ('房間數：' + $roomsRaw.Count); if ($roomsRaw.Count) { Write-Host ('  房間的欄位：' + (Keys $roomsRaw[0])) } }
  $rooms = @(); $first = $true
  foreach ($rm in $roomsRaw) {
    $rn = Clean (Prop $rm 'name_room') 12
    foreach ($it in @(Prop $rm 'detail_sche')) {
      if ($null -eq $it) { continue }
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
      $rooms += [ordered]@{ r = $rn; s = $s; op = $op; t = $t; ps = (HM (Prop $it 'time_plan_s')); pe = (HM (Prop $it 'time_plan_e')); as = (HM (Prop $it 'time_act_s')); ae = (HM (Prop $it 'time_act_e')) }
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
        $e = [ordered]@{ w = $(if ($ct -eq 'C') { 48 } else { 24 }); r = Clean (Prop $x 'name_room') 12; s = Clean (Prop $x 'name_med') 12; ps = HM (Prop $x 'time_plan_s') }
        $key = $e.r + '|' + $e.s + '|' + $e.ps
        if ($seen.ContainsKey($key)) { continue }; $seen[$key] = 1; $er += $e
      }
    } catch { if ($Show) { Write-Host ('急診等待名單讀不到：' + (Clean $_.Exception.Message 120)) } }
  }
  $erq = @(); try { $erq = Er-Of $date -Show:$Show } catch { if ($Show) { Write-Host (Clean $_.Exception.Message 160) } }
  return [ordered]@{ date = $date; rooms = $rooms; er = $er; erq = $erq }
}

# 術房清單（ListOpSche，可選日期）：明天的泌尿科名單。欄位名稱還沒實測，各欄位依序試幾個可能的名稱（-Probe 會列出真正的欄位名稱）
function Pick($x, [string[]]$names, [int]$max) { foreach ($n in $names) { $v = Clean (Prop $x $n) $max; if ($v) { return $v } }; return '' }
function Op-Of($x) {
  $ops = @(); foreach ($on in @('operationName1', 'operationName2', 'operationName3', 'operation', 'name_op')) { $v = Clean (Prop $x $on) 60; if ($v -and $ops -notcontains $v) { $ops += $v } }
  return (Clean ($ops -join ' + ') 80)
}
function Sche-Of([string]$date, [switch]$Show) {
  if (-not $script:Dept) { $script:Dept = Find-Dept }
  if (-not $script:Dept) { throw '找不到泌尿科代碼' }
  $L = @(Icc '/ListOpSche' ([ordered]@{ date_op = $date; name_op = ''; name_op_firm = ''; id_type_med = $script:Dept; id_med = ''; type_op = ''; id_emergency_wait_24 = ''; id_emergency_wait_48 = '' }))
  if ($Show) { Write-Host ('術房清單 ' + $date + '：' + $L.Count + ' 筆'); if ($L.Count) { Write-Host ('  欄位：' + (Keys $L[0])) } }
  $rows = @()
  foreach ($x in $L) {
    $med = Pick $x @('type_med', 'name_type_med') 20
    if ($med -and $Cfg.LiveDeptName -and ($med -notlike ('*' + $Cfg.LiveDeptName + '*'))) { continue }
    $rows += [ordered]@{ r = (Pick $x @('name_room', 'room') 12); s = (Pick $x @('name_med', 'name_vs') 12); op = (Op-Of $x); t = (Pick $x @('type_op') 10); ps = (HM (Prop $x 'time_plan_s')) }
  }
  return ,$rows
}
# 病患手術資訊（imedtac IDB patientFindByParams，只查當天、全院、分頁）：挑出泌尿科的急診刀（含還沒排房、術房顯示 ER 的）
# 回傳格式和上面不同（data.result.list）；網址不確定有沒有 /api，兩個都試。只讀房號、主刀、術式、刀種、狀態、預計時間。
function Idb-Page([string]$date, [int]$page) {
  $base = $Cfg.LiveApi.TrimEnd('/'); $root = $base -replace '/api$', ''
  $err = ''
  foreach ($u in @(($base + '/imedtac/IDB/patientFindByParams'), ($root + '/imedtac/IDB/patientFindByParams'))) {
    try {
      $wc = New-Object System.Net.WebClient; $wc.Proxy = $null; $wc.Encoding = [Text.Encoding]::UTF8; $wc.Headers['Content-Type'] = 'application/json;charset=UTF-8'
      $raw = $wc.UploadString(($u + '?pageNum=' + $page + '&pageSize=50'), 'POST', (@{ date = $date } | ConvertTo-Json -Compress))
      $r = $raw | ConvertFrom-Json; $res = Prop (Prop $r 'data') 'result'
      if ($null -ne $res) { return $res }
      $err = '回傳格式不同'
    } catch { $err = Clean $_.Exception.Message 80 }
  }
  throw ('病患手術資訊讀不到：' + $err)
}
function Is-Uro($o) {
  foreach ($p in $o.PSObject.Properties) { if ($p.Name -match 'dep|div|sect|med|subject|type_med' -and $p.Value -is [string] -and $p.Value -like ('*' + $Cfg.LiveDeptName + '*')) { return $true } }
  return $false
}
function Er-Of([string]$date, [switch]$Show) {
  $rows = @(); $page = 1; $pages = 1
  do {
    $res = Idb-Page $date $page
    $L = @(Prop $res 'list'); $pages = [int](Prop $res 'pages'); if ($pages -lt 1) { $pages = 1 }
    if ($Show -and $page -eq 1) { Write-Host ('病患手術資訊（全院）：共 ' + (Prop $res 'total') + ' 筆、' + $pages + ' 頁'); if ($L.Count) { Write-Host ('  每筆的欄位：' + (Keys $L[0])); Write-Host ('  operationInfo 的欄位：' + (Keys (Prop $L[0] 'operationInfo'))) } }
    foreach ($x in $L) {
      $oi = Prop $x 'operationInfo'; if ($null -eq $oi) { $oi = $x }
      if (-not ((Is-Uro $x) -or (Is-Uro $oi))) { continue }
      $t = Pick $oi @('operationType', 'operation_type', 'type_op', 'operationTypeName') 10; if (-not $t) { $t = Pick $x @('operationType', 'operation_type', 'type_op', 'operationTypeName') 10 }
      if ($t -notmatch '急|777') { continue }
      $rows += [ordered]@{ r = (Pick $oi @('operationRoom', 'name_room') 12); s = (Pick $oi @('doctorName', 'name_med') 12); op = (Pick $oi @('operationName') 80); t = $t; st = (Pick $oi @('operationStatus', 'status') 10); ps = (HM (Prop $oi 'operationStart')) }
    }
    $page++
  } while ($page -le $pages -and $page -le 20)
  if ($Show) { Write-Host ('  其中泌尿科急診刀：' + $rows.Count + ' 台') }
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
function Tmr([switch]$Show) {
  $d = (Get-Date).AddDays(1).ToString('yyyy-MM-dd')
  $rows = Sche-Of $d -Show:$Show
  $n = $rows.Count
  $stable = ($n -gt 0 -and $script:TmrN.ContainsKey($d) -and $script:TmrN[$d] -eq $n)
  $script:TmrN[$d] = $n
  $first = ''; if (-not $Show) { $first = First-Seen $d $n }
  return [ordered]@{ date = $d; n = $n; stable = $stable; first = $first; rows = $rows }
}

function Upload($data) {
  if (-not $Cfg.UploadKey -or -not $Cfg.UploadUrl) { Log '沒有 UploadKey／UploadUrl，不上傳（在調度板「📥 匯入刀表 › 🤖 自動匯入」產生金鑰，貼到 or-sync-local.ini）'; return $false }
  $json = [ordered]@{ token = ''; action = 'orLive'; key = $Cfg.UploadKey; data = $data } | ConvertTo-Json -Compress -Depth 6
  $r = Invoke-RestMethod -Uri $Cfg.UploadUrl -Method Post -ContentType 'text/plain; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 60
  if (-not $r.ok) { Log ('上傳被拒：' + (Clean $r.err 60)); return $false }
  return $true
}

if ($Probe) {
  Write-Host '=== 智慧手術室測試（只讀、不上傳）==='
  Write-Host ('API：' + $Cfg.LiveApi)
  try {
    $d = Collect -Show
    Write-Host ''
    Write-Host ('泌尿科今天：' + $d.rooms.Count + ' 台、急診等待 ' + $d.er.Count + ' 筆、急診刀 ' + $d.erq.Count + ' 台。會上傳的內容（只有房號、主刀、術式、刀種、時間）：')
    Write-Host ($d | ConvertTo-Json -Compress -Depth 6)
    Write-Host ''
    try { $null = Sche-Of (Get-Date -Format 'yyyy-MM-dd') -Show; $t = Tmr -Show; Write-Host ('明天（' + $t.date + '）術房清單泌尿科：' + $t.n + ' 台。會上傳的內容：'); Write-Host ($t | ConvertTo-Json -Compress -Depth 6) } catch { Write-Host ('術房清單讀不到：' + (Clean $_.Exception.Message 160)) }
  } catch { Write-Host ('失敗：' + (Clean $_.Exception.Message 160)) }
  Write-Host ''
  Write-Host '請把上面這段（從 === 開始）複製貼回對話。裡面不會有病人姓名或病歷號；若看到，請不要貼，直接告訴我。'
  exit 0
}

$script:TmrAt = $null; $script:TmrLast = $null
function Run-One {
  $d = Collect
  $now0 = Get-Date
  if ($now0.ToString('HH:mm') -ge $Cfg.TmrFrom -and (-not $script:TmrAt -or ($now0 - $script:TmrAt).TotalMinutes -ge 9)) {
    try { $script:TmrLast = Tmr; $script:TmrAt = $now0 } catch { Log ('明天術房清單讀不到：' + (Clean $_.Exception.Message 120)) }
  }
  if ($script:TmrLast) { $d.tmr = $script:TmrLast }
  $j = $d | ConvertTo-Json -Compress -Depth 6
  $now = Get-Date
  if ($j -eq $script:LastJ -and $script:LastAt -and ($now - $script:LastAt).TotalMinutes -lt 15) { return }
  if (Upload $d) { $script:LastJ = $j; $script:LastAt = $now; Log ('已上傳：泌尿科 ' + $d.rooms.Count + ' 台、急診等待 ' + $d.er.Count + ' 筆') }
}
$script:LastJ = ''; $script:LastAt = $null

if ($Once) { try { Run-One } catch { Log ('失敗：' + (Clean $_.Exception.Message 160)) }; exit 0 }
if ($Loop) {
  Log ('開始：每 ' + $Cfg.LiveEvery + ' 分鐘讀一次（' + $Cfg.LiveFrom + '–' + $Cfg.LiveTo + '），關掉這個視窗就停')
  while ($true) {
    $hm = Get-Date -Format 'HH:mm'
    if ($hm -ge $Cfg.LiveFrom -and $hm -le $Cfg.LiveTo) {
      try { Run-One } catch { Log ('失敗：' + (Clean $_.Exception.Message 160)) }
      if ($script:Chart.Count -gt 500) { $script:Chart = @{} }
    }
    Start-Sleep -Seconds ([Math]::Max(1, $Cfg.LiveEvery) * 60)
  }
}
Write-Host '用法：or-live-probe.bat（測試）、or-live-once.bat（上傳一次）、or-live-run.bat（一直跑）'
