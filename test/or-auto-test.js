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
// 4. 讀：核可帳號讀得到；陌生人、上傳金鑰都讀不到；since 之後沒有新的只回 ts
assert.strictEqual(post({ action: 'orGet', sess: sNo }).err, 'auth');
assert.strictEqual(post({ action: 'orGet', sess: k1 }).err, 'auth', '上傳金鑰不能讀');
const g = post({ action: 'orGet', sess: sOk }).value;
assert.ok(g.txt === deid && g.ts === up.value.ts && g.by, JSON.stringify(g));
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
const pl = post({ action: 'orReqPoll', key: k2 }).value;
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
console.log('刀表自動上傳測試通過（含遠端馬上更新）');
