// 刀房調度板「實際手術時間」：用過去刀表的智慧手術室實際開始–結束（c.lv）扣麻醉，依主治＋術式取中位數改善預估。全部假資料、不連網。
// 用法：node test/or-dur-test.js
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過實際手術時間測試'); process.exit(0); }
const ROOT = path.join(__dirname, '..'), errs = [];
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
  await ctx.route(/fonts\.googleapis|fonts\.gstatic|accounts\.google|jsdelivr|raw\.githubusercontent|tesseract|ttimcom-hue\.github\.io|script\.google/, r => r.abort());
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + server.address().port + '/index.html');
  await p.waitForTimeout(1200);
  if (errs.length) console.log('pageerror', errs);
  const r = await p.evaluate(() => {
    const mk = (s, op, as, ae, ex) => Object.assign({ id: Math.random().toString(36).slice(2), surgeon: s, room: '6', procs: [op], lv: { as, ae } }, ex || {});
    const M = {
      'days/2026-12-01': { cases: [mk('測主治甲', 'TURP', '08:30', '10:00'), mk('測主治甲', 'TURP', '10:20', '11:40'), mk('測主治乙', 'TURP', '08:30', '10:30')] },
      'days/2026-12-02': { cases: [mk('測主治甲', 'TURP', '08:30', '10:10'), mk('測主治甲', 'TURP', '08:30', '09:00', { room: '29' }), mk('測主治甲', 'TURP', '13:00', '13:05'),
        mk('測主治甲', 'TURP', '17:00', '19:00', { eve: true }), mk('測主治乙', 'TURP', '08:30', '10:40'), mk('測主治乙', 'TURP', '11:00', '13:00'), mk('測主治丙', 'URS', '08:30', '09:30')] }
    };
    const R = durBuild(M);
    const before = est(mk('測主治甲', 'TURP')).dur;
    durUse({ at: '2026-12-03', s: R.s, n: R.n });
    const a = est(mk('測主治甲', 'TURP')), d = est(mk('測主治丁', 'TURP')), u = est(mk('測主治丙', 'URS'));
    const hard = est(mk('測主治甲', 'TURP', '', '', { diff: 'hard' }));
    durUse(null); const off = est(mk('測主治甲', 'TURP')).dur; durUse({ at: '2026-12-03', s: R.s, n: R.n });
    return { n: R.n, k: Object.keys(R.s), by: R.s['tur-p'] && R.s['tur-p'].by, before, a, d, u, hard: hard.dur, off, info: durInfo() };
  });
  const an = 90 - r.by['測主治甲'][0];
  assert.strictEqual(r.n, 7, '29 房、小夜刀、不到 10 分鐘的不算：' + r.n);
  assert.deepStrictEqual(r.by['測主治甲'], [90 - an, 80 - an, 100 - an], '本主治依序存手術分鐘（扣麻醉 ' + an + '）');
  assert.ok(/依 3 台實際時間（本主治中位數/.test(r.a.adj[0]), '本主治 3 台用中位數：' + r.a.adj);
  assert.strictEqual(r.a.dur, Math.round((90 - an) / 5) * 5, '中位數 90 分扣麻醉');
  assert.ok(/依 6 台實際時間（全科中位數/.test(r.d.adj[0]), '沒有本主治資料時全科 ≥5 台：' + r.d.adj);
  assert.ok(!r.u.adj.some(x => /實際時間/.test(x)), '只有 1 台的照原本估計');
  assert.strictEqual(r.hard, Math.round((90 - an) * 1.3 / 5) * 5, '手動選困難照樣乘');
  assert.strictEqual(r.off, r.before, '沒有統計時回到原本估計');
  assert.ok(/過去 90 天 7 台/.test(r.info), '時間規則寫累積幾台');
  assert.deepStrictEqual(errs, [], '網頁錯誤：' + errs.join(' | '));
  await b.close(); server.close();
  console.log('實際手術時間測試通過');
})().catch(e => { console.error(e); process.exit(1); });
