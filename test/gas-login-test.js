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
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  ScriptApp: { getService: () => ({ getUrl: () => EXEC }) },
  HtmlService: { createHtmlOutput: h => { const o = { h, setTitle: () => o, setFaviconUrl: u => (o.fav = u, o), addMetaTag: () => o, setXFrameOptionsMode: () => o }; return o; }, XFrameOptionsMode: { ALLOWALL: 1 } },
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
shareList_=()=>({all:this.share||['test.doctor@example.com'],admins:[]});
this.T={doPost,doGet,authOn,CID:GOOGLE_CLIENT_ID,GAS_PAGES,sessEmail_,canPHI_};`, Object.assign(ctx, { store }));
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

// 跟著帳號的個人網址（院內 AI，action=mine）：只有本人登入能讀寫、只收院內 AI 網址、不回給 action=me、一般讀取拿不到
{
  const J = o => JSON.parse(T.doPost({ parameter: {}, postData: { contents: JSON.stringify(o) } }).t);
  const U = 'https://intraportal.chimei.org.tw/aoaigenir/index.html?iuser=X00000&CC=fakeCC';
  assert.strictEqual(J({ action: 'mine' }).err, 'auth', '沒登入不給');
  assert.strictEqual(J({ action: 'mine', sess: 'nope' }).err, 'auth');
  assert.ok(J({ action: 'mine', sess: r.value.token, set: { hai: 'https://evil.com/aoaigenir/' } }).ok === false, '院外網址不收');
  assert.ok(J({ action: 'mine', sess: r.value.token, set: { other: 'x' } }).ok === false, '不認得的欄位不收');
  assert.strictEqual(J({ action: 'mine', sess: r.value.token, set: { hai: U } }).value.hai, U);
  assert.strictEqual(J({ action: 'mine', sess: r.value.token }).value.hai, U, '讀回自己的');
  assert.ok(JSON.stringify(J({ action: 'prefs', sess: r.value.token, prefs: { theme: 'dark' } }).value).indexOf('fakeCC') < 0, 'action=me／prefs 不帶網址');
  assert.ok(Object.keys(store).some(k => /^user\//.test(k) && JSON.stringify(store[k]).includes('fakeCC')), '存在 user/<email>（私密鍵）');
  assert.strictEqual(J({ action: 'mine', sess: r.value.token, set: { hai: '' } }).value.hai, undefined, '清除');
}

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

// 交班單側邊欄「⚡ A+ 交班書籤」（hdtok）：連線金鑰＋Google 身分 token → 30 天書籤憑證；🚫 作廢我的 A+ 書籤（hdrevoke）
{
  const hd = b => JSON.parse(T.doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({ action: 'hdtok' }, b)) } }).t);
  const idt = Object.assign({}, good, { aud: 'some-other-client.apps.googleusercontent.com' });   // 交班單專案的 client，和網頁登入不同
  delete props.HD_LINK_KEY; tok = idt;
  assert.strictEqual(hd({ key: '', id_token: 'x' }).err, 'key', '沒設定金鑰時不給');
  props.HD_LINK_KEY = 'K'.repeat(64);
  assert.strictEqual(hd({ key: 'wrong', id_token: 'x' }).err, 'key', '金鑰不對不給');
  let r = hd({ key: props.HD_LINK_KEY, id_token: 'x' });
  assert.ok(r.ok, JSON.stringify(r));
  const days = (r.value.exp - Date.now()) / 864e5;
  assert.ok(days > 29.9 && days <= 30, '30 天有效：' + days);
  assert.strictEqual(T.sessEmail_(r.value.token), 'test.doctor@example.com', '憑證可以用');
  assert.deepStrictEqual(Object.keys(r.value.me), ['name'], '書籤裡只放名字');
  // 每次使用都檢查交班單權限：被移出共用名單，書籤就讀不到病人資料
  assert.strictEqual(T.canPHI_(r.value.token), true);
  ctx.share = ['someone.else@example.com']; assert.strictEqual(T.canPHI_(r.value.token), false, '移出交班單共用名單後書籤不能讀資料'); ctx.share = null;
  // 作廢：要連線金鑰＋本人身分；作廢後舊書籤全部失效，重新產生的可以用，其他人的書籤不受影響
  const r2 = hd({ key: props.HD_LINK_KEY, id_token: 'x' }).value.token;
  const rv = b => JSON.parse(T.doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({ action: 'hdrevoke' }, b)) } }).t);
  assert.strictEqual(rv({ key: 'wrong', id_token: 'x' }).err, 'key', '金鑰不對不能作廢');
  const other = 'sess:otherhash'; props[other] = JSON.stringify({ e: 'other@example.com', exp: Date.now() + 864e5, bm: 1, g: 0 });
  const v = rv({ key: props.HD_LINK_KEY, id_token: 'x' });
  assert.ok(v.ok && v.value.n === 2, JSON.stringify(v));
  assert.strictEqual(T.sessEmail_(r.value.token), '', '作廢後舊書籤失效'); assert.strictEqual(T.sessEmail_(r2), '', '作廢後舊書籤失效');
  assert.ok(props[other], '別人的書籤不受影響');
  const r3 = hd({ key: props.HD_LINK_KEY, id_token: 'x' }).value.token;
  assert.strictEqual(T.sessEmail_(r3), 'test.doctor@example.com', '作廢後重新產生的可以用');
  tok = Object.assign({}, idt, { email: 'stranger@example.com' });
  assert.strictEqual(hd({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'auth', '沒有交班單權限不給');
  tok = Object.assign({}, idt, { exp: String(Math.floor(Date.now() / 1000) - 10) });
  assert.strictEqual(hd({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'token', '過期的身分 token 不給');
  tok = Object.assign({}, idt, { iss: 'https://evil.example.com' });
  assert.strictEqual(hd({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'token');
  tok = null;
  assert.strictEqual(hd({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'token', 'Google 驗證失敗不給');
}

// 交班單「🔗 開網站（已登入）」（hdcode）：連線金鑰＋Google 身分 token → 一次性登入碼，換一次就失效
{
  const hc = b => JSON.parse(T.doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({ action: 'hdcode' }, b)) } }).t);
  const cl = c => JSON.parse(T.doPost({ parameter: {}, postData: { contents: JSON.stringify({ action: 'claim', code: c }) } }).t);
  tok = Object.assign({}, good, { aud: 'some-other-client.apps.googleusercontent.com' });
  assert.strictEqual(hc({ key: 'wrong', id_token: 'x' }).err, 'key', '金鑰不對不給');
  const r = hc({ key: props.HD_LINK_KEY, id_token: 'x' });
  assert.ok(r.ok && /^[A-Z2-9]{8}$/.test(r.value), JSON.stringify(r));
  const c1 = cl(r.value); assert.ok(c1.ok, JSON.stringify(c1));
  assert.strictEqual(T.sessEmail_(c1.value.token), 'test.doctor@example.com', '換到本人的登入');
  assert.ok(!c1.value.bm, '一般登入，不是書籤憑證');
  assert.strictEqual(cl(r.value).err, 'code', '同一組碼只能用一次');
  tok = Object.assign({}, good, { aud: 'x', email: 'stranger@example.com' });
  assert.strictEqual(hc({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'auth', '沒有交班單權限不給');
  tok = null; assert.strictEqual(hc({ key: props.HD_LINK_KEY, id_token: 'x' }).err, 'token');
}

// 記住登入：有在用就自動延長（action=me 回 x）；勾「共用電腦」＝12 小時、不延長；書籤憑證不延長
{
  const J = o => JSON.parse(T.doPost({ parameter: {}, postData: { contents: JSON.stringify(o) } }).t);
  const me = s => JSON.parse(T.doGet({ parameter: { action: 'me', sess: s } }).t);
  const key = t => 'sess:' + Buffer.from(require('crypto').createHash('sha256').update(String(t)).digest()).toString('base64url');
  const setExp = (t, ms) => { const v = JSON.parse(props[key(t)]); v.exp = Date.now() + ms; props[key(t)] = JSON.stringify(v); delete cache['s:' + key(t).slice(5)]; };
  tok = good;
  const a = J({ action: 'login', id_token: 'x' }).value;
  assert.ok(a.exp - Date.now() > 29 * 864e5, '一般登入 30 天');
  assert.strictEqual(me(a.token).value.x, undefined, '剛登入不用延長（不每次寫）');
  setExp(a.token, 10 * 864e5);
  const x = me(a.token).value.x;
  assert.ok(x - Date.now() > 29 * 864e5, '剩 10 天時有用就延長回 30 天：' + x);
  assert.ok(JSON.parse(props[key(a.token)]).exp === x, '伺服器存的到期時間也延長');
  assert.strictEqual(me(a.token).value.x, undefined, '延長後不再重複寫');
  setExp(a.token, -1000); assert.strictEqual(me(a.token).value, null, '過期就不能用、也不會被延長');
  const b = J({ action: 'login', id_token: 'x', tmp: 1 }).value;
  assert.ok(b.exp - Date.now() <= 12 * 36e5 && b.exp - Date.now() > 11 * 36e5, '共用電腦 12 小時');
  setExp(b.token, 36e5); assert.strictEqual(me(b.token).value.x, undefined, '共用電腦不延長');
  assert.strictEqual(me(b.token).value.email, 'test.doctor@example.com');
  tok = good; const a2 = J({ action: 'login', id_token: 'x' }).value, c = J({ action: 'code', sess: a2.token }).value;
  const cv = J({ action: 'claim', code: c.code || c, tmp: 1 }).value;
  assert.ok(cv.exp - Date.now() <= 12 * 36e5, '登入碼也能選共用電腦');
  tok = null;
}

console.log('Apps Script 版登入測試通過');
