// 刀房調度板（index.html）住院醫師分派測試：在瀏覽器打開調度板，直接呼叫 assign()。
// 檢查：① 需指導（sup，高偉鈞）不會一個人看 OPD（2026-12-25 Tim：無論如何一定要有人 cover）；
//       ② 達文西優先人力：黃冠華 → 亭易、劉建良 → 正宇、其他主治 → 華緯（跟刀名單 allow 的順序＝優先）。
// 全部假資料、不連網。用法：node test/or-assign-test.js
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過'); process.exit(0); }
const ROOT = path.join(__dirname, '..');
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'text/javascript' : 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
(async () => {
  await new Promise(r => server.listen(0, r));
  const b = await chromium.launch();
  const ctx = await b.newContext();
  await ctx.route(/fonts\.googleapis|fonts\.gstatic|accounts\.google|jsdelivr|raw\.githubusercontent|tesseract|ttimcom-hue\.github\.io/, r => r.abort());
  await ctx.route(/script\.google/, r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, value: null }) }));
  const p = await ctx.newPage();
  // 調度板的 cfg 不是全域變數：用本機存檔帶入設定（v:24 其餘用預設），週五 12/25 值班的是偉鈞
  await p.addInitScript(() => localStorage.setItem('or:config/main', JSON.stringify({ ts: 1, cfg: { v: 24, duty: { '2026-12-25': ['wj'] } } })));
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.goto('http://localhost:' + server.address().port + '/index.html');
  await p.waitForTimeout(2000);

  const r = await p.evaluate(() => {
    let o = 0;
    const C = (room, surgeon, proc) => ({ id: 'c' + (++o), room, surgeon, procs: [proc], order: o });
    const run = (date, cases) => { const day = { date, cases, st: {} }; return assign(day, demands(day, timeline(day))); };
    const who = (A, k, room) => Object.entries(A).filter(([, a]) => a.k === k && !a.sup && (room == null || a.room === room)).map(([id]) => id);
    const out = {};
    // 刀房全部開滿（每房都要一個人），只剩偉鈞空著：以前會讓他一個人看 OPD
    const full = run('2026-12-21', [C('6', '洪順興', 'TURP'), C('16', '謝昆霖', 'URS'), C('24', '曾文歆', 'PCNL'), C('26', '林才揚', 'TURBT'), C('23', '黃冠華', 'Davinci radical prostatectomy'), C('5', '陳致豪', 'URS')]);
    out.opd = ['am', 'pm'].map(h => who(full[h], 'OPD'));
    // 週六：週五值班是偉鈞（週六上午 OPD），要另外排一位 cover
    satSuggest('2026-12');
    out.sat = Object.fromEntries(['jia', 'ting', 'zy', 'hw', 'wy', 'yw', 'wj'].map(id => [id, satSt(id, '2026-12-26', 'am')]).filter(([, v]) => v === 'OPD'));
    // 達文西優先人力（各一天）
    for (const [n, s] of [['h', '黃冠華'], ['l', '劉建良'], ['o', '蘇家震']]) {
      const a = run('2026-12-22', [C('23', s, 'Davinci radical prostatectomy'), C('6', '洪順興', 'TURP')]);
      out[n] = who(a.am, 'room', '23');
    }
    return out;
  });
  r.opd.forEach((ids, i) => {
    if (ids.includes('wj')) assert.ok(ids.length >= 2, (i ? '下午' : '上午') + ' 偉鈞一個人看 OPD：' + JSON.stringify(ids));
  });
  assert.ok(Object.keys(r.sat).length >= 2 && r.sat.wj, '週六偉鈞（週五值班）OPD 要有人 cover：' + JSON.stringify(r.sat));
  assert.deepStrictEqual(r.h, ['ting'], '黃冠華達文西優先亭易：' + JSON.stringify(r.h));
  assert.deepStrictEqual(r.l, ['zy'], '劉建良達文西優先正宇：' + JSON.stringify(r.l));
  assert.deepStrictEqual(r.o, ['hw'], '其他主治達文西優先華緯：' + JSON.stringify(r.o));
  assert.deepStrictEqual(errs, [], '頁面錯誤：' + errs.join(' | '));
  await b.close(); server.close();
  console.log('調度板分派測試通過', JSON.stringify(r));
})().catch(e => { console.error(e); process.exit(1); });
