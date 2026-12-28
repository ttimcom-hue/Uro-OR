// 科務入口「💬 問 AI」（hub.html#ask）：問、確認、取消，文字要跳脫。假的 Apps Script、不連網。用法：node test/hub-ask-test.js
const assert = require('assert'), hub = require('./hub-env.js');
hub(async ({ p, B, errs, ctx }) => {
  const X = '<img src=x onerror=alert(1)>', got = [];
  await ctx.route(/script\.google/, async r => { const q = r.request(); if (q.method() !== 'POST') return r.fallback(); const b = JSON.parse(q.postData() || '{}'); if (b.action !== 'ask') return r.fallback(); got.push(b);
    const v = b.op === 'q' ? (/公告/.test(b.q) ? { answer: '幫你發公告，請按確認。' + X, act: { id: 'abc123', type: 'notice', say: '📢 發公告：\n週五聚餐' + X } } : { answer: '今天二線是王小明。' }) : { say: b.op === 'do' ? '✓ 已同步到科務入口與泌尿科科會的公告。' : '好，沒有改任何資料。' };
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, value: v }) }) });
  await p.goto(B + 'hub.html#ask'); await p.waitForTimeout(600);
  const T = () => p.evaluate(() => document.querySelector('#app').innerText);
  assert(/問 AI/.test(await T()) && /不要打病人資料/.test(await T()));
  // 範例按鈕 → 填進去；Enter 送出
  await p.click('[data-act=askEx]'); assert.strictEqual(await p.inputValue('#ask-q'), '今天誰值班？');
  await p.press('#ask-q', 'Enter'); await p.waitForTimeout(300);
  assert(/今天二線是王小明/.test(await T())); assert.strictEqual(got[0].op, 'q'); assert.strictEqual(got[0].q, '今天誰值班？'); assert.strictEqual(await p.inputValue('#ask-q'), '');
  // 要改資料 → 確認框；按確認才送 do
  await p.fill('#ask-q', '幫我發公告：週五聚餐'); await p.click('#ask-f button[type=submit]'); await p.waitForTimeout(300);
  assert(/發公告：\s*週五聚餐/.test(await T())); assert.strictEqual(await p.locator('#app img').count(), 0, '要跳脫');
  assert.strictEqual(got.length, 2); await p.click('[data-act=askDo]'); await p.waitForTimeout(300);
  assert.strictEqual(got[2].op, 'do'); assert.strictEqual(got[2].id, 'abc123'); assert(/已同步/.test(await T())); assert.strictEqual(await p.locator('[data-act=askDo]').count(), 0, '確認後按鈕消失');
  // 取消
  await p.fill('#ask-q', '再發一則公告'); await p.press('#ask-q', 'Enter'); await p.waitForTimeout(300); await p.click('[data-act=askNo]'); await p.waitForTimeout(300);
  assert.strictEqual(got[got.length - 1].op, 'no'); assert(/沒有改任何資料/.test(await T()));
  // 教學內容會一起送給 AI（回答「怎麼用」）
  assert(/刀房調度板/.test(got[0].help) && /交班/.test(got[0].help) && !/<[a-z]/.test(got[0].help), '教學文字');
  // 從搜尋直接問：搜尋結果上面有「問 AI」，按了到問 AI 頁並送出
  await p.evaluate(() => { location.hash = '#home' }); await p.waitForTimeout(300);
  await p.fill('#q', '下週誰值班'); await p.waitForTimeout(300);
  const n1 = got.length; await p.click('#qres [data-act=askGo]'); await p.waitForTimeout(500);
  assert.strictEqual(await p.evaluate(() => location.hash), '#ask'); assert.strictEqual(got[n1].q, '下週誰值班'); assert(/今天二線是王小明/.test(await T())); assert.strictEqual(await p.inputValue('#q'), '');
  // 搜尋找不到時按 Enter → 直接問 AI
  await p.evaluate(() => { location.hash = '#home' }); await p.waitForTimeout(300);
  await p.fill('#q', 'zzqq完全找不到的東西'); await p.waitForTimeout(300); await p.press('#q', 'Enter'); await p.waitForTimeout(500);
  assert.strictEqual(got[got.length - 1].q, 'zzqq完全找不到的東西');
  // 教學頁直接問
  await p.evaluate(() => { location.hash = '#guide' }); await p.waitForTimeout(300);
  await p.fill('#ask-g', '怎麼換班'); await p.press('#ask-g', 'Enter'); await p.waitForTimeout(500);
  assert.strictEqual(await p.evaluate(() => location.hash), '#ask'); assert.strictEqual(got[got.length - 1].q, '怎麼換班');
  // 首頁有入口、教學有說明
  await p.evaluate(() => { location.hash = '#home' }); await p.waitForTimeout(300); assert(await p.locator('a[href="#ask"]').count() >= 1, '首頁入口');
  await p.evaluate(() => { location.hash = '#ask' }); await p.waitForTimeout(300);
  await p.setViewportSize({ width: 375, height: 800 }); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '手機不左右捲'); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage: true });
  assert.deepStrictEqual(errs, []); console.log('✓ 問 AI 頁測試通過');
});
