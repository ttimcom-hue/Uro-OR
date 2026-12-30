// 測試院內 or-live 的遠端「馬上從 HIS 更新」（his-tools/or-sync/or-live.ps1 的 Req-Tick）：
// 後端只給請求 id → 跑固定的 or-auto.ps1 -Run -Now（不帶其他參數）→ 依 or-auto 紀錄回報 got／run／done／skip／fail；同一個 id 不跑兩次；RemoteRun=false 不問。
// 假的後端與假的 or-auto（不連網、不開 HIS）。要 pwsh，沒有就略過。用法：node test/or-live-req-test.js
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { spawnSync } = require('child_process');
const pwsh = ['pwsh', '/tmp/pwsh/pwsh'].find(p => spawnSync(p, ['-NoProfile', '-c', '1'], { encoding: 'utf8' }).status === 0);
if (!pwsh) { console.log('沒有 pwsh，略過 or-live 遠端更新測試'); process.exit(0); }
const src = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'or-sync', 'or-live.ps1'), 'utf8').replace(/^\uFEFF/, '');
const i = src.indexOf('$script:Job = $null'), j = src.indexOf('\nif ($Once)');
assert.ok(i > 0 && j > i, '找不到 Req-Tick 區塊');
const block = src.slice(i, j);
assert.ok(!/Invoke-Expression|iex\b|\$q\.(cmd|args|script)/i.test(block), '不能執行後端給的任何內容');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orreq-')); fs.mkdirSync(path.join(dir, 'out'));
const test = `
$ErrorActionPreference = 'Stop'
$Root = '${dir.replace(/'/g, "''")}'; $ConfigPath = ''
$Cfg = @{ UploadUrl = 'http://fake/exec'; UploadKey = 'orKEY'; RemoteRun = 'true' }
function Mask($s) { if ($null -eq $s) { return '' }; return ([string]$s -replace '\\d{6,}', '#') }
function Clean($s, [int]$max = 60) { if ($null -eq $s) { return '' }; $t = ((Mask $s) -replace '[\\r\\n\\t]+', ' ').Trim(); if ($t.Length -gt $max) { $t = $t.Substring(0, $max) }; return $t }
function Log($m) { }
$global:Sent = New-Object System.Collections.ArrayList; $global:Pending = 'abc123def456'; $global:Starts = New-Object System.Collections.ArrayList
function global:Invoke-RestMethod { param($Uri, $Method, $ContentType, $Body, $TimeoutSec)
  $o = [Text.Encoding]::UTF8.GetString($Body) | ConvertFrom-Json
  if ($o.key -ne 'orKEY') { throw 'key' }
  if ($o.action -eq 'orReqPoll') { $v = if ($global:Pending) { [pscustomobject]@{ id = $global:Pending } } else { $null }; return [pscustomobject]@{ ok = $true; value = $v } }
  if ($o.action -eq 'orReqSt') { [void]$global:Sent.Add($o.st + '|' + $o.msg); if ($o.st -ne 'run') { } ; return [pscustomobject]@{ ok = $true; value = 1 } }
  throw ('unknown ' + $o.action) }
$global:Proc = $null
function global:Start-Process { param($FilePath, $ArgumentList, $WindowStyle, [switch]$PassThru)
  [void]$global:Starts.Add($FilePath + ' ' + $ArgumentList)
  $global:Proc = [pscustomobject]@{ HasExited = $false; ExitCode = 0 }; return $global:Proc }
function Add-Log([string[]]$ls) { foreach ($l in $ls) { Add-Content -LiteralPath (Join-Path $Root 'out/or-auto.log') -Value ('2026-12-29 20:00:00  ' + $l) -Encoding UTF8 } }
Add-Log @('上一輪的舊紀錄', '完成。')
${block}
function Res { @{ sent = @($global:Sent); starts = @($global:Starts) } }
$out = @{}
# 1. 收到請求：跑固定的 or-auto -Run，回報 got
Req-Tick
Add-Log @('倒數時有人在用電腦，延後。'); Req-Tick
Add-Log @('[12/30 科別] 按「轉檔」'); Req-Tick
Add-Log @('刀表已更新：去識別化病歷號 30 筆、姓名 30 筆（合併後 30 列（約 22 台，已刪 2 列不算），日期 12/30）', '完成。'); $global:Proc.HasExited = $true; Req-Tick
$out.a = Res
# 2. 同一個 id 不再跑；換新 id、這輪被取消 → skip
$global:Sent.Clear(); Req-Tick; $out.b = Res
$global:Pending = 'zzz999yyy888'; Req-Tick; Add-Log @('倒數時有人按了取消，這輪不跑。'); $global:Proc.HasExited = $true; Req-Tick; $out.c = Res
# 3. or-auto 停下來（ope1100 被登出之類）→ fail；奇怪的 id 不理
$global:Sent.Clear(); $global:Pending = 'www777vvv666'; Req-Tick; Add-Log @('停止：螢幕鎖定中'); $global:Proc.ExitCode = 3; $global:Proc.HasExited = $true; Req-Tick; $out.d = Res
$global:Sent.Clear(); $global:Pending = 'a; rm -rf /'; Req-Tick; $out.e = Res
# 4. RemoteRun = false：不問
$Cfg.RemoteRun = 'false'; $global:Pending = 'qqq111ppp222'; $global:Sent.Clear(); Req-Tick; $out.f = Res
Write-Host ('RESULT ' + ($out | ConvertTo-Json -Compress -Depth 5))
`;
const f = path.join(dir, 't.ps1'); fs.writeFileSync(f, '\uFEFF' + test, 'utf8');
const r = spawnSync(pwsh, ['-NoProfile', '-File', f], { encoding: 'utf8' });
const m = (r.stdout || '').match(/RESULT (.*)/);
if (!m) { console.log(r.stdout, r.stderr); throw new Error('沒跑完'); }
const o = JSON.parse(m[1]);
const st = L => L.map(x => x.split('|')[0]);
assert.deepStrictEqual(st(o.a.sent), ['got', 'run', 'run', 'done'], JSON.stringify(o.a.sent));
assert.ok(/等沒人用時開始/.test(o.a.sent[0]) && /延後/.test(o.a.sent[1]) && /約 22 台/.test(o.a.sent[3]), JSON.stringify(o.a.sent));
assert.ok(!o.a.sent.some(x => /舊紀錄/.test(x)), '不能拿上一輪的紀錄');
assert.strictEqual(o.a.starts.length, 1);
assert.ok(/^powershell\.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ".*or-auto\.ps1" -Run -Now$/.test(o.a.starts[0]), '只跑固定的 or-auto -Run -Now（手動，不看排程時間）：' + o.a.starts[0]);
assert.deepStrictEqual(o.b.sent, [], '同一個 id 不再跑'); assert.strictEqual(o.b.starts.length, 1);
assert.deepStrictEqual(st(o.c.sent).slice(-1), ['skip'], JSON.stringify(o.c.sent)); assert.ok(/按了取消/.test(o.c.sent.slice(-1)[0]));
assert.deepStrictEqual(st(o.d.sent), ['got', 'fail'], JSON.stringify(o.d.sent)); assert.ok(/螢幕鎖定/.test(o.d.sent[1]));
assert.deepStrictEqual(o.e.sent, [], '奇怪的 id 不理'); assert.strictEqual(o.e.starts.length, 3);
assert.deepStrictEqual(o.f.sent, [], 'RemoteRun=false 不問'); assert.strictEqual(o.f.starts.length, 3);
console.log('or-live 遠端馬上更新測試通過');
