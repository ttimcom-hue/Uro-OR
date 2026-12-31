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
dataSetMany_=L=>L.forEach(([k,v])=>{this.store[k]=JSON.parse(v)});
dataGetMany_=ks=>{const m={};ks.forEach(k=>m[k]=this.store[k]?JSON.parse(JSON.stringify(this.store[k])):null);return m};
hoMainId_=()=>'DOCID';
shareList_=()=>({all:['ok.doctor@example.com','admin@example.com'],admins:['admin@example.com']});
this.T={doPost,doGet,sessNew_,TOKEN:typeof TOKEN==='undefined'?'':TOKEN};`, Object.assign(ctx, { store }));
const T = ctx.T, token = T.TOKEN;
const post = b => JSON.parse(T.doPost({ postData: { contents: JSON.stringify(Object.assign({ token }, b)) } }).t);
const get = p => JSON.parse(T.doGet({ parameter: Object.assign({ token }, p) }).t);
const sOk = T.sessNew_('ok.doctor@example.com').token, sNo = T.sessNew_('stranger@example.com').token;
const K = 'days/2026-12-30', day0 = () => ({ date: '2026-12-30', ts: 1, cases: [{ id: 'a1', room: '5', surgeon: '甲醫師', procs: ['TURP'], pt: '990001' }, { id: 'a2', room: '5', surgeon: '甲醫師', procs: ['URS'], pt: '990002' }], er: [{ id: 'e1', s: '乙醫師', pt: '990003' }] });
store[K] = day0(); store['er/list'] = { items: [{ id: 'q1', s: '乙醫師', p: 'URS', pt: '990004' }] };
const has = v => /99000\d/.test(JSON.stringify(v));
// 1. 讀（2026-12-31 Tim：病人代碼在後台對照就好，不用看）：不分登入與否都拿到代號 98＋4 位，看不到原碼；同一個代碼同一個代號
for (const ss of ['', sNo, sOk]) {
  const d = get({ key: K, sess: ss }).value, q = get({ key: 'er/list', sess: ss }).value;
  assert.ok(!has(d) && !has(q), '?key= 沒有病人代碼原碼');
  assert.ok(/^98\d{4}$/.test(d.cases[0].pt) && d.cases[0].pt !== d.cases[1].pt && q.items[0].p === 'URS', '換成代號，急診刀的術式 p 不動');
  const m = get({ keys: K + ',er/list,config/main', sess: ss }).value; assert.ok(!has(m) && m[K].cases.length === 2 && m[K].cases[0].pt === d.cases[0].pt, '?keys= 一樣換成代號');
}
assert.strictEqual(store[K].cases[0].pt, '990001', '讀取不改到存檔');
// 2. 寫：沒登入的人改刀表存回來（沒有 pt），伺服器用刀的 id 補回；新刀、對不到 id 的留空，不配到別台
{ const v = get({ key: K }).value; v.cases.forEach(c => delete c.pt); v.cases[0].note = '改備註'; v.cases[1].id = 'a2x'; v.cases.push({ id: 'n1', room: '6', surgeon: '甲醫師', procs: ['PCNL'] }); v.ts = 2;
  assert.ok(post({ key: K, value: v }).ok); const S = store[K];
  assert.strictEqual(S.cases[0].pt, '990001', '補回原本的代碼'); assert.strictEqual(S.cases[0].note, '改備註');
  assert.ok(!S.cases[1].pt && !S.cases[2].pt, '對不到 id 不補、不配到別台'); assert.strictEqual(S.er[0].pt, '990003', '刀表裡的急診也補回'); }
{ const v = get({ key: 'er/list', sess: sNo }).value; v.items[0].bed = 'E3'; assert.ok(post({ key: 'er/list', value: v, sess: sNo }).ok); assert.strictEqual(store['er/list'].items[0].pt, '990004', '急診刀清單補回'); }
{ store[K] = day0(); const v = get({ key: K }).value; assert.ok(post({ action: 'setMany', items: [{ key: K, value: v }] }).ok); assert.strictEqual(store[K].cases[1].pt, '990002', '一次存多天也補回'); }
// 2b. 網頁拿代號存回來（含新匯入的刀帶代號）：伺服器換回原碼
{ store[K] = day0(); const v = get({ key: K }).value; v.cases.push({ id: 'n2', room: '6', surgeon: '甲醫師', procs: ['PCNL'], pt: v.cases[1].pt }); v.cases[0].id = 'zz'; post({ key: K, value: v });
  assert.deepStrictEqual(store[K].cases.map(c => c.pt), ['990001', '990002', '990002'], '代號換回原碼'); assert.ok(!/"98\d{4}"/.test(JSON.stringify(store)), '存檔裡沒有代號'); }
{ store[K] = day0(); const v = get({ key: K }).value; assert.ok(post({ action: 'setMany', items: [{ key: K, value: v }] }).ok); assert.strictEqual(store[K].cases[0].pt, '990001'); }
// 3. 匯入新刀表自己帶的代碼照用；登入的人手上沒有 pt 時也補回
{ store[K] = day0(); const v = get({ key: K }).value; v.cases[0].pt = '990009'; post({ key: K, value: v }); assert.strictEqual(store[K].cases[0].pt, '990009'); }
{ store[K] = day0(); const v = get({ key: K, sess: sOk }).value; delete v.cases[0].pt; delete v.cases[1].pt; post({ key: K, value: v, sess: sOk }); assert.strictEqual(store[K].cases[0].pt, '990001', '不登入開頁後才登入的人存檔也補回'); }
// 4. 急診刀床號 lvB（2026-12-31 Tim：資訊室同意，只給登入核可帳號看）：沒核可讀不到；存回來沒帶 lvB 用 id 補回
{ store['er/list'] = { items: [{ id: 'q1', s: '乙醫師', p: 'URS', lvB: '12A-03' }] };
  for (const ss of ['', sNo]) { assert.ok(!('lvB' in get({ key: 'er/list', sess: ss }).value.items[0]) && !('lvB' in get({ keys: 'er/list', sess: ss }).value['er/list'].items[0]), '沒核可讀不到床號'); }
  assert.strictEqual(get({ key: 'er/list', sess: sOk }).value.items[0].lvB, '12A-03', '核可帳號讀得到床號');
  const v = get({ key: 'er/list' }).value; v.items[0].n = '改備註'; post({ key: 'er/list', value: v }); assert.strictEqual(store['er/list'].items[0].lvB, '12A-03', '沒登入的人存檔不會弄掉床號'); }
console.log('刀表病人代碼只在後台（網頁拿代號）測試通過');
