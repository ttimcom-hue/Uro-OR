// 測試刀房調度板自動匯入的後端（Code.gs 的 orTok_／orUp_／orGet_）：核可帳號才能產生上傳金鑰、上傳金鑰只能上傳、
// 有疑似病歷號拒收、公開 key 讀不到也蓋不掉、核可帳號才讀得到、重新產生讓舊金鑰失效。全部假資料、不連網。
// 用法：node test/or-auto-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = {}, cache = {}, store = {}, sent = [];let mailFail = false;
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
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
if (!post({ action: 'ortok' }).err) throw new Error('沒登入不能產生金鑰');
// 1. 核可帳號產生上傳金鑰；陌生人不行
const sOk = sess('ok.doctor@example.com'), sNo = sess('stranger@example.com');
assert.strictEqual(post({ action: 'ortok', sess: sNo }).err, 'auth', '沒核可不能產生');
const k1 = post({ action: 'ortok', sess: sOk }).value.key;
assert.ok(/^or[0-9a-z.]+/.test(k1), k1);
// 2. 上傳：去識別化文字收下，存在私人 key；有 8–10 位數字（疑似病歷號）拒收；金鑰錯誤拒收
const deid = '病歷號\t姓名\t手術日\t時\n—\t—\t1151226\t08:30\t假主治\tR5\tTURP\t住';
assert.strictEqual(post({ action: 'orUp', key: k1, text: '病歷號\n90000001\n測試甲\n1151226\n08:30' }).err, 'mrn');
assert.strictEqual(post({ action: 'orUp', key: 'or-fake', text: deid }).err, 'auth');
assert.strictEqual(post({ action: 'orUp', key: sOk, text: deid }).err, 'auth', '登入 sess 不能當上傳金鑰');
const up = post({ action: 'orUp', key: k1, text: deid });
assert.ok(up.ok && up.value.ts, JSON.stringify(up));
assert.strictEqual(store['orauto/latest'].txt, deid);
// 3. 公開讀取讀不到、也不能用公開寫入蓋掉
assert.ok(!get({ key: 'orauto/latest' }).value, '公開 ?key= 讀不到');
assert.strictEqual(post({ key: 'orauto/latest', value: { txt: 'x' } }).err, 'key', '公開寫入不能蓋');
post({ action: 'setMany', items: [{ key: 'orauto/latest', value: 1 }] });
assert.strictEqual(store['orauto/latest'].txt, deid, 'setMany 也不能蓋');
// 4. 讀（2026-12-31 Tim：自動帶入不用登入）：誰都讀得到，但病人代碼 99＋4 位換成伺服器的代號 98＋4 位（同一個代碼換成同一個代號）；since 之後沒有新的只回 ts
const tok = t => t.replace(/(^|\D)99(\d{4})(?!\d)/g, 'X');
for (const ss of [sNo, k1, '']) { const v = post({ action: 'orGet', sess: ss }).value; assert.ok(v && tok(v.txt) === tok(deid) && !/(^|\D)99\d{4}(?!\d)/.test(v.txt), '不登入也讀得到、沒有原碼：' + JSON.stringify(v)); }
const g = post({ action: 'orGet', sess: sOk }).value;
assert.ok(tok(g.txt) === tok(deid) && g.txt === post({ action: 'orGet' }).value.txt && g.ts === up.value.ts && g.by, JSON.stringify(g));
assert.deepStrictEqual(post({ action: 'orGet', sess: sOk, since: g.ts }).value, { ts: g.ts });
// 5. 重新產生：每人最多 4 把同時有效（多台院內電腦），超過才停用最舊的
const k1b = post({ action: 'ortok', sess: sOk }).value.key;
assert.ok(post({ action: 'orUp', key: k1, text: deid }).ok, '多台電腦：舊的一把還能用');
post({ action: 'ortok', sess: sOk }); post({ action: 'ortok', sess: sOk });
const k2 = post({ action: 'ortok', sess: sOk }).value.key;
assert.strictEqual(post({ action: 'orUp', key: k1, text: deid }).err, 'auth', '舊金鑰失效（超過 4 把停用最舊的）');
assert.ok(post({ action: 'orUp', key: k2, text: deid }).ok);
// 6. 遠端「馬上從 HIS 更新」：核可帳號才能按；院內只拿得到固定請求的 id（不帶指令）；5 分鐘一次、每天 10 次；30 分鐘沒人接作廢；進度訊息遮病歷號
ctx.Utilities.formatDate = d => d.toISOString().slice(0, 10);
let now = Date.UTC(2026, 11, 29, 0, 0); vm.runInContext('Date.now=()=>this.NOW', Object.assign(ctx, { NOW: now }));
const at = ms => { now += ms; ctx.NOW = now; };
assert.strictEqual(post({ action: 'orReq', sess: sNo }).err, 'auth', '陌生人不能按');
assert.strictEqual(post({ action: 'orReq', sess: k2 }).err, 'auth', '上傳金鑰不能按');
assert.strictEqual(post({ action: 'orReqPoll', key: 'or-fake' }).err, 'auth');
assert.strictEqual(post({ action: 'orReqPoll', key: k2 }).value, null, '沒有請求');
const q1 = post({ action: 'orReq', sess: sOk, cmd: 'del C:\\', args: ['-x'] }).value;
assert.ok(q1.id && q1.st === 'wait' && q1.by, JSON.stringify(q1));
assert.ok(post({ action: 'orReq', sess: sOk }).value.dup, '還在等就不重複送');
const pl = post({ action: 'orReqPoll', key: k2, rdy: 2 }).value;
assert.deepStrictEqual(pl, { id: q1.id }, '院內只拿到 id，不帶任何指令或參數：' + JSON.stringify(pl));
assert.strictEqual(post({ action: 'orReqPoll', key: k1b }).value, null, '多台電腦：先拿到的那台接走，別台拿不到（不會兩台一起跑）');
assert.strictEqual(post({ action: 'orReqSt', key: k2, id: q1.id, st: 'rm' }).err, 'st', '狀態只能是固定幾種');
assert.strictEqual(post({ action: 'orReqSt', key: sOk, id: q1.id, st: 'got' }).err, 'auth', '登入 sess 不能回報');
post({ action: 'orReqSt', key: k2, id: q1.id, st: 'got', msg: '院內電腦收到' });
assert.strictEqual(post({ action: 'orReqPoll', key: k2 }).value, null, '收到之後不再發');
post({ action: 'orReqSt', key: k2, id: q1.id, st: 'done', msg: '合併後 30 列 病歷號 90000001\n完成' });
const g1 = post({ action: 'orReqGet', sess: sOk }).value;
assert.ok(g1.st === 'done' && !/\d{6,}/.test(g1.msg) && !/\n/.test(g1.msg), JSON.stringify(g1));
assert.strictEqual(post({ action: 'orReqGet', sess: sNo }).err, 'auth');
assert.strictEqual(post({ action: 'orReq', sess: sOk }).err, 'wait', '5 分鐘內只能按一次');
at(6 * 6e4); const q2 = post({ action: 'orReq', sess: sOk }).value;
assert.ok(q2.id !== q1.id && q2.st === 'wait');
at(31 * 6e4); assert.strictEqual(post({ action: 'orReqPoll', key: k2 }).value, null, '30 分鐘沒人接就作廢');
for (let i = 0; i < 8; i++) { at(6 * 6e4); assert.ok(post({ action: 'orReq', sess: sOk }).value.id, '第 ' + (i + 3) + ' 次'); post({ action: 'orReqSt', key: k2, id: store['orauto/req'].id, st: 'skip' }); }
at(6 * 6e4); assert.strictEqual(post({ action: 'orReq', sess: sOk }).err, 'limit', '每天最多 10 次');
assert.ok(!get({ key: 'orauto/req' }).value, '公開讀不到');
// 7. 測試假資料（假主治、測甲…）不收，真的照收
assert.strictEqual(post({ key: 'days/2030-01-02', value: { cases: [{ room: '5', surgeon: '假主治' }] } }).err, 'test');
post({ action: 'setMany', items: [{ key: 'days/2030-01-03', value: { st: { n: '測甲' } } }] });
assert.ok(!store['days/2030-01-02'] && !store['days/2030-01-03'], '假資料沒寫進去');
assert.ok(post({ key: 'days/2030-01-04', value: { cases: [{ room: '5', surgeon: '黃冠華' }] } }).ok && store['days/2030-01-04'], '真的照收');
// 8. 有刀的日子被存成 0 台不收、留紀錄；本來就少於 3 台的可以清成 0
post({ key: 'days/2030-01-05', value: { cases: [{ room: '5' }, { room: '6' }, { room: '7' }] } });
assert.strictEqual(post({ key: 'days/2030-01-05', value: { cases: [] } }).err, 'empty');
post({ action: 'setMany', items: [{ key: 'days/2030-01-05', value: { cases: [] } }] });
assert.strictEqual(store['days/2030-01-05'].cases.length, 3, '沒被清空');
{ const g = store['orauto/guard']; assert.ok(g.length === 2 && g[0].k === 'days/2030-01-05' && g[0].n === 3 && g[0].by && g[0].pg === '（舊版網頁）', JSON.stringify(g)); }
assert.ok(post({ key: 'days/2030-01-04', value: { cases: [] } }).ok, '1 台清成 0 可以');
assert.ok(post({ key: 'days/2030-01-05', value: { cases: [{ room: '5' }] } }).ok, '改成 1 台可以');
// 9. 多台院內電腦（2026-12-30）：馬上更新優先給刀房程式開著又沒人用的那台，沒跑成換下一台；傍晚匯入一天只由一台認領
ctx.Utilities.formatDate = (d, tz, f) => { const t = new Date(d.getTime() + 8 * 36e5).toISOString(); return f === 'HH:mm' ? t.slice(11, 16) : f === 'yyyy-MM-dd HH:mm' ? t.slice(0, 10) + ' ' + t.slice(11, 16) : t.slice(0, 10); };
at(864e5);
props.orlivePcs = JSON.stringify({ 'PC-A': { at: now, his: { r: 2 } }, 'PC-B': { at: now, his: { r: 1 } }, 'PC-C': { at: now, his: { r: 0 } } });
{ const q = post({ action: 'orReq', sess: sOk }).value; assert.ok(q.id && q.st === 'wait', JSON.stringify(q));
  const poll = (pc, rdy, why) => post({ action: 'orReqPoll', key: k2, pc, rdy, why }).value;
  assert.strictEqual(poll('PC-C', 0, '刀房程式（ope1100）沒開'), null, '刀房程式沒開的不給'); assert.ok(/PC-C 不能跑：刀房程式/.test(store['orauto/req'].msg), store['orauto/req'].msg);
  assert.strictEqual(poll('PC-B', 1), null, '有人在用的先等 2 分鐘，讓沒人用的先拿');
  assert.deepStrictEqual(poll('PC-A', 2), { id: q.id }, '沒人用的那台馬上拿到');
  post({ action: 'orReqSt', key: k2, id: q.id, st: 'skip', msg: '倒數時有人按了取消', pc: 'PC-A' });
  let v = store['orauto/req']; assert.ok(v.st === 'wait' && v.no.includes('PC-A') && /PC-A 沒跑成.*換別台/.test(v.msg), '取消了換下一台：' + JSON.stringify(v));
  assert.strictEqual(poll('PC-A', 2), null, '試過的那台不再給'); assert.strictEqual(poll('PC-B', 1), null, '換手後一樣先等 2 分鐘');
  at(2.5 * 6e4); assert.deepStrictEqual(poll('PC-B', 1), { id: q.id }, '沒有沒人用的電腦就給有人在用的那台（照樣等沒人用、倒數）');
  assert.deepStrictEqual(post({ action: 'orReqSt', key: k2, id: q.id, st: 'run', pc: 'PC-A' }).value, { stop: 1 }, '已經換給別台，舊的那台不能再回報');
  post({ action: 'orReqSt', key: k2, id: q.id, st: 'done', msg: '合併後 30 列', pc: 'PC-B' });
  v = store['orauto/req']; assert.ok(v.st === 'done' && v.pc === 'PC-B', JSON.stringify(v));
  assert.ok(JSON.parse(props.orlivePcs)['PC-B'].hok > 0, '記下最後成功是哪台');
  // 接走後太久沒回報（跑到一半 20 分鐘）：換下一台
  at(6 * 6e4); const q2 = post({ action: 'orReq', sess: sOk }).value; poll('PC-A', 2); post({ action: 'orReqSt', key: k2, id: q2.id, st: 'run', msg: '查 12/31', pc: 'PC-A' });
  props.orlivePcs = JSON.stringify(Object.assign(JSON.parse(props.orlivePcs), { 'PC-B': { at: now + 21 * 6e4, his: { r: 2 } } }));
  at(21 * 6e4); assert.strictEqual(poll('PC-B', 2), null); v = store['orauto/req']; assert.ok(v.st === 'wait' && v.no.includes('PC-A') && /太久沒回報/.test(v.msg), JSON.stringify(v));
  assert.deepStrictEqual(poll('PC-B', 2), { id: q2.id }, '換手後別台接得到');
  post({ action: 'orReqSt', key: k2, id: q2.id, st: 'fail', msg: '停止：找不到主畫面', pc: 'PC-B' });
  assert.strictEqual(store['orauto/req'].st, 'fail', '沒有別台在線就照原結果（不會一直等）'); }
