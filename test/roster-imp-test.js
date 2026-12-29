// 還沒在排班網站排過的月份：直接顯示已匯入的值班表、週六人力表；看不寫入，改了才存；清空過的不再帶。用法：node test/roster-imp-test.js
const assert = require('assert'), hub = require('./hub-env.js');
hub(async ({ p, B, db, errs }) => {
  const ym = '2027-03', id = i => 'r' + i, txt = () => p.innerText('#app'), cell = (d, i) => p.innerText(`td[data-c="${d}|r${i}"]`), saved = () => p.waitForTimeout(1300);
  db['common/people'] = { ts: 1, people: ['測甲', '測乙', '測丙'].map((n, i) => ({ id: id(i), n, full: '假' + n, role: 'R', lv: 'R3', on: true })) };
  db['config/main'] = { ts: 1, cfg: { duty: { '2027-03-02': ['r0:sec', 'r1:icu', '外科某:w1'] } } };
  db['meeting/cal'] = { ts: 1, items: [], leaves: [], duty: { [ym]: { ts: 1, ward: {}, sat: { '06': { or: ['測甲'], opd: ['測乙'] } } }, '2027-04': { ts: 1, ward: { '05': { sec: '假測丙', icu: ['別科某'] } } } } };
  await p.goto(B + 'roster.html#t=grid&m=' + ym); await p.waitForSelector('#impNote');
  const n = await p.innerText('#impNote'); assert(/刀房調度板 1 天值班/.test(n) && /人力表 1 個週六/.test(n), n); assert.strictEqual(await cell(2, 0), '值'); assert(/ICU/.test(await cell(2, 1)));
  await p.evaluate(() => { location.hash = location.hash.replace(/t=\w+/, 't=out') }); await p.waitForTimeout(150); await p.evaluate(() => { for (const e of document.querySelectorAll('details.fd')) e.open = true }); { const t = await p.innerText('#app'); assert(/其他網站已經在用這份/.test(t) && !/草稿還不會同步/.test(t), t.slice(t.indexOf('同步到其他網站'), t.indexOf('同步到其他網站') + 300)) } await p.evaluate(() => { location.hash = location.hash.replace(/t=\w+/, 't=grid') }); await p.waitForTimeout(150);
  await p.click('.sub2 [data-v=sat]'); assert(/全天/.test(await p.innerText('td[data-sat="6|r0"]')) && /半天/.test(await p.innerText('td[data-sat="6|r1"]'))); await saved(); assert(!db['roster/' + ym], '只看不能寫入');
  // 調度板沒有 → 外科部值班表
  await p.click('[data-act=mon][data-n="1"]'); await p.waitForFunction(() => /外科部值班表 1 天/.test((document.querySelector('#impNote') || {}).innerText || '')); 
  await p.click('.sub2 [data-v=grid]'); assert.strictEqual(await cell(5, 2), '值');
  // 改了才存，連同帶入的一起；存了就不再顯示提示
  await p.click('[data-act=mon][data-n="-1"]'); await p.waitForSelector('#impNote'); await p.click('[data-act=edit]'); await p.click('[data-act=brush][data-v=x]'); await p.click('td[data-c="9|r2"]'); await saved();
  assert.deepStrictEqual(db['roster/' + ym].asg[2].or, ['r0']); assert.strictEqual(db['roster/' + ym].req.r2[9], 'x'); assert.strictEqual(await p.locator('#impNote').count(), 0);
  // 清空過的不會又長出來
  db['roster/' + ym] = { ts: Date.now() + 1e6, asg: {}, sat: {} }; await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForSelector('td[data-c="2|r0"]'); await p.waitForTimeout(500); assert.strictEqual((await cell(2, 0)).trim(), '');
  assert.deepStrictEqual(errs, []); console.log('排班自動帶入測試通過');
});
