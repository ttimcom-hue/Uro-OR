// 測試 Google 網址版網頁（Code.gs 的 gasPage_）：study-bonus.js、study-bank.js 等同目錄的 .js 要嵌進頁面，
// 不然在 Google 的 iframe 裡載不到，讀書網站會一直停在「載入中」。從 repo 讀檔、不連網。
// 用法：node test/gas-page-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), cache = {};
let offline = false;
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {}, deleteProperty() {}, getProperties: () => ({}) }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, getAll: ks => { const o = {}; ks.forEach(k => { if (cache[k] != null) o[k] = cache[k]; }); return o; }, put: (k, v) => { cache[k] = v; }, putAll: o => Object.assign(cache, o), remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }) },
  HtmlService: { createHtmlOutput: h => { const o = { h, setTitle: () => o, setFaviconUrl: u => (o.fav = u, o), addMetaTag: () => o, setXFrameOptionsMode: () => o }; return o; }, XFrameOptionsMode: { ALLOWALL: 1 }, createHtmlOutputFromFile: () => ({ getContent: () => '' }) },
  Utilities: { base64Encode: s => Buffer.from(String(s)).toString('base64'), Charset: { UTF_8: 'utf8' }, formatDate: d => d.toISOString() },
  UrlFetchApp: { fetch: url => {
    const f = String(url).split('?')[0].split('/').pop();
    const p = path.join(ROOT, f), ok = !offline && fs.existsSync(p);
    return { getResponseCode: () => (ok ? 200 : 404), getContentText: () => (ok ? fs.readFileSync(p, 'utf8') : '') };
  } }
};
vm.createContext(ctx);
vm.runInContext("const GH_RAW='https://raw.githubusercontent.com/x/y/main/';\n" + fs.readFileSync(path.join(ROOT, 'Code.gs'), 'utf8') + '\nthis.T={gasPage_};', ctx);
const page = name => { const h = ctx.T.gasPage_(name, {}).h; if (!/var b=/.test(h)) console.log(h.slice(0, 400)); const m = h.match(/var b="([^"]+)"/); assert.ok(m, '整頁 base64 包起來'); return Buffer.from(m[1], 'base64').toString('utf8'); };
let n = 0; const t = (name, fn) => { fn(); n++; console.log('✓ ' + name); };

t('讀書網站：study-bonus.js、study-bank.js、auth.js、site.js 都嵌進頁面', () => {
  const h = page('study');
  assert.ok(!/<script src="(?!https?:)(?!demo\.js)[\w-]+\.js/.test(h), '不能留下相對路徑的 .js');
  assert.ok(/root\.BONUS=api/.test(h) && /root\.BANK=api/.test(h), '加分試算與題庫工具要在頁面裡');
  assert.ok(h.indexOf('root.BONUS=api') < h.indexOf('BONUS.defaults()'), '要在主程式之前');
});
t('外科讀書：surg-bank.js 也嵌進來', () => {
  const h = page('surg');
  assert.ok(/<script>[\s\S]*root\.BANK=api/.test(h) && !/<script src="surg-bank\.js/.test(h));
});
t('抓不到 GitHub 時改從 jsDelivr 載入，順序不變', () => {
  for (const k of Object.keys(cache)) if (/^gh:study-b/.test(k)) delete cache[k];
  offline = true;
  const h = page('study');
  offline = false;
  assert.ok(/<script src="https:\/\/cdn\.jsdelivr\.net\/gh\/ttimcom-hue\/Uro-OR@main\/study-bonus\.js"><\/script>/.test(h), h.slice(0, 300));
});
t('站內連結一開始就改成 Google 網址（右鍵、長按「在新分頁開啟」才打得開）', () => {
  const h = page('hub'), m = h.match(/<head><script>(window\.OR_HOST[\s\S]*?)<\/script>/);
  assert.ok(m, '要有站內連結改寫程式');
  const els = [];
  const mk = (href, target) => { const a = { at: { href }, getAttribute: k => (k in a.at ? a.at[k] : null), setAttribute: (k, v) => { a.at[k] = v; } }; if (target) a.at.target = target; els.push(a); return a; };
  const a1 = mk('hub.html#people'), a2 = mk('calendar.html?x=1#list', '_blank'), a3 = mk('https://example.com/'), a4 = mk('#fb'), a5 = mk('./');
  const on = {}, doc = { addEventListener: (t, f) => { on[t] = f; }, querySelectorAll: q => (q === 'a[href]' ? els : []), body: {} };
  const win = {}; const sb = { window: win, document: doc, history: { replaceState() {} }, location: { pathname: '/' }, MutationObserver: function () { this.observe = () => {}; } };
  win.window = win; vm.createContext(sb); vm.runInContext(m[1].replace(/window\./g, 'window.'), sb);
  on.DOMContentLoaded();
  const E = 'https://script.google.com/macros/s/TEST/exec';
  assert.strictEqual(a1.at.href, E + '?page=hub&h=people'); assert.strictEqual(a1.at.target, '_top');
  assert.strictEqual(a2.at.href, E + '?page=calendar&x=1&h=list'); assert.strictEqual(a2.at.target, '_blank', '原本開新分頁的維持');
  assert.strictEqual(a3.at.href, 'https://example.com/'); assert.strictEqual(a4.at.href, '#fb');
  assert.strictEqual(a5.at.href, E + '?page=board');
  const a6 = mk('roster.html'); on.contextmenu({ target: { closest: () => a6 } });
  assert.strictEqual(a6.at.href, E + '?page=roster', '之後畫出來的連結按右鍵時也改');
  const a7 = mk('open.html#board'), a8 = mk('./open-run.html?id=3', '_blank'); on.contextmenu({ target: { closest: () => a7 } }); on.click({ target: { closest: () => a8 } });
  assert.strictEqual(a7.at.href, 'https://ttimcom-hue.github.io/Uro-OR/open.html#board', 'Google 網址版沒有的頁連到 GitHub Pages'); assert.strictEqual(a7.at.target, '_top');
  assert.strictEqual(a8.at.href, 'https://ttimcom-hue.github.io/Uro-OR/open-run.html?id=3'); assert.strictEqual(a8.at.target, '_blank');
});
t('分頁小圖示：每個 Google 網址版網頁都有自己的圖示，圖檔真的存在', () => {
  const fav = (name, q) => ctx.T.gasPage_(name, q || {}).fav || '';
  const want = { board: 'favicon.png', hub: 'hub-favicon.png', aplus: 'hub-favicon.png', study: 'study-favicon.png', surg: 'surg-favicon.png', research: 'research-favicon.png', roster: 'roster-favicon.png', cancer: 'cancer-favicon.png', handoff: 'handoff-favicon.png', meeting: 'meeting-favicon.png', calendar: 'calendar-favicon.png' };
  for (const [k, f] of Object.entries(want)) { assert.strictEqual(fav(k), 'https://cdn.jsdelivr.net/gh/ttimcom-hue/Uro-OR@main/' + f, k); assert.ok(fs.existsSync(path.join(ROOT, f)), f); }
  assert.ok(/surg-atls-icon-192\.png$/.test(fav('surg', { exam: 'atls' })) && fs.existsSync(path.join(ROOT, 'surg-atls-icon-192.png')), 'ATLS 用自己的圖示');
});
console.log('\n全部通過（' + n + ' 項）');
