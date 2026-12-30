// 刀房調度板 29 房（門診刀房）：手機清單收成一行、點開才展開；電腦直式依序排下來不截字；排在最後。全部假資料、不連網。
// 用法：node test/or-opd-test.js（加 --shot 存對照圖到 /tmp/or-opd-*.png）
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過 29 房精簡測試'); process.exit(0); }
const errs = [];
const ROOT = path.join(__dirname, '..'), SHOT = process.argv.includes('--shot');
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'text/javascript' : 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
// 今天的假刀表（HIS 直式格式，同 cancer/sample-or.txt），用匯入框帶進調度板
const now = new Date(), ROC = String(now.getFullYear() - 1911) + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
const HEAD = ['病歷號', '姓名', '床號', '手術日', '時', '手術師', '癌', '手術位置', '手術名稱', '特殊器械', '來源', '送單日', '送單時', '麻醉', '預估失血', 'ASA', '科別', '刀別'];
const ROWS = [['08:30', '測主治甲', '3F R06', 'TURP'], ['TF:1', '測主治甲', '3F R06', 'URS'], ['08:30', '測主治乙', '3F R16', 'PCNL'],
  ['09:00', '測主治丙', '2F門診 R29', 'Cystoscopy'], ['09:30', '測主治丙', '2F門診 R29', 'Removal of DJ'], ['10:00', '測主治丁', '2F門診 R29', 'Circumcision']];
const TXT = '*** 財 團 法 人 奇 美 醫 院 ***(測試用假資料)\n\n查詢類別：手術工作表 查詢區間：\n\n' + HEAD.join('\n') + '\n' +
  ROWS.map(([t, s, r, op], i) => [String(90000001 + i), '測試' + i, '', ROC, t, s, '', r, op, '/', /R29/.test(r) ? '門' : '住', ROC, '120000', /R29/.test(r) ? 'LA' : 'GA', '', 'II', '泌尿外科', '常規'].join('\n')).join('\n') + '\n';
