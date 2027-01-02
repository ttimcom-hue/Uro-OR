// 測試「📡 各房即時進度」：後端 Code.gs 的 orLive_／orLiveGet_（上傳金鑰只能上傳、白名單欄位、6 位以上數字拒收、核可帳號才讀得到），
// 和院內程式 his-tools/or-sync/or-live.ps1 的安全規則（只呼叫查詢 API、白名單、不碰寫入功能）。全部假資料、不連網。
// 用法：node test/or-live-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = {}, cache = {}, store = {}, sent = [];let mailFail = false, lockBusy = false;
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ waitLock() { if (lockBusy) throw new Error('鎖定逾時：其他處理程序佔用鎖定的時間過長'); }, tryLock: () => !lockBusy, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Session: { getEffectiveUser: () => ({ getEmail: () => 'script.owner@example.com' }) },
  MailApp: { sendEmail: o => { if (mailFail) throw new Error('no scope'); sent.push(o); } },
  Utilities: {
    formatDate: d => d.toISOString().slice(0, 16), getUuid: () => String(Math.random()),
    computeDigest: (a, s) => Array.from(require('crypto').createHash('sha256').update(String(s)).digest()).map(b => b > 127 ? b - 256 : b),
    DigestAlgorithm: { SHA_256: 1 }, base64EncodeWebSafe: s => Buffer.from(Array.isArray(s) ? s.map(b => b & 255) : String(s)).toString('base64url')
  }
};
vm.createContext(ctx);
const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
vm.runInContext(src + `
dataGet_=k=>this.store[k]?JSON.stringify(this.store[k]):'';
dataSet_=(k,v)=>{this.store[k]=JSON.parse(v)};
hoMainId_=()=>'DOCID';
shareList_=()=>({all:['ok.doctor@example.com','admin@example.com'],admins:['admin@example.com']});
meetingScan=()=>'SCANNED';meetingCal=()=>'CAL';
this.T={doPost,doGet,sessNew_};`, Object.assign(ctx, { store }));
const T = ctx.T;
const post = b => JSON.parse(T.doPost({ postData: { contents: JSON.stringify(b) } }).t);
const get = p => JSON.parse(T.doGet({ parameter: p }).t);
const sess = e => T.sessNew_(e).token;
// 1. 上傳金鑰（和刀表自動匯入同一把）
const sOk = sess('ok.doctor@example.com'), sNo = sess('stranger@example.com');
const key = post({ action: 'ortok', sess: sOk }).value.key;
const data = { date: '2026-12-28', rooms: [{ r: 'R5', s: '假主治', op: 'TURP', t: '急刀', ps: '08:30', pe: '10:00', as: '08:41', ae: '', name_patient: '測試甲', no_rec_patient: '90000001' }], er: [{ w: 48, r: 'R6', s: '假乙', ps: '13:00', diagnosis: '假診斷' }] };
assert.strictEqual(post({ action: 'orLive', key: 'or-fake', data }).err, 'auth');
assert.strictEqual(post({ action: 'orLive', key: sOk, data }).err, 'auth', '登入 sess 不能當上傳金鑰');
assert.ok(/function Mrn-Code[\s\S]*% 4096/.test(require('fs').readFileSync(require('path').join(__dirname,'..','his-tools/or-sync/or-live.ps1'),'utf8')), 'or-live 病歷號在院內換成 4 位代碼');
{ const ps = require('fs').readFileSync(require('path').join(__dirname, '..', 'his-tools/or-sync/or-live.ps1'), 'utf8'); assert.ok(ps.includes('今天術房清單核對') && ps.includes("$rw['td'] = $true"), 'or-live 用今天的術房清單確認是今天的刀'); }
// 2. 白名單：多的欄位（姓名、病歷號、診斷）丟掉；6 位以上數字拒收；日期格式不對拒收
const up = post({ action: 'orLive', key, data });
assert.ok(up.ok && up.value.ts, JSON.stringify(up));
const v = store['orauto/live'];
assert.deepStrictEqual(v.rooms, [{ r: 'R5', s: '假主治', op: 'TURP', t: '急刀', ps: '08:30', pe: '10:00', as: '08:41', ae: '' }]);
assert.deepStrictEqual(v.er, [{ w: 48, r: 'R6', s: '假乙', op: '', t: '', ad: '', ps: '13:00' }]);
assert.ok(!/測試甲|90000001|假診斷/.test(JSON.stringify(store)), '病人欄位不能存');
assert.strictEqual(post({ action: 'orLive', key, data: { date: '2026-12-28', rooms: [{ r: 'R5', op: 'TURP 90000001' }] } }).err, 'mrn');
assert.strictEqual(post({ action: 'orLive', key, data: { date: '12/28', rooms: [] } }).err, 'date');
assert.strictEqual(post({ action: 'orLive', key, data: { date: '2026-12-28', rooms: [{ r: 'R5', ps: '2026-12-28 08:30' }] } }).value && store['orauto/live'].rooms[0].ps, '', '時間只收 HH:MM');
post({ action: 'orLive', key, data });
// 2b. 急診刀（病患手術資訊）與明天術房清單：一樣白名單、6 位以上數字拒收
post({ action: 'orLive', key, data: Object.assign({}, data, { erq: [{ r: 'ER', s: '假主治', op: 'URS', t: '急刀', st: '未開始', ps: '15:00', ad: '2026-12-28', up: true, q: 3, eta: 120, eta2: 180, patientName: '測試甲', others: [{ op: '別科' }] }], tmr: { date: '2026-12-29', n: 9, stable: true, first: '2026-12-28 23:10', src: '排程狀態', rows: [{ r: 'R5', s: '假主治', op: 'TURP', t: '常規刀', ps: '08:30', no_rec_patient: '90000001' }] } }) });
assert.deepStrictEqual(store['orauto/live'].erq, [{ r: 'ER', s: '假主治', op: 'URS', t: '急刀', st: '未開始', ps: '15:00', ad: '2026-12-28', up: true, q: 3, eta: 120, eta2: 180 }]);
assert.deepStrictEqual(store['orauto/live'].tmr, { date: '2026-12-29', n: 1, stable: true, src: '排程狀態', first: '2026-12-28 23:10', rows: [{ r: 'R5', s: '假主治', op: 'TURP', t: '常規刀', ps: '08:30' }] }, '台數以實際筆數為準');
assert.ok(!/測試甲|90000001/.test(JSON.stringify(store)));
assert.strictEqual(post({ action: 'orLive', key, data: Object.assign({}, data, { tmr: { date: '2026-12-29', rows: [{ op: 'x 1234567' }] } }) }).err, 'mrn');
post({ action: 'orLive', key, data });
// 2c. 過去日期（術房清單）：只收房號、主刀、術式、刀種、狀態；姓名病歷號丟掉、6 位以上數字拒收
post({ action: 'orLive', key, data: Object.assign({}, data, { past: [{ date: '2026-12-27', rows: [{ r: 'R16', s: '假主治', op: 'TURP', t: '常規刀', st: '完成', name_patient: '測試甲', no_rec_patient: '90000001' }, { r: 'R7', p: '990123', s: '假主治', op: 'URS', t: '常規刀', st: '完成' }, { r: 'R8', p: '90000001', s: '假主治', op: 'PCNL', t: '常規刀', st: '完成' }] }, { date: 'bad', rows: [] }] }) });
assert.deepStrictEqual(store['orauto/live'].past, [{ date: '2026-12-27', rows: [{ r: 'R16', s: '假主治', op: 'TURP', t: '常規刀', st: '完成' }, { r: 'R7', p: '990123', s: '假主治', op: 'URS', t: '常規刀', st: '完成' }, { r: 'R8', s: '假主治', op: 'PCNL', t: '常規刀', st: '完成' }] }], '病人代碼只收 99＋4 位，原始病歷號丟掉');
assert.ok(!/測試甲|90000001/.test(JSON.stringify(store)));
assert.strictEqual(post({ action: 'orLive', key, data: Object.assign({}, data, { past: [{ date: '2026-12-27', rows: [{ op: 'x 1234567' }] }] }) }).err, 'mrn');
post({ action: 'orLive', key, data });
// 3. 公開讀不到、蓋不掉；核可帳號讀得到；陌生人、上傳金鑰讀不到；since 之後沒新的只回 ts
assert.ok(!get({ key: 'orauto/live' }).value, '公開 ?key= 讀不到');
assert.strictEqual(post({ key: 'orauto/live', value: 1 }).err, 'key');
// 不登入（2026-12-31 Tim：同步、急診刀都不用登入）：完整資料，但病人代碼換成代號 98＋4 位；沒有院內電腦清單與拒收紀錄
for (const ss of [sNo, key, '']) { const P = post({ action: 'orLiveGet', sess: ss }).value; assert.ok(P && !P.pub && Array.isArray(P.rooms) && P.past && P.tmr && 'tmap' in P, '不登入拿到完整資料：' + JSON.stringify(P));
  const J = JSON.stringify(P); assert.ok(!/"99\d{4}"|"pcs"|"rej"/.test(J) && P.past[0].rows[1].p !== '990123' && /^98\d{4}$/.test(P.past[0].rows[1].p), '病人代碼換成代號：' + J); }
{ const t0 = post({ action: 'orLiveGet', sess: sNo }).value.ts; assert.deepStrictEqual(post({ action: 'orLiveGet', sess: sNo, since: t0 }).value, { ts: t0 }); }
assert.strictEqual(post({ action: 'orLiveGet', sess: sOk }).value.past[0].rows[1].p, post({ action: 'orLiveGet' }).value.past[0].rows[1].p, '登入與否代號一樣');
// 術前準備（2026-12-31）：器材、特殊器械備註、術前檢查未完成、ICU、癌症、麻醉方式只給核可帳號；遮 6 位以上數字、白名單欄位
{ const pr = { ck: ['抽血', 'X光', 'EKG', '<b>x</b>'], ca: true, icu: true, an: 'GA', pm: 90, rm: '備 laser 12345678', eq: [{ n: 'Holmium laser', q: 1, l: true }, { n: 'C-arm', q: 2, x: 'y' }], name_patient: '測試甲' };
  post({ action: 'orLive', key, data: Object.assign({}, data, { rooms: data.rooms.map((x, i) => i ? x : Object.assign({}, x, { pr })), tmr: Object.assign({}, data.tmr || { date: '2026-12-31', rows: [] }, { rows: [{ r: 'R6', p: '990123', s: '假主治', op: 'TURP', pr: { ck: ['抽血'] } }] }) }) });
  const A = post({ action: 'orLiveGet', sess: sOk }).value, B = post({ action: 'orLiveGet', sess: sNo }).value;
  assert.deepStrictEqual(A.rooms[0].pr, { ck: ['抽血', 'X光', 'EKG'], ca: true, icu: true, an: 'GA', pm: 90, rm: '備 laser …', eq: [{ n: 'Holmium laser', q: 1, l: true }, { n: 'C-arm', q: 2 }] }, '核可帳號看得到術前準備：' + JSON.stringify(A.rooms[0].pr));
  assert.deepStrictEqual(A.tmr.rows[0].pr, { ck: ['抽血'] }, '明天的也有'); assert.ok(/^98\d{4}$/.test(A.tmr.rows[0].p), '明天的病人代碼也換代號');
  assert.ok(!/"pr"/.test(JSON.stringify(B)), '沒登入拿不到術前準備');
  post({ action: 'orLive', key, data }); }