// 傍晚匯入認領（orClaim_）：一天一份；別台在跑就等、成功了都不動；沒跑成或 15 分鐘沒回報才換手
{ const cl = (pc, op, x) => post(Object.assign({ action: 'orClaim', key: k2, pc, op, day: '2027-01-05' }, x || {}));
  now = Date.UTC(2027, 0, 5, 8, 40); ctx.NOW = now;   // 台北 16:40
  assert.strictEqual(post({ action: 'orClaim', key: 'or-fake', pc: 'PC-A', day: '2027-01-05' }).err, 'auth');
  assert.strictEqual(cl('PC-A', 'take', { day: '明天' }).err, 'day');
  assert.deepStrictEqual(cl('PC-A', 'peek').value, { free: 1 });
  assert.deepStrictEqual(cl('PC-A', 'take').value, { go: 1 });
  assert.deepStrictEqual(cl('PC-B', 'take').value, { busy: 'PC-A' }, '別台在跑就等'); assert.deepStrictEqual(cl('PC-B', 'peek').value, { busy: 'PC-A' });
  assert.deepStrictEqual(cl('PC-B', 'end', { st: 'done' }).value, { stop: 1 }, '不是自己認領的不能回報');
  assert.deepStrictEqual(cl('PC-A', 'take').value, { go: 1 }, '自己再拿一次照樣可以');
  cl('PC-A', 'end', { st: 'skip', msg: '倒數時有人按了取消 90000001' }); assert.ok(!/\d{6,}/.test(store['orauto/claim'].msg));
  assert.deepStrictEqual(cl('PC-B', 'take').value, { go: 1 }, '取消了換下一台');
  cl('PC-B', 'end', { st: 'run', msg: '查 01/05' }); cl('PC-B', 'end', { st: 'done', msg: '完成' });
  assert.deepStrictEqual(cl('PC-C', 'take').value.done, 'PC-B', '今天成功過就都不動'); assert.strictEqual(cl('PC-C', 'peek').value.done, 'PC-B');
  assert.ok(JSON.parse(props.orlivePcs)['PC-B'].hok > 0);
  const d2 = (pc, op) => cl(pc, op, { day: '2027-01-06' });
  at(864e5); d2('PC-A', 'take'); at(16 * 6e4); assert.deepStrictEqual(d2('PC-B', 'take').value, { go: 1 }, '15 分鐘沒回報就換手'); assert.ok(store['orauto/claim'].no.includes('PC-A'));
  // 手動 or-auto-run（例如 Horizon 遠端桌面）16:30 後成功也算今天；16:30 前不算
  now = Date.UTC(2027, 0, 7, 2, 0); ctx.NOW = now; cl('PC-H', 'done', { day: '2027-01-07' }); assert.notStrictEqual(store['orauto/claim'].day, '2027-01-07', '早上手動不算傍晚那次');
  now = Date.UTC(2027, 0, 7, 9, 0); ctx.NOW = now; cl('PC-H', 'done', { day: '2027-01-07' });
  assert.ok(store['orauto/claim'].day === '2027-01-07' && store['orauto/claim'].st === 'done' && store['orauto/claim'].pc === 'PC-H', JSON.stringify(store['orauto/claim']));
  assert.strictEqual(cl('PC-A', 'take', { day: '2027-01-07' }).value.done, 'PC-H');
  assert.ok(!get({ key: 'orauto/claim' }).value, '公開讀不到'); }
// 病人代碼換代號：同一個代碼同一個代號、不同代碼不同代號，日期和時間不動
{ store['orauto/latest'] = { ts: Date.now() + 1e6, txt: '990123\t1151226\t08:30\n990123\t1151227\n990124\t8990123' };
  const L = post({ action: 'orGet' }).value.txt.split('\n').map(r => r.split('\t'));
  assert.ok(/^98\d{4}$/.test(L[0][0]) && L[0][0] === L[1][0] && L[2][0] !== L[0][0] && /^98\d{4}$/.test(L[2][0]), JSON.stringify(L));
  assert.deepStrictEqual([L[0][1], L[0][2], L[1][1], L[2][1]], ['1151226', '08:30', '1151227', '8990123']); }
console.log('刀表自動上傳測試通過（含遠端馬上更新、多台院內電腦）');
