// 科務入口「📊 調查結果」（hub.html#poll）與首頁的調查摘要。假資料、不連網。用法：node test/hub-poll-test.js
const assert = require('assert'), hub = require('./hub-env.js');
hub(async ({ p, B, db, errs }) => {
  const now = Date.now(), X = '<img src=x onerror=alert(1)>';
  db['common/people'] = { ts: 5, people: [{ id: 'a', n: '測甲', full: '王測甲', role: 'R', on: true }] };
  db['line/polls'] = { ts: 1, items: [{ id: 'q1', t: now, q: '聚餐誰要來' + X, o: ['要', '不要'], a: { a: 0, b: 0, c: 1 } }, { id: 'q2', t: now, q: '結束的題目', o: ['要', '不要'], a: {}, end: now }] };
  await p.goto(B + 'hub.html'); await p.waitForTimeout(800);
  const T = s => p.evaluate(s => document.querySelector(s).innerText, s); let t = await T('#news');
  assert(/聚餐誰要來/.test(t) && /要 2・不要 1/.test(t) && !/結束的題目/.test(t), t); assert.strictEqual(await p.locator('#news img').count(), 0);
  // 讀不到 → 說明；重新整理後正常
  await p.click('#news a[href="#poll"]'); await p.waitForTimeout(400); assert(/讀不到調查結果/.test(await T('#app')));
  db['line/surveys'] = { ts: now, items: [{ k: 'e:1', kind: 'att', t: '📋 1/5 某演講', text: '參加 1：王測甲\n還沒回覆 1：李測乙' }, { k: 'e:0', kind: 'att', t: '📋 上週演講', text: '參加 1：王測甲', end: 1 }, { k: 'sat:1', kind: 'sat', t: '🗓 1 月星期六無法出勤', text: '01/02: 王測甲' }, { k: 'poll:q1', kind: 'poll', t: '📊 聚餐' + X, text: '要 2：王測甲、李測乙', by: '王測甲' }] };
  await p.click('[data-act=svRe]'); await p.waitForTimeout(400); t = await T('#app');
  assert(/某演講[\s\S]*還沒回覆 1：李測乙/.test(t) && /01\/02: 王測甲/.test(t) && /發起：王測甲/.test(t) && /已結束（1）/.test(t) && !/讀不到/.test(t), t); assert.strictEqual(await p.locator('#app img').count(), 0);
  // 離開再回來會重讀
  db['line/surveys'].items[3].text = '要 3：三個人'; await p.evaluate(() => { location.hash = '#home' }); await p.waitForTimeout(200); await p.evaluate(() => { location.hash = '#poll' }); await p.waitForTimeout(500); assert(/要 3/.test(await T('#app')));
  await p.setViewportSize({ width: 375, height: 800 }); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '手機不左右捲'); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage: true });
  assert.deepStrictEqual(errs, []); console.log('✓ 調查結果頁測試通過');
});
