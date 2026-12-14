// 測試 Apps Script 版網頁的 Google 跳轉登入（Code.gs 的 oauthReturn_）：Google 把 id_token POST 回 /exec →
// 驗證（含 nonce）→ 一次性登入碼帶回原頁面 → claim 換成 30 天登入。全部假資料、不連網。
// 用法：node test/gas-login-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = {}, cache = {}, store = {}, EXEC = 'https://script.google.com/macros/s/TEST/exec';
let tok = null; // 假的 tokeninfo 回應
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  ScriptApp: { getService: () => ({ getUrl: () => EXEC }) },
  HtmlService: { createHtmlOutput: h => { const o = { h, setTitle: () => o, addMetaTag: () => o, setXFrameOptionsMode: () => o }; return o; }, XFrameOptionsMode: { ALLOWALL: 1 } },
  Utilities: {
    formatDate: d => d.toISOString().slice(0, 10), getUuid: () => String(Math.random()),
    computeDigest: (a, s) => Array.from(require('crypto').createHash('sha256').update(String(s)).digest()).map(b => b > 127 ? b - 256 : b),
    DigestAlgorithm: { SHA_256: 1 }, base64Encode: s => Buffer.from(String(s)).toString('base64'), base64EncodeWebSafe: s => Buffer.from(Array.isArray(s) ? s.map(b => b & 255) : String(s)).toString('base64url'), Charset: { UTF_8: 1 }
  },
  UrlFetchApp: { fetch: url => /tokeninfo/.test(url) && tok ? { getResponseCode: () => 200, getContentText: () => JSON.stringify(tok) } : { getResponseCode: () => 400, getContentText: () => '{}' } }
};
vm.createContext(ctx);
const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
vm.runInContext(src + `
dataGet_=k=>this.store[k]?JSON.stringify(this.store[k]):'';
dataSet_=(k,v)=>{this.store[k]=JSON.parse(v)};
shareList_=()=>({all:['test.doctor@example.com'],admins:[]});
this.T={doPost,authOn,CID:GOOGLE_CLIENT_ID,GAS_PAGES,sessEmail_};`, Object.assign(ctx, { store }));
const T = ctx.T;
if (!T.authOn()) { console.log('GOOGLE_CLIENT_ID 沒設定，略過'); process.exit(0); }
const post = p => T.doPost({ parameter: p, postData: { contents: new URLSearchParams(p).toString() } });
const st = (o) => JSON.stringify(Object.assign({ pg: 'handoff', h: 'cur', n: 'nonce123' }, o));
const good = { aud: T.CID, email: 'Test.Doctor@example.com', email_verified: 'true', exp: String(Math.floor(Date.now() / 1000) + 600), iss: 'https://accounts.google.com', nonce: 'nonce123', name: '測試醫師' };

// 成功：回到原頁面＋一次性登入碼
tok = good;
let h = post({ id_token: 'x', state: st() }).h;
assert.ok(/登入成功/.test(h), h);
const m = h.match(/\?page=handoff&amp;h=cur&amp;lc=([A-Z0-9]{8})/);
assert.ok(m, '回到交班頁並帶登入碼：' + h);
assert.ok(h.includes('target="_top"'));
assert.strictEqual(cache['code:' + m[1]], 'test.doctor@example.com');
// 登入碼換成正式登入（和外掛、主畫面 App 的登入碼同一套）
const r = JSON.parse(T.doPost({ parameter: {}, postData: { contents: JSON.stringify({ action: 'claim', code: m[1] }) } }).t);
assert.ok(r.ok && r.value.token, JSON.stringify(r));
assert.strictEqual(T.sessEmail_(r.value.token), 'test.doctor@example.com');
assert.strictEqual(cache['code:' + m[1]], undefined, '登入碼只能用一次');

// nonce 不符、token 不對 → 失敗，不給登入碼
h = post({ id_token: 'x', state: st({ n: 'other' }) }).h;
assert.ok(/驗證失敗/.test(h) && !/lc=/.test(h));
tok = Object.assign({}, good, { aud: 'someone-else' });
h = post({ id_token: 'x', state: st() }).h;
assert.ok(/驗證失敗/.test(h) && !/lc=/.test(h));
tok = good;
// 使用者取消
h = post({ error: 'access_denied', state: st() }).h;
assert.ok(/沒有完成 Google 登入/.test(h) && /page=handoff/.test(h));
// 亂填的頁面 → 回科務入口；不能塞 HTML
h = post({ id_token: 'x', state: st({ pg: '<x>', h: '"><script>' }) }).h;
assert.ok(/\?page=hub/.test(h) && !/"><script>/.test(h));
// 新頁面在 Apps Script 版也能開
assert.ok(T.GAS_PAGES.roster && T.GAS_PAGES.aplus);
// 一般的 JSON POST 不受影響
assert.ok(JSON.parse(T.doPost({ parameter: {}, postData: { contents: JSON.stringify({ action: 'claim', code: 'NOPE0000' }) } }).t).ok === false);

// 交班單側邊欄「⚡ A+ 交班書籤」（hdtok）：連線金鑰＋Google 身分 token → 12 小時登入憑證
{
  const hd = b => JSON.parse(T.doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({ action: 'hdtok' }, b)) } }).t);
  const idt = Object.assign({}, good, { aud: 'some-other-client.apps.googleusercontent.com' });   // 交班單專案的 client，和網頁登入不同
  delete props.HD_LINK_KEY; tok = idt;
  assert.strictEqual(hd({ key: '', id_token: 'x' }).err, 'key', '沒設定金鑰時不給');
  props.HD_LINK_KEY = 'K'.repeat(64);
  assert.strictEqual(hd({ key: 'wrong', id_token: 'x' }).err, 'key', '金鑰不對不給');
  let r = hd({ key: props.HD_LINK_KEY, id_token: 'x' });
  assert.ok(r.ok, JSON.stringify(r));
  const hrs = (r.value.exp - Date.now()) / 3600e3;
  assert.ok(hrs > 11.9 && hrs <= 12, '12 小時有效：' + hrs);
  assert.strictEqual(T.sessEmail_(r.value.token), 'test.doctor@example.com', '憑證可以用');
  assert.deepStrictEqual(Object.keys(r.value.me), ['name'], '書籤裡只放名字');
  tok = Object.assign({}, idt, { email: 'stranger@example.com' });
  assert.strictEqual(hd({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'auth', '沒有交班單權限不給');
  tok = Object.assign({}, idt, { exp: String(Math.floor(Date.now() / 1000) - 10) });
  assert.strictEqual(hd({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'token', '過期的身分 token 不給');
  tok = Object.assign({}, idt, { iss: 'https://evil.example.com' });
  assert.strictEqual(hd({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'token');
  tok = null;
  assert.strictEqual(hd({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'token', 'Google 驗證失敗不給');
}

console.log('Apps Script 版登入測試通過');
