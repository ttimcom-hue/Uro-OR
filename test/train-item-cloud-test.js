// 手術訓練項目小幫手的「我的術式對照」後端（Code.gs 的 tiTok_／tiGet_／tiSet_）：核可帳號才能產生個人金鑰、只能讀寫自己的、
// 疑似病歷號與奇怪代碼拒收、重新產生讓舊金鑰失效。全部假資料、不連網。

// 用法：node test/train-item-cloud-test.js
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
const err = b => post(b).err;
assert.strictEqual(err({ action: 'titok' }), 'auth', '沒登入不能產生金鑰');
const sOk = sess('ok.doctor@example.com'), sAd = sess('admin@example.com'), sNo = sess('stranger@example.com');
assert.strictEqual(err({ action: 'titok', sess: sNo }), 'auth', '沒核可不能產生');
const k1 = post({ action: 'titok', sess: sOk }).value.key, kA = post({ action: 'titok', sess: sAd }).value.key;
assert.ok(/^ti[0-9a-z.]+$/.test(k1), k1);
// 存、讀：只回自己的
assert.ok(post({ action: 'tiSet', key: k1, set: { 'Port-A implantation': '1-3', 'TRUS  with prostate biopsy': '9-5', 'TURBT': '-' } }).ok);
assert.deepStrictEqual(post({ action: 'tiGet', key: k1 }).value, { 'Port-A implantation': '1-3', 'TRUS with prostate biopsy': '9-5', 'TURBT': '-' });
assert.deepStrictEqual(post({ action: 'tiGet', key: kA }).value, {}, '別人的金鑰讀不到');
assert.ok(post({ action: 'tiSet', key: k1, set: { 'TURBT': '' } }).ok);
assert.ok(!('TURBT' in post({ action: 'tiGet', key: k1 }).value), '空字串＝刪掉');
// 拒收：疑似病歷號、奇怪代碼、錯金鑰、session 不能當金鑰
assert.strictEqual(err({ action: 'tiSet', key: k1, set: { 'TURP 12345678': '9-5' } }), 'name');
assert.strictEqual(err({ action: 'tiSet', key: k1, set: { 'TURP': '<script>' } }), 'code');
assert.strictEqual(err({ action: 'tiSet', key: k1, set: ['x'] }), 'set');
assert.strictEqual(err({ action: 'tiGet', key: 'tiWRONG' }), 'auth');
assert.strictEqual(err({ action: 'tiGet', key: sOk }), 'auth', 'session 不能當金鑰');
// 對照不在公開 key（user/ 是私密）
assert.ok(get({ key: 'user/ok.doctor@example.com' }).deny || !get({ key: 'user/ok.doctor@example.com' }).v, 'user/ 不能公開讀');
// 重新產生：舊的失效、對照還在
const k2 = post({ action: 'titok', sess: sOk }).value.key;
assert.strictEqual(err({ action: 'tiGet', key: k1 }), 'auth', '舊金鑰失效');
assert.strictEqual(post({ action: 'tiGet', key: k2 }).value['Port-A implantation'], '1-3');
// 院內電腦和網頁
const ps = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'train-item', 'train-item.ps1'), 'utf8');
assert.ok(/action = 'tiGet'/.test(ps) && /action = 'tiSet'/.test(ps) && /連不到科務網站，先用這台電腦記的/.test(ps), 'ps1 要讀寫帳號、連不上用本機');
assert.ok(/\\d\{8,\}/.test(ps.slice(ps.indexOf("action = 'tiSet'") - 400, ps.indexOf("action = 'tiSet'"))), '上傳前要再擋疑似病歷號');
const ap = fs.readFileSync(path.join(__dirname, '..', 'aplus.html'), 'utf8');
assert.ok(/action:'titok'/.test(ap) && /train-item-key\.ini/.test(ap), 'aplus 下載要附對照金鑰');
assert.ok(fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8').includes('train-item-key.ini'), '金鑰檔不能進 repo');
console.log('train-item-cloud-test：通過');
