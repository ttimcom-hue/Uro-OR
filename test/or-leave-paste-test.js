// 刀房調度板「主治休假與代理 › 📋 貼上院內請假表」：解析院內請假清單（民國年、2400、代碼黏假別、出國欄）並寫進主治休假／住院醫師休假。
// 全部假資料、不連網。用法：node test/or-leave-paste-test.js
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
const T = (...a) => a.join('\t');
const HEAD = T('院區', '', '科別', '人事號', '姓名', '假別', '請假起', '時間', '起假迄', '時間', '天數', '住院代', '行政代', '急診代', '登錄日期');
const TXT = [HEAD,
  T('甲院', '', '7530測試科', 'X00001', '王大明', '12假日', '1160102', '0800', '1160102', '1200', '0.5', '', '', '', '11/16/2026', 'X00001'),
  T('甲院', '', '7530測試科', 'X00002', '李小華', '7', '公假', '1160122', '0800', '1160122', '1700', '1', '王大明', '', '', '11/10/2026', 'X00002'),
  T('甲院', '出', '7530測試科', 'X00002', '李小華', '8', '年假', '1160115', '2400', '1160124', '2400', '5', '陳路人', '', '', '12/17/2026', 'X00002', '1160116', '15:30', '至', '1160124', '22:00'),
  T('乙院', '', '7530測試科', 'X00003', '張外人', '2', '事假', '1160107', '0600', '1160110', '2300', '16時', '', '', '', '11/23/2026'),
  T('甲院', '', '7530測試科', 'X00004', '趙住院', '8', '年假', '1160105', '1300', '1160105', '1700', '0.5', '', '', '', '11/23/2026'),
].join('\n');
(async () => {
  await new Promise(r => server.listen(0, r));
  const b = await chromium.launch();
  const ctx = await b.newContext();
  await ctx.route(/fonts\.googleapis|fonts\.gstatic|accounts\.google|jsdelivr|raw\.githubusercontent|tesseract|ttimcom-hue\.github\.io/, r => r.abort());
  await ctx.route(/script\.google/, r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, value: null }) }));
  const p = await ctx.newPage();
  await p.addInitScript(() => { localStorage.setItem('or:edit', 'true'); localStorage.setItem('or:config/main', JSON.stringify({ ts: 1, cfg: { v: 24, sur: [{ n: '王大明', p: 5 }, { n: '李小華', p: 5 }], res: [{ id: 'zz', n: '趙住院', lv: 'R3', on: true }], vsLeaves: [{ s: '王大明', from: '2027-01-02', to: '2027-01-02', half: 'all', note: '手動' }] } })); });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.goto('http://localhost:' + server.address().port + '/index.html');
  await p.waitForTimeout(1500);
  const rows = await p.evaluate(t => hrLeaveParse(t), TXT);
  assert.strictEqual(rows.length, 5, '讀到 5 筆（標題列略過）');
  assert.deepStrictEqual(rows[0], { name: '王大明', type: '假日', from: '2027-01-02', to: '2027-01-02', half: 'am', sub: '', note: '假日' });
  assert.deepStrictEqual([rows[1].type, rows[1].sub, rows[1].half], ['公假', '王大明', 'all'], '代碼和假別分兩欄也對得上');
  assert.deepStrictEqual([rows[2].from, rows[2].to, rows[2].note], ['2027-01-16', '2027-01-24', '年假・出國'], '起始 2400＝隔天、出國');
  assert.strictEqual(rows[4].half, 'pm');
  // 空白分隔（Tab 被換成空白）也讀得到
  const sp = await p.evaluate(t => hrLeaveParse(t.replace(/\t+/g, ' ')), TXT);
  assert.deepStrictEqual(sp.map(r => [r.name, r.from, r.sub]), rows.map(r => [r.name, r.from, r.sub]));
  // 從畫面貼上：人力與能力分頁
  const go = async () => {
    await p.evaluate(() => act('tab', { dataset: { k: 'res' } }));
    await p.waitForTimeout(300);
    await p.evaluate(() => { const d = [...document.querySelectorAll('details')].find(x => /貼上院內請假表/.test(x.textContent)); d.open = true; });
    await p.fill('#hrLv', TXT); await p.click('[data-act=hrLvGo]'); await p.waitForTimeout(300);
    return p.evaluate(() => document.body.innerText);
  };
  let txt = await go();
  assert(/讀到 5 筆/.test(txt) && /對不到 1 位：張外人/.test(txt), '列出對不到的人');
  assert(/沒填代理/.test(txt) && /不在主治名單/.test(txt), '標出沒填代理、代理不是主治');
  let cfg = await p.evaluate(() => JSON.parse(localStorage.getItem('or:config/main')).cfg);
  const vl = cfg.vsLeaves.filter(l => l.s === '李小華');
  assert.strictEqual(vl.length, 2);
  assert.strictEqual(vl.find(l => l.from === '2027-01-22').sub, '王大明', '代理醫師帶入');
  assert.strictEqual(vl.find(l => l.from === '2027-01-16').sub, '', '代理不是主治就不帶');
  const w = cfg.vsLeaves.filter(l => l.s === '王大明');
  assert.strictEqual(w.length, 1, '同一天開始不重複');
  assert.deepStrictEqual([w[0].half, w[0].note], ['am', '手動'], '更新時段、保留手動備註');
  assert.deepStrictEqual(cfg.leaves.filter(l => l.r === 'zz').map(l => [l.type, l.from, l.half]), [['年休', '2027-01-05', 'pm']]);
  txt = await go();
  assert(/新增 0、更新 0、已有 4/.test(txt), '再貼一次不重複');
  cfg = await p.evaluate(() => JSON.parse(localStorage.getItem('or:config/main')).cfg);
  assert.strictEqual(cfg.vsLeaves.length, 3);
  assert.deepStrictEqual(errs, []);
  console.log('✓ 貼上院內請假表 全部通過');
  await b.close(); server.close();
})().catch(e => { console.error('✗', e.message); process.exit(1); });
