// 科務入口「LINE 小幫手」頁（hub.html#bot）：不用登入、加好友連結與 QR、讀不到或 ID 怪怪的不出連結、手機不左右捲。假資料、不連網。
// 用法：node test/line-bot-test.js（要 Playwright，沒有就略過）
const assert = require('assert'), hub = require('./hub-env');
hub(async ({ p, B, errs, ctx }) => {
  let bot = { on: true, bid: '@123abcde', name: '小幫手' };
  await ctx.route(/qr-official\.line\.me/, r => r.fulfill({ status: 404, body: '' }));
  await ctx.route(/script\.google/, r => { const u = new URL(r.request().url()); let v = null; if (u.searchParams.get('action') === 'linebot') v = bot; else if (u.searchParams.get('keys')) v = Object.fromEntries(u.searchParams.get('keys').split(',').map(k => [k, null]));
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, value: v }) }); });
  const open = async h => { await p.goto('about:blank'); await p.goto(B + 'hub.html' + h); };
  await open('#home'); await p.click('#sites a[href="#bot"]'); await p.waitForSelector('a.botadd');
  assert.strictEqual(await p.getAttribute('a.botadd', 'href'), 'https://line.me/R/ti/p/%40123abcde');
  await p.waitForFunction(() => !document.querySelector('.bot figure'));   // QR 圖讀不到就整塊拿掉
  assert.strictEqual(await p.locator('a[href="#line"]').count(), 0, '一般人看不到管理員設定');
  assert.ok(await p.evaluate(async () => (await Promise.all([...document.querySelectorAll('.bot>img,.botuse img')].map(i => { i.loading = 'eager'; return i.decode().then(() => i.naturalWidth > 0, () => false); }))).every(Boolean)), '圖片讀得到');
  for (const w of [360, 1200]) { await p.setViewportSize({ width: w, height: 800 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), w + ' 左右捲');
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + w + '.png', fullPage: true }); }
  for (const b of [{ on: false }, { on: true, bid: '@"><img src=x onerror=window.__x=1>' }]) { bot = b; await p.evaluate(() => localStorage.removeItem('or:linebot')); await open('#bot'); await p.waitForSelector('text=讀不到加好友連結'); assert.strictEqual(await p.locator('a.botadd').count(), 0); assert.strictEqual(await p.evaluate(() => window.__x), undefined); }
  assert.deepStrictEqual(errs, []);
  console.log('✓ LINE 小幫手頁測試通過');
});
