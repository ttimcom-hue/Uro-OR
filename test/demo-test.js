// 展示版（demo.js）整頁測試：從醫院共用工具站的「試用」進入各網站（舊入口 demo.html 只轉到工具站），檢查
//   - 畫面上沒有真實姓名、醫院名稱（調度板各分頁、科務入口、晨會、行事曆、排班、名冊）
//   - 完全不連科內的 Apps Script
//   - 本機原本的真資料沒被動到；離開展示版後恢復正常
//   - 交班等有病人資料的網站轉回 demo.html 說明；整頁沒有 JS 錯誤
// 需要 Playwright（Claude Code 雲端環境已內建）；沒有的話印出「略過」。
// 用法：node test/demo-test.js
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過展示版測試'); process.exit(0); }
const ROOT = path.join(__dirname, '..');
// 調度板預設設定、晨會範例等程式裡出現過的真名（展示版畫面上不能出現）
const REAL = ['黃冠華', '蘇家震', '劉建良', '李高漢', '洪順興', '謝昆霖', '曾文歆', '王致丞', '林才揚', '陳致豪', '陳俊豪', '佳駤', '亭易', '正宇', '華緯', '宛妤', '悅文', '偉鈞', '仁傑', '又瑄', '勝閔', '煥凱', '名谷', '育甄', '奇美', '黃部長'];
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'text/javascript' : /\.png$/.test(f) ? 'image/png' : 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
(async () => {
  await new Promise(r => server.listen(0, r));
  const B = 'http://localhost:' + server.address().port + '/';
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
  let real = 0;
  await ctx.route(/fonts\.googleapis|fonts\.gstatic|accounts\.google|jsdelivr|raw\.githubusercontent|github\.io/, r => r.abort());
  // 工具站（open.html）本身會連 Apps Script，不算
  await ctx.route(/script\.google/, r => { if (!/open\.html/.test(r.request().frame().url())) real++; r.fulfill({ contentType: 'application/json', body: '{"ok":true,"value":null}' }); });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => d.accept());
  // 本機先放一筆「真的」資料
  await p.goto(B + 'hub.html');
  await p.waitForTimeout(600);
  await p.evaluate(() => localStorage.setItem('or:days/2099-01-01', '{"real":true}'));
  const keys0 = await p.evaluate(() => Object.keys(localStorage).sort().join(','));
  real = 0;
  const leak = async where => {
    const t = await p.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('input,select')].map(e => e.value).join(' '));
    const f = REAL.filter(n => t.includes(n));
    assert.deepStrictEqual(f, [], where + ' 畫面上出現真名：' + f.join('、'));
    assert.ok(await p.$('#demoBar'), where + ' 沒有展示版標語');
  };
  // 舊的外院入口 demo.html 已併進醫院共用工具站：從工具站「科務網站」的「試用刀房」進入
  await p.goto(B + 'demo.html');
  await p.waitForTimeout(800);
  assert.ok(/open\.html$/.test(p.url()), 'demo.html 轉到工具站：' + p.url());
  await p.goto(B + 'open.html#board');
  await p.waitForSelector('a[href="index.html?demo=1"]');
  await p.click('a[href="index.html?demo=1"]');
  await p.waitForURL(/index\.html\?demo=1/);
  await p.waitForTimeout(2500);
  const main = await p.textContent('main');
  assert.ok(/R23|R6/.test(main) && /王大明|李小華/.test(main), '調度板有假的刀表');
  await leak('調度板');
  for (const t of ['er', 'prep', 'res', 'set', 'help']) { await p.evaluate(t => { location.hash = t; }, t); await p.waitForTimeout(400); await leak('調度板#' + t); }
  for (const f of ['hub.html', 'hub.html#people', 'meeting.html', 'calendar.html', 'roster.html']) { await p.goto(B + f); await p.waitForTimeout(1500); await leak(f); }
  assert.strictEqual(await p.evaluate(() => navigator.sendBeacon('https://script.google.com/macros/s/x/exec', 'x')), false, '展示版（排班）關頁的背景存檔也擋');
  await p.goto(B + 'handoff.html');
  await p.waitForTimeout(600);
  assert.ok(/open\.html#board$/.test(p.url()), '交班轉到工具站的說明：' + p.url());
  assert.strictEqual(real, 0, '展示版不能連科內的 Apps Script');
  // 離開展示版
  await p.goto(B + 'open.html?demo=0');
  await p.waitForTimeout(300);
  const keys1 = await p.evaluate(() => Object.keys(localStorage).filter(k => !k.startsWith('demo:')).sort().join(','));
  assert.strictEqual(keys1, keys0, '本機真資料不變');
  assert.strictEqual(await p.evaluate(() => localStorage.getItem('or:days/2099-01-01')), '{"real":true}');
  await p.goto(B + 'hub.html');
  await p.waitForTimeout(1000);
  assert.ok(!await p.$('#demoBar') && real > 0, '離開後恢復正常');
  await p.goto(B + 'hub.html?demo=1'); await p.waitForTimeout(300);
  // 讀書兩站對外開放：展示模式下打開會直接離開展示版、不轉走
  await p.goto(B + 'study.html');
  await p.waitForTimeout(500);
  assert.ok(/study\.html$/.test(p.url()) && !await p.$('#demoBar'), '專科讀書直接用真的網站：' + p.url());
  assert.strictEqual(await p.evaluate(() => sessionStorage.getItem('uroDemo')), null, '打開讀書就離開展示模式');
  // 原本入口頁的整套自建說明搬到工具站「科務網站」；舊的 demo.html#handoff 也轉到那裡
  await p.goto(B + 'demo.html#handoff');
  await p.waitForTimeout(800);
  assert.ok(/open\.html#board$/.test(p.url()), 'demo.html#handoff 轉到工具站科務網站：' + p.url());
  assert.ok(await p.$('#own a[href*="docs/%E5%A4%96%E9%99%A2%E8%87%AA%E5%BB%BA.md"]'), '工具站連到外院自建說明');
  assert.deepStrictEqual(errs, [], '頁面錯誤：' + errs.join(' | '));
  await b.close();
  server.close();
  console.log('展示版測試通過');
})().catch(e => { console.error(e); process.exit(1); });
