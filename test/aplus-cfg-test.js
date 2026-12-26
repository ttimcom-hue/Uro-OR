// A+ 交班小幫手的個人設定（Code.gs 的 hoApCfg_／hoApCfgPut_／hoApCfgUse_，hoApi_ 的 cfg／cfgput／mine）：
// 提示詞跟著帳號、每人各自；「用我自己的交班單」只能用自己是擁有者／編輯者、科務入口帳號打得開的 Google 文件；
// mine 時讀寫那份交班單、記憶分開、不接手機遙控、黃部長交班單不受影響。全部假資料、不連網。
// 用法：node test/aplus-cfg-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = {}, cache = {}, store = {};
const MAIN = 'MAINDOC_aaaaaaaaaaaaaaaaaaaaaa', MINE = 'MYDOC_bbbbbbbbbbbbbbbbbbbbbbbbb', OTHER = 'OTHERDOC_cccccccccccccccccccc', SHEET = 'SHEETFILE_ddddddddddddddddddd';
const files = {
  [MAIN]: { owner: 'huang@example.com', editors: [], mime: 'application/vnd.google-apps.document', name: '黃部長交班單' },
  [MINE]: { owner: 'someone@example.com', editors: ['vs.b@example.com'], mime: 'application/vnd.google-apps.document', name: 'B 主治交班單' },
  [OTHER]: { owner: 'vs.c@example.com', editors: [], mime: 'application/vnd.google-apps.document', name: 'C 主治交班單' },
  [SHEET]: { owner: 'vs.b@example.com', editors: [], mime: 'application/vnd.google-apps.spreadsheet', name: '試算表' }
};
const user = e => ({ getEmail: () => e });
const memRows = [];
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; }, removeAll: ks => ks.forEach(k => delete cache[k]) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Session: { getEffectiveUser: () => user('dept.account@example.com') },
  DriveApp: { getFileById: id => { const f = files[id]; if (!f) throw new Error('not found'); return { getMimeType: () => f.mime, getName: () => f.name, getOwner: () => user(f.owner), getEditors: () => f.editors.map(user) }; } },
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
hoMainId_=()=>'${MAIN}';
shareList_=()=>({all:['huang@example.com','vs.b@example.com','vs.c@example.com'],admins:['huang@example.com']});
hoDocRead_=()=>{const id=hoDocId();if(id==='${OTHER}x')throw new Error('x');return{url:id,cur:[{c:['6001\\\\n測試甲\\\\n10000001','','','','','','']}],up:[],months:[],at:1,from:id}};
hoItems_=()=>[{id:'vs1',kind:'vs'}];
ghExtra_=()=>this.extra;ghSidebarFor_=id=>{const made=!this.extra[id];this.extra[id]='SID-'+id;this.bars.push(id);return{sid:this.extra[id],made,msg:made?'已建立':'已是最新'}};
hoMemSheet_=()=>({getLastRow:()=>this.memRows.length+1,getRange:(r,c,n,w)=>({getValues:()=>this.memRows.slice(0,n).map(x=>x.slice(0,w)),clearContent(){},setValues:v=>{this.memRows.length=0;v.forEach(x=>this.memRows.push(x))}})});
this.T={doPost,sessNew_,approved_};`, Object.assign(ctx, { store, memRows, extra: {}, bars: [] }));
const T = ctx.T;
const post = b => JSON.parse(T.doPost({ postData: { contents: JSON.stringify(b) } }).t);
const ho = (s, op, x) => post(Object.assign({ action: 'ho', op, sess: s }, x || {}));
const sB = T.sessNew_('vs.b@example.com').token, sC = T.sessNew_('vs.c@example.com').token, sH = T.sessNew_('huang@example.com').token;

// 沒登入、沒有交班單權限不能讀寫設定
assert.strictEqual(ho('', 'cfg').err, 'auth');
assert.strictEqual(ho(T.sessNew_('stranger@example.com').token, 'cfg').err, 'auth');
// 提示詞：每人各自
assert.deepStrictEqual(ho(sB, 'cfg').value, { prompt: '', doc: '', title: '', bar: false });
assert.strictEqual(ho(sB, 'cfgput', { prompt: 'B 的提示詞' }).value.prompt, 'B 的提示詞');
assert.strictEqual(ho(sB, 'cfg').value.prompt, 'B 的提示詞', '存在帳號裡');
assert.strictEqual(ho(sC, 'cfg').value.prompt, '', '別人不受影響');
assert.ok(/太長/.test(ho(sB, 'cfgput', { prompt: 'x'.repeat(20001) }).err));
// 自己的交班單：要是擁有者／編輯者、科務入口打得開、是 Google 文件、不是黃部長交班單
assert.ok(/看不懂/.test(ho(sB, 'cfgput', { doc: 'https://example.com/abc' }).err));
assert.ok(/不是這份交班單的擁有者或編輯者/.test(ho(sB, 'cfgput', { doc: 'https://docs.google.com/document/d/' + OTHER + '/edit' }).err), '不能借別人的交班單');
assert.ok(/dept\.account@example\.com/.test(ho(sB, 'cfgput', { doc: 'https://docs.google.com/document/d/NOPE_eeeeeeeeeeeeeeeeeeeeeeee/edit' }).err), '打不開時告訴他要共用給哪個帳號');
assert.ok(/不是 Google 文件/.test(ho(sB, 'cfgput', { doc: 'https://docs.google.com/document/d/' + SHEET + '/edit' }).err));
assert.ok(/黃部長交班單/.test(ho(sH, 'cfgput', { doc: 'https://docs.google.com/document/d/' + MAIN + '/edit' }).err));
let v = ho(sB, 'cfgput', { doc: 'https://docs.google.com/document/d/' + MINE + '/edit#heading=h.1' });
assert.ok(v.ok, JSON.stringify(v)); assert.strictEqual(v.value.doc, MINE); assert.strictEqual(v.value.title, 'B 主治交班單'); assert.strictEqual(v.value.prompt, 'B 的提示詞', '提示詞不動');
// 🩺 建立自己的側邊欄：沒設定交班單不行；只會建在自己設定的那份
assert.ok(/先在上面設定自己的交班單/.test(ho(sC, 'sidebar').err));
v = ho(sB, 'sidebar', { doc: OTHER }).value; assert.deepStrictEqual(ctx.bars, [MINE], '不理會請求裡的 doc，只用自己設定的'); assert.strictEqual(v.made, true); assert.strictEqual(v.bar, true);
v = ho(sB, 'sidebar').value; assert.strictEqual(v.made, false, '已經建過就只更新'); assert.strictEqual(ho(sB, 'cfg').value.bar, true);
// mine：讀自己的交班單；沒有 mine 照舊讀黃部長交班單；其他主治項目不給
v = ho(sB, 'load', { mine: true }).value; assert.strictEqual(v.doc.from, MINE); assert.deepStrictEqual(v.items, []);
v = ho(sB, 'load').value; assert.strictEqual(v.doc.from, MAIN); assert.strictEqual(v.items.length, 1);
assert.strictEqual(ho(sH, 'load').value.doc.from, MAIN, '黃部長交班單不受影響');
assert.ok(/還沒設定自己的交班單/.test(ho(sC, 'load', { mine: true }).err));
// 快取分開：讀過自己的交班單，黃部長交班單的快取不會被換掉
assert.strictEqual(ho(sH, 'load').value.doc.from, MAIN);
// 手機遙控只給黃部長交班單
const seen0 = props.hoAgent;
assert.deepStrictEqual(ho(sB, 'apoll', { mine: true, ver: '1' }).value, { cmd: null }); assert.strictEqual(props.hoAgent, seen0, '不記最後連線');
assert.ok(/不能用這個功能/.test(ho(sB, 'arun', { mine: true }).err));
assert.ok(/不能用這個功能/.test(ho(sB, 'put', { mine: true, item: { id: 'x', kind: 'vs' } }).err));
// 記憶分開：同一位病人在兩份交班單不互相干擾
ho(sB, 'memput', { mine: true, mem: { 10000001: { snap: { 1: ['B 的'] }, gone: [] } } });
ho(sH, 'memput', { mem: { 10000001: { snap: { 1: ['黃的'] }, gone: [] } } });
assert.deepStrictEqual(ho(sB, 'load', { mine: true, mem: true }).value.mem['10000001'].snap, { 1: ['B 的'] });
assert.deepStrictEqual(ho(sH, 'load', { mem: true }).value.mem['10000001'].snap, { 1: ['黃的'] });
assert.strictEqual(memRows.length, 2);
// 被移出編輯者（快取過了）就不能再用（也不能建側邊欄）
files[MINE].editors = []; Object.keys(cache).filter(k => /^apok:/.test(k)).forEach(k => delete cache[k]);
assert.ok(/不是這份交班單的擁有者或編輯者/.test(ho(sB, 'load', { mine: true }).err));
assert.ok(/不是這份交班單的擁有者或編輯者/.test(ho(sB, 'sidebar').err));
// 改回黃部長交班單
v = ho(sB, 'cfgput', { doc: '' }).value; assert.strictEqual(v.doc, ''); assert.strictEqual(ho(sB, 'load').value.doc.from, MAIN);
// 登入共用名單仍看黃部長交班單
assert.strictEqual(T.approved_('vs.b@example.com'), true);
console.log('A+ 個人設定測試通過');
