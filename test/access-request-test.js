// 測試「📨 申請存取權」（Code.gs 的 authRequest_／authRequests_）：沒登入不能申請、寄信給 AUTH_NOTIFY、
// 12 小時內不重寄、寄信失敗仍記錄、已有權限不寄、管理員看列表與移除。全部假資料、不連網。
// 用法：node test/access-request-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = {}, cache = {}, store = {}, sent = [];let mailFail = false;
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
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
hoDocId=()=>'DOCID';
shareList_=()=>({all:['ok.doctor@example.com','admin@example.com'],admins:['admin@example.com']});
this.T={doPost,doGet,sessNew_};`, Object.assign(ctx, { store }));
const T = ctx.T;
const post = b => JSON.parse(T.doPost({ postData: { contents: JSON.stringify(b) } }).t);
const get = p => JSON.parse(T.doGet({ parameter: p }).t);
const sess = e => T.sessNew_(e).token;

// 沒登入不能申請
assert.strictEqual(post({ action: 'request', page: '交班' }).err, 'auth');

// 已登入、沒權限：寄給執行 Apps Script 的帳號（沒設 AUTH_NOTIFY）
const s1 = sess('new.resident@example.com');
let r = post({ action: 'request', sess: s1, page: '泌尿科交班', note: 'R1 新人，想看交班' });
assert.ok(r.ok && r.value.mailed, JSON.stringify(r));
assert.strictEqual(sent.length, 1);
assert.strictEqual(sent[0].to, 'script.owner@example.com');
assert.ok(/new\.resident@example\.com/.test(sent[0].body) && /DOCID/.test(sent[0].body) && /R1 新人/.test(sent[0].body), sent[0].body);
assert.ok(get({ action: 'me', sess: s1 }).value.req > 0, 'me 回傳申請時間');

// 12 小時內再按：不重寄
r = post({ action: 'request', sess: s1, page: '泌尿科交班' });
assert.ok(r.value.dup);assert.strictEqual(sent.length, 1);

// AUTH_NOTIFY 優先；寄信失敗仍記錄
props.AUTH_NOTIFY = 'a@example.com, b@example.com';
const s2 = sess('another@example.com');
post({ action: 'request', sess: s2, page: '癌症討論會' });
assert.strictEqual(sent[1].to, 'a@example.com,b@example.com');
mailFail = true;
const s3 = sess('third@example.com');
r = post({ action: 'request', sess: s3, page: '癌症討論會' });
assert.ok(r.ok && r.value.mailed === false, '寄信失敗回 mailed:false');

// 已有權限：不寄
r = post({ action: 'request', sess: sess('ok.doctor@example.com'), page: 'x' });
assert.ok(r.value.already);

// 管理員：列表（新的在前）與移除；非管理員不行
assert.strictEqual(get({ action: 'requests', sess: s1 }).err, 'admin');
const sa = sess('admin@example.com');
let L = get({ action: 'requests', sess: sa }).value;
assert.deepStrictEqual(L.map(x => x.e), ['third@example.com', 'another@example.com', 'new.resident@example.com']);
assert.ok(L.every(x => x.ok === false));
L = post({ action: 'requests', sess: sa, clear: 'another@example.com' }).value;
assert.deepStrictEqual(L.map(x => x.e), ['third@example.com', 'new.resident@example.com']);

// 申請紀錄不經一般讀取外流
assert.strictEqual(get({ key: 'user/new.resident@example.com' }).err, 'auth');
console.log('申請存取權測試通過');