assert.strictEqual(store['orauto/live'].past[0].rows[1].p, '990123', '存檔仍是原碼');
const g = post({ action: 'orLiveGet', sess: sOk }).value;
assert.ok(g.rooms.length === 1 && g.date === '2026-12-28' && g.by, JSON.stringify(g));
{ const v = post({ action: 'orLiveGet', sess: sOk, since: g.ts }).value; assert.ok(v.ts === g.ts && !v.rooms && Array.isArray(v.pcs), JSON.stringify(v)); }
// 3b. 換新金鑰後院內電腦還拿舊的來傳：拒收，但記下「舊金鑰」時間，調度板讀得到原因（不記內容）
{
  const g0 = post({ action: 'orLiveGet', sess: sOk }).value;
  // 多台院內電腦：同一人最多 4 把同時有效，第 5 把才停用最舊的
  const kb = post({ action: 'ortok', sess: sOk }).value.key;
  assert.ok(post({ action: 'orLive', key, data }).ok && post({ action: 'orLive', key: kb, data }).ok, '兩台各自的金鑰都能傳');
  post({ action: 'ortok', sess: sOk }); post({ action: 'ortok', sess: sOk });
  const key2 = post({ action: 'ortok', sess: sOk }).value.key;
  assert.strictEqual(post({ action: 'orLive', key, data }).err, 'auth', '舊金鑰失效');
  const g1 = post({ action: 'orLiveGet', sess: sOk, since: store['orauto/live'].ts }).value;
  assert.ok(g1.rej && g1.rej.why === 'rep' && g1.rej.ts > 0 && g1.rej.rep > 0 && !g1.rooms, '舊金鑰被拒要回原因：' + JSON.stringify(g1));
  assert.ok(post({ action: 'orLive', key: kb, data }).ok, '第二舊的還能用');
  assert.ok(!/測試甲|90000001/.test(JSON.stringify(props)), '拒收時不記內容');
  delete props.orliveRej;
  post({ action: 'orLive', key: 'or-nope', data });
  assert.strictEqual(post({ action: 'orLiveGet', sess: sOk, since: g0.ts }).value.rej.why, 'bad');
  delete props.orliveRej;
  assert.ok(post({ action: 'orLive', key: key2, data }).ok);
  props.orliveRej = JSON.stringify({ ts: 1, why: 'rep' });
  assert.ok(!post({ action: 'orLiveGet', sess: sOk }).value.rej, '之後有成功上傳就不再顯示舊的拒收');
  delete props.orliveRej;
}
// 4. 院內程式 or-live.ps1：只呼叫查詢 API、不碰寫入功能；白名單欄位；遮 6 位以上數字；有 UTF-8 BOM
const ps = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'or-sync', 'or-live.ps1'));
{ const t = ps.toString("utf8"), b = t.slice(t.indexOf("function Probe-Remark"), t.indexOf("function Probe-Er {")); assert.ok(b.length > 200 && !/Write-Host[^\n]*\$r\b/.test(b) && !/Up-|Invoke-RestMethod|orLive/.test(b), "手術備註只印台數、不上傳（2027-01-02 Tim：資訊室同意讀其他科手術備註）"); }
assert.ok(ps[0] === 0xEF && ps[1] === 0xBB && ps[2] === 0xBF, 'or-live.ps1 要有 UTF-8 BOM');
const src2 = ps.toString('utf8');
const calls = [...new Set([...src2.matchAll(/Icc '(\/\w+)'/g)].map(m => m[1]))].sort();
assert.deepStrictEqual(calls, ['/FormIccHomeDetail', '/ListIccChartPatiDetail', '/ListIccHomeCountDetail', '/ListOpBooking', '/ListOpSche', '/SysFormPara01', '/moreOpEquip'], '只能呼叫這幾個查詢：' + calls);
assert.ok(/首頁沒有、從術房清單補/.test(src2) && /\$tt -match '急\|777'/.test(src2), '首頁時間軸沒列的今天常規刀要從術房清單補（急刀交給急診刀）');
assert.ok(!/'\/Lis\w*ScheDetail'/.test(src2), '排程狀態選明天回的是今天的刀（2026-12-29 實測），不讀');
assert.ok(!/EditRoom|SaveSche|Temp|Swap|互換\w*'/.test(src2.replace(/<#[\s\S]*?#>/, '').replace(/#.*$/gm, '')), '不能呼叫儲存、暫存區、術房互換');
{ const code = src2.replace(/<#[\s\S]*?#>/, '').split('\n').filter(l => !/^\s*#/.test(l)); const it = code.filter(l => /imedtac/.test(l)); assert.ok(it.every(l => /notmatch|Idb-Try|IDB\/patientFindByParams'\)/.test(l)), '病患手術資訊只在允許清單和 Idb-Try：' + it.join(' | ')); const calls2 = code.filter(l => /Idb-Try \$/.test(l)); assert.ok(calls2.length === 1, 'Idb-Try 只在 -Probe 的來源比較用'); }
assert.strictEqual((src2.match(/UploadString\(/g) || []).length, 1, '只有一個地方送請求到院內系統（Icc）');
for (const bad of ['EditRoomOpen', 'dragAndDrop', 'scheduleid_move', 'time_plan_change', 'Edit', 'Save', 'Update', 'Del'].map(x => "'/" + x)) assert.ok(!src2.includes(bad), '不能呼叫寫入功能 ' + bad);
const outKeys = [...src2.replace(/Icc '\/ListOpBooking' \(\[ordered\]@\{[^}]*\}/g, '').matchAll(/\[ordered\]@\{([^}]*)\}/g)].map(m => m[1]).join(' ');   // ListOpBooking 的 no_rec_patient 是查詢條件（空白），不是讀
{ const fn = [...src2.matchAll(/^function ([\w-]+)/gm)].map(m => m[1].toLowerCase()); for (const a of ['cls', 'clear', 'sort', 'select', 'where', 'gc', 'gi', 'echo', 'kill', 'sleep', 'start', 'set', 'type', 'del', 'rm', 'mv', 'cp', 'ls', 'dir', 'cat', 'man', 'h', 'r', 'ft', 'fl']) assert.ok(!fn.includes(a), 'PowerShell 函式不能和內建別名同名（別名優先）：' + a); }
assert.strictEqual((outKeys.match(/no_bed/g) || []).length, 1, '床號只在泌尿科急診刀列讀（2026-12-31 Tim：資訊室同意）');
for (const bad of ['name_patient', 'no_rec_patient', 'birthdate', 'diagnosis', 'age_patient', 'remark_op']) assert.ok(!outKeys.includes(bad) && !new RegExp("Prop \\$\\w+ '" + bad).test(bad === 'remark_op' ? src2.replace(/function Probe-Remark[\s\S]*?\nfunction Probe-Er \{/, '') : src2), '不能讀或上傳 ' + bad);   // 手術備註只有 probe 統計台數（2027-01-02 資訊室同意）
assert.ok(/-replace '\\d\{6,\}'/.test(src2), '要遮 6 位以上數字');
assert.ok(/-notmatch '\(\?i\)list\|value\|content\|help'/.test(src2) && !/level\|class\|shift/.test(src2), '新欄位盤點：名單、help 欄位不能印原值（2026-12-31 v3 印出了人名）');
{ const m = src2.match(/\$script:Cal \+= \[pscustomobject\]@\{([^}]*)\}/); assert.ok(m && m[1].split(';').map(x => x.trim().split(' ')[0]).join(',') === 'd,b,p,a', '校正紀錄 er-cal.json 只存日期、時段、預估與實際分鐘，不存哪一台：' + (m && m[1])); }
const inst = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'or-sync', 'install-or-live.ps1'), 'utf8');
assert.ok(/-AtLogOn/.test(inst) && /IgnoreNew/.test(inst) && /RunLevel Limited/.test(inst), '背景排程：登入就跑、不重複開、不用系統管理員');
assert.ok(!/shutdown|powercfg|Highest/i.test(inst), '不能改關機或電源設定、不能要系統管理員');
assert.ok(/WindowsIdentity\]::GetCurrent\(\)\.Name/.test(inst) && !/USERNAME/.test(inst), '帳號要給「網域或電腦\帳號」（帳號和電腦同名時只給帳號會參數錯誤）');
assert.ok(/Mutex\(\$false, 'Local\\UroORLive'\)/.test(src2), '同時只跑一份');
assert.ok(/RepetitionInterval \(New-TimeSpan -Minutes 15\)/.test(inst) && /\$NoStart/.test(inst), '每 15 分鐘檢查一次，停了會自己再開');
assert.ok(/install-or-live\.ps1/.test(src2) && /Repetition\.Interval/.test(src2), '舊排程自己補上每 15 分鐘檢查');
assert.ok(/意外錯誤（1 分鐘後繼續）/.test(src2), '迴圈裡的錯誤不能讓程式停掉');
{ const rb = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'or-sync', 'or-live-run.bat'), 'utf8'); assert.ok(/-Start/.test(rb) && !/-Loop/.test(rb), 'or-live-run.bat 交給背景排程（視窗關掉不會停）'); }
assert.ok(/Start-ScheduledTask -TaskName 'UroORLive'/.test(src2) && /可以關掉這個視窗/.test(inst), '背景跑時說明視窗可以關');
assert.ok(/UpdateMin = 10/.test(src2) && /function Auto-Busy/.test(src2), '10 分鐘檢查新版、HIS 匯入中不更新');
assert.ok(/script:HQ = \[ordered\]@\{ u = /.test(src2), '全院急診刀台數');
assert.ok(/or-live\.beat/.test(src2) && /TotalMinutes -gt 15/.test(src2) && /CommandLine -match 'or-live\\\.ps1'/.test(src2), '卡住超過 15 分鐘：只結束 or-live 自己、接手');
assert.ok(/\(Stamp\) -ne \$stamp0/.test(src2) && /or-sync-local\.ini/.test(src2), '程式或設定更新後自己重新啟動');
assert.ok(/ErRooms   = '00:00=2,08:00=2-4,16:00=4'/.test(src2) && /function Eta-Min/.test(src2), '急診刀等候推估依時段房間數（小夜 4、大夜 2）');
assert.ok(/PastDays  = 3/.test(src2) && /function Past/.test(src2), '過去日期上傳');
assert.ok(/這次不上傳各房/.test(src2) && /不是今天的刀/.test(src2), '首頁還是昨天的進度時不上傳各房');
assert.ok(/AddDays\(-\$i\)/.test(src2) && /\$seen\[\$sid\]/.test(src2), '前幾天申請還沒開的急診刀也列（依 scheduleid 去重）');
console.log('各房即時進度測試通過');

// 多台院內電腦同時上傳：日期舊的不收；別台 5 分鐘內傳過、這台各房比較少就不蓋；沒帶過去日期就沿用
{
  const ka = post({ action: 'ortok', sess: sOk }).value.key, kc = post({ action: 'ortok', sess: sOk }).value.key;
  const base = { date: '2026-12-30', rooms: [{ r: 'R5', s: '假主治', op: 'TURP', ps: '08:30', as: '08:40' }, { r: 'R6', s: '假乙', op: 'URS', ps: '09:00' }], past: [{ date: '2026-12-29', rows: [{ r: 'R16', s: '假主治', op: 'TURP' }] }], pc: 'PC-A' };
  assert.ok(post({ action: 'orLive', key: ka, data: base }).ok);
  assert.strictEqual(store['orauto/live'].pc, 'PC-A');
  const r1 = post({ action: 'orLive', key: kc, data: Object.assign({}, base, { rooms: [], past: [], pc: 'PC-B' }) }).value;
  assert.strictEqual(r1.skip, 'less', '別台剛傳過比較完整的，不蓋');
  assert.strictEqual(store['orauto/live'].rooms.length, 2);
  assert.strictEqual(post({ action: 'orLive', key: kc, data: Object.assign({}, base, { date: '2026-12-29', pc: 'PC-B' }) }).value.skip, 'old', '日期舊的不收');
  assert.ok(post({ action: 'orLive', key: kc, data: Object.assign({}, base, { past: [], pc: 'PC-B' }) }).ok);
  assert.ok(store['orauto/live'].pc === 'PC-B' && store['orauto/live'].past.length === 1, '一樣完整就收，沒帶過去日期沿用上一份');
  assert.strictEqual(post({ action: 'orLive', key: kc, data: Object.assign({}, base, { pc: 'PC 1234567' }) }).ok, true, '電腦名稱有長數字不擋上傳');
  assert.ok(!/\d{6,}/.test(store['orauto/live'].pc), store['orauto/live'].pc);
  console.log('多台院內電腦上傳測試通過');
}

// 超過 4 台：先停用院內程式舊版的那台，不是最早安裝的
{
  const ks = [1, 2, 3, 4].map(() => post({ action: 'ortok', sess: sOk }).value.key);
  const d0 = { date: '2026-12-30', rooms: [{ r: 'R5', s: '假主治', op: 'TURP', ps: '08:30' }] };
  ks.forEach((k, i) => assert.ok(post({ action: 'orLive', key: k, data: Object.assign({}, d0, { ver: i === 2 ? '12/28 07:00' : '12/30 07:44', pc: 'PC' + i }) }).ok));
  post({ action: 'ortok', sess: sOk });
  assert.strictEqual(post({ action: 'orLive', key: ks[2], data: d0 }).err, 'auth', '舊版那台被停用');
  assert.ok(post({ action: 'orLive', key: ks[0], data: Object.assign({}, d0, { pc: 'PC0' }) }).ok, '最早安裝但新版的那台還能用');
  console.log('超過 4 台先停舊版測試通過');
}

// 新版電腦 15 分鐘內傳過，舊版（沒有 ver）不蓋
{
  const k = post({ action: 'ortok', sess: sOk }).value.key;
  const d0 = { date: '2026-12-30', rooms: ['R5', 'R6', 'R7'].map(r => ({ r, s: '假主治', op: 'TURP', ps: '08:30' })) };
  assert.ok(post({ action: 'orLive', key: k, data: Object.assign({}, d0, { ver: '12/30 07:44', pc: 'NEW' }) }).ok);
  assert.strictEqual(post({ action: 'orLive', key: k, data: d0 }).value.skip, 'oldver');
  assert.strictEqual(store['orauto/live'].pc, 'NEW');
  assert.deepStrictEqual(post({ action: 'orLive', key: k, data: Object.assign({}, d0, { ver: '12/30 07:44', pc: 'NEW', hq: { u: 2, g: 7, x: 'y' } }) }).ok && store['orauto/live'].hq, { u: 2, g: 7 }, '全院急診刀只收兩個台數');
  assert.deepStrictEqual(post({ action: 'orLive', key: k, data: Object.assign({}, d0, { ver: '12/30 07:44', pc: 'NEW', cal: { c: 12, r: { d: 1.4, e: 9, n: 'x' }, k: { d: 10, e: 2 }, sid: '123' } }) }).ok && store['orauto/live'].cal, { c: 12, r: { d: 1.4, e: 1, n: 1 }, k: { d: 10, e: 2, n: 0 } }, '預估接刀校正只收台數與倍數（0.5–4）');
  { const r = post({ action: 'orLive', key: k, data: Object.assign({}, d0, { ver: '12/30 07:44', pc: 'NEW', hq: { u: 0, g: 7, x: 3 }, tk: [{ t: '急刀', n: 7, c: 'g' }, { t: '假刀種Z', n: 3, c: '?', pt: '甲' }, { t: '假刀種Y', n: 1, c: 'zz' }], erq: [{ r: 'ER', s: '假主治', op: 'URS', t: '假刀種Z', c: 'u', st: '未開始' }] }) });
    assert.ok(r.ok, JSON.stringify(r)); const L = store['orauto/live'];
    assert.deepStrictEqual(L.hq, { u: 0, g: 7, x: 3 }, '認不出來的台數');
    assert.deepStrictEqual(L.tk.slice(0, 2), [{ t: '急刀', n: 7, c: 'g' }, { t: '假刀種Z', n: 3, c: '?' }], '刀種只收原文、台數、分類');
    assert.strictEqual(L.erq[0].c, 'u'); }
  { post({ action: 'orLive', key: k, data: Object.assign({}, d0, { ver: '12/30 07:44', pc: 'NEW', erq: [{ r: 'ER', s: '假主治', op: 'URS', t: '急刀', st: '已叫刀', k: true }, { r: 'ER', s: '假主治', op: 'PCN', t: '急刀', st: '未開始', ck: true, ck2: 1 }, { r: 'ER', s: '假主治', op: 'DJ', t: '急刀', k: 'yes' }] }) });
    const E = store['orauto/live'].erq; assert.ok(E[0].k && !E[0].ck && E[1].ck && !E[1].k && !('k' in E[2]) && !('ck2' in E[1]), '已叫刀／請確認只收 true'); }
  { const p2 = src2; assert.ok(/ErDays\s*=\s*7/.test(p2) && /for \(\$i = 0; \$i -le \$nd/.test(p2), '急診刀查今天～前 7 天（等兩三天是常態）'); assert.ok(p2.includes('Chart-Of $dd $sid -MaxAge 10'), '刀種每 10 分鐘問細節（看得出升級緊急）'); assert.ok(p2.includes('-or $w.k) { continue }'), '已叫刀不算前面排隊'); }
  assert.ok(post({ action: 'orTmapSet', sess: sOk, t: '假刀種Z', c: 'u' }).ok, '核可帳號可以選刀種');
  assert.ok(!post({ action: 'orTmapSet', sess: sNo, t: '假刀種Z', c: 'u' }).ok, '沒權限不能改');
  assert.ok(!post({ action: 'orTmapSet', sess: sOk, t: '假刀種Z', c: 'x' }).ok, '分類只能 u/g/r/e');
  assert.deepStrictEqual(post({ action: 'orLive', key: k, data: Object.assign({}, d0, { ver: '12/30 07:44', pc: 'NEW' }) }).value.tmap, { '假刀種Z': 'u' }, '院內上傳時拿回刀種對照');
  assert.deepStrictEqual(post({ action: 'orLiveGet', sess: sOk }).value.tmap, { '假刀種Z': 'u' });
  { const ps = fs.readFileSync(path.join(__dirname, '..', 'his-tools/or-sync/or-live.ps1'), 'utf8'); assert.ok(ps.includes('$script:TMap = $m') && ps.includes('function Op-Kind('), 'or-live 用刀種對照分類'); }
  post({ action: 'orLive', key: k, data: Object.assign({}, d0, { ver: '12/30 07:44', pc: 'NEW', fs: [{ d: '2026-12-31', t: '2026-12-31 00:20', n: 20, x: 'y' }, { d: 'bad', t: '', n: 1 }], tmr: { date: '2026-12-31', rows: [], at: '23:40' } }) });
  assert.deepStrictEqual(store['orauto/live'].fs, [{ d: '2026-12-31', t: '2026-12-31 00:20', n: 20 }], '刀表第一次出現時間只收日期、時間、台數');
  assert.strictEqual(store['orauto/live'].tmr.at, '23:40');
  post({ action: 'orLive', key: k, data: Object.assign({}, d0, { ver: '12/30 07:44', pc: 'NEW' }) });
  assert.strictEqual(store['orauto/live'].fs.length, 1, '這次沒帶就沿用上一份');
  // 每台院內電腦的上傳狀態：成功、被拒（舊金鑰／金鑰不對）、沒採用，只給核可帳號；不記金鑰
{ const k2 = post({ action: 'ortok', sess: sOk }).value.key, d1 = { date: '2026-12-30', pc: 'PC-NEW', ver: '12/30 18:00', rooms: ['R5', 'R6', 'R7', 'R8', 'R9'].map(r => ({ r, s: '假主治', op: 'TURP', ps: '08:30' })) };
  assert.ok(post({ action: 'orLive', key: k2, data: d1 }).ok);
  post({ action: 'orLive', key: 'or-nope', data: Object.assign({}, d1, { pc: 'PC-BAD' }) });
  post({ action: 'orLive', key: k2, data: Object.assign({}, d1, { pc: 'PC-MRN', rooms: [{ r: 'R5', s: '假主治', op: 'x 1234567' }] }) });
  const P = post({ action: 'orLiveGet', sess: sOk }).value.pcs, by = Object.fromEntries(P.map(x => [x.pc, x]));
  assert.ok(by['PC-NEW'].ok && !by['PC-NEW'].why && by['PC-NEW'].ver === '12/30 18:00', JSON.stringify(P));
  assert.strictEqual(by['PC-BAD'].why, 'bad'); assert.strictEqual(by['PC-MRN'].why, 'mrn');
  assert.ok(!JSON.stringify(P).includes(k2) && !JSON.stringify(P).includes('or-nope'), '不記金鑰');
  assert.ok(!('pcs' in (post({ action: 'orLiveGet', sess: sNo }).value || {})), '不登入看不到電腦狀態');
  const t0 = post({ action: 'orLiveGet', sess: sOk }).value.ts; assert.ok(post({ action: 'orLiveGet', sess: sOk, since: t0 }).value.pcs.length >= 3, '沒新資料也拿得到電腦狀態'); }
// 舊金鑰的電腦「重新啟用這台」：只有擁有者能按、恢復同一把、仍受每人 4 把上限；金鑰快到期自動續期
{ const sAd = T.sessNew_('admin@example.com').token, rooms = ['R5', 'R6', 'R7', 'R8', 'R9', 'R10'].map(r => ({ r, s: '假主治', op: 'TURP', ps: '08:30' }));
  const up = (key, pc) => post({ action: 'orLive', key, data: { date: '2026-12-30', pc, ver: '12/30 19:00', rooms } });
  const ks = []; for (let n = 0; n < 4; n++) ks.push(post({ action: 'ortok', sess: sOk }).value.key);
  ks.forEach((k, n) => up(k, 'PC-K' + n));
  const k5 = post({ action: 'ortok', sess: sOk }).value.key, dead = ks.find(k => up(k, 'PC-X').err === 'auth');
  assert.ok(dead, '超過 4 把會停用一把'); const pcN = 'PC-K' + ks.indexOf(dead); up(dead, pcN);
  const pc = by => Object.fromEntries(post({ action: 'orLiveGet', sess: by }).value.pcs.map(x => [x.pc, x]));
  assert.ok(pc(sOk)[pcN].why === 'rep' && pc(sOk)[pcN].can === 1, '擁有者看得到重新啟用'); assert.ok(!pc(sAd)[pcN].can, '別人沒有按鈕');
  assert.ok(!JSON.stringify(post({ action: 'orLiveGet', sess: sOk }).value.pcs).match(/rh|[A-Za-z0-9_-]{40,}/), '網頁拿不到金鑰雜湊');
  assert.strictEqual(post({ action: 'orTokRe', sess: sAd, pc: pcN }).err, 'owner'); assert.strictEqual(post({ action: 'orTokRe', sess: sNo, pc: pcN }).err, 'auth');
  assert.ok(post({ action: 'orTokRe', sess: sOk, pc: pcN }).ok); assert.ok(up(dead, pcN).ok, '同一把金鑰恢復有效');
  assert.strictEqual(JSON.parse(props['orupE:ok.doctor@example.com']).length, 4, '仍只有 4 把有效');
  assert.strictEqual(post({ action: 'orTokRe', sess: sOk, pc: pcN }).err, 'none', '已恢復就不能再按');
  up('or-nope', 'PC-BAD2'); assert.ok(!pc(sOk)['PC-BAD2'].can, '不認得的金鑰沒有按鈕');
  // 舊紀錄沒記擁有者：只有自己有上傳金鑰的核可帳號能按
  const off = ks.concat([k5]).find(k => up(k, 'PC-Y').err === 'auth'); const h = Object.keys(JSON.parse(props.orupRep))[0]; const R = JSON.parse(props.orupRep); R[h] = Date.now(); props.orupRep = JSON.stringify(R);
  const pcO = 'PC-OLD9'; up(off, pcO); if (pc(sOk)[pcO].why === 'rep') { assert.strictEqual(post({ action: 'orTokRe', sess: sAd, pc: pcO }).err, 'owner', '沒金鑰的帳號不能按'); }
  // 快到期自動續期
  const hk = 'orup:' + Object.keys(props).filter(k => /^orup:/.test(k)).map(k => k.slice(5)).find(x => JSON.parse(props['orup:' + x]).e === 'ok.doctor@example.com');
  const v0 = JSON.parse(props[hk]); v0.exp = Date.now() + 864e5; props[hk] = JSON.stringify(v0);
  ks.concat([k5]).forEach(k => up(k, 'PC-Z')); assert.ok(JSON.parse(props[hk]).exp > Date.now() + 300 * 864e5, '有在用的金鑰快到期自動續期'); }
// 777＝比插刀更緊急的最優先刀（2026-12-30 Tim）：院內分類、排隊順序、全院台數
{ const ps = src2; const ok = ps.indexOf("'777') { return 's' }"), ins = ps.indexOf("'插刀') { return 'i' }"), u = ps.indexOf("return 'u' }");
  assert.ok(ok > 0 && ins > ok && u > ins, 'Op-Kind 先認 777，再插刀，再緊急');
  assert.ok(/'s' \{ return 0 \} 'i' \{ return 1 \} 'u' \{ return 2 \}/.test(ps), '排隊順序 777 → 插刀 → 緊急 → 一般急');
  const k3 = post({ action: 'ortok', sess: sOk }).value.key, rooms = ['R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11'].map(r => ({ r, s: '假主治', op: 'TURP', ps: '08:30' }));
  assert.ok(post({ action: 'orLive', key: k3, data: { date: '2026-12-30', pc: 'PC-777', ver: '12/30 20:00', rooms, hq: { u: 2, g: 5, s: 1, i: 3, y: 4 }, erq: [{ r: 'ER', s: '假主治', op: 'URS', t: '777', c: 's' }, { r: 'ER', s: '假主治', op: 'PCN', t: '插刀', c: 'i' }], tk: [{ t: '777', n: 1, c: 's' }] } }).ok);
  const L = store['orauto/live']; assert.deepStrictEqual(L.hq, { u: 2, g: 5, s: 1, i: 3, y: 4 }); assert.deepStrictEqual(L.erq.map(e => e.c), ['s', 'i']); assert.strictEqual(L.tk[0].c, 's'); }
// 全站的鎖被別人佔住（2026-12-30 Tim：鎖定逾時）：上傳回 busy 不算失敗、院內會重傳；輪詢沒待辦不拿鎖
{ const k4 = post({ action: 'ortok', sess: sOk }).value.key, rooms = ['R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12'].map(r => ({ r, s: '假主治', op: 'TURP', ps: '08:30' })), d = { date: '2026-12-30', pc: 'PC-LOCK', ver: '12/30 21:31', rooms };
  lockBusy = true; const r = post({ action: 'orLive', key: k4, data: d }); assert.ok(r.ok && r.value.skip === 'busy', JSON.stringify(r));
  assert.strictEqual(post({ action: 'orReqPoll', key: k4 }).value, null, '沒有待辦不拿鎖'); lockBusy = false;
  const P = Object.fromEntries(post({ action: 'orLiveGet', sess: sOk }).value.pcs.map(x => [x.pc, x])); assert.strictEqual(P['PC-LOCK'].why, 'skip:busy');
  assert.ok(post({ action: 'orLive', key: k4, data: d }).ok); assert.ok(!Object.fromEntries(post({ action: 'orLiveGet', sess: sOk }).value.pcs.map(x => [x.pc, x]))['PC-LOCK'].why, '補傳成功後訊息消失');
  assert.ok(src2.includes("$r.value.skip -eq 'busy'") && src2.includes('Start-Sleep -Seconds 20'), '院內忙碌時 20 秒後重傳'); assert.ok(src2.includes("'^[siugre]$'"), '院內拿回的刀種對照認得 777、插刀'); }
// 急診刀床號 b 與送單時間（2026-12-31：time_apply 是 6 位 HHmmss、資訊室同意讀床號）：只給核可帳號
{ const k5 = post({ action: 'ortok', sess: sOk }).value.key, rooms = Array.from({ length: 20 }, (_, i) => 'R' + (i + 5)).map(r => ({ r, s: '假主治', op: 'TURP', ps: '08:30' }));
  { const r5 = post({ action: 'orLive', key: k5, data: { date: '2026-12-30', pc: 'PC-BED', ver: '12/31 23:59', rooms, erq: [{ r: 'ER', s: '假主治', op: 'URS', t: '急刀', st: '未開始', b: '12A-03', ps: '14:30', ad: '2026-12-30' }] } }); assert.ok(r5.ok && !(r5.value || {}).skip, JSON.stringify(r5)); }
  assert.strictEqual(store['orauto/live'].erq[0].b, '12A-03');
  assert.strictEqual(post({ action: 'orLiveGet', sess: sOk }).value.erq[0].b, '12A-03', '核可帳號拿得到床號');
  for (const ss of ['', sNo]) { const v = post({ action: 'orLiveGet', sess: ss }).value; assert.ok(v.erq[0].ps === '14:30' && !('b' in v.erq[0]), '沒核可拿不到床號、送單時間照給'); }
  assert.ok(store['orauto/live'].erq[0].b === '12A-03', '拿掉床號不影響存的');
  assert.ok(/\^\(\\d\{1,2\}\)\(\\d\{2\}\)\(\\d\{2\}\)\$/.test(src2) || src2.includes("'^(\\d{1,2})(\\d{2})(\\d{2})$'"), '院內 HM 認得 6 位 HHmmss');
  assert.ok(src2.includes("b = (Pick $x @('no_bed'"), '院內只在泌尿科急診刀列讀床號'); }
// 24 小時（2026-12-31 Tim）：預設 00:00–23:59、排程 24 小時每 15 分鐘，舊的 17 小時排程自己改
{ const ip = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'or-sync', 'install-or-live.ps1'), 'utf8');
  assert.ok(/LiveFrom\s*=\s*'00:00'/.test(src2) && /RepetitionDuration \(New-TimeSpan -Days 1\)/.test(ip) && src2.includes("$_.Repetition.Duration -eq 'P1D'"), 'or-live 24 小時跑'); }
// 假日（2027-01-01 Tim：沒刀卻顯示門診刀）：今天術房清單沒有常規刀 → tdv，首頁剩下前幾天的刀不算今天
assert.ok(src2.includes("-notmatch '急|777' }).Count) { $tdv = $true }"), '今天沒有常規刀也算核對過');
// 預估接刀校正只往後調（2027-01-01 Tim：預估太快；白班 0.54 是只記得到已經接的刀造成的偏差）
assert.ok(src2.includes('[Math]::Max(1.0, [Math]::Min(4.0,'), '校正倍數最少 1');
console.log('舊版不蓋新版測試通過');
}
