// 科務入口「💡 許願／回報問題」與回饋・更新頁「🆕 這週新功能」測試（不用瀏覽器）：node test/hub-wish-test.js
// 把 hub.html 主程式放進 Node 的 vm（假 DOM），直接呼叫 newsCard()、fbEntry()、fbPage() 與 FB_PHI 檢查輸出。
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
function load(seen) {
  const html = fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const main = scripts.findIndex(s => s.includes('function newsCard'));
  assert(main >= 0, 'hub.html 要有 newsCard');
  scripts[main] = scripts[main].replace(/\}\s*$/, '\nwindow.__ev=c=>eval(c);}');
  const store = {}, el = () => ({ textContent: '', innerHTML: '', value: '', style: {}, dataset: {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], classList: { add() {}, remove() {}, toggle() {} }, insertAdjacentHTML() {}, focus() {}, scrollIntoView() {} });
  if (seen !== undefined) store['or:clseen'] = JSON.stringify(seen);
  const ctx = { console, setTimeout, clearTimeout, setInterval: () => 0, URLSearchParams,
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v }, removeItem(k) { delete store[k] } },
    location: { hash: '', search: '', href: 'http://x/hub.html', pathname: '/hub.html', replace() {} },
    document: { addEventListener() {}, querySelector: () => el(), querySelectorAll: () => [], createElement: () => el(), getElementById: () => el(), head: el(), body: el(), documentElement: el(), hidden: false, activeElement: null },
    navigator: { userAgent: 'node' }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    fetch: () => Promise.reject(new Error('offline')), addEventListener() {}, dispatchEvent() {}, CustomEvent: function () {} };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  scripts.forEach(s => vm.runInContext(s, ctx));
  return { ctx, store, ev: c => ctx.__ev(c) };
}
const D = n => { const d = new Date(Date.now() + 8 * 3600e3 - n * 864e5); return d.toISOString().slice(0, 10) };
const CL = [
  { v: 'c', d: D(0), t: '今天的功能 <b>', s: ['科務入口'], i: ['摘要一'] },
  { v: 'b', d: D(3), t: '三天前的功能', s: ['刀房調度板'], i: ['摘要二'] },
  { v: 'a', d: D(10), t: '十天前的功能', s: ['行事曆'], i: ['摘要三'] }];

// 1) 這週新功能：在「💬 回饋・更新」頁最上面，只列近 7 天、標出上次之後新加的、記下看過的版本、跳脫 HTML
{ const { ctx, store, ev } = load('b'); ctx.CHANGELOG = CL;
  const h = ev('newsCard()');
  assert(/🆕 這週新功能/.test(h) && /2 項・近 7 天/.test(h), '近 7 天 2 項');
  assert(!/十天前/.test(h), '超過 7 天的不列');
  assert(/1 項新的/.test(h) && (h.match(/class="chip a">新</g) || []).length === 1, '上次看到 b，只有 c 是新的');
  assert(/今天的功能 &lt;b&gt;/.test(h), '標題要跳脫');
  assert(/data-act="wish"[^>]*>💡 許願／回報問題/.test(h), '有許願按鈕');
  assert.strictEqual(JSON.parse(store['or:clseen']), 'c', '打開回饋頁時記下最新版本');
  assert(/1 項新的/.test(ev('newsCard()')), '同一次瀏覽重畫仍標著新的');
  console.log('✓ 回饋・更新頁「🆕 這週新功能」') }
{ const { ctx, ev } = load(); ctx.CHANGELOG = CL; assert(!/項新的/.test(ev('newsCard()')), '第一次打開不標「新」') }
{ const { ctx, ev } = load(); ctx.CHANGELOG = Array.from({ length: 8 }, (_, i) => ({ v: 'v' + i, d: D(0), t: '功能' + i, s: ['科務入口'], i: ['x'] }));
  const h = ev('newsCard()'); assert.strictEqual((h.match(/<details>/g) || []).length, 5, '最多列 5 項'); assert(/還有 3 項/.test(h)) }
// 首頁只留一行入口：不展開功能清單、不會把「新」記成看過
{ const { ctx, store, ev } = load('b'); ctx.CHANGELOG = CL;
  const h = ev('fbEntry()');
  assert(/💬 回饋・更新/.test(h) && /這週 2 項新功能/.test(h) && /1 項新的/.test(h), '入口顯示本週數量與新的');
  assert(!/<details>/.test(h) && !/今天的功能/.test(h), '首頁不列功能內容');
  assert(/href="#fb"[^>]*data-act="wish"[^>]*>💡 許願／回報問題/.test(h), '入口有許願按鈕');
  assert.strictEqual(JSON.parse(store['or:clseen']), 'b', '首頁不記成看過') }
{ const { ctx, ev } = load('c'); ctx.CHANGELOG = []; assert(/💡 許願／回報問題/.test(ev('fbEntry()')), '版本紀錄還沒載入也有入口') }
{ const hub = fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8');
  assert(/\$\{fbEntry\(\)\}/.test(hub) && !/\$\{newCard\(\)\}/.test(hub), '首頁放 fbEntry()，不再放整張卡');
  console.log('✓ 首頁只留一行入口') }

