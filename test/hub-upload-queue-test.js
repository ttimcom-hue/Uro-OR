// 科務入口「📥 上傳班表」一次選好幾個檔：照順序一個一個讀、每個檔記住當時選的班表月份；
// 一個失敗不影響後面的；AI 額度用完時後面的先暫停；失敗的可以「重跑」「重跑全部」，不用重選檔案。假資料、不連網。
// 用法：node test/hub-upload-queue-test.js
const assert = require('assert'), hub = require('./hub-env.js');
hub(async ({ p, B, ctx, errs }) => {
  const sent = [], fail = { 'b.pdf': 1, 'c.pdf': 0 }; let busy = 0, maxBusy = 0, quota = 1;
  await ctx.route(/script\.google/, async r => {
    const q = r.request(), b = q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : {};
    if (b.action !== 'meetingUpload') return r.fallback();
    busy++; maxBusy = Math.max(maxBusy, busy); sent.push(b.name + '@' + b.month); await new Promise(z => setTimeout(z, 120)); busy--;
    let body;
    if (b.name === 'b.pdf' && fail['b.pdf']-- > 0) body = { ok: false, err: '一般錯誤' };
    else if (b.name === 'c.pdf' && quota-- > 0) body = { ok: false, err: 'Gemini 429：免費額度用完或太頻繁，下次再試' };
    else body = { ok: true, value: { n: 1, duty: 0, lv: 0, err: b.name === 'e.pdf' ? '第 3 頁沒讀到' : '' } };
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await p.goto(B + 'hub.html'); await p.waitForTimeout(800);
  await p.click('#upBox summary');
  const mo = await p.evaluate(() => document.querySelector('[data-ch=upMo] option:nth-child(3)').value);
  await p.selectOption('[data-ch=upMo]', mo);
  const F = n => ({ name: n, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 假 ' + n) });
  // 按「選擇檔案」→ 選檔期間首頁重畫（手機選檔回來會重新整理）也要收得到
  let [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-act=upPick]')]);
  assert(fc.isMultiple(), '可以多選');
  await p.evaluate(() => { dispatchEvent(new Event('hashchange')); const a = document.querySelector('#app'); a.innerHTML = a.innerHTML });
  assert(await p.evaluate(() => !!document.querySelector('body > #upFile') && !document.querySelector('#app #upFile')), '選檔的 input 不跟著畫面重畫');
  await fc.setFiles([F('a.pdf'), F('b.pdf'), F('c.pdf')]);
  for (let i = 0; i < 20 && !/a\.pdf/.test(await p.evaluate(() => (document.querySelector('.upq') || {}).innerText || '')); i++) await p.waitForTimeout(50);
  await p.selectOption('[data-ch=upMo]', '');
  [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-act=upPick]')]); await fc.setFiles([F('d.pdf'), F('e.pdf')]);   // 讀的時候再加
  const text = () => p.evaluate(() => (document.querySelector('.upq') || {}).innerText || '');
  for (let i = 0; i < 50 && /等待中|讀取中/.test(await text()); i++) await p.waitForTimeout(100);
  let t = await text();
  assert.strictEqual(maxBusy, 1, '一次只送一個');
  assert.deepStrictEqual(sent, ['a.pdf@' + mo, 'b.pdf@' + mo, 'c.pdf@' + mo], '照順序、記住月份；額度用完後面的先不送：' + sent);
  assert(/✓ 完成 a\.pdf/.test(t) && /✗ 失敗 b\.pdf[\s\S]*一般錯誤/.test(t) && /額度用完/.test(t) && /還沒送出/.test(t), t);
  assert(/關掉或重新整理後要重跑就得重選/.test(t), '說明檔案只留在這一頁');
  // 單一重跑
  await p.click('.upq [data-uqid="2"] [data-uq=redo]');
  for (let i = 0; i < 30 && /讀取中|等待中/.test(await text()); i++) await p.waitForTimeout(100);
  assert(/✓ 完成 b\.pdf/.test(await text()), await text());
  // 重跑全部
  await p.click('.upq [data-uq=redo]:not([data-id])');
  for (let i = 0; i < 50 && /讀取中|等待中/.test(await text()); i++) await p.waitForTimeout(100);
  t = await text();
  assert.deepStrictEqual(sent.slice(4), ['c.pdf@' + mo, 'd.pdf@', 'e.pdf@'], '重跑全部照順序，月份不變：' + sent);
  assert(/✓ 完成 c\.pdf/.test(t) && /✓ 完成 d\.pdf/.test(t) && /⚠ 讀到一部分 e\.pdf/.test(t) && /第 3 頁沒讀到/.test(t), t);
  assert.strictEqual(await p.$$eval('.upq [data-uq=redo]', a => a.length), 1, '只剩讀到一部分的有重跑');
  await p.click('.upq [data-uq=clear]'); t = await text();
  assert(!/a\.pdf/.test(t) && /e\.pdf/.test(t), '清掉完成的：' + t);
  // 行事曆的上傳也能多選
  await p.goto(B + 'calendar.html'); await p.waitForTimeout(500);
  assert(await p.evaluate(() => typeof aiQ === 'function' && aiQ().html() === '' && typeof aiQ().pick === 'function'), '行事曆用同一個排隊');
  assert.deepStrictEqual(errs, []); console.log('上傳班表排隊測試通過');
});
