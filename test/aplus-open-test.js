// 院內小工具「🔎 快速開啟病歷」（aplus.html 的 ==快速開啟病歷== 區塊）：人事號一鍵開、病歷號可不填、名冊選人帶入人事號
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'aplus.html'), 'utf8');
const a = src.indexOf('/* ==快速開啟病歷=='), b = src.indexOf('/* ==/快速開啟病歷== */');
assert(a > 0 && b > a, '找不到快速開啟病歷區塊');
const code = src.slice(a, b);
const html = src.slice(src.indexOf('<section id="open">'), src.indexOf('</section>', src.indexOf('<section id="open">')));
for (const id of ['eprOldEdge', 'eprOldDirect', 'eprWho', 'eprIuser', 'eprNo', 'eprOpen', 'eprBm', 'eprBmRow', 'eprTpl']) assert(html.includes('id="' + id + '"'), '少了 #' + id);
assert(!/placeholder="病歷號"/.test(html), '病歷號要標示可不填');

function env(store, people) {
  const els = {}, opened = [];
  const el = id => els[id] || (els[id] = { id, value: '', style: {}, textContent: '', innerHTML: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v }, addEventListener(t, f) { (this.ev = this.ev || {})[t] = f }, focus() { this.focused = true } });
  const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v) }, removeItem: k => { delete store[k] } };
  let fetched;
  const ctx = {
    localStorage: ls, location: { href: '' }, $: s => el(s.slice(1)), esc: s => String(s ?? ''), SYNC_URL: 'https://x/exec', console,
    window: { open: (u) => opened.push(u), AUTH: { q: () => '', prefs: () => ({ me: 'v2' }) } },
    fetch: u => { fetched = u; return Promise.resolve({ json: () => Promise.resolve({ ok: true, value: { people } }) }) },
  };
  ctx.window.open = u => opened.push(u); ctx.open = ctx.window.open; ctx.AUTH = ctx.window.AUTH;
  vm.createContext(ctx); vm.runInContext(code, ctx);
  return { ctx, el, opened, store, fetched: () => fetched };
}
(async () => {
  // 1. 沒人事號：提示，不開
  let E = env({}, []);
  E.el('eprOpen').onclick(); assert.strictEqual(E.opened.length, 0); assert(/人事號/.test(E.el('eprTplState').textContent));
  // 2. 輸入人事號、不填病歷號 → 開病歷系統首頁（沒有 ipatient），並記住（和交班網站共用 or:eprIuser，JSON）
  E.el('eprIuser').value = 'z99999'; E.el('eprOpen').onclick();
  assert.strictEqual(E.opened.length, 1); const u = E.opened[0];
  assert(/^https:\/\/ykmrs2\.chimei\.org\.tw\/EPR\/#\/index\?iuser=Z99999&CC=[^&]+&ihosp=10&from=3000$/.test(u), u);
  assert.strictEqual(E.store['or:eprIuser'], JSON.stringify('Z99999'));
  assert.strictEqual(E.el('eprBmRow').style.display, '', '有人事號就顯示可拖的書籤'); assert.strictEqual(E.el('eprBm').attrs.href, u);
  // 3. 有病歷號 → 加 ipatient
  E.el('eprNo').value = ' 1234567 '; E.el('eprOpen').onclick(); assert(E.opened[1].endsWith('&ipatient=1234567'), E.opened[1]);
  // 3b. 舊版病歷（IE）：用 microsoft-edge: 交給 Edge（IE 模式）；病歷號可空；「直接開」改 href
  let pd = false; E.el('eprOldEdge').onclick({ preventDefault() { pd = true } }); assert(pd);
  assert.strictEqual(E.ctx.location.href, 'microsoft-edge:http://ykmrs.chimei.org.tw/EPR/0000/0100.asp?ipatient=1234567&ihosp=10&imode=0000&from=');
  E.el('eprNo').value = ''; E.el('eprOldDirect').onclick(); assert.strictEqual(E.el('eprOldDirect').attrs.href, 'http://ykmrs.chimei.org.tw/EPR/0000/0100.asp?ipatient=&ihosp=10&imode=0000&from=');
  // 4. 存了自己的網址樣板：優先用；不填病歷號就拿掉 ipatient
  E = env({ 'epr:urlTemplate': 'https://h/EPR/#/index?iuser=A1&CC=new&ipatient=999&ihosp=10' }, []);
  E.el('eprIuser').value = 'A1'; E.el('eprOpen').onclick(); assert.strictEqual(E.opened[0], 'https://h/EPR/#/index?iuser=A1&CC=new&ihosp=10');
  E.el('eprNo').value = '55'; E.el('eprOpen').onclick(); assert.strictEqual(E.opened[1], 'https://h/EPR/#/index?iuser=A1&CC=new&ipatient=55&ihosp=10');
  // 5. 舊的書籤面板存的人事號 epr:iuser 也讀得到
  E = env({ 'epr:iuser': 'B2' }, []); assert.strictEqual(E.el('eprIuser').value, 'B2');
  // 6. 名冊選人：預選登入偏好的自己（v2），帶入名冊上的人事號；離開的人不列
  const people = [{ id: 'v1', n: '甲', role: 'VS', iu: 'c111' }, { id: 'v2', n: '乙', full: '乙乙', role: 'VS', iu: 'D222' }, { id: 'r1', n: '丙', role: 'R' }, { id: 'x', n: '丁', role: 'VS', on: false, iu: 'E1' }];
  E = env({}, people); await new Promise(r => setTimeout(r, 10));
  assert(/key=common%2Fpeople/.test(E.fetched()));
  const w = E.el('eprWho'); assert(/乙乙/.test(w.innerHTML) && !/丁/.test(w.innerHTML), w.innerHTML);
  assert(/value="v2" selected/.test(w.innerHTML)); assert.strictEqual(E.el('eprIuser').value, 'D222');
  w.value = 'v1'; w.onchange(); assert.strictEqual(E.el('eprIuser').value, 'C111'); assert.strictEqual(E.store['epr:who'], 'v1');
  w.value = 'r1'; E.el('eprIuser').value = ''; w.onchange(); assert(E.el('eprIuser').focused, '名冊沒有人事號就請他自己輸入');
  // 7. 科務入口名冊有人事號欄（iu），存檔前轉大寫、去掉空白
  const hub = fs.readFileSync(path.join(__dirname, '..', 'hub.html'), 'utf8');
  assert(/data-f="iu"/.test(hub) && /<th[^>]*>人事號<\/th>/.test(hub), '名冊少了人事號欄');
  assert(/f==='iu'\)v2=String\(v\|\|''\)\.trim\(\)\.toUpperCase\(\)/.test(hub));
  console.log('✓ aplus-open-test 全部通過');
})().catch(e => { console.error('✗', e.message); process.exit(1) });
