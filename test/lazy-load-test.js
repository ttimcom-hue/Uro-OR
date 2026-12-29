// 展示版（demo.js）和外院版（or-site.js、surg-site.js）只在用到時才載入：每個網頁 <head> 用一小段程式判斷，平常不下載。
// 檢查：網頁裡不再直接用 <script src> 載這三個檔；判斷的程式在主程式之前、順序是外院版 → 展示版；
// 各種網址（?demo=1、?demo=0、分頁在展示模式、?site=、Google 網址版）會不會載入。不用瀏覽器。用法：node test/lazy-load-test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const pages = fs.readdirSync(ROOT).filter(f => /\.html$/.test(f) && f !== 'demo.html' /* 只轉到 open.html */);
const lazy = s => [...s.matchAll(/<script>(\/\*[^*]*(?:展示版|外院版)[\s\S]*?)<\/script>/g)].map(m => m[1]).filter(x => /document\.write/.test(x));
function run(code, { search = '', flag = null, gas = false } = {}) {
  const out = [], ss = { getItem: k => k === 'uroDemo' ? flag : null };
  vm.runInNewContext(code, { location: { search }, sessionStorage: ss, window: gas ? { OR_HOST: 'gas' } : {}, document: { write: h => out.push((h.match(/src="([^"?]+)/) || [])[1]) } });
  return out;
}
let n = 0;
for (const p of pages) {
  const s = fs.readFileSync(path.join(ROOT, p), 'utf8');
  assert(!/(^|[^'])<script src="(demo|or-site|surg-site)\.js/m.test(s), p + '：demo.js／or-site.js／surg-site.js 不要直接用 <script src> 載入，改用判斷程式（只在用到時才載入）');
  const L = lazy(s);
  const code = L.join(';\n');
  const dl = L.find(x => x.includes('src="demo.js'));
  if (dl) {
    n++;
    assert.deepStrictEqual(run(code), [], p + '：平常不載 demo.js');
    assert.deepStrictEqual(run(code, { search: '?demo=1' }), ['demo.js'], p + '：?demo=1 要載 demo.js');
    assert.deepStrictEqual(run(code, { search: '?x=1&demo=0' }), ['demo.js'], p + '：?demo=0 也要載（由 demo.js 離開展示版）');
    assert.deepStrictEqual(run(code, { flag: '1' }), ['demo.js'], p + '：這個分頁在展示模式要載 demo.js');
    assert.deepStrictEqual(run(code, { search: '?demo=1', gas: true }), [], p + '：Google 網址版不載');
    const head = s.slice(0, s.indexOf('</head>') + 7);
    assert(head.includes(dl), p + '：展示版的判斷要在 <head> 裡（主程式之前）');
  }
  for (const f of ['or-site.js', 'surg-site.js']) {
    const one = L.find(x => x.includes(f)); if (!one) continue;
    assert.deepStrictEqual(run(one), [], p + '：平常不載 ' + f);
    assert.deepStrictEqual(run(one, { search: '?site=abc' }), [f], p + '：?site= 要載 ' + f);
    assert.deepStrictEqual(run(one, { search: '?site=abc', gas: true }), [], p + '：Google 網址版不載 ' + f);
    const d = s.indexOf('demo.js?v='), o = s.indexOf(f + '?v=');
    assert(d < 0 || o < d, p + '：' + f + ' 要在 demo.js 之前');
  }
}
assert(n >= 12, '應該有 12 個以上的網頁有展示版的判斷，實際 ' + n);
// demo.html 已併進醫院共用工具站：只轉到 open.html，不載 demo.js
{ const d = fs.readFileSync(path.join(ROOT, 'demo.html'), 'utf8'); assert(!/demo\.js/.test(d) && /location\.replace\('open\.html'/.test(d), 'demo.html 要轉到 open.html'); }
console.log('展示版／外院版用到才載入：' + n + ' 個網頁 OK');