(async () => {
  await new Promise(r => server.listen(0, r));
  const BASE = 'http://localhost:' + server.address().port + '/';
  const b = await chromium.launch();
  const open = async (vp, view) => {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: SHOT ? 2 : 1 });
    await ctx.route(/fonts\.googleapis|fonts\.gstatic|accounts\.google|jsdelivr|raw\.githubusercontent|tesseract|ttimcom-hue\.github\.io|script\.google/, r => r.abort());
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message));
    p.on('dialog', d => d.accept());
    await p.goto(BASE + 'index.html');
    await p.waitForTimeout(1500);
    await p.click('[data-imp]');
    await p.waitForSelector('#impT');
    await p.fill('#impT', TXT);
    await p.evaluate(() => { const x = [...document.querySelectorAll('.impm button')].find(e => e.textContent.trim() === '匯入'); x.click(); });
    await p.waitForTimeout(1500);
    await p.evaluate(() => { const m = document.querySelector('.impm'); if (m) m.remove(); });
    await p.evaluate(v => { const b = document.querySelector(`[data-act="view"][data-v="${v}"]`); if (b) b.click(); }, view);
    await p.waitForTimeout(300);
    return { p, ctx };
  };
  // 手機清單
  let { p, ctx } = await open({ width: 390, height: 844 }, 'm');
  let r = await p.evaluate(() => ({
    row: !!document.querySelector('button.mopd'), txt: (document.querySelector('button.mopd') || {}).textContent || '',
    cards: [...document.querySelectorAll('.mcard .mhead .rn')].map(e => e.textContent),
    o1: [...document.querySelectorAll('.mcard')].some(c => /R29/.test((c.querySelector('.mhead .rn') || {}).textContent || '')),
    last: (() => { const els = [...document.querySelectorAll('.mcard, button.mopd')]; return els[els.length - 1].classList.contains('mopd') || /R29/.test(els[els.length - 1].textContent); })(),
  }));
  assert(r.row, '手機版 29 房應收成一行');
  assert(/門診刀 3 台/.test(r.txt) && /測主治丙/.test(r.txt) && /測主治丁/.test(r.txt), '一行要寫台數和主治：' + r.txt);
  assert(!r.o1 && !r.cards.includes('R29'), '收起時不畫 29 房每一台');
  assert(r.last, '29 房排在最後');
  if (SHOT) await p.screenshot({ path: '/tmp/or-opd-mobile.png', fullPage: true });
  await p.click('button.mopd');
  await p.waitForTimeout(200);
  r = await p.evaluate(() => ({ o1: [...document.querySelectorAll('.mcard')].some(c => /R29/.test((c.querySelector('.mhead .rn') || {}).textContent || '')), row: !!document.querySelector('button.mopd'), close: !!document.querySelector('.mopdc') }));
  assert(r.o1 && !r.row && r.close, '點開後要看到每台和收起按鈕');
  assert.strictEqual(await p.locator('.mopdc').count(), 2, '展開後上面和最下面都有收起');
  await p.locator('.mopdc').first().click();
  await p.waitForTimeout(200);
  assert(await p.evaluate(() => !!document.querySelector('button.mopd')), '收起後回到一行');
  // 展開後點了其中一台（選取）還是收得回去（2026-12-30 Tim：展開後關不回去）
  await p.click('button.mopd'); await p.waitForTimeout(200);
  await p.evaluate(() => { const c = [...document.querySelectorAll('.mcard')].find(c => /R29/.test(c.querySelector('.mhead .rn').textContent)); c.querySelector('.mrow').click(); });
  await p.waitForTimeout(300);
  assert.strictEqual(await p.locator('.mopdc').count(), 2, '選了一台後收起按鈕還在');
  await p.locator('.mopdc').last().click(); await p.waitForTimeout(300);
  assert(await p.evaluate(() => !!document.querySelector('button.mopd')), '選了一台後也收得回去');
  // 有需要注意的事：沒有 OPD 人力那一行要看得出來（假資料沒排人，本來就會有）
  const warn = await p.evaluate(() => document.querySelector('button.mopd').className);
  console.log('  手機一行 class：' + warn);
  // 點 R29 篩選 → 展開
  await p.click('[data-act="mroom"][data-r="29"]');
  await p.waitForTimeout(200);
  assert(await p.evaluate(() => !document.querySelector('button.mopd') && document.querySelectorAll('.mrow').length === 3), '選 R29 篩選時展開');
  await p.locator('.mopdc').first().click(); await p.waitForTimeout(200);
  assert(await p.evaluate(() => !!document.querySelector('button.mopd') && document.querySelectorAll('.mcard').length >= 2), '選 R29 時按收起回到全部、29 房一行');
  await ctx.close();
  // 直式（電腦版）：29 房依序排下來，每台至少 46px、看得到主治和術式；滑鼠移上去短的刀會展開
  ({ p, ctx } = await open({ width: 1280, height: 900 }, 'v'));
  r = await p.evaluate(() => { const bl = [...document.querySelectorAll('.vcol[data-room="29"] .vb')]; const cols = [...document.querySelectorAll('.vcol[data-room]')].map(c => c.dataset.room);
    return { n: bl.length, hs: bl.map(b => b.getBoundingClientRect().height), ov: bl.slice(1).every((b, i) => b.getBoundingClientRect().top >= bl[i].getBoundingClientRect().bottom - 1), txt: bl.map(b => b.innerText), cols }; });
  assert.strictEqual(r.n, 3, '直式 29 房 3 台');
  assert(r.hs.every(h => h >= 44), '29 房每台夠高：' + r.hs);
  assert(r.ov, '29 房依序排、不重疊');
  assert(/Cystoscopy/.test(r.txt[0]) && /測主治丙/.test(r.txt[0]), '短的刀看得到主治和術式：' + r.txt[0]);
  assert.strictEqual(r.cols[r.cols.length - 1], '29', '直式 29 房在最右');
  if (SHOT) await p.screenshot({ path: '/tmp/or-opd-v.png' });
  await ctx.close();
  await b.close(); server.close();
  assert.deepStrictEqual(errs, [], '頁面錯誤：' + errs.join('\n'));
  console.log('✓ 29 房精簡顯示（手機一行、電腦直式依序排看得到字、排最後）');
})().catch(e => { console.error('✗', e.message, errs.join('\n')); process.exit(1); });