// 2) 許願表單：種類、名冊姓名（只列在職）、病人資料提醒；處理中狀態
{ const { ctx, ev } = load(); ctx.CHANGELOG = CL;
  ev(`S.people={people:[{id:'p1',n:'王小明',role:'R',lv:'R1'},{id:'p2',n:'離職者',role:'R',on:false}]};
      S.fb={items:[{id:'f1',name:'甲',cat:'科務入口',k:'bug',text:'按鈕壞了',at:'2026-12-18T09:00',st:'doing'},{id:'f2',name:'乙',cat:'晨會',text:'舊回饋',at:'2026-12-17T09:00',st:'new'},{id:'f3',name:'丙',cat:'行事曆',k:'wish',text:'做好了',at:'2026-12-16T09:00',st:'done'}]}`);
  const h = ev('fbPage()');
  assert(/💡 許願／回報問題/.test(h), '標題');
  ['wish', 'bug', 'other'].forEach(k => assert(new RegExp(`data-act="fbkind" data-v="${k}"`).test(h), '種類 ' + k));
  assert(/<option value="王小明">/.test(h) && !/離職者/.test(h), '名字可從名冊選（只列在職）');
  assert(/請勿填病人姓名、病歷號/.test(h), '病人資料提醒');
  assert(/待處理 2/.test(h) && /已解決 1/.test(h), '新＋處理中都算待處理');
  assert(/🐞 <span class="chip">科務入口<\/span> <span class="chip a">🔧 處理中<\/span>/.test(h), '處理中標籤與種類圖示');
  assert(/data-act="fbdoing" data-id="f1"[^>]*>↩︎ 取消處理中/.test(h) && /data-act="fbdoing" data-id="f2"[^>]*>🔧 處理中/.test(h), '處理中按鈕');
  assert(/<span class="chip">晨會<\/span>/.test(h), '舊資料（沒有 k、舊類別）照常顯示');
  assert(/id="vers"/.test(h), '版本紀錄有錨點');
  const iN = h.indexOf('🆕 這週新功能'), iF = h.indexOf('id="wish"'), iL = h.indexOf('data-act="fbshow"'), iT = h.indexOf('🛠️ 想自己動手'), iV = h.indexOf('id="vers"');
  assert(iN >= 0 && iN < iF && iF < iL && iL < iT && iT < iV, '順序：這週新功能 → 許願表單 → 待處理清單 → 自己動手 → 版本紀錄');
  console.log('✓ 「💡 許願／回報問題」表單與處理中狀態') }
// 以前的版本紀錄平常收起來，只顯示一行；點開（或按「以前的版本紀錄 ↓」）才列出全部
{ const { ctx, ev } = load('c'); ctx.CHANGELOG = CL;
  let h = ev('fbPage()');
  assert(/<details class="card" id="vers"[^>]*>\s*<summary>/.test(h) && !/<details class="card" id="vers"[^>]*open/.test(h), '預設收起來');
  assert(/目前 vc・點開看/.test(h), '收起來時只顯示目前版本');
  const added = []; ctx.document.head.appendChild = x => added.push(x); assert(!added.length, '沒點開不載入舊紀錄');
  assert(!/十天前的功能/.test(h) && !/class="ver /.test(h), '收起來時不列舊版本');
  ev('fbVerOpen=true'); h = ev('fbPage()');
  assert(/id="vers"[^>]*open/.test(h) && /十天前的功能/.test(h) && (h.match(/class="ver /g) || []).length === 3, '點開後列出全部');
  assert(added.length === 1 && added[0].src === 'changelog-old.js' && /更早的紀錄載入中/.test(h), '點開才載入 changelog-old.js（只載一次）');
  ctx.CHANGELOG_OLD = [{ v: 'z', d: D(40), t: '四十天前的功能', s: ['行事曆'], i: ['x'] }]; added[0].onload();
  h = ev('fbPage()'); assert(/四十天前的功能/.test(h) && !/載入中…<\/p>/.test(h) && added.length === 1, '舊紀錄接在後面');
  console.log('✓ 以前的版本紀錄收成一行') }

// 3) 病人資料防呆
{ const { ev } = load();
  const t = s => ev(`FB_PHI.test(${JSON.stringify(s)})`);
  assert(t('12345678 的病人') && t('病歷號1234567請看') && t('A123456789') && t('身分證 b223456789'), '病歷號、身分證要擋');
  assert(!t('希望 2026 年加功能') && !t('分機 1234') && !t('v2026.12.18') && !t('R1 到 R5') && !t('0912-345-678'), '一般文字不擋');
  console.log('✓ 病歷號、身分證字號擋下不送') }
console.log('許願與這週新功能測試通過');
